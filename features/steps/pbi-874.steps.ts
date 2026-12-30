// Step definitions for features/pbi-874-bdd-repeat-runs-keep-starting-environment.feature.
//
// @ac-1 and @ac-2: bdd:repeat in the harness's own process. The Given calls src/bdd/repeat.ts's main in this cucumber
// worker, with process.env itself, as scripts/bdd-repeat.ts calls it, and doesn't wait for it. Its runs run "the practice
// scenario", "Counts to three", in a practice project in a temp directory, which BDD_REPEAT_CWD names. Each run writes
// run-<i>.json there as it starts: the npm it finds first on its PATH, what `npm --version` printed, its PATH, and every
// PBI874_* variable it has. A run the scenario's When steps act at then writes waiting-<i>, and waits until the test
// writes go-<i>. So "while the first run is under way" and "after the first run ends" both act while run 1 is held, once
// it has recorded what it saw, which is all it will see, and before run 2 is started. The runs to hold are read from the
// scenario's own When steps in the Before hook. Every change the scenario makes to process.env is undone in its After.
// main's console output is taken while it runs, for the Then on how many runs passed.
//
// @ac-3: a cucumber worker of the suite's own. The practice project links features/support to the suite's, so its
// hooks are the very ones `npm run bdd` loads, and runs features/practice.feature in one worker through the shared
// helper, nestedRun. Its first scenario notes PATH, then puts one or two fake npms first on PATH and saves nothing of the
// old PATH, then passes or fails as the scenario says. Its second scenario notes the PATH it finds and the npm first on
// it. Both write to records.ndjson in the practice project.
//
// @ac-4: `npm run bdd` with 2 workers in a scratch copy of the repo, so its report never lands on the suite's own. The
// copy's features directory links every entry of the repo's, and holds one feature more, whose name sorts first: one
// scenario per worker that puts a fake npm first on PATH, saves nothing of the old PATH, and waits until every worker's
// such scenario has done so, so each worker runs one first. Then #376's two scenarios run in those workers. The run's
// verdicts go to #997's scenario state, whose Then "the scenario {string} passes" reads them.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { accessSync, chmodSync, constants, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { format } from "node:util";
import { exactName, main as repeatMain } from "../../src/bdd/repeat.ts";
import { nestedRun, type NestedRun } from "../../src/bdd/nested-run.ts";
import { waitFor } from "../../src/testing/wait.ts";
import { inAllNestedSlots } from "../support/nested-runs.ts";
import { ctx as p997, readVerdicts } from "./pbi-997.steps.ts";

const repo = process.cwd();
/** Long enough for the practice runs, and for a wait on one of them. */
const PRACTICE_MS = 10 * 60_000;
/** Long enough for #376's takeover scenario, 3 runs of #157's takeover, beside its "Counts to three" scenario. */
const SUITE_MS = 40 * 60_000;
const practiceStep = { timeout: PRACTICE_MS + 60_000 };
const suiteStep = { timeout: SUITE_MS + 60_000 };
/** What a fake npm prints: that it passed. It runs nothing. */
const FAKE_SAYS = "npm passed";
const FAKE_NPM = `#!/bin/sh\necho "${FAKE_SAYS}"\nexit 0\n`;
const TAKEOVER = "The takeover scenario passes on each of 3 runs back to back";
const P376_FEATURE = "features/pbi-376-standby-takeover-passes-every-time.feature";
const ORDINALS = ["first", "second", "third"];
const ordinal = (word: string) => {
  const i = ORDINALS.indexOf(word);
  assert.ok(i >= 0, `"${word}" isn't a run this file knows`);
  return i + 1;
};

type RunRecord = { run: number; npm: string | null; npmSays: string; PATH: string | null; vars: Record<string, string> };
type WorkerRecord = { at: "before"; PATH: string | null } | { at: "fake"; dir: string } | { at: "next"; PATH: string | null; npm: string | null };

type Ctx = {
  saved?: NodeJS.ProcessEnv;
  steps: string[];
  dirs: string[];
  // @ac-1, @ac-2
  practice?: string;
  startEnv?: NodeJS.ProcessEnv;
  realNpm?: string | null;
  fakeDir?: string;
  repeat?: Promise<{ code: number | null; out: string }>;
  settled?: boolean;
  // @ac-3
  worker?: { dir: string; run?: NestedRun };
  // @ac-4
  suite?: { workers: number; fakeFirst: boolean; names: string[]; run?: NestedRun };
};

function ctx(world: object): Ctx {
  const w = world as { pbi874?: Ctx };
  w.pbi874 ??= { steps: [], dirs: [] };
  return w.pbi874;
}

/** The npm first on `path`, or null when none is. */
function whichNpm(path: string | undefined | null): string | null {
  for (const d of (path ?? "").split(delimiter)) {
    if (!d) continue;
    const f = join(d, "npm");
    try {
      accessSync(f, constants.X_OK);
      return f;
    } catch {
      // not here
    }
  }
  return null;
}

/** A directory holding a fake npm, under `parent`. */
function fakeNpmDir(parent: string, name: string): string {
  const dir = join(parent, `fake-npm-${name}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "npm"), FAKE_NPM);
  chmodSync(join(dir, "npm"), 0o755);
  return dir;
}

/** The environment of a nested run: this process's, without other items' settings or this worker's cucumber ones. */
function nestedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of Object.keys(env)) if (/^(CUCUMBER_|PBI\d+_|BDD_REPEAT_CWD$|BDD_WORKERS$)/.test(k)) delete env[k];
  return env;
}

const tail = (out: string) => out.split("\n").slice(-60).join("\n");

// ---- Hooks ----

Before({ tags: "@pbi-874" }, function ({ pickle }) {
  const c = ctx(this);
  c.saved = { ...process.env };
  c.steps = pickle.steps.map((s) => s.text);
  delete process.env.PBI874_LATE_VARIABLE;
  delete process.env.PBI874_SETTING;
});

After({ tags: "@pbi-874", timeout: PRACTICE_MS + 60_000 }, async function () {
  const c = ctx(this);
  if (c.practice) for (let i = 1; i <= ORDINALS.length; i++) writeFileSync(join(c.practice, `go-${i}`), "");
  await c.repeat;
  if (c.saved) {
    for (const k of Object.keys(process.env)) if (!(k in c.saved)) delete process.env[k];
    Object.assign(process.env, c.saved);
  }
  for (const d of c.dirs) rmSync(d, { recursive: true, force: true });
});

// ---- @ac-1, @ac-2: the practice scenario under bdd:repeat in this process ----

const PRACTICE_RUN_STEPS = `import { Given } from "@cucumber/cucumber";
import { execFileSync } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";

const dir = process.env.PBI874_PRACTICE_DIR;

function whichNpm(path) {
  for (const d of (path ?? "").split(delimiter)) {
    if (!d) continue;
    try {
      accessSync(join(d, "npm"), constants.X_OK);
      return join(d, "npm");
    } catch {}
  }
  return null;
}

Given("the practice scenario {string} counts", { timeout: ${PRACTICE_MS} }, async function (name) {
  if (!dir) throw new Error("PBI874_PRACTICE_DIR isn't set in the run");
  const i = readdirSync(dir).filter((f) => /^run-\\d+\\.json$/.test(f)).length + 1;
  let npmSays;
  try {
    npmSays = execFileSync("npm", ["--version"], { encoding: "utf8" }).trim();
  } catch (e) {
    npmSays = "npm couldn't run: " + e.message;
  }
  const vars = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("PBI874_")));
  writeFileSync(join(dir, "run-" + i + ".json"), JSON.stringify({ run: i, npm: whichNpm(process.env.PATH), npmSays, PATH: process.env.PATH ?? null, vars }));
  const held = JSON.parse(readFileSync(join(dir, "held.json"), "utf8"));
  if (!held.includes(i)) return;
  writeFileSync(join(dir, "waiting-" + i), "");
  // Held until the test lets it go, for as long as ${PRACTICE_MS / 60_000} minutes.
  for (let polls = 0; polls < ${PRACTICE_MS / 100} && !existsSync(join(dir, "go-" + i)); polls++) await new Promise((r) => setTimeout(r, 100));
});
`;

/** The runs the scenario's When steps act at: while a run is under way, or after it ends and before the next starts. */
function heldRuns(steps: string[]): number[] {
  const held = new Set<number>();
  for (const s of steps) {
    const m = /(?:while the (\w+) run is under way|after the (\w+) run ends)/.exec(s);
    if (m) held.add(ordinal(m[1] ?? m[2]!));
  }
  return [...held].sort();
}

function writePracticeProject(c: Ctx): string {
  const dir = mkdtempSync(join(tmpdir(), "pbi874-practice-"));
  c.dirs.push(dir);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "pbi874-practice", private: true, type: "module" }));
  symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"), "dir");
  mkdirSync(join(dir, "features", "steps"), { recursive: true });
  writeFileSync(join(dir, "features", "practice.feature"), `Feature: Practice scenario for #874\n\n  Scenario: Counts to three\n    Given the practice scenario "Counts to three" counts\n`);
  writeFileSync(join(dir, "features", "steps", "practice.steps.ts"), PRACTICE_RUN_STEPS);
  writeFileSync(join(dir, "held.json"), JSON.stringify(heldRuns(c.steps)));
  return dir;
}

Given("PBI874_SETTING is {string} when bdd:repeat begins", function (value: string) {
  assert.ok(!ctx(this).repeat, "bdd:repeat has already begun");
  process.env.PBI874_SETTING = value;
});

Given("bdd:repeat is started in the harness's process to run the practice scenario {int} times", function (times: number) {
  const c = ctx(this);
  assert.ok(!c.repeat, "bdd:repeat has already begun");
  const dir = writePracticeProject(c);
  c.practice = dir;
  process.env.BDD_REPEAT_CWD = dir;
  process.env.PBI874_PRACTICE_DIR = dir;
  c.startEnv = { ...process.env };
  c.realNpm = whichNpm(c.startEnv.PATH);
  const lines: string[] = [];
  const { log, error } = console;
  console.log = (...a: unknown[]) => void lines.push(format(...a));
  console.error = (...a: unknown[]) => void lines.push(format(...a));
  // As scripts/bdd-repeat.ts calls it: with this process's own environment.
  c.repeat = repeatMain(["--times", String(times), "--name", "Counts to three"], repo, process.env)
    .then((code) => ({ code, out: lines.join("\n") }), (e: unknown) => ({ code: null, out: `${lines.join("\n")}\n${String(e)}` }))
    .finally(() => {
      console.log = log;
      console.error = error;
      c.settled = true;
    });
});

Given("the real npm is first on PATH when bdd:repeat begins", function () {
  const c = ctx(this);
  assert.ok(c.startEnv, "bdd:repeat was never started");
  assert.ok(c.realNpm, `no npm is on PATH when bdd:repeat begins: ${c.startEnv.PATH}`);
});

Given(/^(PBI874_\w+) is not set when bdd:repeat begins$/, function (name: string) {
  const c = ctx(this);
  assert.ok(c.startEnv, "bdd:repeat was never started");
  assert.equal(c.startEnv[name], undefined, `${name} is set when bdd:repeat begins`);
});

/** Waits until run `n` is held, does `act` in this process, and lets the run go on. */
async function atRun(world: object, n: number, act: () => void): Promise<void> {
  const c = ctx(world);
  assert.ok(c.practice && c.repeat, "bdd:repeat was never started");
  const waiting = join(c.practice, `waiting-${n}`);
  await waitFor(`run ${n} of the practice scenario is held`, () => existsSync(waiting) || !!c.settled, { limitMs: PRACTICE_MS });
  if (!existsSync(waiting)) assert.fail(`bdd:repeat ended before run ${n} was held:\n${tail((await c.repeat).out)}`);
  act();
  writeFileSync(join(c.practice, `go-${n}`), "");
}

function putFakeFirst(c: Ctx): void {
  c.fakeDir ??= fakeNpmDir(c.practice!, "harness");
  process.env.PATH = `${c.fakeDir}${delimiter}${process.env.PATH ?? ""}`;
}

When("a fake npm is put first on PATH in the harness's process while the first run is under way", practiceStep, async function () {
  await atRun(this, 1, () => putFakeFirst(ctx(this)));
});

When("a fake npm is put first on PATH in the harness's process after the second run ends and before the third starts", practiceStep, async function () {
  await atRun(this, 2, () => putFakeFirst(ctx(this)));
});

When("the fake npm is taken off PATH again while the third run is under way", practiceStep, async function () {
  const c = ctx(this);
  await atRun(this, 3, () => {
    process.env.PATH = (process.env.PATH ?? "").split(delimiter).filter((d) => d !== c.fakeDir).join(delimiter);
  });
});

When(/^(PBI874_\w+) is (?:set|changed) to "(.*)" in the harness's process after the (\w+) run ends$/, practiceStep, async function (name: string, value: string, run: string) {
  await atRun(this, ordinal(run), () => {
    process.env[name] = value;
  });
});

When(/^(PBI874_\w+) is removed from the harness's process after the (\w+) run ends$/, practiceStep, async function (name: string, run: string) {
  await atRun(this, ordinal(run), () => {
    delete process.env[name];
  });
});

/** bdd:repeat's end, once it has ended. */
async function repeated(world: object): Promise<{ code: number | null; out: string }> {
  const c = ctx(world);
  assert.ok(c.repeat, "bdd:repeat was never started");
  return c.repeat;
}

async function runRecord(world: object, n: number): Promise<RunRecord> {
  const c = ctx(world);
  const r = await repeated(world);
  const file = join(c.practice!, `run-${n}.json`);
  assert.ok(existsSync(file), `the practice scenario's run ${n} recorded nothing:\n${tail(r.out)}`);
  return JSON.parse(readFileSync(file, "utf8")) as RunRecord;
}

async function foundRealNpm(world: object, n: number): Promise<void> {
  const c = ctx(world);
  const rec = await runRecord(world, n);
  assert.ok(c.realNpm, "no npm was on PATH when bdd:repeat began");
  assert.equal(rec.npm, c.realNpm, `run ${n} found ${rec.npm} first on PATH, not the real npm, ${c.realNpm}; npm said "${rec.npmSays}"`);
}

async function sawStartingPath(world: object, n: number): Promise<void> {
  const c = ctx(world);
  const rec = await runRecord(world, n);
  assert.equal(rec.PATH, c.startEnv!.PATH, `run ${n} saw PATH as ${rec.PATH}, not as it was when bdd:repeat began, ${c.startEnv!.PATH}`);
}

Then(/^the (\w+) and (\w+) runs each found the real npm first on PATH$/, practiceStep, async function (a: string, b: string) {
  for (const w of [a, b]) await foundRealNpm(this, ordinal(w));
});

Then(/^the (\w+) run found the real npm first on PATH$/, practiceStep, async function (w: string) {
  await foundRealNpm(this, ordinal(w));
});

Then("every run found the real npm first on PATH", practiceStep, async function () {
  for (let i = 1; i <= ORDINALS.length; i++) await foundRealNpm(this, i);
});

Then(/^the (\w+) and (\w+) runs each saw PATH exactly as it was when bdd:repeat began$/, practiceStep, async function (a: string, b: string) {
  for (const w of [a, b]) await sawStartingPath(this, ordinal(w));
});

Then(/^the (\w+) run saw PATH exactly as it was when bdd:repeat began$/, practiceStep, async function (w: string) {
  await sawStartingPath(this, ordinal(w));
});

Then("no run's output says only that npm passed", practiceStep, async function () {
  for (let i = 1; i <= ORDINALS.length; i++) {
    const rec = await runRecord(this, i);
    assert.notEqual(rec.npmSays.trim(), FAKE_SAYS, `run ${i}'s npm said only "${rec.npmSays}": it ran the fake npm`);
  }
});

Then("bdd:repeat reports that {int} of {int} runs passed", practiceStep, async function (passed: number, n: number) {
  const r = await repeated(this);
  const m = [...r.out.matchAll(/\b(\d+) of (\d+) runs passed\b/gi)].at(-1);
  assert.ok(m, `bdd:repeat reports no count of runs passed:\n${tail(r.out)}`);
  assert.deepEqual([Number(m[1]), Number(m[2])], [passed, n], `bdd:repeat reports ${m[0]}:\n${tail(r.out)}`);
});

Then(/^(PBI874_\w+) was not set in the (\w+) run$/, practiceStep, async function (name: string, w: string) {
  const rec = await runRecord(this, ordinal(w));
  assert.equal(rec.vars[name], undefined, `${name} was "${rec.vars[name]}" in the ${w} run`);
});

Then(/^(PBI874_\w+) was "(.*)" in the (\w+) run$/, practiceStep, async function (name: string, value: string, w: string) {
  const rec = await runRecord(this, ordinal(w));
  assert.equal(rec.vars[name], value, `${name} was ${rec.vars[name] === undefined ? "not set" : `"${rec.vars[name]}"`} in the ${w} run, not "${value}"`);
});

// ---- @ac-3: a worker of the suite's own, after a scenario that set a fake npm on PATH ----

const WORKER_STEPS = `import { Given, When, Then } from "@cucumber/cucumber";
import { accessSync, appendFileSync, chmodSync, constants, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";

const dir = process.env.PBI874_WORKER_DIR;
const record = (r) => appendFileSync(join(dir, "records.ndjson"), JSON.stringify(r) + "\\n");

function whichNpm(path) {
  for (const d of (path ?? "").split(delimiter)) {
    if (!d) continue;
    try {
      accessSync(join(d, "npm"), constants.X_OK);
      return join(d, "npm");
    } catch {}
  }
  return null;
}

// Puts a fake npm first on PATH, and saves nothing of the old PATH.
function putFake(name) {
  const fake = join(dir, "fake-npm-" + name);
  mkdirSync(fake, { recursive: true });
  writeFileSync(join(fake, "npm"), ${JSON.stringify(FAKE_NPM)});
  chmodSync(join(fake, "npm"), 0o755);
  process.env.PATH = fake + delimiter + (process.env.PATH ?? "");
  record({ at: "fake", dir: fake });
}

Given("the PBI 874 practice scenario notes the worker's PATH", function () {
  record({ at: "before", PATH: process.env.PATH ?? null });
});

When("the PBI 874 practice scenario puts fake npm {string} first on PATH", function (name) {
  putFake(name);
});

When("the PBI 874 practice scenario puts fake npm {string} first on PATH and fails", function (name) {
  putFake(name);
  throw new Error("the PBI 874 practice scenario fails in the step that set a fake npm on PATH, as planned");
});

Then("the PBI 874 practice scenario fails", function () {
  throw new Error("the PBI 874 practice scenario fails at a later step, as planned");
});

Given("the PBI 874 practice scenario notes the npm it finds", function () {
  record({ at: "next", PATH: process.env.PATH ?? null, npm: whichNpm(process.env.PATH) });
});
`;

type Variant = "passes" | "fails later" | "two" | "fails same";

function workerFeature(v: Variant): string {
  const steps = ["Given the PBI 874 practice scenario notes the worker's PATH"];
  if (v === "fails same") steps.push('When the PBI 874 practice scenario puts fake npm "one" first on PATH and fails');
  else steps.push('When the PBI 874 practice scenario puts fake npm "one" first on PATH');
  if (v === "two") steps.push('And the PBI 874 practice scenario puts fake npm "two" first on PATH');
  if (v === "fails later") steps.push("Then the PBI 874 practice scenario fails");
  return [
    "Feature: #874's practice worker",
    "",
    "  Scenario: The PBI 874 practice scenario sets a fake npm on PATH",
    ...steps.map((s) => `    ${s}`),
    "",
    "  Scenario: The PBI 874 practice scenario comes next in the worker",
    "    Given the PBI 874 practice scenario notes the npm it finds",
    "",
  ].join("\n");
}

Given("a cucumber worker whose PATH has the real npm first", function () {
  const c = ctx(this);
  assert.ok(whichNpm(process.env.PATH), `no npm is on the worker's PATH: ${process.env.PATH}`);
  const dir = mkdtempSync(join(tmpdir(), "pbi874-worker-"));
  c.dirs.push(dir);
  for (const d of ["node_modules", "src", "scripts"]) symlinkSync(join(repo, d), join(dir, d), "dir");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "pbi874-worker", private: true, type: "module" }));
  mkdirSync(join(dir, "features", "steps"), { recursive: true });
  symlinkSync(join(repo, "features", "support"), join(dir, "features", "support"), "dir");
  writeFileSync(join(dir, "features", "steps", "practice.steps.ts"), WORKER_STEPS);
  writeFileSync(join(dir, "records.ndjson"), "");
  c.worker = { dir };
});

async function runWorker(world: object, v: Variant): Promise<void> {
  const c = ctx(world);
  assert.ok(c.worker, "no cucumber worker was set up");
  writeFileSync(join(c.worker.dir, "features", "practice.feature"), workerFeature(v));
  c.worker.run = await nestedRun({
    cwd: c.worker.dir,
    paths: ["features/practice.feature"],
    env: { ...nestedEnv(), PBI874_WORKER_DIR: c.worker.dir },
    timeoutMs: PRACTICE_MS,
  });
}

When("a scenario in that worker sets PATH in the worker's process so a fake npm comes first, saves nothing of the old PATH itself, and passes", practiceStep, async function () {
  await runWorker(this, "passes");
});

When("a scenario in that worker sets PATH in the worker's process so a fake npm comes first, saves nothing of the old PATH itself, and then fails at a later step", practiceStep, async function () {
  await runWorker(this, "fails later");
});

When("a scenario in that worker sets PATH in the worker's process so one fake npm comes first, then sets it again so a second comes ahead of it, saves nothing of the old PATH itself, and passes", practiceStep, async function () {
  await runWorker(this, "two");
});

When("a scenario in that worker sets PATH in the worker's process so a fake npm comes first, saves nothing of the old PATH itself, and fails in that same step", practiceStep, async function () {
  await runWorker(this, "fails same");
});

function workerRecords(world: object): { before: string | null; next: { PATH: string | null; npm: string | null }; fakes: string[] } {
  const w = ctx(world).worker;
  assert.ok(w?.run, "no scenario ran in the worker");
  const records = readFileSync(join(w.dir, "records.ndjson"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as WorkerRecord);
  const before = records.find((r) => r.at === "before");
  const next = records.find((r) => r.at === "next");
  assert.ok(before && next, `the worker's scenarios didn't both run:\n${tail(w.run.out)}`);
  const fakes = records.flatMap((r) => (r.at === "fake" ? [r.dir] : []));
  assert.ok(fakes.length > 0, `the worker's first scenario put no fake npm on PATH:\n${tail(w.run.out)}`);
  return { before: before.PATH, next, fakes };
}

Then("the worker's PATH is exactly as it was before that scenario began", function () {
  const r = workerRecords(this);
  assert.equal(r.next.PATH, r.before, `the worker's PATH after the scenario is ${r.next.PATH}, not ${r.before} as before it began`);
});

Then("the next scenario in that worker finds the real npm first on PATH", function () {
  const r = workerRecords(this);
  const real = whichNpm(r.before);
  assert.ok(real, "no npm was on the worker's PATH before the scenario began");
  assert.equal(r.next.npm, real, `the next scenario found ${r.next.npm} first on PATH, not the real npm, ${real}`);
});

Then("neither fake npm is anywhere on the worker's PATH", function () {
  const r = workerRecords(this);
  assert.equal(r.fakes.length, 2, `the worker's first scenario put ${r.fakes.length} fake npms on PATH, not 2`);
  const left = r.fakes.filter((f) => (r.next.PATH ?? "").split(delimiter).includes(f));
  assert.deepEqual(left, [], `the worker's PATH still holds ${left.join(" and ")}: ${r.next.PATH}`);
});

// ---- @ac-4: #376's scenarios in workers where a scenario with a fake npm ran first ----

/** The step the scratch copy's first feature runs, in a worker of the nested suite. Not run by the suite itself. */
Given("PBI 874's fake npm scenario puts a fake npm first on PATH, and waits until every worker has one", { timeout: PRACTICE_MS + 60_000 }, async function () {
  const barrier = process.env.PBI874_BARRIER;
  assert.ok(barrier, "PBI874_BARRIER isn't set");
  const id = process.env.CUCUMBER_WORKER_ID ?? "0";
  const total = Number(process.env.CUCUMBER_TOTAL_WORKERS ?? "1");
  // Saves nothing of the old PATH.
  process.env.PATH = `${fakeNpmDir(barrier, id)}${delimiter}${process.env.PATH ?? ""}`;
  writeFileSync(join(barrier, `ready-${id}`), "");
  await waitFor("every worker's fake npm scenario has put a fake npm on PATH", () => readdirSync(barrier).filter((f) => f.startsWith("ready-")).length >= total, { limitMs: PRACTICE_MS });
});

function suite(world: object): NonNullable<Ctx["suite"]> {
  const s = ctx(world).suite;
  assert.ok(s, "no `npm run bdd` run was set up");
  return s;
}

Given("`npm run bdd` runs with {int} workers", function (workers: number) {
  assert.ok(workers > 1, `the suite needs more than one worker to run its scenarios in parallel, not ${workers}`);
  ctx(this).suite = { workers, fakeFirst: false, names: [] };
});

Given("a scenario runs first in each worker that sets PATH in the worker's process so a fake npm comes first, and saves nothing of the old PATH itself", function () {
  suite(this).fakeFirst = true;
});

Given(/^the suite holds #376's scenario "(.*)", which repeats "Counts to three"$/, function (name: string) {
  suite(this).names.push(name);
});

Given("the suite holds the takeover scenario", function () {
  suite(this).names.push(TAKEOVER);
});

When("the suite runs", suiteStep, async function () {
  const c = ctx(this);
  const s = suite(this);
  const dir = mkdtempSync(join(tmpdir(), "pbi874-suite-"));
  c.dirs.push(dir);
  for (const e of readdirSync(repo)) if (e !== "reports" && e !== "features") symlinkSync(join(repo, e), join(dir, e));
  mkdirSync(join(dir, "reports"));
  mkdirSync(join(dir, "features"));
  for (const e of readdirSync(join(repo, "features"))) symlinkSync(join(repo, "features", e), join(dir, "features", e));
  const barrier = join(dir, "pbi874-barrier");
  mkdirSync(barrier);
  const fakeNames = s.fakeFirst ? Array.from({ length: s.workers }, (_, i) => `PBI 874's fake npm scenario ${i + 1}`) : [];
  const fakeFeature = "features/aaa-pbi-874-fake-npm-first.feature";
  writeFileSync(join(dir, fakeFeature), [
    "Feature: #874's scenarios that put a fake npm on PATH, one first in each worker",
    "",
    ...fakeNames.flatMap((n) => [`  Scenario: ${n}`, "    Given PBI 874's fake npm scenario puts a fake npm first on PATH, and waits until every worker has one", ""]),
  ].join("\n"));
  const names = [...fakeNames, ...s.names];
  const env = { ...nestedEnv(), BDD_WORKERS: String(s.workers), PBI874_BARRIER: barrier };
  // Its scenarios start nested runs of the suite of their own, so it holds every slot (features/support/nested-runs.ts).
  s.run = await inAllNestedSlots(() => nestedRun({
    cwd: dir,
    paths: [...(fakeNames.length ? [fakeFeature] : []), P376_FEATURE],
    args: ["--parallel", String(s.workers), "--tags", "not @local", ...names.flatMap((n) => ["--name", exactName(n)])],
    env,
    timeoutMs: SUITE_MS,
    slot: false,
  }));
  // #997's Then "the scenario {string} passes" reads the run's verdicts.
  const verdicts = readVerdicts(s.run.report);
  p997(this).ci = { out: s.run, verdicts };
  // Without a fake npm put on PATH in every worker, #376's scenarios would pass on a clean PATH and show nothing.
  for (const n of fakeNames) {
    const v = verdicts.find((x) => x.name === n);
    assert.equal(v?.status, "PASSED", `"${n}" ${v ? `${v.status}: ${v.failure ?? ""}` : "has no verdict"} (exit ${s.run.status}):\n${tail(s.run.out)}`);
  }
  if (s.fakeFirst) {
    const ready = readdirSync(barrier).filter((f) => f.startsWith("ready-"));
    assert.equal(ready.length, s.workers, `a fake npm was put on PATH in ${ready.length} of the ${s.workers} workers: ${ready.join(", ")}`);
  }
});

Then("the takeover scenario passes", function () {
  const run = suite(this).run;
  assert.ok(run, "the suite never ran");
  const v = readVerdicts(run.report).find((x) => x.name === TAKEOVER);
  assert.ok(v, `the run has no verdict for "${TAKEOVER}" (exit ${run.status}):\n${tail(run.out)}`);
  assert.equal(v.status, "PASSED", `"${TAKEOVER}" ${v.status}: ${v.failure ?? ""}`);
});
