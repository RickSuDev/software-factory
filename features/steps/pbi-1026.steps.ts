// Step definitions for features/pbi-1026-bdd-repeat-under-load.feature.
//
// The scenarios run the real `npm run bdd:repeat` against #376's practice project, through #376's steps. With
// PBI1026_HOLD set, each practice run writes its cucumber-js process id and its parent's, the script's, and waits to be
// released. While a run is held the test counts the load processes, and only then releases it, so the count doesn't
// depend on how fast the machine is.
//
// A load process is a process under the script that isn't the held run's cucumber-js or under it. So the processes of
// another bdd:repeat on the machine are never counted, and what a load process runs is the script's own choice. Each is
// known by its process id and start time, so a later process given the same id isn't taken for it.
//
// The spec scenarios read the design spec in this checkout, which is main's once the item has merged, through #826's step.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { processTree } from "../../src/bdd/memory.ts";
import type { NestedRun } from "../../src/bdd/nested-runs.ts";
import { running, startTime } from "../../src/bdd/scenario-processes.ts";
import { tryWaitFor, waitFor } from "../../src/testing/wait.ts";
import { addPractice, ctx as p376, repeat, REPEAT_TIMEOUT_MS, runList } from "./pbi-376.steps.ts";

/**
 * The processor time a load process must use while a run is held, in the kernel's clock ticks, 100 a second: 1 second,
 * far more than a process that starts and then idles uses.
 */
const BUSY_TICKS = 100;
/** How long a load process may take to use it. */
const BUSY_LIMIT_MS = 5 * 60_000;

/** `ticks` is the processor time it used while its run was held, where the scenario measures it. */
type Load = { pid: number; started: string | undefined; ticks?: number };
type Ctx = {
  /** The load processes running while each run was held, by run. */
  during: Map<number, Load[]>;
  /** The load processes running when the script was sent SIGTERM. */
  atSigterm?: Load[];
  /** The counted load processes still running when the script had exited, read as it exited. */
  outlived?: Load[];
  measuresProcessorTime: boolean;
  sigtermDuring?: number;
};

const contexts = new WeakMap<object, Ctx>();
function ctx(world: object): Ctx {
  const c = contexts.get(world);
  assert.ok(c, "the scenario isn't one of #1026's");
  return c;
}

// ---- processes ----

const stillRuns = (l: Load) => running(l.pid) && startTime(l.pid) === l.started;

function loadProcesses(held: { script: number; cucumber: number }): Load[] {
  const run = new Set([held.script, ...processTree(held.cucumber)]);
  return processTree(held.script).filter((pid) => !run.has(pid) && running(pid)).map((pid) => ({ pid, started: startTime(pid) }));
}

/** The processor time `pid` has used, user and system together, in clock ticks. Undefined once it's gone. */
function processorTicks(pid: number): number | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return Number(fields[11]) + Number(fields[12]);
  } catch {
    return undefined;
  }
}

/** Waits until each of `loads` has used BUSY_TICKS more, and keeps on each how many it used. */
async function measure(loads: Load[]): Promise<void> {
  const from = loads.map((l) => processorTicks(l.pid) ?? 0);
  await tryWaitFor("each load process uses processor time", () => {
    loads.forEach((l, i) => (l.ticks = Math.max(l.ticks ?? 0, (processorTicks(l.pid) ?? 0) - from[i])));
    return loads.every((l) => l.ticks! >= BUSY_TICKS || !stillRuns(l));
  }, { limitMs: BUSY_LIMIT_MS });
}

const counted = (c: Ctx) => [...c.during.values()].flat();

/** Counts the load processes during each run of the script, holding the run until it has, until the script exits. */
async function watch(c: Ctx, dir: string, run: NestedRun): Promise<void> {
  let exited = false;
  run.child.once("exit", () => {
    exited = true;
    c.outlived = counted(c).filter(stillRuns);
    // Ended here, as one that holds the script's output open would keep the script's result from ever coming.
    kill(c.outlived);
  });
  run.child.once("error", () => (exited = true));
  for (let i = 1; ; i++) {
    const file = join(dir, `held-${i}.json`);
    await waitFor(`run ${i} is held or the script exits`, () => exited || existsSync(file), { limitMs: REPEAT_TIMEOUT_MS });
    if (!existsSync(file)) return;
    const held = JSON.parse(readFileSync(file, "utf8")) as { script: number; cucumber: number };
    const loads = loadProcesses(held);
    c.during.set(i, loads);
    if (c.measuresProcessorTime) await measure(loads);
    if (c.sigtermDuring === i) {
      c.atSigterm = loads.filter(stillRuns);
      process.kill(held.script, "SIGTERM");
      // The run stays held, so only the signal can end it.
    } else writeFileSync(join(dir, `release-${i}`), "");
  }
}

function kill(loads: Load[]): void {
  for (const l of loads.filter(stillRuns)) {
    try {
      process.kill(l.pid, "SIGKILL");
    } catch {
      // gone already
    }
  }
}

// ---- hooks ----

Before({ tags: "@pbi-1026" }, function ({ pickle }) {
  const c: Ctx = { during: new Map(), measuresProcessorTime: pickle.steps.some((s) => s.text.includes("used processor time")) };
  contexts.set(this, c);
  const p = p376(this);
  p.env = { PBI1026_HOLD: "1" };
  p.watch = (run) => {
    assert.ok(p.practice, "no practice scenario was set up");
    return watch(c, p.practice.dir, run);
  };
});

After({ tags: "@pbi-1026" }, function () {
  kill(counted(ctx(this)));
  const p = p376(this).practice;
  if (p) rmSync(p.dir, { recursive: true, force: true });
});

// ---- Given ----

Given("a practice scenario {string} that fails on every run", function (name: string) {
  // More runs than any scenario here asks for.
  addPractice(this, name, Array.from({ length: 20 }, (_, i) => i + 1));
});

// ---- When ----

When(/^the owner runs `npm run bdd:repeat -- --times (\d+) --load (\S+) --name "([^"]*)"`$/, { timeout: REPEAT_TIMEOUT_MS }, async function (times: string, load: string, name: string) {
  await repeat(this, ["--times", times, "--load", load, "--name", name]);
});

When(/^the owner runs `npm run bdd:repeat -- --times (\d+) --load (\S+) --name "([^"]*)"` and the script is sent SIGTERM while run (\d+) goes on$/, { timeout: REPEAT_TIMEOUT_MS }, async function (times: string, load: string, name: string, run: string) {
  ctx(this).sigtermDuring = Number(run);
  await repeat(this, ["--times", times, "--load", load, "--name", name]);
});

// ---- Then ----

const out = (world: object) => p376(world).result?.out ?? "";
const pids = (loads: Load[]) => loads.map((l) => l.pid).join(", ") || "none";

Then(/^exactly (\d+) load process(?:es were| was) running while (?:each of runs|run) ([\d, and]+) went on$/, function (n: string, runs: string) {
  for (const i of runList(runs)) {
    const loads = ctx(this).during.get(i);
    assert.ok(loads, `run ${i} never went on:\n${out(this)}`);
    assert.equal(loads.length, Number(n), `while run ${i} went on, ${loads.length} load processes were running (${pids(loads)}), not ${n}`);
  }
});

Then("exactly {int} load processes were running when SIGTERM was sent", function (n: number) {
  const loads = ctx(this).atSigterm;
  assert.ok(loads, `the script was never sent SIGTERM, as no run went on:\n${out(this)}`);
  assert.equal(loads.length, n, `${loads.length} load processes were running when SIGTERM was sent (${pids(loads)}), not ${n}`);
});

Then("each of those load processes used processor time while run {int} went on", function (run: number) {
  const loads = ctx(this).during.get(run) ?? [];
  assert.ok(loads.length > 0, `no load process was running while run ${run} went on`);
  for (const l of loads) {
    assert.ok((l.ticks ?? 0) >= BUSY_TICKS, `load process ${l.pid} used ${l.ticks ?? 0} clock ticks of processor time while run ${run} went on, not ${BUSY_TICKS} or more`);
  }
});

Then("no load process was running while any run went on", function () {
  const { during } = ctx(this);
  assert.ok(during.size > 0, `no run went on:\n${out(this)}`);
  for (const [i, loads] of during) assert.equal(loads.length, 0, `while run ${i} went on, load processes were running: ${pids(loads)}`);
});

Then("none of the load processes the script started was still running once it had exited", function () {
  const c = ctx(this);
  assert.ok(counted(c).length > 0, "the script started no load process");
  assert.ok(c.outlived, "the script hasn't exited");
  assert.equal(c.outlived.length, 0, `load processes were still running once the script had exited: ${pids(c.outlived)}`);
});

Then("the script reports that {int} of {int} runs passed under a load of {int}", function (passed: number, n: number, load: number) {
  const m = [...out(this).matchAll(/\b(\d+) of (\d+) runs passed under a load of (\d+)\b/gi)].at(-1);
  assert.ok(m, `the script reports no count of runs passed under a load:\n${out(this)}`);
  assert.deepEqual(m.slice(1).map(Number), [passed, n, load], `the script reports ${m[0]}`);
});

Then("the script says the load must be a whole number above zero", function () {
  assert.match(out(this), /load must be a whole number above zero/i);
});

/** The script's report with each run's time as "<time>" and, with `output`, a failed run's own output as "<output>". */
function report(world: object, output: boolean): string {
  const timed = out(world).replace(/\(\d+(?:\.\d+)?s\)/g, "(<time>)").trimEnd();
  return output ? timed.replace(/(Its output:\n)[\s\S]*?(\n\(end of run \d+'s output\))/g, "$1<output>$2") : timed;
}

Then(`the script's report, with each run's time shown as "<time>", reads:`, function (text: string) {
  assert.equal(report(this, false), text);
});

Then(`the script's report, with each run's time shown as "<time>" and run 1's own output as "<output>", reads:`, function (text: string) {
  assert.equal(report(this, true), text);
});

// ---- spec §6 ----

/** The sentences of the part #826's step read. */
function sentences(world: object): string[] {
  const t = (world as { pbi826spec?: string | null }).pbi826spec;
  assert.ok(t, `spec §6 has no "Proving a scenario steady" part`);
  return t.split(/(?<=[.!?])\s+(?=[A-Z-])/);
}

/** Asserts that one sentence of the part matches every one of `all`. */
function says(world: object, what: string, all: RegExp[]): void {
  const s = sentences(world);
  assert.ok(s.some((x) => all.every((re) => re.test(x))), `the "Proving a scenario steady" part of spec §6 doesn't say ${what}:\n${s.join("\n")}`);
}

Then("it says `--load <k>` keeps k load processes running while each run goes on", function () {
  says(this, "what --load <k> does", [/--load <k>/, /\bk load processes\b/, /\b(while|during|beside|throughout)\b/i, /\b(each|every) run\b/i]);
});

Then("it says none of those load processes is still running once the script has exited", function () {
  says(this, "the load processes are gone once the script has exited", [
    /\bload process(es)?\b|\bnone of them\b/i,
    /\b(none|no load process|gone|ends?|stops?|kills?)\b/i,
    /\b(exits?|exited|ended)\b/i,
  ]);
});

Then("it says a load that isn't a whole number above zero is refused and runs nothing", function () {
  says(this, "a load that isn't a whole number above zero is refused", [/\bload\b/i, /whole number above zero/i, /\b(refuse[sd]?|fails?)\b/i, /\b(runs? nothing|nothing runs|runs? no scenario|no scenario runs)\b/i]);
});

Then("it says a fix for a flaky scenario shows 20 passing runs in a row at a load of {int}", function (load: number) {
  says(this, `a fix for a flaky scenario shows 20 passing runs at a load of ${load}`, [/fix for a flaky scenario/i, /\b20 passing runs\b/i, new RegExp(`\\bload of ${load}\\b|--load ${load}\\b`)]);
});
