// Step definitions for features/pbi-990-main-green-after-1ba833e.feature.
//
// "The fix" is #971's deadlock fix, merged to main as 1ba833e, so "before the fix" is 1ba833e's parent. The files the
// fix changed, and the deadlock's regression test, are what src/bdd/deadlock.ts's DEADLOCK names. "The copy of the
// code without the fix, as that scenario makes it" is what src/bdd/deadlock.ts's putBackWithoutFix makes of a copy of
// the repo, which features/pbi-649-bdd-run-never-hangs.feature's scenario "The deadlock's regression test hangs or
// fails once the fix is taken out" makes its scratch copy with.
//
// "The suite runs the scenario" runs that one scenario with cucumber-js, in one worker, in a scratch clone of the repo:
// its history is the repo's, its files are the repo's as they stand, committed as main, so origin/main and HEAD are
// that commit, as on main once this item merges. "The code as main holds it now, with #971's deadlock fix merged"
// asks only that the branch holds the fix, 1ba833e, so a branch behind origin/main that holds it runs these scenarios
// as main does (#997). On "an item's branch cut from main", HEAD is one commit on top of it, which adds a note and
// touches no deadlock code. "The list of files the fix changed also names README.md" adds
// README.md to DEADLOCK.fixFiles in the clone's src/bdd/deadlock.ts. The nested run takes one of the suite's nested-run
// slots (features/support/nested-runs.ts), as other nested runs do.
//
// The @regression scenarios run CI's commands (.github/workflows/ci.yml, prose.yml) in a scratch copy of the repo, so
// a build never writes over the files this run serves.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, appendFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { DEADLOCK, missingFix, putBackWithoutFix, type WithoutFix } from "../../src/bdd/deadlock.ts";
import { inNestedSlot } from "../support/nested-runs.ts";
import { cleanEnv, ctx as pbi390, run, runInScratch, scratchRepo, type Run } from "./pbi-390.steps.ts";
import { describeOutcome, passed, runRegression, tally, testsFailed, testsRan, type Outcome } from "./pbi-649.steps.ts";

const repo = process.cwd();
const FIX = "1ba833e";
const SCENARIO = "The deadlock's regression test hangs or fails once the fix is taken out";
const FEATURE = "features/pbi-649-bdd-run-never-hangs.feature";
const NESTED_LIMIT_MS = 15 * 60_000;
const nested = { timeout: NESTED_LIMIT_MS + 5 * 60_000 };

type Nested = { out: Outcome; report: string; verdict?: string; failure?: string };
type Ctx = {
  branch?: boolean;
  extraFixFiles: string[];
  nested?: Nested;
  copy?: { dir: string; made: WithoutFix };
  regression?: Outcome;
  checks?: { name: string; out: Outcome }[];
  suite?: Run;
};

export function ctx(world: object): Ctx {
  const w = world as { pbi990?: Ctx };
  w.pbi990 ??= { extraFixFiles: [] };
  return w.pbi990;
}

const tail = (out: string, n = 30) => out.split("\n").slice(-n).join("\n");

function git(args: string[], cwd = repo): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
}

const isAncestor = (a: string, b: string, cwd = repo) => {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", a, b], { cwd, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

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

const regressionTest = () => DEADLOCK.regressionTest.trim();
const fixSources = () => DEADLOCK.fixFiles.filter((f) => f !== regressionTest());

function beforeFix(file: string): string | null {
  try {
    return git(["show", `${FIX}^:${file}`]);
  } catch {
    return null;
  }
}

// ---- the scratch clone ----

/** A clone of the repo with its history, whose main and HEAD are the repo's files as they stand (see the top). */
function scratchClone(world: object): string {
  const c = ctx(world);
  const dir = mkdtempSync(join(tmpdir(), "pbi990-clone-"));
  pbi390(world).cleanup.push(dir);
  execFileSync("git", ["clone", "--quiet", "--shared", "--no-checkout", repo, dir], { stdio: "ignore" });
  const skip = new Set(["node_modules", ".git", "reports", "wt", ".aspire"]);
  cpSync(repo, dir, {
    recursive: true,
    filter: (src) => {
      const parts = relative(repo, src).split(sep);
      return !skip.has(parts[0]!) && !parts.includes("node_modules");
    },
  });
  symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"), "dir");
  appendFileSync(join(dir, ".git", "info", "exclude"), "/node_modules\n");
  const g = (args: string[]) => git(["-c", "user.name=pbi-990", "-c", "user.email=pbi-990@example.invalid", ...args], dir);
  g(["reset", "--quiet"]);
  g(["add", "-A"]);
  g(["commit", "--quiet", "--allow-empty", "--no-verify", "-m", "main as it stands"]);
  g(["update-ref", "refs/remotes/origin/main", "HEAD"]);
  if (c.branch) {
    mkdirSync(join(dir, "notes"), { recursive: true });
    writeFileSync(join(dir, "notes", "later-item.txt"), "A later item's own change.\n");
    g(["add", "notes/later-item.txt"]);
    g(["commit", "--quiet", "--no-verify", "-m", "A later item's own commit"]);
    const touched = g(["diff", "--name-only", "origin/main", "HEAD"]).split("\n").filter(Boolean);
    const deadlock = [...DEADLOCK.fixFiles, regressionTest(), "src/bdd/deadlock.ts"];
    assert.deepEqual(touched.filter((f) => deadlock.includes(f)), [], "the branch's own commit touches deadlock code");
  }
  if (c.extraFixFiles.length > 0) {
    appendFileSync(join(dir, "src", "bdd", "deadlock.ts"), `\nDEADLOCK.fixFiles.push(${c.extraFixFiles.map((f) => JSON.stringify(f)).join(", ")});\n`);
  }
  return dir;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The FAILED step's whole message and the verdict of the scenario named `name` in a cucumber messages report. */
function readNested(report: string, name: string): { count: number; verdict?: string; failure?: string } {
  const pickles = new Map<string, string>();
  const cases = new Map<string, string>();
  const started = new Map<string, string>();
  const statuses = new Map<string, { status: string; message?: string }[]>();
  for (const line of report.split("\n")) {
    if (!line.trim()) continue;
    let m: Record<string, any>;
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

async function runNested(world: object): Promise<void> {
  const dir = scratchClone(world);
  const report = join(dir, "reports", "pbi990.ndjson");
  const bin = join(dir, "node_modules", "@cucumber", "cucumber", "bin", "cucumber.js");
  const args = [
    bin,
    "--import", "features/support/**/*.ts",
    "--import", "features/steps/**/*.ts",
    "--format", `message:${report}`,
    "--format", "progress",
    "--parallel", "1",
    "--force-exit",
    "--name", `^${escape(SCENARIO)}$`,
    FEATURE,
  ];
  const out = await inNestedSlot(() => run(process.execPath, args, dir, cleanEnv(null), NESTED_LIMIT_MS));
  const text = existsSync(report) ? readFileSync(report, "utf8") : "";
  const r = readNested(text, SCENARIO);
  console.log(`[pbi-990] "${SCENARIO}": ${out.stopped ? "killed at its time limit" : `exit ${out.status}`}, ${r.verdict ?? "not run"}${r.failure ? `: ${r.failure.split("\n")[0]}` : ""}`);
  ctx(world).nested = { out, report: text, verdict: r.verdict, failure: r.failure };
  assert.equal(r.count, 1, `the nested run ran "${SCENARIO}" ${r.count} times:\n${tail(out.out)}`);
}

function nestedRun(world: object): Nested {
  const n = ctx(world).nested;
  assert.ok(n, "the scenario didn't run");
  return n;
}

// ---- Givens ----

// What these scenarios need is the fix, not main's newest commit (#997): an item branch cut before main moved on holds
// the fix but not origin/main, and runs them as main would.
Given("the code as main holds it now, with #971's deadlock fix merged", function () {
  const missing = missingFix(repo);
  assert.equal(missing, null, missing ?? "");
});

// CI runs one of #1072's scenarios that starts here, so this too asks for the fix and not for main's newest commit.
Given("the code as main holds it now", function () {
  const missing = missingFix(repo);
  assert.equal(missing, null, missing ?? "");
});

Given("an item's branch cut from main as main holds it now, with one commit of its own that touches no deadlock code", function () {
  const main = mainRef();
  assert.ok(isAncestor(FIX, main), `${main} doesn't hold ${FIX}, #971's merge`);
  ctx(this).branch = true;
});

Given("the list of files the fix changed also names {string}, which the fix never changed", function (file: string) {
  assert.ok(existsSync(join(repo, file)), `${file} isn't in the repo`);
  assert.equal(git(["diff", "--name-only", `${FIX}^`, FIX, "--", file]).trim(), "", `${FIX} changed ${file}`);
  assert.ok(!DEADLOCK.fixFiles.includes(file), `src/bdd/deadlock.ts already names ${file}`);
  ctx(this).extraFixFiles.push(file);
});

// ---- Whens ----

When("the suite runs the scenario {string}", nested, async function (name: string) {
  assert.equal(name, SCENARIO);
  await runNested(this);
});

When("the suite runs the scenario {string} on that branch", nested, async function (name: string) {
  assert.equal(name, SCENARIO);
  assert.ok(ctx(this).branch, "no branch was cut");
  await runNested(this);
});

When("the copy of the code without the fix is made, as that scenario makes it", function () {
  const dir = scratchRepo(this);
  const made = putBackWithoutFix(repo, dir);
  assert.ok(existsSync(dir), `the copy at ${dir} wasn't made`);
  assert.ok(made.putBack.length > 0, `putBackWithoutFix put back none of the fix's files: ${made.problems.join("; ")}`);
  ctx(this).copy = { dir, made };
});

When("the deadlock's regression test runs against that copy, stopped after {int} minutes if it hasn't ended", { timeout: 15 * 60_000 }, async function (minutes: number) {
  const c = ctx(this);
  assert.ok(c.copy, "no copy was made");
  assert.ok(existsSync(join(c.copy.dir, regressionTest())), `the copy holds no ${regressionTest()}`);
  c.regression = await runRegression(c.copy.dir, minutes * 60_000);
  console.log(`[pbi-990] regression test against the copy without the fix: ${describeOutcome(c.regression)}`);
});

When("the type check, the build, the unit tests and the prose lint each run, as CI runs them", { timeout: 60 * 60_000 }, async function () {
  const dir = scratchRepo(this);
  const env = cleanEnv(null);
  const docs = git(["ls-files", "*.md", "*.html"]).split("\n").filter(Boolean);
  const commands: [string, string, string[]][] = [
    ["the type check", "npm", ["run", "typecheck"]],
    ["the build", "npm", ["run", "--if-present", "build"]],
    ["the unit tests", "npm", ["test"]],
    ["the prose lint", process.execPath, ["scripts/prose-lint.mjs", ...docs]],
  ];
  const checks: { name: string; out: Outcome }[] = [];
  for (const [name, command, args] of commands) {
    const out = await run(command, args, dir, env, 20 * 60_000);
    console.log(`[pbi-990] ${name}: ${out.stopped ? "killed at its time limit" : `exit ${out.status}`} after ${Math.round((out.ms ?? 0) / 1000)} seconds`);
    checks.push({ name, out });
  }
  for (const { name, out } of checks) {
    assert.ok(out.stopped || out.status !== null, `${name} neither finished nor was stopped at its time limit`);
  }
  ctx(this).checks = checks;
});

When("the owner runs `npm run bdd -- --tags \"not @local\"`, as CI runs it", { timeout: 6 * 60 * 60_000 }, async function () {
  const suite = await runInScratch(this, ["--tags", "not @local"], null);
  assert.ok(suite.stopped || suite.status !== null, "the suite run neither finished nor was stopped at its time limit");
  assert.ok(suite.report.length > 0, `the suite run wrote no report:\n${tail(suite.out)}`);
  ctx(this).suite = suite;
});

// ---- Thens: the scenario that takes the fix out ----

Then("that scenario passes", function () {
  // PBI 876's and PBI 815's scenarios word their Then alike, and leave how to judge their own nested run on the world.
  const other = (this as { thatScenarioPasses?: () => void }).thatScenarioPasses;
  if (other) return other();
  const n = nestedRun(this);
  assert.equal(n.verdict, "PASSED", `"${SCENARIO}" ${n.verdict}: ${n.failure ?? tail(n.out.out)}`);
});

Then("that scenario fails", function () {
  // PBI 815's scenarios word their Then alike, and leave how to judge their own nested run on the world.
  const other = (this as { thatScenarioFails?: () => void }).thatScenarioFails;
  if (other) return other();
  const n = nestedRun(this);
  assert.equal(n.verdict, "FAILED", `"${SCENARIO}" ${n.verdict}${n.failure ? `: ${n.failure}` : ""}`);
});

Then("its failure names {string} as a file the fix never changed", function (file: string) {
  const failure = nestedRun(this).failure ?? "";
  const lines = failure.split("\n").filter((l) => l.includes(file));
  assert.ok(lines.some((l) => /never changed/i.test(l)), `the failure doesn't name ${file} as a file the fix never changed:\n${failure}`);
});

Then("its failure names no other file", function () {
  const failure = nestedRun(this).failure ?? "";
  const others = [...DEADLOCK.fixFiles, regressionTest()].filter((f) => failure.includes(f));
  assert.deepEqual(others, [], `the failure names other files:\n${failure}`);
});

// ---- Thens: the copy without the fix ----

function copy(world: object): { dir: string; made: WithoutFix } {
  const c = ctx(world).copy;
  assert.ok(c, "no copy was made");
  return c;
}

Then("each source file the fix changed is put back in the copy", function () {
  const { made } = copy(this);
  assert.ok(fixSources().length > 0, "src/bdd/deadlock.ts names no source file the fix changed");
  assert.deepEqual(made.problems, [], "files the fix changed couldn't be put back");
  assert.deepEqual([...made.putBack].sort(), [...fixSources()].sort(), "the files put back aren't the source files the fix changed");
});

Then("each file put back holds its content from before the fix, which differs from what main holds now", function () {
  const { dir, made } = copy(this);
  assert.ok(made.putBack.length > 0, "no file was put back");
  for (const file of fixSources()) {
    const old = beforeFix(file);
    assert.ok(old !== null, `${file} isn't in ${FIX}^, before the fix`);
    const now = readFileSync(join(repo, file), "utf8");
    assert.notEqual(old, now, `${file} before the fix is what main holds now`);
    assert.equal(readFileSync(join(dir, file), "utf8"), old, `${file} in the copy isn't as it stood before the fix`);
  }
});

Then("the deadlock's regression test is kept in the copy as main holds it", function () {
  const { dir } = copy(this);
  const file = regressionTest();
  assert.ok(existsSync(join(dir, file)), `the copy holds no ${file}`);
  assert.equal(readFileSync(join(dir, file), "utf8"), readFileSync(join(repo, file), "utf8"), `${file} in the copy isn't as main holds it`);
});

Then("the regression test did not pass against the copy", function () {
  const r = ctx(this).regression;
  assert.ok(r, "the regression test didn't run against the copy");
  assert.ok(!passed(r), `the regression test passed against the copy without the fix: ${describeOutcome(r)}`);
});

Then("it either was stopped while still blocked or ended with a failing test", function () {
  const r = ctx(this).regression;
  assert.ok(r, "the regression test didn't run against the copy");
  if (r.stopped) return;
  assert.ok(r.status !== 0 && r.status !== null, `the regression test exited ${r.status}`);
  assert.ok(testsRan(r.out) > 0 && (testsFailed(r.out) ?? 0) > 0, `the regression test didn't end with a failing test:\n${tail(r.out, 20)}`);
});

// ---- Thens: CI's other checks ----

Then("each of them passes", function () {
  const checks = ctx(this).checks ?? [];
  assert.equal(checks.length, 4, "not every check ran");
  const bad = checks.filter((c) => c.out.stopped || c.out.status !== 0);
  assert.deepEqual(bad.map((c) => `${c.name}: ${c.out.stopped ? "killed at its time limit" : `exit ${c.out.status}`}\n${tail(c.out.out)}`), []);
});

Then("the run exits 0, with no scenario failed", function () {
  const r = ctx(this).suite;
  assert.ok(r, "the suite didn't run");
  const t = tally(r.report);
  assert.equal(t.failed, 0, `${t.failed} scenarios failed:\n${tail(r.out)}`);
  assert.equal(r.status, 0, `the run exited ${r.status}:\n${tail(r.out)}`);
});

Then("the owner is told how many scenarios passed, failed and were skipped", function () {
  const r = ctx(this).suite;
  assert.ok(r, "the suite didn't run");
  const t = tally(r.report);
  assert.ok(t.passed + t.failed + t.skipped + t.other > 0, `the run wrote no scenario to its report:\n${tail(r.out)}`);
  console.log(`[pbi-990] the whole suite: exit ${r.status}, ${t.passed} passed, ${t.failed} failed, ${t.skipped} skipped`);
});
