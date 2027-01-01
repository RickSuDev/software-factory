// Step definitions for features/pbi-1636-scenario-times-name-their-ci-run.feature.
//
// The contract these steps set up, which the code reads:
// - The times script takes the CI run's URL as `--run <url>`, after `--unit-tests <seconds>` and before the reports:
//     node scripts/scenario-times.ts --unit-tests <seconds> --run <url> <report.ndjson>...
//   "With no run URL" leaves `--run` and its value out. The script runs with none of GitHub Actions' own variables set,
//   so the URL can only come from there.
// - The times file holds the URL under the key CI_RUN of src/bdd/shares.ts, beside UNIT_TESTS.
// - The times file check is the unit test TIMES_FILE_CHECK. It belongs to what `npm test` runs when one of the patterns
//   package.json's `test` script gives `node --test` matches it. Without that, a scenario that runs it fails on its first
//   Then about the check, which says what is missing. It checks the times file of the repo it is in, which in a scratch
//   copy is the copy's. features/fixtures/pbi-1636/reporter.ts gives each failure's own message, so a test's title alone
//   can't stand in for one.
//
// A scratch copy is this checkout's src, features, scripts and package.json, with its node_modules linked. The practice
// reports are Cucumber Messages in the form CI's machines write them: every report names all the scenarios, and holds
// the runs of its own machine's.
import { After, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { CI_RUN, shareOf, TIMES_FILE, UNIT_TESTS, type SharedScenario } from "../../src/bdd/shares.ts";
import type { Ended } from "../fixtures/pbi-1636/reporter.ts";
import { cleanEnv } from "./pbi-390.steps.ts";

const repo = process.cwd();
const TIMES_FILE_CHECK = "src/bdd/scenario-times.test.ts";
const REPORTER = pathToFileURL(join(repo, "features", "fixtures", "pbi-1636", "reporter.ts")).href;
/** Ends a process that hangs. Nothing is judged by how long one takes. */
const RUN_LIMIT_MS = 10 * 60_000;
const long = { timeout: 15 * 60_000 };

type Practice = SharedScenario & { machine: number; seconds: number; failed: boolean };
type Output = { status: number | null; out: string };

type Ctx = {
  cleanup: string[];
  copy?: string;
  /** The copy's times file as it was before the times script ran. */
  before?: string;
  scenarios?: Practice[];
  reports?: string[];
  script?: Output;
  check?: { missing: string } | (Output & { ended: Ended[] });
  /** What "its message" means: what the last command that ran said. */
  message?: string;
  sharing?: { scenarios: SharedScenario[]; files: [string, string] };
  shared?: { machines: number; shares: [SharedScenario[][], SharedScenario[][]] }[];
};

function ctx(world: object): Ctx {
  const w = world as { pbi1636?: Ctx };
  return (w.pbi1636 ??= { cleanup: [] });
}

After({ tags: "@pbi-1636", timeout: 120_000 }, function () {
  for (const dir of ctx(this).cleanup) rmSync(dir, { recursive: true, force: true });
});

function need<T>(value: T | undefined, what: string): T {
  assert.ok(value !== undefined, what);
  return value;
}

function tempDir(world: object, name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pbi1636-${name}-`));
  ctx(world).cleanup.push(dir);
  return dir;
}

const copyOf = (world: object) => need(ctx(world).copy, "no scratch copy was made");
const tail = (out: string) => out.split("\n").slice(-40).join("\n");

/** Runs `node <args>` in `cwd` to its end, with nothing of this test run's or GitHub Actions' own in its environment. */
function runNode(args: string[], cwd: string): Promise<Output> {
  const env: NodeJS.ProcessEnv = { ...cleanEnv(null), NO_COLOR: "1", FORCE_COLOR: "0" };
  delete env.NODE_TEST_CONTEXT;
  for (const name of Object.keys(env)) if (name.startsWith("GITHUB_")) delete env[name];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], timeout: RUN_LIMIT_MS, killSignal: "SIGKILL" });
    let out = "";
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text: string) => (out += text));
    child.on("error", reject);
    child.on("close", (status, signal) => (signal ? reject(new Error(`node ${args.join(" ")} was ended by ${signal}:\n${tail(out)}`)) : resolve({ status, out })));
  });
}

// ---- the scratch copy and its times file ----

async function makeCopy(world: object): Promise<string> {
  const dir = tempDir(world, "copy");
  for (const d of ["src", "features", "scripts", "package.json"]) await cp(join(repo, d), join(dir, d), { recursive: true });
  symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"), "dir");
  ctx(world).copy = dir;
  return dir;
}

const readTimes = (dir: string) => JSON.parse(readFileSync(join(dir, TIMES_FILE), "utf8")) as Record<string, unknown>;

Given("a scratch copy of the repo whose times file holds older times", long, async function () {
  const dir = await makeCopy(this);
  const older = {
    [UNIT_TESTS]: 7,
    [CI_RUN]: "https://github.com/RickSuDev/software-factory/actions/runs/40000000001",
    "features/desk.feature": { "The desk opens": [99] },
    "features/gone.feature": { "The desk that closed": [5] },
  };
  ctx(this).before = `${JSON.stringify(older, null, 1)}\n`;
  writeFileSync(join(dir, TIMES_FILE), ctx(this).before!);
});

/** Makes a copy whose times file is the repo's own, but for the run it names. */
async function copyNaming(world: object, run: string | undefined): Promise<void> {
  const dir = await makeCopy(world);
  const { [CI_RUN]: _own, ...times } = readTimes(dir);
  assert.ok(Object.keys(times).some((key) => key.endsWith(".feature")), `the repo's ${TIMES_FILE} holds no times`);
  writeFileSync(join(dir, TIMES_FILE), `${JSON.stringify(run === undefined ? times : { [CI_RUN]: run, ...times }, null, 1)}\n`);
}

Given("a scratch copy of the repo whose times file holds times and names no run", long, async function () {
  await copyNaming(this, undefined);
});

Given("a scratch copy of the repo whose times file names {string} as its run", long, async function (run: string) {
  await copyNaming(this, run);
});

// ---- the practice reports ----

/** The feature file each practice scenario is in. */
const FEATURE_OF: Record<string, string> = {
  "The desk opens": "features/desk.feature",
  "The desk closes": "features/desk.feature",
  "The door is shut": "features/door.feature",
};
const uriOf = (name: string) => need(FEATURE_OF[name], `no practice feature file holds a scenario "${name}"`);

const at = (seconds: number) => ({ seconds: Math.floor(seconds), nanos: Math.round((seconds % 1) * 1e9) });

/** Machine `machine`'s report of a run of `scenarios`. */
function reportOf(machine: number, scenarios: Practice[]): string {
  const began = 1_798_700_000 + machine;
  const lines: object[] = [{ testRunStarted: { id: `m${machine}-run`, timestamp: at(began) } }];
  scenarios.forEach(({ uri, name }, i) =>
    lines.push({ pickle: { id: `m${machine}-p${i}`, uri, name, language: "en", tags: [], astNodeIds: [], steps: [{ id: `m${machine}-ps${i}`, text: "it is so", type: "Outcome", astNodeIds: [] }] } }),
  );
  const mine = scenarios.map((s, i) => ({ ...s, i })).filter((s) => s.machine === machine);
  for (const { i } of mine) {
    lines.push({ testCase: { id: `m${machine}-c${i}`, pickleId: `m${machine}-p${i}`, testSteps: [{ id: `m${machine}-t${i}`, pickleStepId: `m${machine}-ps${i}`, stepDefinitionIds: ["d"] }] } });
  }
  let now = began;
  for (const { i, seconds, failed } of mine) {
    const ids = { testCaseStartedId: `m${machine}-s${i}`, testStepId: `m${machine}-t${i}` };
    lines.push(
      { testCaseStarted: { id: ids.testCaseStartedId, testCaseId: `m${machine}-c${i}`, attempt: 0, timestamp: at(now) } },
      { testStepStarted: { ...ids, timestamp: at(now) } },
      { testStepFinished: { ...ids, testStepResult: { status: failed ? "FAILED" : "PASSED", duration: at(seconds), ...(failed ? { message: "AssertionError: it is not so" } : {}) }, timestamp: at(now + seconds) } },
      { testCaseFinished: { testCaseStartedId: ids.testCaseStartedId, willBeRetried: false, timestamp: at(now + seconds) } },
    );
    now += seconds;
  }
  lines.push({ testRunFinished: { testRunStartedId: `m${machine}-run`, success: !mine.some((s) => s.failed), timestamp: at(now) } });
  return `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`;
}

function writeReports(world: object, machines: number, scenarios: Practice[]): void {
  for (let m = 1; m <= machines; m++) assert.ok(scenarios.some((s) => s.machine === m), `machine ${m} ran no scenario`);
  assert.ok(scenarios.every((s) => s.machine >= 1 && s.machine <= machines), `a scenario ran on a machine the run of ${machines} doesn't have`);
  const dir = tempDir(world, "reports");
  const c = ctx(world);
  c.scenarios = scenarios;
  c.reports = Array.from({ length: machines }, (_, i) => {
    const file = join(dir, `bdd-report-${i + 1}`, "bdd.ndjson");
    mkdirSync(join(file, ".."));
    writeFileSync(file, reportOf(i + 1, scenarios));
    return file;
  });
}

/** The practice run, in which the scenarios `failed` names, each with its machine, failed. */
function practiceRun(world: object, machines: number, failed: [name: string, machine: number][]): void {
  const all: [string, number, number][] = [["The desk opens", 1, 12.5], ["The desk closes", 1, 3], ["The door is shut", 2, 40.25]];
  for (const [name, machine] of failed) assert.ok(all.some(([n, m]) => n === name && m === machine), `machine ${machine} runs no scenario "${name}"`);
  writeReports(world, machines, all.map(([name, machine, seconds]) => ({ uri: uriOf(name), name, machine, seconds, failed: failed.some(([n]) => n === name) })));
}

Given("the reports of a CI run of {int} machines, in which these scenarios passed:", function (machines: number, table: DataTable) {
  writeReports(this, machines, table.hashes().map((r) => ({ uri: uriOf(r.scenario!), name: r.scenario!, machine: Number(r.machine), seconds: Number(r.seconds), failed: false })));
});

Given("the reports of a CI run of {int} machines, in which every scenario passed", function (machines: number) {
  practiceRun(this, machines, []);
});

Given("the reports of a CI run of {int} machines, in which every scenario passed but {string} on machine {int}, which failed", function (machines: number, name: string, machine: number) {
  practiceRun(this, machines, [[name, machine]]);
});

Given(
  "the reports of a CI run of {int} machines, in which every scenario passed but {string} on machine {int} and {string} on machine {int}, which failed",
  function (machines: number, a: string, onA: number, b: string, onB: number) {
    practiceRun(this, machines, [[a, onA], [b, onB]]);
  },
);

// ---- the times script ----

async function runScript(world: object, run: string[]): Promise<void> {
  const c = ctx(world);
  const dir = copyOf(world);
  c.script = await runNode([join(dir, "scripts", "scenario-times.ts"), "--unit-tests", "20", ...run, ...need(c.reports, "there are no reports")], dir);
  c.message = c.script.out;
}

When("the times script runs on those reports with the run URL {string}", long, async function (url: string) {
  await runScript(this, ["--run", url]);
});

When("the times script runs on those reports with no run URL", long, async function () {
  await runScript(this, []);
});

When("the times script runs on those reports with {string} in place of the run URL", long, async function (text: string) {
  await runScript(this, ["--run", text]);
});

const script = (world: object) => need(ctx(world).script, "the times script never ran");
const message = (world: object) => need(ctx(world).message, "nothing ran that could give a message");

Then("the times script succeeds", function () {
  const { status, out } = script(this);
  assert.equal(status, 0, `the times script exited ${status}:\n${tail(out)}`);
});

Then("the times script fails", function () {
  const { status, out } = script(this);
  assert.notEqual(status, 0, `the times script exited 0:\n${tail(out)}`);
  // Node ends what it prints of an error nobody caught with its version.
  assert.doesNotMatch(out, /^Node\.js v\d/m, `the times script crashed, in place of saying what is wrong:\n${tail(out)}`);
});

Then("its message says the CI run's URL is missing", function () {
  assert.match(message(this), /\bCI run's URL is missing\b/i, `the message doesn't say the CI run's URL is missing:\n${tail(message(this))}`);
});

Then("its message names the scenario {string}", function (name: string) {
  assert.ok(message(this).includes(name), `the message doesn't name "${name}":\n${tail(message(this))}`);
});

Then("its message names no scenario that passed", function () {
  const passed = need(ctx(this).scenarios, "there are no reports").filter((s) => !s.failed).map((s) => s.name);
  assert.ok(passed.length > 0, "no scenario passed");
  assert.deepEqual(passed.filter((name) => message(this).includes(name)), [], `the message names these scenarios, which passed:\n${tail(message(this))}`);
});

Then("the times file is unchanged", function () {
  assert.equal(readFileSync(join(copyOf(this), TIMES_FILE), "utf8"), need(ctx(this).before, "the times file wasn't read before"));
});

Then("the times file holds exactly these scenario times:", function (table: DataTable) {
  const expected: Record<string, Record<string, number[]>> = {};
  for (const r of table.hashes()) ((expected[uriOf(r.scenario!)] ??= {})[r.scenario!] ??= []).push(Number(r.seconds));
  const { [CI_RUN]: _run, [UNIT_TESTS]: _unitTests, ...times } = readTimes(copyOf(this));
  assert.deepEqual(times, expected);
});

Then("the times file names the run {string}", function (url: string) {
  assert.equal(readTimes(copyOf(this))[CI_RUN], url, `the times file's "${CI_RUN}" isn't the run's URL`);
});

// ---- the times file check ----

/** Why `npm test` doesn't run TIMES_FILE_CHECK in the tree `dir`, or undefined when it does. */
function missingFromNpmTest(dir: string): string | undefined {
  if (!existsSync(join(dir, TIMES_FILE_CHECK))) return `there is no ${TIMES_FILE_CHECK}`;
  const { scripts } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { scripts?: Record<string, string> };
  const args = /\bnode --test\s+([^&|;]*)/.exec(scripts?.test ?? "")?.[1] ?? "";
  const patterns = args.split(/\s+/).map((a) => a.replace(/^["']|["']$/g, "")).filter((a) => a && !a.startsWith("-"));
  const files = patterns.flatMap((p) => globSync(p, { cwd: dir })).map((f) => f.split(sep).join("/"));
  return files.includes(TIMES_FILE_CHECK) ? undefined : `\`npm test\` doesn't run ${TIMES_FILE_CHECK}`;
}

async function runCheck(world: object, dir: string): Promise<void> {
  const c = ctx(world);
  const missing = missingFromNpmTest(dir);
  // Recorded, not thrown: the Thens say that `npm test` runs no such check.
  if (missing) {
    c.check = { missing };
    return;
  }
  const { status, out } = await runNode(["--test", `--test-reporter=${REPORTER}`, TIMES_FILE_CHECK], dir);
  const ended = out.split("\n").filter((l) => l.startsWith('{"name":')).map((l) => JSON.parse(l) as Ended);
  c.check = { status, out, ended };
  c.message = ended.filter((t) => !t.passed).map((t) => t.message).join("\n");
}

When("the times file check runs on the file it wrote", long, async function () {
  await runCheck(this, copyOf(this));
});

When("the times file check runs on the repo's own times file, as `npm test` runs it", long, async function () {
  await runCheck(this, repo);
});

When("the times file check runs in that copy, as `npm test` runs it", long, async function () {
  await runCheck(this, copyOf(this));
});

/** How the times file check ended, once it's known to be part of `npm test`. */
function checked(world: object): Output & { ended: Ended[] } {
  const check = need(ctx(world).check, "the times file check never ran");
  if ("missing" in check) assert.fail(`\`npm test\` has no times file check: ${check.missing}`);
  return check;
}

Then("the times file check passes", function () {
  const { status, out, ended } = checked(this);
  assert.equal(status, 0, `the times file check failed:\n${tail(out)}`);
  // A file that holds no test ends as one passing test with the file's own name.
  const tests = ended.filter((t) => !t.name.endsWith(".test.ts"));
  assert.ok(tests.length > 0, `the times file check ran no test:\n${tail(out)}`);
  assert.deepEqual(tests.filter((t) => t.leftOut).map((t) => t.name), [], "the times file check left these tests out");
});

Then("the times file check fails", function () {
  const { status, out, ended } = checked(this);
  assert.notEqual(status, 0, `the times file check passed:\n${tail(out)}`);
  assert.ok(ended.some((t) => !t.passed), `no test of the times file check failed:\n${tail(out)}`);
});

Then("its message names the file {string}", function (file: string) {
  assert.ok(message(this).includes(file), `the message doesn't name ${file}:\n${tail(message(this))}`);
});

Then("its message says the file's times must come from a CI run", function () {
  assert.match(message(this), /\btimes must come from a CI run\b/i, `the message doesn't say the times must come from a CI run:\n${tail(message(this))}`);
});

Then("the repo's own times file names a GitHub Actions run of {string}", function (name: string) {
  const run = readTimes(repo)[CI_RUN];
  const start = `https://github.com/${name}/actions/runs/`;
  assert.ok(typeof run === "string" && run.startsWith(start) && /^\d+(?:\/|$)/.test(run.slice(start.length)), `the times file's "${CI_RUN}" is ${JSON.stringify(run)}, not a run of ${name}`);
});

// ---- sharing the scenarios out ----

const PRACTICE_FEATURE = "features/practice.feature";

Given("two times files that both count {int} seconds for `npm test` and hold these times:", function (unitTests: number, table: DataTable) {
  const rows = table.hashes().map((r) => ({ name: r.scenario!, seconds: Number(r.seconds) }));
  const text = JSON.stringify({ [UNIT_TESTS]: unitTests, [PRACTICE_FEATURE]: Object.fromEntries(rows.map((r) => [r.name, [r.seconds]])) });
  const dir = tempDir(this, "times");
  const files: [string, string] = [join(dir, "first.json"), join(dir, "second.json")];
  for (const file of files) writeFileSync(file, text);
  ctx(this).sharing = { scenarios: rows.map(({ name }) => ({ uri: PRACTICE_FEATURE, name })), files };
});

const sharing = (world: object) => need(ctx(world).sharing, "there are no two times files");

Given("only the first of them names its run, {string}", function (url: string) {
  const [first] = sharing(this).files;
  writeFileSync(first, JSON.stringify({ [CI_RUN]: url, ...(JSON.parse(readFileSync(first, "utf8")) as object) }));
});

Given("the suite also holds a scenario {string} that neither file has a time for", function (name: string) {
  const { scenarios, files } = sharing(this);
  for (const file of files) assert.ok(!readFileSync(file, "utf8").includes(JSON.stringify(name)), `${file} has a time for "${name}"`);
  scenarios.push({ uri: PRACTICE_FEATURE, name });
});

When("the scenarios are shared out from each of the two files over each number of machines from {int} to {int}", function (from: number, to: number) {
  const { scenarios, files } = sharing(this);
  const sharesFrom = (timesFile: string, machines: number) => Array.from({ length: machines }, (_, i) => shareOf(scenarios, { machine: i + 1, machines, timesFile }));
  ctx(this).shared = Array.from({ length: to - from + 1 }, (_, i) => from + i).map((machines) => ({ machines, shares: [sharesFrom(files[0], machines), sharesFrom(files[1], machines)] }));
});

Then("for each number of machines, every machine gets the same scenarios from both files", function () {
  const { scenarios } = sharing(this);
  const shared = need(ctx(this).shared, "nothing was shared out");
  assert.ok(shared.length > 0, "nothing was shared out");
  for (const { machines, shares: [named, unnamed] } of shared) {
    assert.deepEqual(named, unnamed, `over ${machines} machines, the two files share the scenarios out differently`);
    assert.deepEqual(named.flat().map((s) => s.name).sort(), scenarios.map((s) => s.name).sort(), `over ${machines} machines, not every scenario went to exactly one`);
  }
});
