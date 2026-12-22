// Starting PBI 133's Postgres as a container on a host port of its own (PBI 876). PBI 133's scenarios stop and start
// their Postgres, so its container is bound to one host port that it keeps across a stop and a start, and its URL stays
// the same. The port is picked free, then the container binds it. The suite runs in parallel workers (PBI 390), so
// between the pick and the bind another worker's server can take the port, and the container can't start on it.

/** A Postgres container, as Docker runs one. */
export type PgContainer = {
  /** The container's URL on the host, through the host port it's bound to now. */
  url(): string;
  /** Stops the container, as `docker stop` does. */
  stop(): Promise<void>;
  /** Starts the stopped container again, as `docker start` does, on its chosen host port if it has one. */
  start(): Promise<void>;
  /** Stops and removes the container. */
  remove(): Promise<void>;
};

/** What starts Postgres containers: Docker through Testcontainers, or a stand-in that acts as Docker does with ports. */
export type ContainerHost = {
  /**
   * Creates and starts a Postgres container with its port 5432 bound to `hostPort` on the host, or to a port of the
   * host's choosing, new on each start, when `hostPort` is undefined. Rejects, as Docker does, when another program
   * holds `hostPort`.
   */
  run(hostPort?: number): Promise<PgContainer>;
};

/** A Postgres a scenario can stop and start, on a URL that stays the same. */
export type StartedPg = { url: string; stop(): Promise<void>; start(): Promise<void>; shutdown(): Promise<void> };

/** Starts a Postgres container on a host port `pick` gives, so its URL survives a stop and a start. */
export async function startPgContainer(host: ContainerHost, pick: () => Promise<number>): Promise<StartedPg> {
  const port = await pick();
  const container = await host.run(port);
  return {
    url: container.url(),
    stop: () => container.stop(),
    start: () => container.start(),
    shutdown: () => container.remove(),
  };
}

/** Docker, through Testcontainers, running postgres:17. */
export function testcontainersHost(): ContainerHost {
  return {
    async run(hostPort) {
      const { execFile } = await import("node:child_process");
      const { promisify } = await import("node:util");
      const run = promisify(execFile);
      const { PostgreSqlContainer } = await import("@testcontainers/postgresql");
      const ports = hostPort === undefined ? 5432 : { container: 5432, host: hostPort };
      const container = await new PostgreSqlContainer("postgres:17").withExposedPorts(ports).start();
      const id = container.getId();
      return {
        url: () => container.getConnectionUri(),
        // The image stops Postgres with SIGINT, a fast shutdown.
        stop: async () => void (await run("docker", ["stop", id])),
        start: async () => void (await run("docker", ["start", id])),
        remove: async () => void (await container.stop()),
      };
    },
  };
}
