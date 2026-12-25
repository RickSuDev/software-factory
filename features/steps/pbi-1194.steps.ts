// Step definitions for features/pbi-1194-tests-4-flake-on-d80b51f.feature.
//
// "The flaky scenario" is PBI 305's "A trusted comment in a still-open thread after the question re-queues the item at
// address". "The suite runs the flaky scenario once" runs it alone with cucumber-js, in one worker, in this repo,
// through the shared nested-run helper (#681, src/bdd/nested-run.ts), which takes one of the suite's nested-run slots,
// and reads the run's Cucumber Messages report and output. The Givens set what the run gets, as environment variables
// that pbi-1194-leftover-job.steps.ts reads inside it: a leftover job, an error the scheduler logs itself, a poller that
// skips open threads. That file's comment says what each does and what the run prints for these steps to read.
//
// "The owner runs `npm run bdd:repeat ...`" is PBI 376's step, which hands the script the environment this file's
// Given puts in PBI 376's context. "The scenario passes" is PBI 396's step, and "the run exits 0, with no scenario
// failed, ambiguous, undefined or pending" #1072's, which reads the run PBI 990's context keeps; this file hands each
// its own run.
//
// A step's time limit is the one its step definition sets, or the suite's default where it sets none, as the run of
// the flaky scenario reports them. A step "waits" when its definition's code is async: the Givens that only set a
// field of a fake end at once and wait on nothing.
//
// "@ac-4"'s run of PBI 305's feature goes through the helper too, with `--tags "not @local"` and as many workers as
// BDD_WORKERS says, as `npm run bdd` takes them. "The run used 4 workers" counts the workers its report names. The
// @local whole-suite run is the same over every feature file.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { nestedRun, type NestedRun } from "../../src/bdd/nested-run.ts";
import { notes } from "../../src/bdd/repeat.ts";
import { SETTING, workerCount } from "../../src/bdd/run.ts";
import { ctx as p376 } from "./pbi-376.steps.ts";
import { ctx as pbi990 } from "./pbi-990.steps.ts";
import type { Run } from "./pbi-390.steps.ts";
import {
  LEFTOVER_ENV, LEFTOVER_LINE, LEFTOVER_NOTE, POLLER_ENV, SCHEDULER_ERROR_ENV, STEP_LIMITS_ENV, STEP_LIMITS_NOTE,
} from "./pbi-1194-leftover-job.steps.ts";

const repo = process.cwd();
const FLAKY = "A trusted comment in a still-open thread after the question re-queues the item at address";
const FEATURE = "features/pbi-305-no-review-text-requeue.feature";
const NESTED_LIMIT_MS = 15 * 60_000;
const nested = { timeout: NESTED_LIMIT_MS + 5 * 60_000 };
const WHOLE_LIMIT_MS = 4 * 60 * 60_000;
const whole = { timeout: WHOLE_LIMIT_MS + 5 * 60_000 };
const FIVE_MINUTES_MS = 5 * 60_000;

type Verdict = { name: string; status: string; step?: string; message?: string };
type Limit = { text: string; limitMs: number | null; waits: boolean | null; definitions: string[] };
type Ctx = {
  env: Record<string, string>;
  run?: NestedRun;
  verdict?: Verdict;
  limits?: Limit[];
  workflow?: Workflow;
};
type Step = { if?: string; run?: string; name?: string };
type Workflow = { steps: Step[]; machines: number };

function ctx(world: object): Ctx {
  const w = world as { pbi1194?: Ctx };
  w.pbi1194 ??= { env: {} };
  return w.pbi1194;
}

const tail = (s: string) => s.slice(-6_000);

// ---- reading a run's report ----

type Envelope = {
  pickle?: { id: string; name: string; steps: { id: string; text: string }[] };
  testCase?: { id: string; pickleId: string; testSteps: { id: string; pickleStepId?: string; hookId?: string }[] };
  testCaseStarted?: { id: string; testCaseId: string; workerId?: string };
  testStepFinished?: { testCaseStartedId: string; testStepId: string; testStepResult: { status: string; message?: string; exception?: { message?: string } } };
};

function envelopes(report: string): Envelope[] {
  return report.split("\n").filter((l) => l.trim()).flatMap((l) => {
    try {
      return [JSON.parse(l) as Envelope];
    } catch {
      return [];
    }
  });
}

/** Each test case the report ran, with its worst status, and the step or hook that failed and its message. */
function verdicts(report: string): Verdict[] {
  const es = envelopes(report);
  const pickles = new Map(es.flatMap((e) => (e.pickle ? [[e.pickle.id, e.pickle]] : [])));
  const cases = new Map(es.flatMap((e) => (e.testCase ? [[e.testCase.id, e.testCase]] : [])));
  const started = new Map(es.flatMap((e) => (e.testCaseStarted ? [[e.testCaseStarted.id, e.testCaseStarted.testCaseId]] : [])));
  const out = new Map<string, Verdict>();
  const rank = (s: string) => ["PASSED", "SKIPPED", "PENDING", "UNDEFINED", "AMBIGUOUS", "FAILED"].indexOf(s);
  for (const [id, caseId] of started) {
    const tc = cases.get(caseId)!;
    out.set(id, { name: pickles.get(tc.pickleId)?.name ?? "?", status: "PASSED" });
  }
  for (const e of es) {
    const f = e.testStepFinished;
    if (!f) continue;
    const v = out.get(f.testCaseStartedId);
    if (!v) continue;
    const status = f.testStepResult.status;
    if (rank(status) <= rank(v.status)) continue;
    const tc = cases.get(started.get(f.testCaseStartedId)!)!;
    const ts = tc.testSteps.find((s) => s.id === f.testStepId);
    const pickle = pickles.get(tc.pickleId);
    v.status = status;
    v.step = ts?.pickleStepId ? pickle?.steps.find((s) => s.id === ts.pickleStepId)?.text : `a hook (${ts?.hookId ?? "?"})`;
    v.message = f.testStepResult.message ?? f.testStepResult.exception?.message;
  }
  return [...out.values()];
}

const describe = (v: Verdict) => `"${v.name}" ${v.status}${v.step ? ` at "${v.step}"` : ""}${v.message ? `: ${v.message}` : ""}`;

function theRun(world: object): NestedRun {
  const r = ctx(world).run;
  assert.ok(r, "the suite didn't run");
  return r;
}

function theVerdict(world: object): Verdict {
  const c = ctx(world);
  if (c.verdict) return c.verdict;
  const r = theRun(world);
  const vs = verdicts(r.report).filter((v) => v.name === FLAKY);
  assert.equal(vs.length, 1, `the run reported the flaky scenario ${vs.length} times${r.stopped ? ", killed at its time limit" : ""}:\n${tail(r.out)}`);
  c.verdict = vs[0]!;
  return c.verdict;
}

async function runFlaky(world: object, extra: Record<string, string> = {}): Promise<NestedRun> {
  const c = ctx(world);
  const r = await nestedRun({
    cwd: repo,
    paths: [FEATURE],
    args: ["--name", `^${FLAKY.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`],
    env: { ...process.env, ...c.env, ...extra },
    timeoutMs: NESTED_LIMIT_MS,
  });
  console.log(`[pbi-1194] the flaky scenario's run ${r.stopped ? "was killed at its time limit" : `exited ${r.status}`}`);
  c.run = r;
  c.verdict = undefined;
  // PBI 396's "the scenario passes" asks the world how to judge this scenario's run.
  (world as { theScenarioPasses?: () => void }).theScenarioPasses = () => {
    const v = theVerdict(world);
    assert.equal(v.status, "PASSED", `${describe(v)}\n${tail(theRun(world).out)}`);
  };
  return r;
}

// ---- Givens ----

Given("a leftover job is running in the test process", function () {
  ctx(this).env[LEFTOVER_ENV] = "1";
});

Given("each run's test process has a leftover job running", function () {
  const c = p376(this);
  c.env = { ...c.env, [LEFTOVER_ENV]: "1" };
});

Given("each worker's test process has a leftover job running", function () {
  ctx(this).env[LEFTOVER_ENV] = "1";
});

Given("the scheduler logs an error of its own, {string}, while it runs", function (error: string) {
  ctx(this).env[SCHEDULER_ERROR_ENV] = error;
});

Given("a poller that leaves an item's question open after a trusted comment in a still-open thread", function () {
  ctx(this).env[POLLER_ENV] = "1";
});

Given("`BDD_WORKERS` is set to {int}, as CI sets it", function (n: number) {
  const ci = readFileSync(join(repo, ".github", "workflows", "ci.yml"), "utf8");
  const set = /\bBDD_WORKERS:\s*["']?(\d+)/.exec(ci);
  // CI sets no count of its own: `npm run bdd` then takes its default, which is what CI runs at.
  const count = set ? Number(set[1]) : (workerCount({}) as { workers: number }).workers;
  assert.equal(count, n, `CI runs the suite in ${count} workers, not ${n}`);
  ctx(this).env[SETTING] = String(n);
});

// ---- Whens ----

When("the suite runs the flaky scenario once", nested, async function () {
  await runFlaky(this);
});

When("the suite runs the flaky scenario once against that poller", nested, async function () {
  assert.equal(ctx(this).env[POLLER_ENV], "1", "no poller that skips open threads was set up");
  await runFlaky(this);
});

When("the owner reads the time limit of each step in the flaky scenario", nested, async function () {
  const r = await runFlaky(this, { [STEP_LIMITS_ENV]: "1" });
  const line = notes(r.out).find((n) => n.startsWith(STEP_LIMITS_NOTE));
  assert.ok(line, `the run reported no step limits:\n${tail(r.out)}`);
  ctx(this).limits = JSON.parse(line.slice(STEP_LIMITS_NOTE.length)) as Limit[];
});

When("the owner reads CI's workflow", function () {
  const doc = parse(readFileSync(join(repo, ".github", "workflows", "ci.yml"), "utf8")) as { jobs: Record<string, { steps?: Step[] }> };
  const job = doc.jobs.tests;
  assert.ok(job?.steps, "CI's workflow has no tests job with steps");
  // CI_MACHINES sets 1 to 8 machines, so check all 8 the workflow allows.
  ctx(this).workflow = { steps: job.steps, machines: 8 };
});

async function suiteRun(world: object, paths: string[], limit: number): Promise<void> {
  const c = ctx(world);
  const env: NodeJS.ProcessEnv = { ...process.env, ...c.env };
  const w = workerCount(env);
  assert.ok("workers" in w, "error" in w ? w.error : "");
  const r = await nestedRun({ cwd: repo, paths, args: ["--tags", "not @local", "--parallel", String(w.workers)], env, timeoutMs: limit });
  console.log(`[pbi-1194] the suite's run ${r.stopped ? "was killed at its time limit" : `exited ${r.status}`}`);
  c.run = r;
  // #1072's "the run exits 0, with no scenario failed, ambiguous, undefined or pending" reads PBI 990's context.
  pbi990(world).suite = { status: r.status, stopped: r.stopped, out: r.out, report: r.report, records: [] } as unknown as Run;
}

When("the suite runs features\\/pbi-305-no-review-text-requeue.feature with `npm run bdd -- --tags \"not @local\"`", whole, async function () {
  await suiteRun(this, [FEATURE], NESTED_LIMIT_MS);
});

When("the owner runs `npm run bdd -- --tags \"not @local\"`", whole, async function () {
  await suiteRun(this, [], WHOLE_LIMIT_MS);
});

// ---- Thens: the flaky scenario's run ----

Then("at least one of the leftover job's errors was logged while the scenario's scheduler ran", function () {
  const r = theRun(this);
  const counts = notes(r.out).filter((n) => n.startsWith(LEFTOVER_NOTE)).map((n) => Number(n.slice(LEFTOVER_NOTE.length)));
  assert.ok(counts.length > 0, `the run reports no scheduler run with a leftover job:\n${tail(r.out)}`);
  assert.ok(counts.every((n) => n >= 1), `the leftover job logged ${JSON.stringify(counts)} errors while the scheduler ran`);
});

Then("the scenario fails at {string}", function (step: string) {
  const v = theVerdict(this);
  assert.equal(v.status, "FAILED", describe(v));
  assert.equal(v.step, step, describe(v));
});

Then("its failure names the error {string}", function (error: string) {
  const v = theVerdict(this);
  assert.ok(v.message?.includes(error), `the failure doesn't name "${error}": ${describe(v)}`);
});

Then("its failure doesn't name the leftover job's error", function () {
  const v = theVerdict(this);
  assert.ok(!v.message?.includes(LEFTOVER_LINE), `the failure names the leftover job's error: ${describe(v)}`);
});

// ---- Thens: the script ----

function script(world: object): NonNullable<ReturnType<typeof p376>["result"]> {
  const r = p376(world).result;
  assert.ok(r, "the script never ran");
  return r;
}

Then("the script exits 0", function () {
  const r = script(this);
  assert.equal(r.code, 0, `the script exited with code ${r.code}, signal ${r.signal}:\n${tail(r.out)}`);
});

Then("it reports that all {int} runs passed", function (n: number) {
  const r = script(this);
  const m = [...r.out.matchAll(/\b(\d+) of (\d+) runs passed\b/gi)].at(-1);
  assert.ok(m, `the script reports no count of runs passed:\n${tail(r.out)}`);
  assert.deepEqual([Number(m[1]), Number(m[2])], [n, n], `the script reports ${m[0]}`);
});

// ---- Thens: time limits ----

Then("each step has {int} minutes to finish", function (minutes: number) {
  const limits = ctx(this).limits;
  assert.ok(limits?.length, "no step's time limit was read");
  assert.equal(minutes * 60_000, FIVE_MINUTES_MS, `the steps had 5 minutes on d80b51f, not ${minutes}`);
  const undefinedSteps = limits.filter((l) => l.definitions.length !== 1);
  assert.deepEqual(undefinedSteps.map((l) => `"${l.text}": ${l.definitions.length} definitions`), [], "a step doesn't match exactly one definition");
  const waiting = limits.filter((l) => l.waits);
  assert.ok(waiting.length > 0, "no step of the flaky scenario waits on anything");
  const wrong = waiting.filter((l) => l.limitMs !== minutes * 60_000);
  assert.deepEqual(wrong.map((l) => `"${l.text}" has ${l.limitMs} ms (${l.definitions[0]})`), [], `steps that wait don't each have ${minutes} minutes`);
});

// ---- Thens: CI's workflow ----

/** Whether a step's `if` lets it run on machine `shard`. */
function runsOn(step: Step, shard: number): boolean {
  // Every machine the condition names, so `matrix.shard == 1 || matrix.shard == 4` counts as both.
  const named = [...(step.if ?? "").matchAll(/matrix\.shard\s*==\s*(\d+)/g)].map((m) => Number(m[1]));
  return named.length === 0 || named.includes(shard);
}
const unitTests = (s: Step) => /\bnpm (?:test|run test)\b/.test(s.run ?? "");
const scenarios = (s: Step) => /\bnpm run bdd\b/.test(s.run ?? "");

function workflow(world: object): Workflow {
  const w = ctx(world).workflow;
  assert.ok(w, "CI's workflow wasn't read");
  return w;
}

Then("only the first test machine runs `npm test`", function () {
  const w = workflow(this);
  const steps = w.steps.filter(unitTests);
  assert.ok(steps.length > 0, "no step of CI's tests job runs `npm test`");
  const machines = Array.from({ length: w.machines }, (_, i) => i + 1).filter((n) => steps.some((s) => runsOn(s, n)));
  assert.deepEqual(machines, [1], `\`npm test\` runs on machines ${JSON.stringify(machines)}`);
});

Then("the fourth test machine runs only scenarios", function () {
  const w = workflow(this);
  const tests = w.steps.filter((s) => (unitTests(s) || scenarios(s)) && runsOn(s, 4));
  assert.ok(tests.some(scenarios), "the fourth machine runs no scenarios");
  assert.deepEqual(tests.filter((s) => !scenarios(s)).map((s) => s.run), [], "the fourth machine runs tests that aren't scenarios");
});

// ---- Thens: the suite's run ----

Then("the run used {int} workers", function (n: number) {
  const r = theRun(this);
  const workers = new Set(envelopes(r.report).flatMap((e) => (e.testCaseStarted?.workerId !== undefined ? [e.testCaseStarted.workerId] : [])));
  assert.equal(workers.size, n, `the run's report names ${workers.size} workers: ${JSON.stringify([...workers])}`);
});
