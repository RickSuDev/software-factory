// #1597: runs the worker's and its supervisor's own processes, as `aspire run` starts them, with a `docker` first on PATH
// that records each command, so main() and runSupervisor() can't go back to the shared proxy and network unseen.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { queueItem } from "../../features/support/queued-item.ts";
import { cellNet } from "../scheduler/cell-docker.ts";
import { dbTest, startTestDb } from "../store/test-db.ts";
import { waitFor, waitForSettled } from "../testing/wait.ts";

const repo = join(import.meta.dirname, "..", "..");
const REAL = { network: "factory-cells", proxy: "factory-egress" };
const OWN = cellNet({ FACTORY_FLOAT_PORTS: "1" });
const posixOnly = process.platform === "win32" ? "the fake docker is a shebang script, and Windows can't deliver a SIGTERM the process catches" : false;

/** Answers as a Docker with no proxy yet, and runs nothing. */
const DOCKER = `#!/usr/bin/env node
const args = process.argv.slice(2);
require("node:fs").appendFileSync(process.env.DOCKER_CALLS, JSON.stringify(args) + "\\n");
if (args[0] === "inspect") { console.error("Error: No such object"); process.exit(1); }
if (args[0] === "run") console.log("c".repeat(64));
`;

/** Starts `script` in its own process with the fake docker, and a git that always fails, so nothing is fetched or built. */
function start(t: { after(fn: () => void): void }, script: string, env: Record<string, string>, nodeArgs: string[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "docker-wiring-"));
  for (const [name, text] of [["docker", DOCKER], ["git", "#!/bin/sh\nexit 1\n"]] as const) {
    writeFileSync(join(dir, name), text);
    chmodSync(join(dir, name), 0o755);
  }
  const log = join(dir, "calls");
  const child = spawn(process.execPath, [...nodeArgs, join(repo, script)], {
    cwd: repo, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, DOCKER_CALLS: log, CELL_IMAGE: "cell:test", CELL_CONTROL_URL: "http://host.docker.internal:45871", ...env },
  });
  let output = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (b: Buffer) => void (output += b));
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    output: () => output,
    /** Every docker command run so far. */
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").slice(0, -1).map((l) => JSON.parse(l) as string[]) : []),
    async stop() {
      child.kill("SIGTERM");
      await waitForSettled("the process exits", exited);
      assert.equal(await exited, 0, output);
    },
  };
}

/** The commands that remove containers or networks. */
const removals = (calls: string[][]) => calls.filter((c) => c[0] === "rm" || (c[0] === "network" && c[1] === "rm")).map((c) => c.join(" "));
const takenDown = [`rm -f ${OWN.proxy}`, `network rm ${OWN.network}`];
/** The networks a `docker run` joins. */
const networks = (run: string[]) => run.flatMap((a, i) => (a === "--network" ? [run[i + 1]] : []));

describe("the worker's own process", { ...dbTest, ...(posixOnly ? { skip: posixOnly } : {}) }, () => {
  for (const [what, floatPorts, net, removed] of [["a test run", "1", OWN, takenDown], ["a real start", "0", REAL, []]] as const) {
    test(`${what} sets up ${net.proxy}, runs its cells and cache fills through it, and ${removed.length ? "removes it" : "leaves it up"} as it stops`, async (t) => {
      const db = await startTestDb();
      try {
        const { rows } = await db.pool.query<{ id: string }>("insert into repo (host_adapter, url, installation_id) values ('github', 'https://github.com/octo/app', 1) returning id");
        await db.pool.query(
          `insert into backlog_source (adapter, url, owner_type, owner_login, project_number, field_map, repo_map)
           values ('github', 'https://github.com/orgs/octo/projects/1', 'org', 'octo', 1, '{}', $1)`, [{ "octo/app": rows[0]!.id }]);
        await queueItem(db.pool as never);
        const key = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } }).privateKey;
        const worker = start(t, "src/worker/main.ts", {
          FACTORY_ENV: "local", FACTORY_FLOAT_PORTS: floatPorts, FACTORY_DB_URI: db.url, FACTORY_BLOB: "UseDevelopmentStorage=true;BlobEndpoint=http://127.0.0.1:45872/devstoreaccount1;",
          CELL_SECRET: "s", GITHUB_APP_ID: "1", GITHUB_APP_KEY: key, CLAUDE_CODE_OAUTH_TOKEN: "x", FACTORY_REPO: "octo/factory", FACTORY_KILL: "",
        }, ["--import", pathToFileURL(join(repo, "features/fixtures/pbi-1597-github.ts")).href]);
        const runs = () => worker.calls().filter((c) => c[0] === "run");
        const proxy = () => runs().find((c) => c.some((a) => a.startsWith("EGRESS_ALLOW=")));
        const cell = () => runs().find((c) => c.some((a) => a.startsWith("RUN_ID=")));
        const fill = () => runs().find((c) => c.includes("FILL_REPO=octo/app"));
        await waitFor("the worker has started its proxy, a cell and a cache fill", () => Boolean(proxy() && cell() && fill()))
          .catch((e: Error) => assert.fail(`${e.message}\n${JSON.stringify(worker.calls().map((c) => c.slice(0, 6)))}\n${worker.output()}`));

        assert.deepEqual(worker.calls().filter((c) => c[0] === "network"), [["network", "create", "--internal", net.network]]);
        assert.equal(proxy()![proxy()!.indexOf("--name") + 1], net.proxy);
        assert.deepEqual(networks(proxy()!), ["bridge", net.network]);
        for (const run of [cell()!, fill()!]) {
          assert.deepEqual(networks(run), [net.network]);
          assert.ok(run.includes(`HTTPS_PROXY=http://${net.proxy}:3128`), run.join(" "));
        }
        assert.deepEqual(removals(worker.calls()), []);
        await worker.stop();
        assert.deepEqual(removals(worker.calls()), removed, worker.output());
      } finally {
        await db.stop();
      }
    });
  }
});

describe("the supervisor's own process", { skip: posixOnly }, () => {
  for (const [what, floatPorts, removed] of [["a test run's proxy and network", "1", takenDown], ["nothing of a real start's", "0", []]] as const) {
    test(`removes ${what} as it stops, though its worker never started`, async (t) => {
      // With no FACTORY_ENV each worker it starts fails before it reaches Docker, so every command here is the supervisor's.
      const sup = start(t, "src/worker/restart.ts", { FACTORY_ENV: "", FACTORY_FLOAT_PORTS: floatPorts });
      await waitFor("the worker's first exit", () => /waiting 5 seconds before starting it again/.test(sup.output()));
      assert.deepEqual(sup.calls(), []);
      await sup.stop();
      assert.deepEqual(removals(sup.calls()), removed, sup.output());
    });
  }
});
