// Step definitions for features/pbi-815-taken-port-scenarios-take-their-own-port.feature.
//
// "The scenario <name> of #<item> runs" runs that one scenario of PBI 466's, PBI 418's or PBI 876's feature file with
// cucumber-js, in one worker, in this repo, as PBI 876's steps run a PBI 133 scenario. "Every taken-port scenario of
// #<item> runs" does the same for each scenario of the item's feature file in which "another program will take" a
// port, all in one nested run. Either takes one of the suite's nested-run slots (features/support/nested-runs.ts).
//
// The nested run gets PBI815_PROBE, the address of a recorder this scenario starts, and reports to it what
// features/support/pbi-815-probe.ts says: each port a stand-in picks and takes, each port the start step offers the
// program under test, the port it counts that program up on, and how many times it started it. A stand-in's pick
// waits for the recorder's answer, and before it answers, the recorder's "another process" takes the port when the
// scenario's Given says it should: the first port each stand-in picks, or every port.
//
// "Another process" is a TCP server in this process that listens on every address of the port it takes. It records
// each connection it gets and ends it at once.
//
// "That scenario passes" and "that scenario fails" are PBI 990's steps, worded alike; they hand over to this scenario's
// nested run through the world.
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as httpServer, type Server as HttpServer } from "node:http";
import { createServer, type Server, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inNestedSlot } from "../support/nested-runs.ts";
import type { ProbeEvent } from "../support/pbi-815-probe.ts";
import { readNested } from "./pbi-876.steps.ts";
import { cleanEnv, run } from "./pbi-390.steps.ts";

type Output = Awaited<ReturnType<typeof run>>;

const repo = process.cwd();
const NESTED_LIMIT_MS = 30 * 60_000;
const nested = { timeout: NESTED_LIMIT_MS + 5 * 60_000 };

const FEATURES: Record<number, { file: string; program: string }> = {
  466: { file: "features/pbi-466-egress-proxy-start-keeps-its-port.feature", program: "egress proxy" },
  418: { file: "features/pbi-418-bff-start-keeps-its-port.feature", program: "BFF" },
  876: { file: "features/pbi-876-pbi-133-postgres-container-keeps-a-free-port.feature", program: "Postgres container" },
};

type Held = { port: number; server: Server; connections: number; sockets: Set<Socket> };
type Result = { name: string; verdict?: string; failure?: string; count: number };

type Ctx = {
  /** Which ports another process takes: the first each stand-in picks, or every one. */
  mode?: "first" | "all";
  recorder?: HttpServer;
  events: ProbeEvent[];
  held: Held[];
  /** Ports another process was meant to take and couldn't. */
  missed: { port: number; error: string }[];
  item?: number;
  results: Result[];
  out?: Output;
};

function ctx(world: object): Ctx {
  const w = world as { pbi815?: Ctx };
  w.pbi815 ??= { events: [], held: [], missed: [], results: [] };
  return w.pbi815;
}

After({ tags: "@pbi-815" }, async function () {
  const c = ctx(this);
  if (c.recorder) {
    c.recorder.closeAllConnections();
    await new Promise<void>((resolve) => c.recorder!.close(() => resolve()));
  }
  for (const h of c.held) {
    for (const s of h.sockets) s.destroy();
    await new Promise<void>((resolve) => h.server.close(() => resolve()));
  }
});

// ---- another process ----

async function hold(c: Ctx, port: number): Promise<void> {
  const h: Held = { port, server: createServer(), connections: 0, sockets: new Set() };
  h.server.on("connection", (s) => {
    h.connections++;
    h.sockets.add(s);
    s.on("error", () => undefined);
    s.destroy();
  });
  const err = await new Promise<Error | null>((resolve) => {
    h.server.once("error", resolve);
    h.server.listen({ port, exclusive: true }, () => resolve(null));
  });
  // EADDRINUSE means some other process already holds the port, which is all the Given asks for: count it as held.
  if (err && (err as NodeJS.ErrnoException).code !== "EADDRINUSE") c.missed.push({ port, error: err.message });
  else c.held.push(h);
}

// Only ports our own servers listen on: an EADDRINUSE port may have been a passing check (another worker's freePort) that let it go again.
const heldPorts = (c: Ctx) => c.held.filter((h) => h.server.listening).map((h) => h.port);

/** Whether another process takes this pick: every one, or a stand-in's first. */
function takes(c: Ctx, e: Extract<ProbeEvent, { kind: "pick" }>): boolean {
  if (c.mode === "all") return true;
  if (c.mode !== "first") return false;
  const earlier = c.events.filter((x) => x.kind === "pick" && x.scenario === e.scenario && x.standIn === e.standIn);
  return earlier.length === 0;
}

async function startRecorder(c: Ctx): Promise<string> {
  const server = httpServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const b of req) chunks.push(b as Buffer);
    try {
      const e = JSON.parse(Buffer.concat(chunks).toString()) as ProbeEvent;
      if (e.kind === "pick" && takes(c, e)) await hold(c, e.port);
      c.events.push(e);
      res.writeHead(200).end();
    } catch (err) {
      res.writeHead(400).end(String(err));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  c.recorder = server;
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}

// ---- the nested run ----

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const tail = (out: string, n = 30) => out.split("\n").slice(-n).join("\n");

function featureOf(item: number): { file: string; program: string } {
  const f = FEATURES[item];
  assert.ok(f, `#${item} isn't one of the items with taken-port scenarios (${Object.keys(FEATURES).join(", ")})`);
  return f;
}

/** The scenarios of `file` in which another program takes a port, each with its "another program will take" steps. */
function takenPortSteps(file: string): Map<string, string[]> {
  const by = new Map<string, string[]>();
  let current: string | null = null;
  for (const raw of readFileSync(join(repo, file), "utf8").split("\n")) {
    const line = raw.trim();
    const m = /^(Scenario|Example):\s*(.*)$/.exec(line);
    if (m) current = m[2]!.trim();
    else if (/^(Rule|Background|Feature|Scenario Outline):/.test(line)) current = null;
    else if (current && /\banother program will take\b/.test(line)) by.set(current, [...(by.get(current) ?? []), line]);
  }
  return by;
}

/** The scenarios of `file` in which another program takes a port. */
function takenPortScenarios(file: string): string[] {
  return [...takenPortSteps(file).keys()];
}

/** The "another program will take" steps of the taken-port scenario `name` in #466's, #418's or #876's feature file. */
function takenPortStepsOf(name: string): string[] {
  for (const { file } of Object.values(FEATURES)) {
    const steps = takenPortSteps(file).get(name);
    if (steps) return steps;
  }
  assert.fail(`"${name}" isn't a taken-port scenario of #${Object.keys(FEATURES).join(", #")}`);
}

async function runNested(world: object, item: number, names: string[]): Promise<void> {
  const c = ctx(world);
  const { file } = featureOf(item);
  const all = takenPortScenarios(file);
  for (const name of names) assert.ok(all.includes(name), `"${name}" isn't a taken-port scenario of #${item}'s ${file}`);
  c.item = item;
  const probeUrl = await startRecorder(c);
  const dir = mkdtempSync(join(tmpdir(), "pbi815-nested-"));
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
    ...names.flatMap((n) => ["--name", `^${escape(n)}$`]),
    file,
  ];
  const env: NodeJS.ProcessEnv = { ...cleanEnv(null), PBI815_PROBE: probeUrl };
  delete env.PBI876_STAND_IN_DOCKER;
  delete env.PBI876_FIRST_PICKS;
  try {
    const out = await inNestedSlot(() => run(process.execPath, args, repo, env, NESTED_LIMIT_MS));
    c.out = out;
    const text = existsSync(report) ? readFileSync(report, "utf8") : "";
    c.results = names.map((name) => ({ name, ...readNested(text, name) }));
    for (const r of c.results) {
      console.log(`[pbi-815] #${item} "${r.name}": ${r.verdict ?? "not run"}${r.failure ? `: ${r.failure.split("\n")[0]}` : ""}`);
      assert.equal(r.count, 1, `the nested run ran "${r.name}" ${r.count} times (${out.stopped ? "killed at its time limit" : `exit ${out.status}`}):\n${tail(out.out)}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const w = world as { thatScenarioPasses?: () => void; thatScenarioFails?: () => void };
  w.thatScenarioPasses = () => {
    const r = only(c);
    assert.equal(r.verdict, "PASSED", `"${r.name}" ${r.verdict}: ${r.failure ?? tail(c.out?.out ?? "")}`);
  };
  w.thatScenarioFails = () => {
    const r = only(c);
    assert.equal(r.verdict, "FAILED", `"${r.name}" ${r.verdict}${r.failure ? `: ${r.failure}` : ""}`);
  };
}

function only(c: Ctx): Result {
  assert.equal(c.results.length, 1, `${c.results.length} scenarios ran, not one`);
  return c.results[0]!;
}

// ---- what the nested scenario reported ----

/** The one nested scenario's events of `kind`. */
function eventsOf<K extends ProbeEvent["kind"]>(c: Ctx, kind: K): Extract<ProbeEvent, { kind: K }>[] {
  return c.events.filter((e): e is Extract<ProbeEvent, { kind: K }> => e.kind === kind);
}

/** The port each stand-in took, by stand-in. */
function tookPorts(c: Ctx): Map<string, number[]> {
  const by = new Map<string, number[]>();
  for (const e of eventsOf(c, "took")) {
    const key = `${e.scenario}/${e.standIn}`;
    by.set(key, [...(by.get(key) ?? []), e.port]);
  }
  return by;
}

function standInsTook(c: Ctx, n: number): number[] {
  const by = tookPorts(c);
  assert.equal(by.size, n, `${by.size} stand-ins took a port, not ${n}`);
  const ports: number[] = [];
  for (const [key, list] of by) {
    assert.equal(list.length, 1, `stand-in ${key} took ${list.length} ports: ${list.join(", ")}`);
    ports.push(list[0]!);
  }
  return ports;
}

function runsOn(c: Ctx, program: string): number {
  const runs = eventsOf(c, "runs");
  assert.ok(runs.length > 0, `the scenario never counted the ${program} up on a port`);
  return runs.at(-1)!.port;
}

function noConnection(c: Ctx): void {
  assert.deepEqual(c.missed, [], "another process couldn't take a port it was meant to");
  assert.ok(c.held.length > 0, "another process took no port");
  const reached = c.held.filter((h) => h.connections > 0).map((h) => `port ${h.port}: ${h.connections} connections`);
  assert.deepEqual(reached, [], "another process received connections");
}

function programIs(c: Ctx, program: string): void {
  assert.ok(c.item, "no scenario ran");
  assert.equal(featureOf(c.item).program, program, `#${c.item}'s program is the ${featureOf(c.item).program}, not the ${program}`);
}

// ---- Givens ----

Given("another process will take the port the stand-in of {string} picks, after the pick and before the stand-in takes it", function (name: string) {
  const steps = takenPortStepsOf(name);
  assert.ok(steps.some((s) => /\bwill take the (host )?port\b/.test(s)), `"${name}" has no stand-in that takes one port: ${steps.join(" / ")}`);
  ctx(this).mode = "first";
});

Given("another process will take each port the stand-ins of {string} pick, after each pick and before the stand-in takes it", function (name: string) {
  const steps = takenPortStepsOf(name);
  assert.ok(steps.some((s) => /\beach of the first 2 (host )?ports\b/.test(s)), `"${name}" isn't a scenario where two ports are taken: ${steps.join(" / ")}`);
  ctx(this).mode = "first";
});

Given(
  "in each taken-port scenario of #{int}, another process will take the first port each stand-in picks, after the pick and before the stand-in takes it",
  function (item: number) {
    assert.ok(takenPortScenarios(featureOf(item).file).length > 0, `#${item} has no taken-port scenario`);
    ctx(this).mode = "first";
  },
);

Given("every port the stand-in of {string} tries to take is held by another process", function (name: string) {
  assert.ok(takenPortStepsOf(name).length > 0, `"${name}" has no stand-in`);
  ctx(this).mode = "all";
});

// ---- Whens ----

When("the scenario {string} of #{int} runs", nested, async function (name: string, item: number) {
  await runNested(this, item, [name]);
});

When("every taken-port scenario of #{int} runs", nested, async function (item: number) {
  await runNested(this, item, takenPortScenarios(featureOf(item).file));
});

// ---- Thens ----

Then("each of those scenarios passes", function () {
  const c = ctx(this);
  assert.ok(c.results.length > 0, "no scenario ran");
  const failed = c.results.filter((r) => r.verdict !== "PASSED").map((r) => `"${r.name}" ${r.verdict}: ${r.failure?.split("\n")[0] ?? ""}`);
  assert.deepEqual(failed, [], "taken-port scenarios didn't pass");
});

Then("the stand-in in that scenario took a port the other process doesn't hold", function () {
  const c = ctx(this);
  const [port] = standInsTook(c, 1);
  assert.ok(!heldPorts(c).includes(port!), `the stand-in took port ${port}, which the other process holds`);
});

Then("each of the {int} stand-ins in that scenario took a port no other process holds", function (n: number) {
  const c = ctx(this);
  const ports = standInsTook(c, n);
  assert.equal(new Set(ports).size, ports.length, `the stand-ins took the same port: ${ports.join(", ")}`);
  const held = ports.filter((p) => heldPorts(c).includes(p));
  assert.deepEqual(held, [], "stand-ins took ports another process holds");
});

Then(/^the (egress proxy|BFF|Postgres container) that scenario started was offered the port the stand-in took$/, function (program: string) {
  offeredTook(this, program);
});

function offeredTook(world: object, program: string): void {
  const c = ctx(world);
  programIs(c, program);
  const [port] = standInsTook(c, 1);
  const offered = eventsOf(c, "offered").map((e) => e.port);
  assert.ok(offered.includes(port!), `the ${program} was offered ports ${offered.join(", ") || "none"}, not port ${port}, the one the stand-in took`);
}

Then(/^the (egress proxy|BFF|Postgres container) that scenario started runs on a port other than the one the stand-in took$/, function (program: string) {
  runsElsewhere(this, program, 1);
});
Then(/^the (egress proxy|BFF|Postgres container) that scenario started runs on a port neither stand-in took$/, function (program: string) {
  runsElsewhere(this, program, 2);
});

function runsElsewhere(world: object, program: string, n: number): void {
  const c = ctx(world);
  programIs(c, program);
  const ports = standInsTook(c, n);
  const port = runsOn(c, program);
  assert.ok(!ports.includes(port), `the ${program} runs on port ${port}, which a stand-in took (${ports.join(", ")})`);
}

Then("the other process received no connection", function () {
  noConnection(ctx(this));
});

Then("no other process received a connection", function () {
  noConnection(ctx(this));
});

Then("its failure says the scenario's setup failed because the stand-in couldn't take a port", function () {
  const r = only(ctx(this));
  assert.equal(r.verdict, "FAILED", `"${r.name}" ${r.verdict}`);
  const failure = r.failure ?? "";
  assert.match(failure, /setup failed/i, `the failure doesn't say the scenario's setup failed: ${failure}`);
  assert.match(failure, /stand-in couldn't take a port/i, `the failure doesn't say the stand-in couldn't take a port: ${failure}`);
});

Then("its failure doesn't say the start step failed", function () {
  const failure = only(ctx(this)).failure ?? "";
  assert.doesNotMatch(failure, /start step (failed|fails)/i, `the failure says the start step failed: ${failure}`);
});

Then("its failure doesn't say the Before hook failed", function () {
  const failure = only(ctx(this)).failure ?? "";
  assert.doesNotMatch(failure, /Before hook (failed|fails)|Before hook's start failed/i, `the failure says the Before hook failed: ${failure}`);
});

Then(/^the (egress proxy|BFF|Postgres container) that scenario would start was never started$/, function (program: string) {
  neverStarted(this, program);
});

function neverStarted(world: object, program: string): void {
  const c = ctx(world);
  programIs(c, program);
  const reports = eventsOf(c, "started");
  assert.ok(reports.length > 0, `the scenario never reported how many times it started the ${program}`);
  const started = reports.filter((e) => e.count > 0);
  assert.deepEqual(started.map((e) => e.count), [], `the scenario started the ${program}`);
}
