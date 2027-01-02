// Step definitions for features/pbi-1379-suite-costs-less-and-is-shared-by-time.feature.
//
// @ac-1 asks src/bdd/memory.ts's nestedSlotsFor, which features/support/nested-runs.ts sizes the suite's slots with.
//
// @ac-2 compares src/bdd/step-matching.ts's fasterMatching with cucumber-js's own (features/fixtures/pbi-1379/both-ways.ts).
// The suite's own steps are matched in a process that loads every step file (match-suite.ts).
//
// @ac-3 to @ac-6 run other items' scenarios in a nested run (src/bdd/nested-run.ts, #681). An observer every Node process
// of the run loads (features/fixtures/pbi-1379/observer.ts) notes each test file loaded, each unit test that ran and
// each npm command that ended, so what ran is read from the processes themselves, not from what the scenarios say.
// - A row of #1210's unit test outline is a scenario with a step `the unit tests in "<file>" run against it`. The tests
//   its behaviour names are those #1210's TESTS gives for the row's file and behaviour, by their own name or that of a
//   test around them.
// - @ac-4 and @ac-5 run in a scratch copy of the repo, so a renamed test or #5's probe never touches this checkout, which
//   other workers read at the same time.
// - #5's scenarios that run the repo's test script are those with a step that runs "npm test", and the probe is the
//   `.test.ts` file a step of theirs names.
// - @ac-6's stand-in is an `npm` first on the nested run's PATH (practice-run.ts).
//
// @ac-7 and @ac-8 ask src/bdd/shares.ts's shareOf for each machine's share, as each machine works out its own, with a
// times file in the form that file describes. The measured times are made up here, in whole seconds, so their sums are exact.
import { After, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import { ExpressionFactory, ParameterTypeRegistry } from "@cucumber/cucumber-expressions";
import type { Pickle } from "@cucumber/messages";
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { nestedSlotsFor } from "../../src/bdd/memory.ts";
import { nestedRun } from "../../src/bdd/nested-run.ts";
import { runNested } from "../../src/bdd/nested-runs.ts";
import { shareOf, TIMES_FILE } from "../../src/bdd/shares.ts";
import { selectedPickles } from "../../src/bdd/step-files.ts";
import { inNestedSlot } from "../support/nested-runs.ts";
import { bothWays, type Matched } from "../fixtures/pbi-1379/both-ways.ts";
import type { Note } from "../fixtures/pbi-1379/observer.ts";
import { scenariosOf, TESTS, type Scenario } from "./pbi-1210.steps.ts";
import { cleanEnv, run } from "./pbi-390.steps.ts";

const repo = process.cwd();
const FIXTURES = join(repo, "features", "fixtures", "pbi-1379");
const F5 = "features/pbi-5-project-skeleton.feature";
const F649 = "features/pbi-649-bdd-run-never-hangs.feature";
const F1210 = "features/pbi-1210-elapsed-time-checks-check-what-code-did.feature";
const COPIED_ROW = "features/pbi-1379-copied-row.feature";
/** The row @ac-4's copies are made from: its test file is a quick one. */
const ROW_FILE = "src/bdd/scenario-processes.test.ts";

const NESTED_LIMIT_MS = 40 * 60_000;
/** Room for the wait for a nested-run slot as well. */
const nested = { timeout: NESTED_LIMIT_MS + 40 * 60_000 };

const UNIT_STEP = /^the unit tests in "([^"]+)" run against it$/;
const BEHAVIOUR_STEP = /^a test that fails is one that checks (.+)$/;
const NPM_TEST_STEP = /^I run\b.*\bnpm (?:run )?test\b/;
const EXIT_STEP = /^(?:the command|the script|it) (?:exits|ended|ends)\b/;

type Seconds = { scenario: Pickle; seconds: number | undefined };
type Shares = { machines: number; shares: Pickle[][] };

type Ctx = {
  cleanup: string[];
  slots?: Map<string, number>;
  steps?: { definitions: number; steps: Matched[] };
  pickles?: Pickle[];
  definitions?: { id: string; expression: ReturnType<ExpressionFactory["createExpression"]> }[];
  /** The scratch copy a nested run runs in, in place of the repo. */
  copy?: string;
  row?: { file: string; behaviour: string };
  failProbe?: string;
  problem?: string;
  ran?: { selected: Pickle[]; scenarios: Scenario[]; notes: Note[]; out: string };
  suite?: { times: Seconds[]; dir: string; gone?: string };
  shared?: { all: Shares[]; error?: unknown };
  machineRuns?: { names: string[]; out: string }[];
};

function ctx(world: object): Ctx {
  const w = world as { pbi1379?: Ctx };
  w.pbi1379 ??= { cleanup: [] };
  return w.pbi1379;
}

After({ tags: "@pbi-1379" }, function () {
  for (const d of ctx(this).cleanup) rmSync(d, { recursive: true, force: true });
});

function tempDir(world: object, name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pbi1379-${name}-`));
  ctx(world).cleanup.push(dir);
  return dir;
}

const tail = (s: string) => s.split("\n").slice(-40).join("\n");
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ---- @ac-1 ----

function bytes(memory: string): number {
  const m = /^(?:(1) byte more than )?(\d+) GiB$/.exec(memory);
  assert.ok(m, `unknown memory "${memory}"`);
  return Number(m[2]) * 1024 ** 3 + Number(m[1] ?? 0);
}

When("the suite works out how many nested runs may go at once on machines with this much memory:", function (table: DataTable) {
  ctx(this).slots = new Map(table.hashes().map((r) => [r.memory!, nestedSlotsFor(bytes(r.memory!))]));
});

Then("it answers these numbers of nested runs:", function (table: DataTable) {
  assert.deepEqual(Object.fromEntries(ctx(this).slots!), Object.fromEntries(table.hashes().map((r) => [r.memory, Number(r["nested runs at once"])])));
});

// ---- @ac-2 ----

function matched(world: object): Matched[] {
  const s = ctx(world).steps;
  assert.ok(s, "no step was matched");
  return s.steps;
}

function assertNone(steps: Matched[], key: "definitionsDiffer" | "argumentsDiffer", what: string): void {
  const bad = steps.filter((s) => s[key]);
  assert.equal(bad.length, 0, `the two ways ${what} for ${bad.length} of ${steps.length} steps, such as:\n${bad.slice(0, 10).map((s) => `  ${JSON.stringify(s.step)}: ${s[key]}`).join("\n")}`);
}

Given("every step of every scenario in the suite's feature files, those tagged @local and each row of an outline included", function () {
  ctx(this).pickles = selectedPickles({ cwd: repo, paths: ["features"] });
  assert.ok(ctx(this).pickles!.some((p) => p.tags.some((t) => t.name === "@local")), "no scenario tagged @local was read");
});

When("each step is matched against all the suite's step definitions with the faster matching and with cucumber-js's own", nested, async function () {
  const out = join(tempDir(this, "match"), "matched.json");
  const r = await inNestedSlot(() => runNested({ command: process.execPath, args: [join(FIXTURES, "match-suite.ts"), out], cwd: repo }));
  assert.ok(r.code === 0 && existsSync(out), `the matching exited ${r.code}:\n${tail(r.out)}`);
  const result = JSON.parse(readFileSync(out, "utf8")) as { definitions: number; steps: Matched[] };
  const texts = new Set(ctx(this).pickles!.flatMap((p) => p.steps.map((s) => s.text)));
  assert.deepEqual(new Set(result.steps.map((s) => s.step)), texts, "the matching didn't match every step of the feature files");
  ctx(this).steps = result;
});

Then("at least one step was matched both ways", function () {
  const steps = matched(this);
  assert.ok(steps.some((s) => s.own > 0 && s.faster > 0), `of ${steps.length} steps, cucumber-js's own found a definition for ${steps.filter((s) => s.own > 0).length} and the faster matching for ${steps.filter((s) => s.faster > 0).length}`);
});

Then("for every step both ways found the same step definitions", function () {
  assertNone(matched(this), "definitionsDiffer", "found different definitions");
});

Then("for every step both ways gave each definition found the same arguments", function () {
  assertNone(matched(this), "argumentsDiffer", "gave different arguments");
});

Given("practice step definitions with these patterns:", function (table: DataTable) {
  const factory = new ExpressionFactory(new ParameterTypeRegistry());
  ctx(this).definitions = table.hashes().map((r) => {
    assert.ok(r.kind === "cucumber expression" || r.kind === "regular expression", `unknown kind "${r.kind}"`);
    return { id: r.pattern!, expression: factory.createExpression(r.kind === "regular expression" ? new RegExp(r.pattern!) : r.pattern!) };
  });
});

When("each of these practice steps is matched with the faster matching and with cucumber-js's own:", function (table: DataTable) {
  const definitions = ctx(this).definitions!;
  ctx(this).steps = { definitions: definitions.length, steps: table.hashes().map((r) => bothWays(definitions)(r.step!)) };
});

Then("both ways found this many step definitions for each practice step:", function (table: DataTable) {
  const want = table.hashes().map((r) => ({ step: r.step, own: Number(r["definitions found"]), faster: Number(r["definitions found"]) }));
  assert.deepEqual(matched(this).map(({ step, own, faster }) => ({ step, own, faster })), want);
});

Then("for every practice step both ways found the same step definitions", function () {
  assertNone(matched(this), "definitionsDiffer", "found different definitions");
});

Then("for every practice step both ways gave each definition found the same arguments", function () {
  assertNone(matched(this), "argumentsDiffer", "gave different arguments");
});

// ---- the observed nested runs ----

/** Runs `selected`, scenarios of the feature file `feature`, in a nested run with the observer, and keeps what it saw. */
async function observe(world: object, feature: string, selected: Pickle[], env: NodeJS.ProcessEnv = {}): Promise<void> {
  const c = ctx(world);
  assert.ok(selected.length > 0, `${feature} holds no such scenario`);
  const log = join(tempDir(world, "observed"), "notes.ndjson");
  writeFileSync(log, "");
  const full: NodeJS.ProcessEnv = { ...cleanEnv(undefined), ...env, OBSERVE_LOG: log };
  // An outer npm's settings would pass for the nested run's own.
  for (const k of Object.keys(full)) if (/^npm_/i.test(k)) delete full[k];
  full.NODE_OPTIONS = [full.NODE_OPTIONS, `--import=${join(FIXTURES, "observer.ts")}`].filter(Boolean).join(" ");
  const names = [...new Set(selected.map((p) => p.name))];
  const r = await nestedRun({
    cwd: c.copy ?? repo, paths: [feature], args: ["--tags", "not @local", ...names.flatMap((n) => ["--name", `^${escaped(n)}$`])], env: full, timeoutMs: NESTED_LIMIT_MS,
  });
  assert.ok(!r.stopped, `the nested run was stopped at its time limit:\n${tail(r.out)}`);
  const notes = readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Note);
  c.ran = { selected, scenarios: scenariosOf(r.report), notes, out: r.out };
}

function scenariosWith(root: string, feature: string, keep: (p: Pickle) => boolean): Pickle[] {
  return selectedPickles({ cwd: root, paths: [feature], args: ["--tags", "not @local"] }).filter(keep);
}

function ran(world: object): NonNullable<Ctx["ran"]> {
  const r = ctx(world).ran;
  assert.ok(r, "no nested run ran");
  assert.equal(r.scenarios.length, r.selected.length, `the nested run ran ${r.scenarios.length} of ${r.selected.length} scenarios:\n${tail(r.out)}`);
  return r;
}

const shown = (s: Scenario) => `  ${s.name}\n${s.hooksFailed.map((h) => `    hook: ${h.split("\n")[0]}\n`).join("")}${s.steps.map((t) => `    ${t.status} ${t.text}${t.message ? `\n      ${t.message.split("\n")[0]}` : ""}`).join("\n")}`;

function assertPassed(world: object): void {
  const failed = ran(world).scenarios.filter((s) => !s.passed);
  assert.equal(failed.length, 0, `these scenarios failed:\n${failed.map(shown).join("\n")}`);
}

/** The step the one scenario of the nested run failed on: its first that didn't pass. */
function failedStep(world: object): Scenario["steps"][number] {
  const s = ran(world).scenarios;
  assert.equal(s.length, 1, `the nested run ran ${s.length} scenarios`);
  const first = s[0]!.steps.find((t) => t.status !== "PASSED");
  assert.ok(s[0]!.hooksFailed.length === 0 && first?.status === "FAILED", `the scenario didn't fail on a step:\n${shown(s[0]!)}`);
  return first;
}

const testNotes = (notes: Note[]) => notes.filter((n) => n.kind === "test");

/** A repo of its own: every file of this checkout but .git, its packages and what runs write, with node_modules linked. */
function copyRepo(world: object): string {
  const dir = tempDir(world, "copy");
  const out = new Set([".git", "node_modules", "reports", "wt"]);
  cpSync(repo, dir, { recursive: true, filter: (from) => from === repo || !out.has(basename(from)) });
  symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"), "dir");
  ctx(world).copy = dir;
  return dir;
}

// ---- @ac-3 ----

/** The file and the behaviour a row of #1210's unit test outline names, or undefined for another scenario. */
function rowOf(steps: readonly { text: string }[]): { file: string; behaviour: string } | undefined {
  const file = steps.map((s) => UNIT_STEP.exec(s.text)?.[1]).find(Boolean);
  const behaviour = steps.map((s) => BEHAVIOUR_STEP.exec(s.text)?.[1]).find(Boolean);
  return file && behaviour ? { file, behaviour } : undefined;
}

type Row = { scenario: Scenario; label: string; checks: RegExp; tests: { names: string[]; passed: boolean; named: boolean }[] };

/** Each row the nested run ran, with the unit tests that ran while it did: the run has one worker, so no two rows overlap. */
function rows(world: object): Row[] {
  const r = ran(world);
  return r.scenarios.map((scenario) => {
    const row = rowOf(scenario.steps);
    assert.ok(row, `"${scenario.name}" isn't a row of #1210's unit test outline`);
    const checks = TESTS[`${row.file}|${row.behaviour}`];
    assert.ok(checks, `#1210 names no test of ${row.file} for ${row.behaviour}`);
    const tests = testNotes(r.notes)
      .filter((n) => n.at >= scenario.startedAt && n.at <= scenario.finishedAt)
      .map((n) => ({ names: n.names, passed: n.passed, named: n.file.endsWith(`/${row.file}`) && n.names.some((x) => checks.test(x)) }));
    return { scenario, label: `${row.file}, ${row.behaviour}`, checks, tests };
  });
}

function assertRows(world: object, bad: (r: Row) => string | undefined, what: string): void {
  const all = rows(world);
  assert.ok(all.length > 0, "no row ran");
  const wrong = all.flatMap((r) => {
    const why = bad(r);
    return why === undefined ? [] : [`  ${r.label}: ${why}`];
  });
  assert.equal(wrong.length, 0, `${what}:\n${wrong.join("\n")}`);
}

When("a nested run runs every row of #1210's unit test outline, noting each unit test that runs", nested, async function () {
  await observe(this, F1210, scenariosWith(repo, F1210, (p) => rowOf(p.steps) !== undefined));
});

Then("at least one row ran", function () {
  assert.ok(rows(this).length > 0, "no row ran");
});

Then("in every row at least one unit test ran", function () {
  assertRows(this, (r) => (r.tests.length ? undefined : "none ran"), "in these rows no unit test ran");
});

Then("in every row the only unit tests that ran are those the row's behaviour names", function () {
  assertRows(this, (r) => {
    const others = r.tests.filter((t) => !t.named).map((t) => t.names.join(" > "));
    return others.length ? `${others.length} others of ${r.tests.length}, such as ${JSON.stringify(others.slice(0, 3))}` : undefined;
  }, "in these rows unit tests ran that the row's behaviour doesn't name");
});

Then("in every row at least one of those unit tests failed against the broken code", function () {
  assertRows(this, (r) => (r.tests.some((t) => t.named && !t.passed) ? undefined : `${r.tests.length} ran`), "in these rows none of the tests the behaviour names failed");
});

Then("every row of the outline passed", function () {
  assertPassed(this);
});

// ---- @ac-4 ----

const CASES: Record<string, (behaviour: string, copy: string) => string> = {
  "the behaviour is one that no test was ever written for": () => "that the clerk stamps every letter before noon",
  "the test the behaviour names has since been given another name": (behaviour, copy) => {
    const checks = TESTS[`${ROW_FILE}|${behaviour}`];
    assert.ok(checks, `#1210 names no test of ${ROW_FILE} for ${behaviour}`);
    const file = join(copy, ROW_FILE);
    const text = readFileSync(file, "utf8");
    let renamed = 0;
    writeFileSync(file, text.replace(/\btest\("([^"]+)"/g, (whole, name: string) => (checks.test(name) ? `test("renamed test ${++renamed}"` : whole)));
    assert.ok(renamed > 0, `${ROW_FILE} holds no test named for ${behaviour}`);
    return behaviour;
  },
  "the behaviour is one that only a test in another unit test file checks": () => {
    const behaviour = "that every commit's CI is read at once";
    assert.ok(TESTS[`src/store/ci-wait.test.ts|${behaviour}`] && !TESTS[`${ROW_FILE}|${behaviour}`], `${behaviour} isn't checked by another file's test alone`);
    return behaviour;
  },
};

Given(/^a copy of a row of #1210's unit test outline in which (.+)$/, function (what: string) {
  const change = CASES[what];
  assert.ok(change, `unknown case "${what}"`);
  const copy = copyRepo(this);
  const row = scenariosWith(repo, F1210, (p) => rowOf(p.steps)?.file === ROW_FILE)[0];
  assert.ok(row, `#1210's unit test outline has no row for ${ROW_FILE}`);
  const from = rowOf(row.steps)!.behaviour;
  const behaviour = change(from, copy);
  const steps = row.steps.map((s) => `    * ${BEHAVIOUR_STEP.test(s.text) ? s.text.replace(from, behaviour) : s.text}\n`).join("");
  writeFileSync(join(copy, COPIED_ROW), `Feature: A copied row\n\n  Scenario: A copied row\n${steps}`);
  ctx(this).row = { file: ROW_FILE, behaviour };
});

When("a nested run runs that row, noting each unit test that runs", nested, async function () {
  await observe(this, COPIED_ROW, scenariosWith(ctx(this).copy!, COPIED_ROW, () => true));
});

Then("no unit test of the row's file ran", function () {
  const { file } = ctx(this).row!;
  const names = testNotes(ran(this).notes).filter((n) => n.file.endsWith(`/${file}`)).map((n) => n.names.join(" > "));
  assert.equal(names.length, 0, `${names.length} unit tests of ${file} ran, such as ${JSON.stringify(names.slice(0, 3))}`);
});

Then("the row failed", function () {
  failedStep(this);
});

Then("the row's failure names its behaviour", function () {
  const message = failedStep(this).message ?? "";
  assert.ok(message.includes(ctx(this).row!.behaviour), `the row's failure doesn't name "${ctx(this).row!.behaviour}":\n${message}`);
});

// ---- @ac-5 ----

/** The test file #5's scenario adds to show the script finds it, as a step of the scenario names it. */
function probeOf(p: Pickle): string | undefined {
  return p.steps.map((s) => /"([^"]+\.test\.ts)"/.exec(s.text)?.[1]).find(Boolean);
}

const runsTestScript = (p: Pickle) => p.steps.some((s) => NPM_TEST_STEP.test(s.text));

function probe(world: object): string {
  const probes = [...new Set(ran(world).selected.map(probeOf))];
  assert.ok(probes.length === 1 && probes[0], `#5's scenarios that run the test script add ${JSON.stringify(probes)}, not one probe`);
  return probes[0];
}

const fileNotes = (world: object) => ran(world).notes.filter((n) => n.kind === "file");

/** The exit codes of the runs of the script npm calls "test". */
function scriptCodes(world: object): number[] {
  const codes = ran(world).notes.filter((n) => n.kind === "npm").filter((n) => {
    const words = n.args.filter((a) => !a.startsWith("-"));
    return words[0] === "test" || (words[0] === "run" && words[1] === "test");
  }).map((n) => n.code);
  assert.ok(codes.length > 0, `npm ran no script named "test":\n${tail(ran(world).out)}`);
  return codes;
}

When("a nested run runs #5's scenarios that run the repo's test script, noting each test file the script runs", nested, async function () {
  const copy = copyRepo(this);
  await observe(this, F5, scenariosWith(copy, F5, runsTestScript));
});

Given("the probe's one test is made to fail", function () {
  const file = scenariosWith(repo, F5, runsTestScript).map(probeOf).find(Boolean);
  assert.ok(file, "no scenario of #5's that runs the test script adds a probe");
  ctx(this).failProbe = file;
});

When("a nested run runs #5's scenario that expects the probe to pass, noting each test file the script runs", nested, async function () {
  const copy = copyRepo(this);
  const selected = scenariosWith(copy, F5, (p) => runsTestScript(p) && p.steps.some((s) => /\bpassing test\b/.test(s.text)));
  assert.equal(selected.length, 1, `${selected.length} of #5's scenarios expect the probe to pass`);
  await observe(this, F5, selected, { OBSERVE_FAIL_FILE: ctx(this).failProbe });
});

Then("the script that ran is the one the repo's package.json names {string}", function (name: string) {
  const script = (JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts[name];
  assert.ok(script, `package.json names no script "${name}"`);
  const from = [...new Set(fileNotes(this).map((n) => `${n.script}: ${n.command}`))];
  assert.deepEqual(from, [`${name}: ${script}`], "the test files were run by another script");
});

Then("the probe is the only test file the script ran", function () {
  const file = probe(this);
  const files = [...new Set(fileNotes(this).map((n) => n.file))];
  const others = files.filter((f) => !f.endsWith(`/${file}`));
  assert.equal(others.length, 0, `the script ran ${others.length} test files besides ${file}, such as ${JSON.stringify(others.slice(0, 3))}`);
  assert.ok(files.length > 0, `the script didn't run ${file}`);
});

Then("the script ended with success", function () {
  assert.deepEqual(scriptCodes(this).filter((c) => c !== 0), [], "the script failed");
});

Then("the script ended with a failure", function () {
  assert.deepEqual(scriptCodes(this).filter((c) => c === 0), [], "the script succeeded");
});

Then("#5's scenarios that run the repo's test script passed", function () {
  assertPassed(this);
});

Then("#5's scenario failed on the step that checks how the script ended", function () {
  assert.match(failedStep(this).text, EXIT_STEP);
});

// ---- @ac-6 ----

/** #649's steps that check each of its 3 runs, by the words of both this feature's tables. */
const EACH_RUN: Record<string, RegExp> = {
  "the run ended with an exit status of its own": /^each of the 3 runs ended with an exit status of its own$/,
  "the run said at its start the idle window it watches for": /^each of the 3 runs said at its start that it watches for an idle window of \d+ seconds$/,
  "the watchdog didn't stop the run": /^the watchdog stopped none of the 3 runs$/,
  "every practice scenario passed": /^every practice scenario passed in each of the 3 runs$/,
};
EACH_RUN["each run ended with an exit status of its own"] = EACH_RUN["the run ended with an exit status of its own"]!;
EACH_RUN["each run said at its start the idle window it watches for"] = EACH_RUN["the run said at its start the idle window it watches for"]!;
EACH_RUN["the watchdog stopped none of the runs"] = EACH_RUN["the watchdog didn't stop the run"]!;
EACH_RUN["every practice scenario passed in each run"] = EACH_RUN["every practice scenario passed"]!;

function eachRun(check: string): RegExp {
  const re = EACH_RUN[check];
  assert.ok(re, `unknown check "${check}"`);
  return re;
}

Given(/^a stand-in for the practice suite's runs in which every run is sound but the third, where (.+)$/, function (problem: string) {
  ctx(this).problem = problem;
});

When("a nested run runs #649's contention scenario, counting the practice suite's runs", nested, async function () {
  const { problem } = ctx(this);
  const env: NodeJS.ProcessEnv = {};
  if (problem) {
    const bin = tempDir(this, "npm");
    const npm = join(bin, "npm");
    writeFileSync(npm, `#!/bin/sh\nexec "${process.execPath}" "${join(FIXTURES, "practice-run.ts")}" "$@"\n`);
    chmodSync(npm, 0o755);
    Object.assign(env, { PATH: `${bin}:${process.env.PATH}`, STAND_IN_PROBLEM: problem, OBSERVE_HUNG: join(bin, "hung") });
  }
  const selected = scenariosWith(repo, F649, (p) => p.name.startsWith("A practice suite that contends for the deadlock's shared resource"));
  assert.equal(selected.length, 1, `${F649} holds ${selected.length} contention scenarios`);
  await observe(this, F649, selected, env);
});

Then("the practice suite ran {int} times", function (n: number) {
  const runs = ran(this).notes.filter((x) => x.kind === "npm" && x.args[0] === "run" && x.args[1] === "bdd");
  assert.equal(runs.length, n, `the practice suite ran ${runs.length} times:\n${ran(this).scenarios.map(shown).join("\n")}`);
});

Then("#649's contention scenario passed", function () {
  assertPassed(this);
});

Then("it checked each of the 3 runs for these:", function (table: DataTable) {
  const steps = ran(this).scenarios.flatMap((s) => s.steps);
  const missing = table.hashes().map((r) => r.check!).filter((check) => !steps.some((s) => s.status === "PASSED" && eachRun(check).test(s.text)));
  assert.deepEqual(missing, [], `#649's contention scenario doesn't check these:\n${ran(this).scenarios.map(shown).join("\n")}`);
});

Then(/^#649's contention scenario failed on the step that checks that (.+)$/, function (check: string) {
  assert.match(failedStep(this).text, eachRun(check));
});

// ---- @ac-7 and @ac-8: the scenarios and their times ----

/** The scenarios of a practice suite made of these feature files, each by its path, read as cucumber-js reads them. */
function practiceSuite(world: object, files: Record<string, string>): { dir: string; pickles: Pickle[] } {
  const dir = tempDir(world, "suite");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return { dir, pickles: selectedPickles({ cwd: dir, paths: ["features"] }) };
}

const featureOf = (name: string, scenarios: string[]) => `Feature: ${name}\n\n${scenarios.map((s) => `  Scenario: ${s}\n    Given nothing\n`).join("\n")}`;

/** The times file's object for `times`, in the form src/bdd/shares.ts describes, a scenario with no time given null. */
function timesObject(times: Seconds[]): Record<string, Record<string, (number | null)[]>> {
  const out: Record<string, Record<string, (number | null)[]>> = {};
  for (const { scenario, seconds } of times) ((out[scenario.uri] ??= {})[scenario.name] ??= []).push(seconds ?? null);
  // A name none of whose scenarios has a time isn't in the file, as when the scenario is new.
  for (const names of Object.values(out)) for (const [n, list] of Object.entries(names)) if (list.every((s) => s === null)) delete names[n];
  return out;
}

function setSuite(world: object, dir: string, times: Seconds[]): void {
  assert.ok(times.length > 0, "there are no scenarios to share out");
  ctx(world).suite = { dir, times };
  const file = join(dir, TIMES_FILE);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(timesObject(times), null, 2));
}

function suite(world: object): NonNullable<Ctx["suite"]> {
  const s = ctx(world).suite;
  assert.ok(s, "there are no scenarios to share out");
  return s;
}

/** Shares the scenarios out over each of `counts` machines, asking for each machine's share on its own. */
function shareOver(world: object, counts: number[]): void {
  const { dir, times } = suite(world);
  const all: Shares[] = [];
  ctx(world).shared = { all };
  try {
    for (const machines of counts) {
      const shares = Array.from({ length: machines }, (_, i) => shareOf(times.map((t) => t.scenario), { machine: i + 1, machines, timesFile: join(dir, TIMES_FILE) }));
      all.push({ machines, shares });
    }
  } catch (error) {
    ctx(world).shared!.error = error;
  }
}

function shared(world: object): Shares[] {
  const s = ctx(world).shared;
  assert.ok(s, "nothing was shared out");
  assert.ok(s.error === undefined && s.all.length > 0, `the sharing out ended with an error: ${String(s.error)}`);
  return s.all;
}

function assertEachOnce(world: object): void {
  const { times } = suite(world);
  for (const { machines, shares } of shared(world)) {
    const wrong = times.map(({ scenario }) => ({ scenario, on: shares.reduce((n, s) => n + s.filter((x) => x === scenario).length, 0) })).filter((x) => x.on !== 1);
    assert.equal(wrong.length, 0, `over ${machines} machines, ${wrong.length} of ${times.length} scenarios didn't go to exactly one, such as:\n${wrong.slice(0, 5).map((x) => `  ${x.scenario.uri}: ${x.scenario.name}: ${x.on}`).join("\n")}`);
  }
}

const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);

/** Each machine's total, with the most it may be: the even share and the longest scenario together. */
function totals(world: object): { machines: number; totals: number[]; most: number }[] {
  const { times } = suite(world);
  const secondsOf = new Map(times.map((t) => [t.scenario, t.seconds ?? 0]));
  const all = [...secondsOf.values()];
  return shared(world).map(({ machines, shares }) => ({ machines, totals: shares.map((s) => sum(s.map((p) => secondsOf.get(p) ?? 0))), most: sum(all) / machines + Math.max(...all) }));
}

function assertEven(world: object): void {
  for (const t of totals(world)) assert.ok(t.totals.every((x) => x <= t.most), `over ${t.machines} machines the totals are ${JSON.stringify(t.totals)}, and none may be above ${t.most}`);
}

const ONE_TO_EIGHT = [1, 2, 3, 4, 5, 6, 7, 8];

Given("the scenarios CI runs, each with a measured time, a few of them many times longer than the rest", function () {
  const pickles = selectedPickles({ cwd: repo, paths: ["features"], args: ["--tags", "not @local"] });
  setSuite(this, tempDir(this, "times"), pickles.map((scenario, i) => ({ scenario, seconds: i % 211 === 0 ? 300 + (i % 5) * 60 : 1 + (i % 7) })));
});

Given(/^practice scenarios with these measured times in seconds: ([\d, ]+)$/, function (list: string) {
  const seconds = list.split(",").map(Number);
  const { dir, pickles } = practiceSuite(this, { "features/desk.feature": featureOf("Desk", seconds.map((_, i) => `The desk opens, ${i + 1}`)) });
  setSuite(this, dir, pickles.map((scenario, i) => ({ scenario, seconds: seconds[i]! })));
});

Given("two practice feature files that each hold a scenario named {string}, with different measured times", function (name: string) {
  const { dir, pickles } = practiceSuite(this, { "features/a.feature": featureOf("A", [name]), "features/b.feature": featureOf("B", [name]) });
  assert.equal(pickles.length, 2);
  setSuite(this, dir, pickles.map((scenario, i) => ({ scenario, seconds: [40, 5][i]! })));
});

Given("a practice outline of {int} rows that all have the same name, with a measured time for each row", function (n: number) {
  const rows = Array.from({ length: n }, (_, i) => `      | ${i + 1} |\n`).join("");
  const { dir, pickles } = practiceSuite(this, { "features/c.feature": `Feature: C\n\n  Scenario Outline: The desk is asked\n    Given <n> letters\n\n    Examples:\n      | n |\n${rows}` });
  assert.equal(pickles.length, n);
  setSuite(this, dir, [...suite(this).times, ...pickles.map((scenario, i) => ({ scenario, seconds: 30 - 7 * (i % 4) }))]);
});

Given("{int} practice scenarios with measured times and {int} with none", function (timed: number, none: number) {
  const names = [...Array.from({ length: timed }, (_, i) => `Timed ${i + 1}`), ...Array.from({ length: none }, (_, i) => `New ${i + 1}`)];
  const { dir, pickles } = practiceSuite(this, { "features/desk.feature": featureOf("Desk", names) });
  setSuite(this, dir, pickles.map((scenario, i) => ({ scenario, seconds: i < timed ? 10 * (i + 1) : undefined })));
});

Given("the times file also holds a time for a scenario the suite no longer has", function () {
  const s = suite(this);
  s.gone = "The desk that closed";
  const file = join(s.dir, TIMES_FILE);
  const times = JSON.parse(readFileSync(file, "utf8")) as ReturnType<typeof timesObject>;
  times["features/desk.feature"]![s.gone] = [500];
  times["features/gone.feature"] = { [s.gone]: [700] };
  writeFileSync(file, JSON.stringify(times));
});

/** What each state makes of the times file at `file`, which holds `times` until then. */
const STATES: Record<string, (file: string, times: Seconds[]) => void> = {
  "is missing": (file) => rmSync(file),
  "is empty": (file) => writeFileSync(file, ""),
  "is cut off halfway": (file) => {
    const text = readFileSync(file, "utf8");
    writeFileSync(file, text.slice(0, text.length / 2));
  },
  // A directory in its place, since a file's permissions don't stop root, which a cell may run as.
  "can't be opened": (file) => {
    rmSync(file);
    mkdirSync(file);
  },
  "holds a list of names where times should be": (file, times) => writeFileSync(file, JSON.stringify(times.map((t) => t.scenario.name))),
  "gives some scenarios a time that isn't a number": (file, times) => {
    const object = timesObject(times) as Record<string, Record<string, unknown>>;
    const bad: unknown[] = [["soon"], [null], "12", { seconds: 4 }];
    times.slice(0, bad.length).forEach((t, i) => (object[t.scenario.uri]![t.scenario.name] = bad[i]));
    writeFileSync(file, JSON.stringify(object));
  },
};

Given(/^(\d+) practice scenarios and a times file that (.+)$/, function (n: string, state: string) {
  const change = STATES[state];
  assert.ok(change, `unknown state "${state}"`);
  const { dir, pickles } = practiceSuite(this, { "features/desk.feature": featureOf("Desk", Array.from({ length: Number(n) }, (_, i) => `The desk opens, ${i + 1}`)) });
  const times = pickles.map((scenario, i) => ({ scenario, seconds: 5 * (i + 1) }));
  setSuite(this, dir, times);
  change(join(dir, TIMES_FILE), times);
});

When("they are shared out by time over each number of machines from 1 to 8", function () {
  shareOver(this, ONE_TO_EIGHT);
});

When("they are shared out by time over {int} machines", function (n: number) {
  shareOver(this, [n]);
});

Then("for each number of machines every scenario went to exactly one machine", function () {
  assertEachOnce(this);
});

Then("every practice scenario went to exactly one machine", function () {
  assertEachOnce(this);
});

Then("every practice scenario and every row went to exactly one machine", function () {
  assertEachOnce(this);
});

Then("for each number of machines all {int} practice scenarios went to exactly one machine", function (n: number) {
  assert.equal(suite(this).times.length, n);
  assert.deepEqual(shared(this).map((s) => s.machines), ONE_TO_EIGHT);
  assertEachOnce(this);
});

Then("for each number of machines no machine's total is above the even share by more than the longest scenario", function () {
  assert.deepEqual(shared(this).map((s) => s.machines), ONE_TO_EIGHT);
  assertEven(this);
});

Then("no machine's total is above the even share by more than the longest scenario", function () {
  assertEven(this);
});

Then("no machine's total is above {float} seconds, the even share and the longest scenario together", function (most: number) {
  for (const t of totals(this)) {
    assert.equal(t.most, most, "the feature's figure isn't the even share and the longest scenario together");
    assert.ok(t.totals.every((x) => x <= most), `the machines' totals are ${JSON.stringify(t.totals)}`);
  }
});

Then("no machine was given the scenario the suite no longer has", function () {
  const { gone, times } = suite(this);
  assert.ok(gone, "the times file holds no scenario the suite no longer has");
  const known = new Set(times.map((t) => t.scenario));
  for (const { shares } of shared(this)) assert.deepEqual(shares.flat().filter((p) => p.name === gone || !known.has(p)), []);
});

Then("the sharing out ended without an error", function () {
  shared(this);
});

// ---- @ac-7: the suite's own command ----

const NOTHING_STEP = 'import { Given } from "@cucumber/cucumber";\nGiven("nothing", () => {});\n';

Given("a practice suite whose scenarios have these measured times, in the order the suite holds them:", function (table: DataTable) {
  const listed = table.hashes().map((r) => ({ name: r.scenario!, seconds: Number(r["measured seconds"]) }));
  const { dir, pickles } = practiceSuite(this, { "features/practice.feature": featureOf("Practice", listed.map((l) => l.name)), "features/steps/practice.steps.ts": NOTHING_STEP });
  cpSync(join(repo, "package.json"), join(dir, "package.json"));
  cpSync(join(repo, "scripts"), join(dir, "scripts"), { recursive: true });
  for (const d of ["src", "node_modules"]) symlinkSync(join(repo, d), join(dir, d), "dir");
  assert.deepEqual(pickles.map((p) => p.name), listed.map((l) => l.name));
  setSuite(this, dir, pickles.map((scenario, i) => ({ scenario, seconds: listed[i]!.seconds })));
});

When("`npm run bdd` runs the practice suite once as machine 1 of 2 and once as machine 2 of 2", nested, async function () {
  const { dir } = suite(this);
  const runs: NonNullable<Ctx["machineRuns"]> = [];
  for (const machine of [1, 2]) {
    const report = join(dir, "reports", "bdd.ndjson");
    rmSync(report, { force: true });
    const r = await run("npm", ["run", "bdd", "--", "--shard", `${machine}/2`], dir, cleanEnv("2"), 10 * 60_000);
    assert.ok(r.status === 0 && existsSync(report), `the run as machine ${machine} of 2 exited ${r.status}:\n${tail(r.out)}`);
    runs.push({ names: scenariosOf(readFileSync(report, "utf8")).map((s) => s.name), out: r.out });
  }
  ctx(this).machineRuns = runs;
});

function machineRuns(world: object): NonNullable<Ctx["machineRuns"]> {
  const r = ctx(world).machineRuns;
  assert.ok(r, "the practice suite never ran");
  return r;
}

Then("every scenario of the practice suite ran on exactly one of the 2 machines", function () {
  assert.deepEqual(machineRuns(this).flatMap((r) => r.names).sort(), suite(this).times.map((t) => t.scenario.name).sort());
});

Then("neither machine's total of measured times is above {float} seconds, the even share and the longest scenario together", function (most: number) {
  const { times } = suite(this);
  const secondsOf = new Map(times.map((t) => [t.scenario.name, t.seconds!]));
  const all = [...secondsOf.values()];
  assert.equal(sum(all) / 2 + Math.max(...all), most, "the feature's figure isn't the even share and the longest scenario together");
  const machines = machineRuns(this).map((r) => sum(r.names.map((n) => secondsOf.get(n)!)));
  assert.ok(machines.every((x) => x <= most), `the machines' totals are ${JSON.stringify(machines)}: ${JSON.stringify(machineRuns(this).map((r) => r.names))}`);
});
