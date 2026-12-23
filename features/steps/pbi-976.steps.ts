// Step definitions for features/pbi-976-pbi-377-worker-restart-passes-beside-the-suite.feature.
//
// Every @db scenario runs the real `npm run bdd:repeat` on one of #377's scenarios through #376's `repeat`, so its
// result is #376's, and #376's and #798's Thens on the script's exit code, its count of runs passed and the runs it
// names as failed read it. What a scenario sets for the runs it repeats goes to bdd:repeat in the environment, which
// bdd:repeat passes on to each run, and this file's hooks read it in that run:
// - PBI976_SLOW, "<stopMs>/<everyMs>", the slow runner (features/support/slow-runner.ts): the run slows its own process
//   from its first hook to its last, and says in a bdd:repeat note how it was slowed.
// - PBI976_FAULT, for #377's scenarios only, a fault in every run:
//   - "no-restart": the worker resource sets no wait before a new start after an exit, so it starts no worker again;
//   - "late": every wait before a new start lasts PBI976_LATE_MS on the worker resource's clock, whatever it chose;
//   - "no-second-restart": the wait after the first exit is the resource's own, and after the second none is set;
//   - "never-takes-lock": as the worker's lock connection is first ended, a session of the test's own queues on the
//     worker lock, so Postgres hands the lock to it, and it keeps it until the scenario ends: a worker started again
//     stands by for good;
//   - "never-takes-lock-after-second": the same, as the lock connection is ended the second time;
//   - "no-cell": every worker started again launches no cell: its launcher's start fails.
//   The worker resource's clock and the deps of each start are #377's hook points for these (pbi-377.steps.ts).
//
// The script's report holds, for each run, the line "run <i> of <n> passed" with the run's notes under it, or "run <i>
// of <n> failed" with the run's own output, up to "(end of run <i>'s output)". A failed run's reason is that output.
//
// @ac-3's diff scenario reads #798's diff steps, which read this item's own commits by the scenario's @pbi- tag.
//
// The @local scenarios beside the whole suite start `npm run bdd -- --tags "not @local"` as a child process of this one,
// and run bdd:repeat while it runs. The suite run isn't killed once the scenario ends, as the Postgres servers its
// scenarios start would outlive it: the After waits for it to end.
import { After, AfterAll, Before, BeforeAll, BeforeStep, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type pg from "pg";
import type { Clock, FakeClock } from "../../src/clock.ts";
import { NOTE } from "../../src/bdd/repeat.ts";
import { WORKER_LOCK_KEY } from "../../src/worker/main.ts";
import { need } from "./pbi-8.steps.ts";
import { ctx as p376, repeat } from "./pbi-376.steps.ts";
import { ctx as p377 } from "./pbi-377.steps.ts";
import { ctx as p798 } from "./pbi-798.steps.ts";
import { parseSlow, readSlowed, SLOW_ENV, slowDown, slowedNote, STALL_SEEN, type Slowing } from "../support/slow-runner.ts";

const repo = process.cwd();
const FAULT_ENV = "PBI976_FAULT";
const LATE_ENV = "PBI976_LATE_MS";
type Fault = "no-restart" | "late" | "no-second-restart" | "never-takes-lock" | "never-takes-lock-after-second" | "no-cell";

/** Long enough for 20 runs of a #377 scenario back to back on a slow runner. */
const REPEAT = { timeout: 3 * 60 * 60_000 };
/** Long enough for the whole suite, which a scenario beside it waits for at its end. */
const SUITE = { timeout: 3 * 60 * 60_000 };

type Suite = { exited?: { code: number | null; at: number }; done: Promise<void>; out: string[] };

type Ctx = {
  suite?: Suite;
  /** When the script that ran beside the suite ended, in real time. */
  repeatEndedAt?: number;
};

function ctx(world: object): Ctx {
  const w = world as { pbi976?: Ctx };
  w.pbi976 ??= {};
  return w.pbi976;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- In a run bdd:repeat starts: the slow runner ----

let slowing: Slowing | undefined;

BeforeAll(function () {
  const slow = parseSlow(process.env[SLOW_ENV]);
  if (slow) slowing = slowDown(process.pid, slow);
});

AfterAll(async function () {
  if (!slowing) return;
  const s = await slowing.stop();
  slowing = undefined;
  if (s) process.stderr.write(`${NOTE}${slowedNote(s)}\n`);
});

// ---- In a run bdd:repeat starts: the faults in #377's worker resource ----

const fault = () => process.env[FAULT_ENV] as Fault | undefined;

/**
 * The clock the worker resource waits on before each new start: the scenario's fake clock, with the wait after the
 * nth exit set by `wait`, which gives the wait in milliseconds, or undefined for none, so no start follows.
 */
function waitsOn(clock: FakeClock, wait: (n: number, ms: number) => number | undefined): Clock {
  let n = 0;
  return {
    now: () => clock.now(),
    setTimeout(fn, ms) {
      const w = wait(++n, ms);
      return w === undefined ? undefined : clock.setTimeout(fn, w);
    },
    clearTimeout(handle) {
      if (handle !== undefined) clock.clearTimeout(handle);
    },
    hold: (work) => clock.hold(work),
  };
}

/** The test's own session that queues on the worker lock, by scenario, so the After gives it back. */
const holders = new WeakMap<object, pg.PoolClient>();

Before({ tags: "@pbi-377 and not @local" }, function () {
  const f = fault();
  if (!f) return;
  const c = p377(this);
  if (f === "no-restart") c.supervisorClock = (clock) => waitsOn(clock, () => undefined);
  if (f === "late") {
    const late = Number(process.env[LATE_ENV]);
    assert.ok(late > 0, `${LATE_ENV} isn't a number of milliseconds: ${process.env[LATE_ENV]}`);
    c.supervisorClock = (clock) => waitsOn(clock, () => late);
  }
  if (f === "no-second-restart") c.supervisorClock = (clock) => waitsOn(clock, (n, ms) => (n === 1 ? ms : undefined));
  if (f === "no-cell") {
    c.depsFor = (n) => n < 2 ? {} : {
      launcher: {
        async start() {
          throw new Error("PBI 976's fault: a worker started again launches no cell");
        },
        async stop() {},
      },
    };
  }
});

const LOSS_STEP = "the worker's lock connection is ended by Postgres";

BeforeStep({ tags: "@pbi-377 and not @local", timeout: 60_000 }, async function ({ pickleStep }) {
  const f = fault();
  const at = f === "never-takes-lock" ? LOSS_STEP : f === "never-takes-lock-after-second" ? `${LOSS_STEP} again` : undefined;
  if (!at || pickleStep.text !== at || holders.has(this)) return;
  const client = await need().pool.connect();
  holders.set(this, client);
  const pid = (await client.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0].pid;
  client.query("select pg_advisory_lock($1)", [WORKER_LOCK_KEY]).catch(() => {});
  // Queued behind the worker's session before that session is ended, so Postgres grants the lock to this one.
  const end = Date.now() + 30_000;
  for (;;) {
    const waiting = await need().pool.query(
      "select 1 from pg_locks where locktype = 'advisory' and objid = $1 and objsubid = 1 and pid = $2", [WORKER_LOCK_KEY, pid]);
    if (waiting.rowCount) break;
    assert.ok(Date.now() < end, "the test's session never queued on the worker lock");
    await sleep(25);
  }
});

After({ tags: "@pbi-377 and not @local" }, function () {
  const client = holders.get(this);
  holders.delete(this);
  // Destroyed, not handed back, so its lock and its queued ask go with its session.
  if (client) client.release(true);
});

// ---- The script's report ----

type RunReport = { run: number; passed: boolean; text: string };

/** Each run in the script's report: whether it passed, and its part of the report, notes or output. */
function runsIn(out: string): RunReport[] {
  const heads = [...out.matchAll(/^run (\d+) of \d+ (passed|failed)\b.*$/gm)];
  return heads.map((m, i) => {
    const from = m.index! + m[0].length;
    const to = heads[i + 1]?.index ?? out.length;
    let text = out.slice(from, to);
    const end = text.indexOf(`(end of run ${m[1]}'s output)`);
    if (m[2] === "failed" && end >= 0) text = text.slice(0, end);
    if (m[2] === "passed") text = text.split(/^\d+ of \d+ runs passed\b/m)[0];
    return { run: Number(m[1]), passed: m[2] === "passed", text };
  });
}

function scriptOut(world: object): string {
  const r = p376(world).result;
  assert.ok(r, "the script never ran");
  return r.out;
}

/** The run's report took this long, as its line says: "(12.3s)". */
function took(out: string, run: number): number | undefined {
  const m = new RegExp(`^run ${run} of \\d+ (?:passed|failed) \\((\\d+(?:\\.\\d+)?)s\\)`, "m").exec(out);
  return m ? Number(m[1]) * 1_000 : undefined;
}

/** That run `run` says it was slowed for `stopMs` out of every `everyMs`, for most of the run, and its event loop shows it. */
function assertSlowed(out: string, report: RunReport, stopMs: number, everyMs: number): void {
  const s = readSlowed(report.text);
  assert.ok(s, `run ${report.run} says nothing of being slowed:\n${report.text.slice(-4_000)}`);
  assert.deepEqual([s.stopMs, s.everyMs], [stopMs, everyMs], `run ${report.run} was slowed for ${s.stopMs} ms out of every ${s.everyMs}`);
  const ran = took(out, report.run);
  assert.ok(ran !== undefined, `the script doesn't say how long run ${report.run} took`);
  assert.ok(s.ranMs >= ran / 2, `run ${report.run} was slowed for only ${s.ranMs} ms of the ${ran} ms it took`);
  const due = Math.floor(s.ranMs / everyMs);
  assert.ok(s.pauses >= Math.max(1, Math.floor(due * 0.9)) && s.pauses <= due + 1,
    `run ${report.run} was kept from running ${s.pauses} times over ${s.ranMs} ms, not once every ${everyMs} ms`);
  assert.ok(s.stalls >= Math.ceil(s.pauses / 2),
    `run ${report.run}'s event loop stalled for ${Math.round(stopMs * STALL_SEEN)} ms or more only ${s.stalls} times in its ${s.pauses} pauses`);
}

/** The output of run `run`, which the script named as failed. */
function failedOutput(world: object, run = 1): string {
  const out = scriptOut(world);
  const r = runsIn(out).find((x) => x.run === run && !x.passed);
  assert.ok(r, `the script's report holds no output of a failed run ${run}:\n${out.slice(-4_000)}`);
  return r.text;
}

/**
 * The text of the steps a failed run's scenarios failed on, as cucumber-js lists them under "Failed scenarios:", each
 * with the step definition it ran: "And <text> # features/steps/<file>.ts:<line>".
 */
function failedSteps(output: string): string[] {
  const failed = output.split(/^Failed scenarios:$/m)[1] ?? "";
  return [...failed.matchAll(/^\s+(?:Given|When|Then|And|But)\s+(.*?)\s+#\s+\S+\.ts:\d+\s*$/gm)].map((m) => m[1]);
}

// ---- Given ----

Given("every run that bdd:repeat starts runs on a slow runner", function () {
  p376(this).env = { ...p376(this).env, [SLOW_ENV]: "100/200" };
});

const setFault = (world: object, f: Fault, more: Record<string, string> = {}) => {
  p376(world).env = { ...p376(world).env, [FAULT_ENV]: f, ...more };
};

Given("in every run that bdd:repeat starts, the worker resource starts no worker again after an exit", function () {
  setFault(this, "no-restart");
});

Given("in every run that bdd:repeat starts, the worker resource starts the worker again only {int} minutes after an exit", function (m: number) {
  setFault(this, "late", { [LATE_ENV]: String(m * 60_000) });
});

Given("in every run that bdd:repeat starts, a worker started again never takes the worker lock", function () {
  setFault(this, "never-takes-lock");
});

Given("in every run that bdd:repeat starts, a worker started again takes the worker lock but launches no cell", function () {
  setFault(this, "no-cell");
});

Given("in every run that bdd:repeat starts, the worker resource starts the worker again after its first exit but not after its second", function () {
  setFault(this, "no-second-restart");
});

Given("in every run that bdd:repeat starts, a worker started again after its second exit never takes the worker lock", function () {
  setFault(this, "never-takes-lock-after-second");
});

// ---- When ----

When("bdd:repeat runs {string} {int} time(s)", REPEAT, async function (name: string, times: number) {
  await repeat(this, ["--times", String(times), "--name", name]);
});

// ---- Then ----

Then("the run was slowed for {int} milliseconds out of every {int}", function (stopMs: number, everyMs: number) {
  const out = scriptOut(this);
  const runs = runsIn(out);
  assert.equal(runs.length, 1, `the script reports ${runs.length} runs, not 1:\n${out.slice(-4_000)}`);
  assertSlowed(out, runs[0], stopMs, everyMs);
});

Then("every one of the {int} runs was slowed for {int} milliseconds out of every {int}", function (n: number, stopMs: number, everyMs: number) {
  const out = scriptOut(this);
  const runs = runsIn(out);
  assert.deepEqual(runs.map((r) => r.run), Array.from({ length: n }, (_, i) => i + 1), `the script doesn't report runs 1 to ${n}:\n${out.slice(-4_000)}`);
  for (const r of runs) assertSlowed(out, r, stopMs, everyMs);
});

Then("the failed run's reason says the worker wasn't started again within {int} seconds of its exit", function (s: number) {
  const o = failedOutput(this);
  assert.match(o, new RegExp(`wasn't started again within ${s} seconds of its exit\\b`), `run 1's reason doesn't say the worker wasn't started again within ${s} seconds of its exit:\n${o}`);
  assert.ok(!failedSteps(o).some((t) => /second exit/.test(t)), `run 1 failed on the second exit, not the first:\n${o}`);
});

Then("the failed run's reason says the worker wasn't started again within {int} seconds of its second exit", function (s: number) {
  const o = failedOutput(this);
  // Either the message names the second exit, or it names an exit and the step it failed on is the second exit's.
  const second = new RegExp(`wasn't started again within ${s} seconds of its second exit\\b`).test(o)
    || (new RegExp(`wasn't started again within ${s} seconds of its exit\\b`).test(o)
      && failedSteps(o).includes(`within ${s} seconds of that second exit, the worker is started again`));
  assert.ok(second, `run 1's reason doesn't say the worker wasn't started again within ${s} seconds of its second exit:\n${o}`);
});

Then("the failed run's reason says the started worker didn't take the worker lock", function () {
  const o = failedOutput(this);
  assert.match(o, /the started worker didn't take the worker lock\b/, `run 1's reason doesn't say the started worker didn't take the worker lock:\n${o}`);
});

Then("the failed run's reason says no cell started for item {string}", function (name: string) {
  const o = failedOutput(this);
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(o, new RegExp(`no cell started for item "?${esc}"?(\\W|$)`), `run 1's reason doesn't say no cell started for item "${name}":\n${o}`);
});

Then(/^it adds, edits, deletes or renames no line of `([^`]+)`$/, function (path: string) {
  const diff = p798(this).diff;
  assert.ok(diff, "the diff was never read");
  const touched = diff.filter((line) => line.split("\t").slice(1).includes(path));
  assert.deepEqual(touched, [], `the branch changes ${path}`);
});

// ---- @local: bdd:repeat beside the whole suite ----

After({ tags: "@pbi-976 and @local", ...SUITE }, async function () {
  await ctx(this).suite?.done;
});

Given("the owner starts `npm run bdd -- --tags \"not @local\"` on this checkout", function () {
  const c = ctx(this);
  const child = spawn("npm", ["run", "--silent", "bdd", "--", "--tags", "not @local"], { cwd: repo, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  const suite: Suite = { out: [], done: Promise.resolve() };
  for (const s of [child.stdout, child.stderr]) s.on("data", (b: Buffer) => suite.out.push(b.toString()));
  suite.done = new Promise((resolve) => {
    child.on("error", (e) => {
      suite.out.push(String(e));
      suite.exited = { code: null, at: Date.now() };
      resolve();
    });
    child.on("close", (code) => {
      suite.exited ??= { code, at: Date.now() };
      resolve();
    });
  });
  c.suite = suite;
});

When("the owner runs bdd:repeat {int} times on {string} while that suite run is still going", REPEAT, async function (times: number, name: string) {
  const c = ctx(this);
  assert.ok(c.suite, "the suite run was never started");
  // The suite's first scenarios are under way before the first run starts.
  await sleep(10_000);
  assert.equal(c.suite.exited, undefined, `the suite run ended before bdd:repeat started:\n${c.suite.out.join("").slice(-4_000)}`);
  await repeat(this, ["--times", String(times), "--name", name]);
  c.repeatEndedAt = Date.now();
});

Then("the suite run was still going when the {int}th run ended", function (n: number) {
  const c = ctx(this);
  assert.ok(c.suite && c.repeatEndedAt !== undefined, "bdd:repeat never ran beside the suite");
  const runs = runsIn(scriptOut(this));
  assert.ok(runs.some((r) => r.run === n), `the script reports no run ${n}`);
  const ended = c.suite.exited;
  assert.ok(ended === undefined || ended.at > c.repeatEndedAt,
    `the suite run ended ${Math.round((c.repeatEndedAt - ended!.at) / 1_000)} seconds before run ${n} did, with code ${ended?.code}`);
});
