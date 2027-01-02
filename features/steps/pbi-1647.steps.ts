// Step definitions for features/pbi-1647-test-run-keeps-its-stored-files-apart.feature.
//
// The volume scenarios run the real aspire-apphost/apphost.mts against PBI 84's stand-in for Aspire, from a temp folder
// that stands for the checkout. Each build of one checkout runs from the same folder, since a volume's name may come from
// the checkout's path. The stand-in records the name the AppHost gives Azurite's data volume, or that it gives none and so
// leaves the name to Aspire. Aspire then makes one from the AppHost's path and the resource's name, always the same for
// one checkout. aspireName() stands for that name: its exact text is Aspire's own, and nothing here depends on it.
//
// The worker scenarios run src/worker/main.ts's main in a process of its own, through #1620's start-worker.ts, on PBI 4's
// test database with no board and no repo in it. The step holds the worker lock, so the worker does all that its start
// does, then stands by. Its PATH names an empty folder, so a test run's stop finds no docker and can't remove the proxy
// and network of a real test run on this machine.
//
// The contract these steps read: the worker's log is its stdout and stderr, without the startup lines of
// src/worker/start-lines/, which every worker prints whatever its start is.
// - It says the start is a test run that takes no item when one line of it has both "test run" and "takes no item".
// - It says to add config/sources.yml when a sentence of it has "add" before "config/sources.yml".
//
// Given and When only set up and record. Every assertion about the factory is in a Then.
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { WORKER_LOCK_KEY } from "../../src/worker/main.ts";
import { readStartLines } from "../../src/worker/start-lines.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";
import { azurite, readWiringIn } from "./pbi-84.steps.ts";

const execFileAsync = promisify(execFile);
const REPO = join(import.meta.dirname, "..", "..");
const START_WORKER = join(REPO, "features", "fixtures", "pbi-1620", "start-worker.ts");
const TEST_RUN = "1";

/** One build of a checkout's AppHost, and the names of the data volumes it gives Azurite. */
type Build = { checkout: string; floatPorts: string | undefined; volumes: string[] };
type Ctx = { dirs: string[]; checkouts: string[]; builds: Build[]; worker?: { log: string[]; outcome: string } };

const ctxs = new WeakMap<object, Ctx>();
function ctx(world: object): Ctx {
  let c = ctxs.get(world);
  if (!c) ctxs.set(world, c = { dirs: [], checkouts: [], builds: [] });
  return c;
}

function tempDir(c: Ctx, name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pbi-1647-${name}-`));
  c.dirs.push(dir);
  return dir;
}

After({ tags: "@pbi-1647" }, function () {
  for (const dir of ctx(this).dirs) rmSync(dir, { recursive: true, force: true });
});

/** What a FACTORY_FLOAT_PORTS of "not set" or `set to "<value>"` puts in the environment. */
function floatPortsOf(setting: string): string | undefined {
  if (setting === "not set") return undefined;
  const value = /^set to "([^"]*)"$/.exec(setting)?.[1];
  if (value === undefined) throw new Error(`no such FACTORY_FLOAT_PORTS setting: ${setting}`);
  return value;
}

// ---- the AppHost's data volumes ----

/** Stands for the name Aspire gives the data volume of `checkout`'s Azurite when the AppHost gives it none. */
const aspireName = (checkout: string) => `apphost-${createHash("sha256").update(checkout).digest("hex").slice(0, 10)}-storage-data`;

function build(c: Ctx, checkout: string, floatPorts: string | undefined): void {
  const { volumes } = azurite(readWiringIn(checkout, floatPorts));
  c.builds.push({ checkout, floatPorts, volumes: volumes.map((name) => name ?? aspireName(checkout)) });
}

/** The name of the one data volume each build gives Azurite. */
function volumeNames(c: Ctx, builds: number): string[] {
  assert.equal(c.builds.length, builds, `the AppHost was built ${c.builds.length} times, not ${builds}`);
  return c.builds.map((b) => {
    assert.equal(b.volumes.length, 1, `with FACTORY_FLOAT_PORTS ${b.floatPorts ?? "not set"}, Azurite has ${b.volumes.length} data volumes, not 1`);
    return b.volumes[0]!;
  });
}

Given("one checkout of the factory", function () {
  const c = ctx(this);
  c.checkouts = [tempDir(c, "checkout")];
});

Given("two checkouts of the factory in different folders", function () {
  const c = ctx(this);
  c.checkouts = [tempDir(c, "checkout-a"), tempDir(c, "checkout-b")];
});

When(/^(?:its AppHost|the AppHost of each) is built for a real start and again for a test run$/, long, function () {
  const c = ctx(this);
  for (const checkout of c.checkouts) for (const floatPorts of [undefined, TEST_RUN]) build(c, checkout, floatPorts);
});

When(/^its AppHost is built with FACTORY_FLOAT_PORTS (not set|set to "[^"]*")$/, long, function (setting: string) {
  const c = ctx(this);
  build(c, c.checkouts[0]!, floatPortsOf(setting));
});

function allDiffer(names: string[]): void {
  assert.equal(new Set(names).size, names.length, `builds share an Azurite data volume: ${names.join(", ")}`);
}

Then("the two builds name different Azurite data volumes", function () {
  allDiffer(volumeNames(ctx(this), 2));
});

Then("the four builds name four different Azurite data volumes", function () {
  allDiffer(volumeNames(ctx(this), 4));
});

Then("its Azurite data volume has the name Aspire gives that checkout's volume by default", function () {
  const c = ctx(this);
  assert.deepEqual(volumeNames(c, 1), [aspireName(c.checkouts[0]!)]);
});

// ---- the worker's log ----

Given("a factory database with no board", long, async function () {
  const d = await testDb();
  if (!d) throw new Error("src/store/test-db.ts doesn't exist");
  await d.pool.query("truncate item, event, backlog_source, repo, webhook_delivery, override cascade");
});

async function startWorker(c: Ctx, floatPorts: string | undefined): Promise<void> {
  const env: NodeJS.ProcessEnv = {
    PATH: tempDir(c, "no-docker"), HOME: process.env.HOME, SystemRoot: process.env.SystemRoot,
    FACTORY_ENV: "local", FACTORY_DB_URI: (need() as unknown as { url: string }).url, FACTORY_BLOB: "UseDevelopmentStorage=true",
    CELL_SECRET: "s", GITHUB_APP_ID: "1", GITHUB_APP_KEY: "k", CLAUDE_CODE_OAUTH_TOKEN: "subscription-token",
    CELL_IMAGE: "none", CELL_CONTROL_URL: "http://127.0.0.1:9", FACTORY_REPO: "octo/factory",
    ...(floatPorts === undefined ? {} : { FACTORY_FLOAT_PORTS: floatPorts }),
  };
  const holder = await need().pool.connect();
  try {
    const got = await holder.query<{ locked: boolean }>("select pg_try_advisory_lock($1) as locked", [WORKER_LOCK_KEY]);
    if (!got.rows[0]!.locked) throw new Error("another worker still holds the worker lock");
    try {
      const run = await execFileAsync(process.execPath, [START_WORKER], { cwd: REPO, env, encoding: "utf8", timeout: 240_000 });
      const log = `${run.stdout}\n${run.stderr}`.split(/\r?\n/);
      c.worker = { log, outcome: log.findLast((l) => l.startsWith("worker start: ")) ?? "the worker's start gave no outcome" };
    } finally {
      await holder.query("select pg_advisory_unlock($1)", [WORKER_LOCK_KEY]);
    }
  } finally {
    holder.release();
  }
}

When("a worker starts on it as a test run", long, async function () {
  await startWorker(ctx(this), TEST_RUN);
});

When(/^a worker starts on it with FACTORY_FLOAT_PORTS (not set|set to "[^"]*")$/, long, async function (setting: string) {
  await startWorker(ctx(this), floatPortsOf(setting));
});

/** The log of a worker that started, without the startup lines every worker prints. */
async function workerLog(world: object): Promise<string[]> {
  const { worker } = ctx(world);
  assert.ok(worker, "no worker ran");
  assert.equal(worker.outcome, "worker start: started", `the worker didn't start:\n${worker.log.join("\n")}`);
  const startLines = new Set((await readStartLines()).flatMap((l) => ("line" in l ? [l.line] : [])));
  return worker.log.filter((l) => l.trim() !== "" && !startLines.has(l));
}

Then("the worker's log says that this start is a test run, so it takes no item", long, async function () {
  const log = await workerLog(this);
  assert.ok(log.some((l) => /\btest run\b/i.test(l) && /\btakes no item\b/i.test(l)), `no line says that this is a test run that takes no item:\n${log.join("\n")}`);
});

Then("the worker's log doesn't say to add config\\/sources.yml", long, async function () {
  const log = await workerLog(this);
  assert.deepEqual(log.filter((l) => /\badd\b[^.]*\bconfig\/sources\.yml/i.test(l)), [], "the log of a test run says to add a board");
});

Then("the worker's log has the line {string}", long, async function (line: string) {
  const log = await workerLog(this);
  assert.ok(log.includes(line), `the log doesn't have the line "${line}":\n${log.join("\n")}`);
});
