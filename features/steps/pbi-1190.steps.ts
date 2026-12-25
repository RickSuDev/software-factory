// Step definitions for features/pbi-1190-default-step-limit-60-seconds.feature.
//
// @ac-1 reads cucumber's default step limit in this run's own process, where the suite's support files are loaded: the
// limit the support code library builder hands every step that sets none of its own.
//
// The other scenarios read one separate cucumber run, started once, over a stand-in feature written to a temp
// directory. The run loads the suite's own support files and the stand-in steps in features/fixtures/pbi-1190/, and
// none of the suite's step files, so its default limit is the one the support files set. Its timers are sped up 10
// times by features/fixtures/pbi-1190/speed-up-timers.ts, loaded with --import before cucumber-js, so its 60 seconds
// pass in 6 real ones. Each stand-in step's result and message come from the run's messages report.
//
// cucumber-js runs its workers as threads of one process, each with its own module state, so the workers share the
// run through a temp directory of the process's own (src/bdd/process-identity.ts), as pbi-997.steps.ts's runs do: the
// worker whose mkdir succeeds runs it and writes the result there, and the others read it once it's written. The run
// loads the support files alone, a light load, so it doesn't take one of the suite's nested-run slots.
import { Given, supportCodeLibraryBuilder, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { processIdentity } from "../../src/bdd/process-identity.ts";
import { cleanEnv, run } from "./pbi-390.steps.ts";
import { onTheStepPasses } from "./the-step-outcome.steps.ts";

const repo = process.cwd();
const FIXTURES = join(repo, "features", "fixtures", "pbi-1190");
const RUN_LIMIT_MS = 5 * 60_000;
const separateRun = { timeout: RUN_LIMIT_MS + 60_000 };

const SCENARIOS = {
  slow: "A step with no limit of its own that takes 8 seconds",
  ownLimit: "A step with its own limit of 2 seconds that never ends",
  never: "A step with no limit of its own that never ends",
  atOnce: "A step that passes at once",
} as const;
type Key = keyof typeof SCENARIOS;

const STAND_IN_FEATURE = `Feature: #1190's stand-in scenarios

  Scenario: ${SCENARIOS.slow}
    When the stand-in step with no limit of its own takes 8 seconds

  Scenario: ${SCENARIOS.ownLimit}
    When the stand-in step with its own limit of 2 seconds never ends

  Scenario: ${SCENARIOS.never}
    When the stand-in step with no limit of its own never ends

  Scenario: ${SCENARIOS.atOnce}
    Then the stand-in step passes at once
`;

type StepResult = { status: string; message?: string };
// `steps` holds the scenario's own steps; `status` counts its hooks too, the suite's support files' among them.
type Verdict = { name: string; status: string; steps: StepResult[] };
type SeparateRun = { status: number | null; stopped: boolean; out: string; verdicts: Verdict[] };
type Ctx = { supportLoaded?: boolean; defaultMs?: number; run?: SeparateRun; read?: Key[] };

function ctx(world: object): Ctx {
  const w = world as { pbi1190?: Ctx };
  w.pbi1190 ??= {};
  return w.pbi1190;
}

/** Each scenario's verdict and its steps' results, from a cucumber messages report. */
function readVerdicts(report: string): Verdict[] {
  const pickles = new Map<string, string>();
  const cases = new Map<string, string>();
  const started = new Map<string, string>();
  const results = new Map<string, (StepResult & { own: boolean })[]>();
  const own = new Set<string>();
  for (const line of report.split("\n")) {
    if (!line.trim()) continue;
    let m: Record<string, any>;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    if (m.pickle) pickles.set(m.pickle.id, m.pickle.name);
    else if (m.testCase) {
      cases.set(m.testCase.id, m.testCase.pickleId);
      for (const t of m.testCase.testSteps ?? []) if (t.pickleStepId) own.add(t.id);
    }
    else if (m.testCaseStarted) started.set(m.testCaseStarted.id, m.testCaseStarted.testCaseId);
    else if (m.testStepFinished) {
      const id = m.testStepFinished.testCaseStartedId;
      const r = m.testStepFinished.testStepResult;
      results.set(id, [...(results.get(id) ?? []), { status: r.status, message: r.message, own: own.has(m.testStepFinished.testStepId) }]);
    }
  }
  return [...started].map(([id, tc]) => {
    const all = results.get(id) ?? [];
    const bad = all.find((r) => r.status !== "PASSED");
    const steps = all.filter((r) => r.own).map(({ status, message }) => ({ status, message }));
    return { name: pickles.get(cases.get(tc) ?? "") ?? "?", status: all.length === 0 ? "NO RESULT" : bad ? bad.status : "PASSED", steps };
  });
}

async function runStandIns(): Promise<SeparateRun> {
  const dir = mkdtempSync(join(tmpdir(), "pbi1190-run-"));
  try {
    const feature = join(dir, "stand-in.feature");
    const report = join(dir, "report.ndjson");
    writeFileSync(feature, STAND_IN_FEATURE);
    const bin = join(repo, "node_modules", "@cucumber", "cucumber", "bin", "cucumber.js");
    const args = [
      "--import", pathToFileURL(join(FIXTURES, "speed-up-timers.ts")).href,
      bin,
      "--import", "features/support/**/*.ts",
      "--import", join(FIXTURES, "stand-in.steps.ts"),
      "--format", `message:${report}`,
      "--format", "progress",
      "--force-exit",
      feature,
    ];
    const out = await run(process.execPath, args, repo, cleanEnv(null), RUN_LIMIT_MS);
    const verdicts = readVerdicts(existsSync(report) ? readFileSync(report, "utf8") : "");
    console.log(`[pbi-1190] the separate run: ${out.stopped ? "killed at its time limit" : `exit ${out.status}`}`);
    for (const v of verdicts) {
      const msg = v.steps.find((s) => s.message)?.message?.split("\n")[0];
      console.log(`[pbi-1190]   ${v.status}: ${v.name}${msg ? ` (${msg})` : ""}`);
    }
    return { status: out.status, stopped: Boolean(out.stopped), out: out.out.split("\n").slice(-40).join("\n"), verdicts };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const SHARED = join(tmpdir(), `pbi1190-run-${processIdentity()}`);
let mineOnce: Promise<SeparateRun> | undefined;

async function sharedRun(): Promise<SeparateRun> {
  const result = join(SHARED, "result.json");
  let mine = true;
  try {
    mkdirSync(SHARED);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    mine = false;
  }
  if (mine) {
    let written: { ok: SeparateRun } | { error: string };
    try {
      written = { ok: await runStandIns() };
    } catch (e) {
      written = { error: e instanceof Error ? (e.stack ?? e.message) : String(e) };
    }
    writeFileSync(`${result}.tmp`, JSON.stringify(written));
    renameSync(`${result}.tmp`, result);
  }
  while (!existsSync(result)) await new Promise((r) => setTimeout(r, 500));
  const read = JSON.parse(readFileSync(result, "utf8")) as { ok: SeparateRun } | { error: string };
  if ("error" in read) throw new Error(`the separate run of the stand-in scenarios failed: ${read.error}`);
  return read.ok;
}

function separate(world: object): SeparateRun {
  const r = ctx(world).run;
  assert.ok(r, "the separate run of the stand-in scenarios hasn't run");
  return r;
}

function verdict(world: object, key: Key): Verdict {
  const r = separate(world);
  assert.ok(ctx(world).read?.includes(key), `the result of "${SCENARIOS[key]}" wasn't read`);
  const v = r.verdicts.find((x) => x.name === SCENARIOS[key]);
  assert.ok(v, `the separate run has no result for "${SCENARIOS[key]}":\n${r.out}`);
  return v;
}

/** The stand-in step's own result: each stand-in scenario has the one step. */
function step(world: object, key: Key): StepResult {
  const v = verdict(world, key);
  assert.equal(v.steps.length, 1, `"${SCENARIOS[key]}" ran ${v.steps.length} steps, not its one`);
  return v.steps[0]!;
}

const TIMED_OUT = /timed out/i;
const describe = (s: StepResult) => `${s.status}${s.message ? `: ${s.message.split("\n")[0]}` : ""}`;

function assertTimedOutAfter(s: StepResult, seconds: number): void {
  assert.equal(s.status, "FAILED", `the step didn't fail: ${describe(s)}`);
  assert.match(s.message ?? "", TIMED_OUT, `the step's failure doesn't say it timed out: ${describe(s)}`);
  const limit = /within (\d+) milliseconds/.exec(s.message ?? "");
  assert.ok(limit, `the step's failure doesn't name its limit: ${describe(s)}`);
  assert.equal(Number(limit[1]), seconds * 1000, `the step timed out after ${Number(limit[1]) / 1000} seconds, not ${seconds}: ${describe(s)}`);
}

// ---- @ac-1 ----

Given("the suite's support files are loaded", function () {
  // features/support/real-timers.ts marks the process once it's loaded, and the suite loads it with the rest.
  assert.equal((globalThis as { __pbi396Timers?: boolean }).__pbi396Timers, true, "the suite's support files aren't loaded");
  ctx(this).supportLoaded = true;
});

When("cucumber's default step limit is read", function () {
  assert.ok(ctx(this).supportLoaded, "the suite's support files weren't loaded");
  const ms = (supportCodeLibraryBuilder as unknown as { defaultTimeout?: number }).defaultTimeout;
  assert.equal(typeof ms, "number", "cucumber's support code library builder has no default step limit");
  ctx(this).defaultMs = ms;
});

Then("it is {int} seconds", function (seconds: number) {
  const ms = ctx(this).defaultMs;
  assert.ok(ms !== undefined, "cucumber's default step limit wasn't read");
  assert.equal(ms, seconds * 1000, `cucumber's default step limit is ${ms / 1000} seconds, not ${seconds}`);
});

// ---- the separate run ----

Given("the separate run of the four stand-in scenarios has run", separateRun, async function () {
  mineOnce ??= sharedRun();
  const r = await mineOnce;
  assert.ok(!r.stopped, `the separate run was killed at its time limit:\n${r.out}`);
  assert.deepEqual(
    r.verdicts.map((v) => v.name),
    Object.values(SCENARIOS),
    `the separate run didn't run the four stand-in scenarios in order:\n${r.out}`,
  );
  ctx(this).run = r;
});

When("the result of the stand-in step with no limit of its own that takes 8 seconds is read", function () {
  separate(this);
  ctx(this).read = ["slow"];
});

When("the result of the stand-in step with its own limit of 2 seconds that never ends is read", function () {
  separate(this);
  ctx(this).read = ["ownLimit"];
});

When("the results of the stand-in step with no limit of its own that never ends and of the scenario after it are read", function () {
  separate(this);
  ctx(this).read = ["never", "atOnce"];
});

// ---- @ac-2 ----

// `the step passes` is #1155's too, so its one definition is in the-step-outcome.steps.ts. This scenario is the one
// that read a stand-in step's result.
onTheStepPasses((world) => {
  if ((world as { pbi1190?: Ctx }).pbi1190?.read === undefined) return false;
  const s = step(world, "slow");
  assert.equal(s.status, "PASSED", `the stand-in step that takes 8 seconds didn't pass: ${describe(s)}`);
  return true;
});

Then("the run doesn't say that the step timed out", function () {
  const s = step(this, "slow");
  assert.doesNotMatch(s.message ?? "", TIMED_OUT, `the run says the stand-in step that takes 8 seconds timed out: ${describe(s)}`);
});

// ---- @ac-3 ----

Then("the step fails and says that it timed out after {int} seconds", function (seconds: number) {
  assertTimedOutAfter(step(this, "ownLimit"), seconds);
});

// ---- @ac-4 ----

Then("the step that never ends fails and says that it timed out after {int} seconds", function (seconds: number) {
  assertTimedOutAfter(step(this, "never"), seconds);
});

Then("the scenario after it, whose step passes at once, passes", function () {
  const v = verdict(this, "atOnce");
  assert.equal(v.status, "PASSED", `the scenario after the step that never ends didn't pass: ${v.steps.map(describe).join("; ")}`);
});
