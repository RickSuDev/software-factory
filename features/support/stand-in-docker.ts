// A stand-in for Docker that runs Postgres containers and acts as Docker does with host ports (PBI 876). PBI 133's
// Before hook starts its Postgres through one in PBI 876's scenarios, so they run in a cell, which has no Docker, as on
// CI. A container is a real Postgres, from FACTORY_PG_BIN when it's set and otherwise from Testcontainers on a port
// Docker picks, behind a TCP proxy that stands for Docker's port binding: the proxy listens on the container's host
// port and passes each connection on to the Postgres. Like Docker, the stand-in:
//   - refuses to bind a host port another program holds, failing the run with Docker's own words for it;
//   - keeps a container's chosen host port across a stop and a start;
//   - gives a container a new host port on each start when no host port was chosen.
// A stop ends every connection through the proxy and stops the Postgres with a fast shutdown, as `docker stop` does.
import { execFile } from "node:child_process";
import { createServer, connect, type Server, type Socket } from "node:net";
import { promisify } from "node:util";
import pg from "pg";
import { freePort } from "../../src/bdd/ports.ts";
import type { ContainerHost, PgContainer } from "../../src/bdd/pg-container.ts";
import { restartableLocalPg, type RestartablePg } from "../../src/store/test-db.ts";

const run = promisify(execFile);

type Target = { path: string } | { host: string; port: number };

/** The Postgres a container runs, reached without the proxy. */
type Backing = {
  /** Where the proxy passes connections on to, as it is now. */
  target(): Promise<Target>;
  /** The URL's user, password and database, as `user[:password]@` and `/db`. */
  auth: string;
  db: string;
  /** A URL to the Postgres that doesn't go through the proxy. */
  direct(): Promise<string>;
  stop(): Promise<void>;
  start(): Promise<void>;
  shutdown(): Promise<void>;
};

async function localBacking(bin: string): Promise<Backing> {
  const local: RestartablePg = await restartableLocalPg(bin, "pg876-");
  // The URL names no host, only a socket directory, which URL won't parse as it is.
  const u = new URL(local.url.replace("@/", "@localhost/"));
  const dir = u.searchParams.get("host")!;
  return {
    target: async () => ({ path: `${dir}/.s.PGSQL.5432` }),
    auth: `${u.username}@`,
    db: "/postgres",
    direct: async () => local.url,
    stop: () => local.stop(),
    start: () => local.start(),
    shutdown: () => local.shutdown(),
  };
}

async function dockerBacking(): Promise<Backing> {
  const { PostgreSqlContainer } = await import("@testcontainers/postgresql");
  const c = await new PostgreSqlContainer("postgres:17").start();
  const id = c.getId();
  const mapped = async () => {
    const { stdout } = await run("docker", ["port", id, "5432/tcp"]);
    const m = /:(\d+)\s*$/m.exec(stdout.split("\n")[0] ?? "");
    if (!m) throw new Error(`docker port ${id} gave no port: ${stdout}`);
    return Number(m[1]);
  };
  const auth = `${encodeURIComponent(c.getUsername())}:${encodeURIComponent(c.getPassword())}@`;
  const db = `/${c.getDatabase()}`;
  return {
    target: async () => ({ host: c.getHost(), port: await mapped() }),
    auth,
    db,
    direct: async () => `postgresql://${auth}${c.getHost()}:${await mapped()}${db}`,
    stop: async () => void (await run("docker", ["stop", id])),
    start: async () => void (await run("docker", ["start", id])),
    shutdown: async () => void (await c.stop()),
  };
}

/** A container the stand-in runs, with what a scenario can see of it. */
export type StandInContainer = PgContainer & {
  /** The host port the container was asked to bind, or undefined when it was left to the stand-in. */
  readonly chosen: number | undefined;
  /** The host port it's bound to now, or undefined while it's stopped. */
  hostPort(): number | undefined;
  running(): boolean;
  removed(): boolean;
  /** The Postgres's system identifier, read without the proxy, so a query through a URL can be matched to it. */
  identity(): Promise<string>;
};

/** Docker's error when a host port it's asked to bind is held by another program. */
export function portTakenError(port: number, name: string): Error {
  return new Error(
    `(HTTP code 500) server error - driver failed programming external connectivity on endpoint ${name}: ` +
      `Error starting userland proxy: listen tcp4 0.0.0.0:${port}: bind: address already in use`,
  );
}

function listen(server: Server, port: number): Promise<Error | null> {
  return new Promise((resolve) => {
    const onError = (e: Error) => resolve(e);
    server.once("error", onError);
    server.listen({ port, exclusive: true }, () => {
      server.off("error", onError);
      resolve(null);
    });
  });
}

export type StandInDocker = ContainerHost & {
  /** Every container a run started, in order. A run refused for a taken port starts none. */
  readonly containers: StandInContainer[];
  /** Every host port a run was refused, in order. */
  readonly refused: number[];
  /** Removes every container it started. */
  removeAll(): Promise<void>;
};

export function standInDocker(): StandInDocker {
  const containers: StandInContainer[] = [];
  const refused: number[] = [];
  let n = 0;
  const host: StandInDocker = {
    containers,
    refused,
    async run(chosen) {
      const name = `pbi876-stand-in-${process.pid}-${++n}`;
      const sockets = new Set<Socket>();
      let backing: Backing | null = null;
      let current: number | undefined;
      let server: Server | null = null;
      let removed = false;

      const bind = async (): Promise<void> => {
        const port = chosen ?? (await freePort());
        const s = createServer((client) => {
          sockets.add(client);
          client.on("close", () => sockets.delete(client));
          client.pause();
          void backing!.target().then((t) => {
            const up = "path" in t ? connect(t.path) : connect(t.port, t.host);
            sockets.add(up);
            up.on("close", () => sockets.delete(up));
            up.on("error", () => client.destroy());
            client.on("error", () => up.destroy());
            up.on("close", () => client.destroy());
            client.on("close", () => up.destroy());
            client.pipe(up).pipe(client);
            client.resume();
          }, () => client.destroy());
        });
        const err = await listen(s, port);
        if (err) {
          if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
            refused.push(port);
            throw portTakenError(port, name);
          }
          throw err;
        }
        server = s;
        current = port;
      };

      const unbind = async (): Promise<void> => {
        const s = server;
        server = null;
        current = undefined;
        for (const sock of sockets) sock.destroy();
        sockets.clear();
        if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
      };

      // Docker binds the host port as it starts the container, so a taken port fails the run before Postgres starts.
      await bind();
      try {
        backing = process.env.FACTORY_PG_BIN ? await localBacking(process.env.FACTORY_PG_BIN) : await dockerBacking();
      } catch (e) {
        await unbind();
        throw e;
      }
      const b = backing;

      const container: StandInContainer = {
        chosen,
        hostPort: () => current,
        running: () => server !== null && !removed,
        removed: () => removed,
        url: () => {
          if (current === undefined) throw new Error(`container ${name} is stopped, so it has no host port`);
          return `postgresql://${b.auth}127.0.0.1:${current}${b.db}`;
        },
        async stop() {
          await unbind();
          await b.stop();
        },
        async start() {
          await b.start();
          try {
            await bind();
          } catch (e) {
            await b.stop().catch(() => undefined);
            throw e;
          }
        },
        async remove() {
          if (removed) return;
          removed = true;
          await unbind();
          await b.shutdown();
        },
        async identity() {
          const c = new pg.Client({ connectionString: await b.direct() });
          c.on("error", () => undefined);
          await c.connect();
          try {
            const r = await c.query<{ id: string }>("select system_identifier::text as id from pg_control_system()");
            return r.rows[0]!.id;
          } finally {
            await c.end().catch(() => undefined);
          }
        },
      };
      containers.push(container);
      return container;
    },
    async removeAll() {
      for (const c of containers) await c.remove().catch(() => undefined);
    },
  };
  return host;
}
