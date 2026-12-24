// Step definitions for features/pbi-876-pbi-133-postgres-container-keeps-a-free-port.feature.
//
// "The PBI 133 Before hook starts its Postgres container" runs ownPostgres from features/steps/pbi-133.steps.ts, the
// call PBI 133's Before hook starts its Postgres with, through the stand-in for Docker in
// features/support/stand-in-docker.ts, and with a pick that hands out free ports as freePort does. The scenario's other
// program takes each of the first so many picked ports there, after the pick and before the container binds it. The
// step records whether the start passed or failed, so a failed start reaches the Then that asks about it.
//
// An "other program" is a TCP server in this process that listens on every address of the port it takes. It records
// each connection it gets and ends it at once, so a Postgres client that reaches it fails instead of waiting.
//
// "The PBI 133 scenario <name> runs" runs that one scenario of features/pbi-133-dropped-db-connection.feature with
// cucumber-js, in one worker, in this repo. PBI876_STAND_IN_DOCKER has its Before hook start its Postgres through the
// stand-in, and PBI876_FIRST_PICKS hands its pick, first, the port this scenario's other program took. The nested run
// takes one of the suite's nested-run slots (features/support/nested-runs.ts), as other nested runs do.
//
// The @ac-3 scenarios compare files with their copies at the merge base with main.
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { freePort, SetupError, takeOwnPort } from "../../src/bdd/ports.ts";
import type { StartedPg } from "../../src/bdd/pg-container.ts";
import { standInDocker, type StandInContainer, type StandInDocker } from "../support/stand-in-docker.ts";
import { inNestedSlot } from "../support/nested-runs.ts";
import { probe } from "../support/pbi-815-probe.ts";
import { ownPostgres } from "./pbi-133.steps.ts";
import { cleanEnv, run } from "./pbi-390.steps.ts";

type Output = Awaited<ReturnType<typeof run>>;
import { long } from "./pbi-8.steps.ts";

const repo = process.cwd();
const PBI133_FEATURE = "features/pbi-133-dropped-db-connection.feature";
const PBI133_STEPS = "features/steps/pbi-133.steps.ts";
const NESTED_LIMIT_MS = 15 * 60_000;
const nested = { timeout: NESTED_LIMIT_MS + 5 * 60_000 };

type Other = { port: number; server: Server; connections: number; sockets: Set<Socket> };
type Query = { id: string } | { error: Error };
type NestedRun = { name: string; out: Output; verdict?: string; failure?: string };

type Ctx = {
  /** How many of the ports the hook picks an other program takes, the first so many. */
  take: number;
  others: Other[];
  docker?: StandInDocker;
  /** How the hook's start ended: undefined while it hasn't run, null when it passed, the error when it failed. */
  hook?: Error | null;
  pg?: StartedPg;
  query?: Query;
  /** The URL as it was before the first restart, and whether each restart failed. */
  urlBefore?: string;
  restarts: (Error | null)[];
  nested?: NestedRun;
  tagDiff?: { scenarios: string[]; feature: string[] };
  added?: { file: string; line: string }[];
};

function ctx(world: object): Ctx {
  const w = world as { pbi876?: Ctx };
  w.pbi876 ??= { take: 0, others: [], restarts: [] };
  return w.pbi876;
}

// ---- other programs ----

/**
 * Takes a port with the scenario's other program, trying `port` first, and gives back the port it took. When another
 * worker's server takes the port between its pick and the listen, it picks another free port and tries there (PBI
 * 815). When it can't take any port, it throws a SetupError, which the hook's start passes on rather than counting as
 * its own failure.
 */
async function takePort(c: Ctx, port: number): Promise<number> {
  const standIn = c.others.length;
  const { port: took, held } = await takeOwnPort(
    async (p) => {
      const o: Other = { port: p, server: createServer(), connections: 0, sockets: new Set() };
      o.server.on("connection", (s) => {
        o.connections++;
        o.sockets.add(s);
        s.on("error", () => undefined);
        s.destroy();
      });
      await new Promise<void>((resolve, reject) => {
        o.server.once("error", reject);
        o.server.listen({ port: p, exclusive: true }, () => resolve());
      });
      return o;
    },
    { first: port, picked: (p) => probe.standInPicked(c, standIn, p) },
  );
  c.others.push(held);
  await probe.standInTook(c, standIn, took);
  return took;
}

const taken = (c: Ctx) => c.others.map((o) => o.port);

/** A free port, which the scenario's other program takes when it's one of the first `take` picked. */
function picker(c: Ctx): () => Promise<number> {
  let picked = 0;
  return async () => {
    let port = await freePort();
    if (picked++ < c.take) port = await takePort(c, port);
    await probe.offered(c, port);
    return port;
  };
}

After({ tags: "@pbi-876", ...long }, async function () {
  const c = ctx(this);
  await c.pg?.shutdown().catch(() => undefined);
  await c.docker?.removeAll();
  for (const o of c.others) {
    for (const s of o.sockets) s.destroy();
    await new Promise<void>((resolve) => o.server.close(() => resolve()));
  }
});

// ---- the hook's start ----

async function startHook(world: object): Promise<void> {
  const c = ctx(world);
  c.docker = standInDocker();
  let setup: SetupError | undefined;
  try {
    c.pg = await ownPostgres({ docker: c.docker, pick: picker(c) });
    c.hook = null;
    await probe.runs(c, portOf(c.pg.url));
  } catch (e) {
    // A stand-in that couldn't take a port is the scenario's setup failing, not the Before hook (PBI 815).
    if (e instanceof SetupError) setup = e;
    else {
      c.hook = e as Error;
      console.log(`[pbi-876] the PBI 133 Before hook's start failed: ${c.hook.message}`);
    }
  }
  await probe.started(c, c.docker.containers.length);
  if (setup) throw setup;
}

function hookPassed(c: Ctx): StartedPg {
  assert.ok(c.hook !== undefined, "the PBI 133 Before hook never started its Postgres container");
  assert.equal(c.hook, null, `the PBI 133 Before hook failed: ${c.hook?.message}`);
  assert.ok(c.pg, "the PBI 133 Before hook gave no Postgres");
  return c.pg;
}

/** The one container the hook started and hasn't removed. */
function hookContainer(c: Ctx): StandInContainer {
  hookPassed(c);
  const live = (c.docker?.containers ?? []).filter((x) => !x.removed());
  assert.equal(live.length, 1, `the stand-in for Docker runs ${live.length} containers for the hook, not one`);
  return live[0]!;
}

const portOf = (url: string) => Number(new URL(url).port);

async function identityAt(url: string): Promise<Query> {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000, query_timeout: 10_000 });
  client.on("error", () => undefined);
  try {
    await client.connect();
    const r = await client.query<{ id: string }>("select system_identifier::text as id from pg_control_system()");
    return { id: r.rows[0]!.id };
  } catch (e) {
    return { error: e as Error };
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** Queries `url` until Postgres answers, as PBI 133's steps wait for it after a start. */
async function identityWhenUp(url: string, ms = 30_000): Promise<Query> {
  const end = Date.now() + ms;
  for (;;) {
    const q = await identityAt(url);
    if ("id" in q || Date.now() >= end) return q;
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function answeredByHookContainer(c: Ctx, q: Query | undefined): Promise<void> {
  assert.ok(q, "no query ran");
  assert.ok("id" in q, `the query failed: ${"error" in q ? q.error.message : ""}`);
  const id = await hookContainer(c).identity();
  assert.equal(q.id, id, "the query was answered by a Postgres other than the container the hook started");
}

Given(
  "another program will take the host port the PBI 133 Before hook picks for its Postgres container, after the pick and before the container binds it",
  function () {
    ctx(this).take = 1;
  },
);

Given(
  "another program will take each of the first {int} host ports the PBI 133 Before hook picks for its Postgres container, after each pick and before the container binds it",
  function (n: number) {
    ctx(this).take = n;
  },
);

When("the PBI 133 Before hook starts its Postgres container", long, async function () {
  await startHook(this);
});

// A Given, so a start that fails is recorded for the Thens rather than failing here.
Given("the PBI 133 Before hook has started its Postgres container", long, async function () {
  await startHook(this);
});

Then("the Before hook passes", function () {
  hookPassed(ctx(this));
});

Then("the Postgres container is running", function () {
  const container = hookContainer(ctx(this));
  assert.ok(container.running(), "the Postgres container the hook started isn't running");
});

async function answersOnPortNotTaken(c: Ctx): Promise<void> {
  const url = hookPassed(c).url;
  const port = portOf(url);
  assert.ok(taken(c).length > 0, "no other program took a port");
  assert.ok(!taken(c).includes(port), `the Postgres URL ${url} is on port ${port}, which an other program took`);
  assert.equal(hookContainer(c).hostPort(), port, `the container isn't bound to port ${port}, the URL's port`);
  await answeredByHookContainer(c, await identityAt(url));
}

Then("the Postgres container answers on a host port other than the one the other program took", long, async function () {
  const c = ctx(this);
  assert.equal(taken(c).length, 1, `${taken(c).length} other programs took ports, not one`);
  await answersOnPortNotTaken(c);
});

Then("the Postgres container answers on a host port neither of the other programs took", long, async function () {
  const c = ctx(this);
  assert.equal(taken(c).length, 2, `${taken(c).length} other programs took ports, not two`);
  await answersOnPortNotTaken(c);
});

When("the scenario runs a query on the Postgres URL the hook gives it", long, async function () {
  const c = ctx(this);
  c.query = c.pg ? await identityAt(c.pg.url) : { error: new Error(`the hook gave no Postgres URL: ${c.hook?.message}`) };
});

Then("the query is answered by the Postgres container the hook started", long, async function () {
  const c = ctx(this);
  await answeredByHookContainer(c, c.query);
});

Then("the other program received no connection", function () {
  const c = ctx(this);
  assert.ok(c.others.length > 0, "no other program took a port");
  const reached = c.others.filter((o) => o.connections > 0).map((o) => `port ${o.port}: ${o.connections} connections`);
  assert.deepEqual(reached, [], "the other program received connections");
});

// ---- restarts ----

async function restart(c: Ctx): Promise<void> {
  if (!c.pg) {
    c.restarts.push(new Error(`the hook gave no Postgres to restart: ${c.hook?.message}`));
    return;
  }
  c.urlBefore ??= c.pg.url;
  try {
    await c.pg.stop();
    await c.pg.start();
    const q = await identityWhenUp(c.pg.url);
    if ("error" in q) throw q.error;
    c.restarts.push(null);
  } catch (e) {
    c.restarts.push(e as Error);
  }
}

When("the scenario restarts Postgres", long, async function () {
  await restart(ctx(this));
});

When("the scenario restarts Postgres again", long, async function () {
  await restart(ctx(this));
});

function sameUrl(c: Ctx, restarts: number): void {
  const pgNow = hookPassed(c);
  assert.equal(c.restarts.length, restarts, `the scenario restarted Postgres ${c.restarts.length} times`);
  for (const [i, e] of c.restarts.entries()) assert.equal(e, null, `restart ${i + 1} failed: ${e?.message}`);
  assert.ok(c.urlBefore, "no URL was recorded before the restart");
  assert.equal(pgNow.url, c.urlBefore, "the hook's Postgres URL changed");
  const container = hookContainer(c);
  assert.equal(container.url(), c.urlBefore, "the container came back on a URL other than the one it had before the restart");
}

Then("the Postgres URL is the same as before the restart", function () {
  sameUrl(ctx(this), 1);
});

Then("the Postgres URL is the same as before the first restart", function () {
  sameUrl(ctx(this), 2);
});

Then("a query on that URL is answered by the Postgres container the hook started", long, async function () {
  const c = ctx(this);
  assert.ok(c.urlBefore, "no URL was recorded before the restart");
  await answeredByHookContainer(c, await identityAt(c.urlBefore));
});

// ---- a PBI 133 scenario, run nested ----

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The last result cucumber-js's message report gives for the scenario `name`. */
export function readNested(text: string, name: string): { count: number; verdict?: string; failure?: string } {
  const pickles = new Map<string, string>();
  const cases = new Map<string, string>();
  const started = new Map<string, string>();
  const statuses = new Map<string, { status: string; message?: string }[]>();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    if (m.pickle) pickles.set(m.pickle.id, m.pickle.name);
    else if (m.testCase) cases.set(m.testCase.id, m.testCase.pickleId);
    else if (m.testCaseStarted) started.set(m.testCaseStarted.id, m.testCaseStarted.testCaseId);
    else if (m.testStepFinished) {
      const id = m.testStepFinished.testCaseStartedId;
      statuses.set(id, [...(statuses.get(id) ?? []), m.testStepFinished.testStepResult]);
    }
  }
  const mine = [...started.entries()].filter(([, tc]) => pickles.get(cases.get(tc) ?? "") === name);
  if (mine.length === 0) return { count: 0 };
  const results = statuses.get(mine.at(-1)![0]) ?? [];
  const bad = results.find((r) => r.status !== "PASSED");
  return { count: mine.length, verdict: results.length === 0 ? "no result" : bad ? bad.status : "PASSED", failure: bad?.message };
}

const tail = (out: string, n = 30) => out.split("\n").slice(-n).join("\n");

When("the PBI 133 scenario {string} runs", nested, async function (name: string) {
  const c = ctx(this);
  const first: number[] = [];
  for (let i = 0; i < c.take; i++) {
    first.push(await takePort(c, await freePort()));
  }
  const dir = mkdtempSync(join(tmpdir(), "pbi876-nested-"));
  const report = join(dir, "report.ndjson");
  const bin = join(repo, "node_modules", "@cucumber", "cucumber", "bin", "cucumber.js");
  const args = [
    bin,
    "--import", "features/support/**/*.ts",
    "--import", "features/steps/**/*.ts",
    "--format", `message:${report}`,
    "--format", "progress",
    "--parallel", "1",
    "--force-exit",
    "--name", `^${escape(name)}$`,
    PBI133_FEATURE,
  ];
  const env = { ...cleanEnv(null), PBI876_STAND_IN_DOCKER: "1", PBI876_FIRST_PICKS: first.join(",") };
  try {
    const out = await inNestedSlot(() => run(process.execPath, args, repo, env, NESTED_LIMIT_MS));
    const r = readNested(existsSync(report) ? readFileSync(report, "utf8") : "", name);
    console.log(`[pbi-876] "${name}": ${out.stopped ? "killed at its time limit" : `exit ${out.status}`}, ${r.verdict ?? "not run"}${r.failure ? `: ${r.failure.split("\n")[0]}` : ""}`);
    assert.equal(r.count, 1, `the nested run ran "${name}" ${r.count} times:\n${tail(out.out)}`);
    c.nested = { name, out, verdict: r.verdict, failure: r.failure };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // "That scenario passes" is PBI 990's step too, worded alike; it hands over to this scenario's nested run.
  (this as { thatScenarioPasses?: () => void }).thatScenarioPasses = () => {
    const n = c.nested;
    assert.ok(n, "the scenario didn't run");
    assert.equal(n.verdict, "PASSED", `"${n.name}" ${n.verdict}: ${n.failure ?? tail(n.out.out)}`);
  };
});

// ---- @ac-3: no skip marker and no retry setting ----

function git(args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
}

function mainRef(): string {
  for (const ref of ["origin/main", "main"]) {
    try {
      git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
      return ref;
    } catch {
      // try the next
    }
  }
  throw new Error("found neither origin/main nor main");
}

/** The commit this branch left main at, which "its copy on main" is read from. */
const base = () => git(["merge-base", mainRef(), "HEAD"]).trim();

/** Each scenario's tags, those it inherits from its feature, rule and examples included, and the feature's own. */
function tagsOf(text: string): { feature: string[]; scenarios: Map<string, Set<string>> } {
  let pending: string[] = [];
  let feature: string[] = [];
  let rule: string[] = [];
  let current: Set<string> | null = null;
  const scenarios = new Map<string, Set<string>>();
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("@")) {
      pending.push(...line.split(/\s+/).filter((t) => t.startsWith("@")));
      continue;
    }
    const kw = /^(Feature|Rule|Scenario Outline|Scenario Template|Scenario|Example|Examples|Scenarios):\s*(.*)$/.exec(line);
    if (!kw) continue;
    const [, keyword, name] = kw;
    if (keyword === "Feature") feature = pending;
    else if (keyword === "Rule") rule = pending;
    else if (keyword === "Examples" || keyword === "Scenarios") for (const t of pending) current?.add(t);
    else {
      current = new Set([...feature, ...rule, ...pending]);
      scenarios.set(name!, current);
    }
    pending = [];
  }
  return { feature, scenarios };
}

When("the PBI 133 feature file is compared with its copy on main", function () {
  const before = tagsOf(git(["show", `${base()}:${PBI133_FEATURE}`]));
  const now = tagsOf(readFileSync(join(repo, PBI133_FEATURE), "utf8"));
  const scenarios: string[] = [];
  for (const [name, tags] of now.scenarios) {
    const had = before.scenarios.get(name) ?? new Set<string>();
    for (const t of tags) if (!had.has(t)) scenarios.push(`"${name}" gained ${t}`);
  }
  ctx(this).tagDiff = { scenarios, feature: now.feature.filter((t) => !before.feature.includes(t)) };
});

Then("no PBI 133 scenario has gained a tag", function () {
  const d = ctx(this).tagDiff;
  assert.ok(d, "the feature file wasn't compared");
  assert.deepEqual(d.scenarios, [], "PBI 133 scenarios gained tags");
});

Then("the PBI 133 feature has gained no tag", function () {
  const d = ctx(this).tagDiff;
  assert.ok(d, "the feature file wasn't compared");
  assert.deepEqual(d.feature, [], "the PBI 133 feature gained tags");
});

/** The PBI 133 step definitions: its steps file, and the files this item starts its Postgres through. */
const PBI133_STEP_FILES = [PBI133_STEPS, "src/bdd/pg-container.ts", "features/support/stand-in-docker.ts"];
/** The BDD run script and its settings. */
const RUN_FILES = ["package.json", "scripts/bdd.ts", "src/bdd/run.ts", "src/bdd/parallel.ts", "src/bdd/serial-last.ts", ".github/workflows/ci.yml"];

/** Every line the change added to `files`, from the merge base with main to the working tree. */
function addedLines(files: string[]): { file: string; line: string }[] {
  const diff = git(["diff", "--no-color", "--unified=0", base(), "--", ...files]);
  const added: { file: string; line: string }[] = [];
  let file = "";
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) file = line.replace(/^\+\+\+ (b\/)?/, "");
    else if (line.startsWith("+")) added.push({ file, line: line.slice(1) });
  }
  return added;
}

When("the PBI 133 step definitions are compared with their copy on main", function () {
  ctx(this).added = addedLines(PBI133_STEP_FILES);
});

When("the PBI 133 step definitions, the BDD run script and its settings are compared with their copies on main", function () {
  ctx(this).added = addedLines([...PBI133_STEP_FILES, ...RUN_FILES, ...cucumberConfigs()]);
});

/** cucumber-js's own settings files, any the repo holds. */
function cucumberConfigs(): string[] {
  return git(["ls-files", "--", "cucumber.*", ".cucumber*"]).split("\n").filter(Boolean);
}

const SKIP = /["'](skipped|pending)["']|\bskip\s*:|\.skip\s*\(|\btodo\s*:|@(skip|wip|ignore|pending)\b|\bpending\s*\(/i;
const RETRY = /--retry|\bretr(y|ies)\s*[:=]|retryTagFilter|retry-tag-filter|\bretryOn\b/i;

function offending(world: object, pattern: RegExp): string[] {
  const added = ctx(world).added;
  assert.ok(added, "nothing was compared");
  return added.filter((a) => pattern.test(a.line)).map((a) => `${a.file}: ${a.line.trim()}`);
}

Then("no line the change added marks a scenario or step as skipped or pending", function () {
  assert.deepEqual(offending(this, SKIP), [], "the change added lines that mark a scenario or step as skipped or pending");
});

Then("no line the change added sets a retry for a scenario or a step", function () {
  assert.deepEqual(offending(this, RETRY), [], "the change added lines that set a retry");
});
