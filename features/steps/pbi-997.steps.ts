// Step definitions for features/pbi-997-990-scenarios-on-branches-behind-main.feature.
//
// "The #990 scenarios" are features/pbi-990-main-green-after-1ba833e.feature's scenarios not tagged @local. "CI runs
// the #990 scenarios on that branch" runs them with cucumber-js, as CI's `npm run bdd -- --tags "not @local"` would,
// in a scratch clone of the repo whose history and origin/main the Givens set up. Every branch starts from "the base":
// the repo's files as they stand, the #990 feature and its steps included, committed on top of this branch's HEAD, so
// the base holds #971's fix, 1ba833e.
//
// - "an item branch that holds #971's deadlock fix and one commit of its own": HEAD is the base plus a commit that adds
//   a note and touches no deadlock code; origin/main is the base plus the newer commits the next Given names, each
//   adding a note of its own.
// - "an item branch whose history doesn't hold #971's deadlock fix": HEAD is a commit with the base's files whose
//   parent is 1ba833e's parent, so its history doesn't hold 1ba833e; origin/main is the base, which holds it.
// - "a branch that is main as it stands": HEAD and origin/main are both the base.
//
// The same history gives the same run, so the suite runs each history once, whichever worker meets it first, and
// scenarios that share it, in any worker, read that run.
// The nested run takes one of the suite's nested-run slots (features/support/nested-runs.ts), as other nested runs do.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { DEADLOCK } from "../../src/bdd/deadlock.ts";
import { processIdentity } from "../../src/bdd/process-identity.ts";
import { inNestedSlot } from "../support/nested-runs.ts";
import { cleanEnv, run } from "./pbi-390.steps.ts";
import type { Outcome } from "./pbi-649.steps.ts";

const repo = process.cwd();
const FIX = "1ba833e";
const FEATURE_990 = "features/pbi-990-main-green-after-1ba833e.feature";
const RUN_LIMIT_MS = 90 * 60_000;
const ciRun = { timeout: RUN_LIMIT_MS + 10 * 60_000 };

type History = { kind: "behind"; newer: number } | { kind: "without-fix" } | { kind: "main" };
type Verdict = { name: string; status: string; failure?: string };
type CiRun = { out: Outcome; verdicts: Verdict[] };
type Ctx = { kind?: "with-fix" | "without-fix" | "main"; newer?: number; originHoldsFix?: boolean; ci?: CiRun };

function ctx(world: object): Ctx {
  const w = world as { pbi997?: Ctx };
  w.pbi997 ??= {};
  return w.pbi997;
}

const tail = (out: string, n = 40) => out.split("\n").slice(-n).join("\n");

function git(args: string[], cwd = repo): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
}

const isAncestor = (a: string, b: string, cwd: string) => {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", a, b], { cwd, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

/** The scenario names in the #990 feature that CI runs: those not tagged @local, the feature's or the scenario's. */
function ciScenarios990(): string[] {
  const lines = readFileSync(join(repo, FEATURE_990), "utf8").split("\n");
  const names: string[] = [];
  let tags: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith("@")) tags.push(...line.split(/\s+/));
    else if (/^Scenario( Outline)?:/.test(line)) {
      if (!tags.includes("@local")) names.push(line.replace(/^Scenario( Outline)?:\s*/, ""));
      tags = [];
    } else if (line && !line.startsWith("#")) tags = [];
  }
  return names;
}

// ---- the scratch clone ----

function scratchClone(history: History): string {
  const dir = mkdtempSync(join(tmpdir(), "pbi997-clone-"));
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
  const g = (args: string[]) => git(["-c", "user.name=pbi-997", "-c", "user.email=pbi-997@example.invalid", ...args], dir);
  const note = (path: string, text: string, message: string) => {
    mkdirSync(join(dir, "notes"), { recursive: true });
    writeFileSync(join(dir, path), text);
    g(["add", path]);
    g(["commit", "--quiet", "--no-verify", "-m", message]);
  };

  g(["reset", "--quiet"]);
  g(["add", "-A"]);
  g(["commit", "--quiet", "--allow-empty", "--no-verify", "-m", "the base: the repo as it stands"]);
  const base = g(["rev-parse", "HEAD"]).trim();
  assert.ok(isAncestor(FIX, base, dir), `the base doesn't hold ${FIX}`);

  if (history.kind === "main") {
    g(["update-ref", "refs/remotes/origin/main", base]);
  } else if (history.kind === "behind") {
    g(["checkout", "--quiet", "-B", "mainline", base]);
    for (let i = 1; i <= history.newer; i++) note(`notes/main-${i}.txt`, `main's newer commit ${i}.\n`, `main's newer commit ${i}`);
    g(["update-ref", "refs/remotes/origin/main", "HEAD"]);
    g(["checkout", "--quiet", "-B", "item", base]);
    note("notes/item.txt", "The item's own change.\n", "The item's own commit");
    const touched = g(["diff", "--name-only", base, "HEAD"]).split("\n").filter(Boolean);
    const deadlock = [...DEADLOCK.fixFiles, DEADLOCK.regressionTest.trim(), "src/bdd/deadlock.ts"];
    assert.deepEqual(touched.filter((f) => deadlock.includes(f)), [], "the branch's own commit touches deadlock code");
    assert.ok(!isAncestor("origin/main", "HEAD", dir), "the branch holds origin/main");
    assert.equal(g(["rev-list", "--count", "HEAD..origin/main"]).trim(), String(history.newer), "origin/main isn't the set number of commits ahead");
  } else {
    g(["update-ref", "refs/remotes/origin/main", base]);
    const tree = g(["rev-parse", `${base}^{tree}`]).trim();
    const lone = g(["commit-tree", tree, "-p", `${FIX}^`, "-m", "An item branch without #971's fix"]).trim();
    g(["checkout", "--quiet", "-B", "item", lone]);
    assert.ok(!isAncestor(FIX, "HEAD", dir), `the branch holds ${FIX}`);
  }
  return dir;
}

/** Each scenario's verdict and the message of its first step that didn't pass, from a cucumber messages report. */
function readVerdicts(report: string): Verdict[] {
  const pickles = new Map<string, string>();
  const cases = new Map<string, string>();
  const started = new Map<string, string>();
  const results = new Map<string, { status: string; message?: string }[]>();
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
      results.set(id, [...(results.get(id) ?? []), m.testStepFinished.testStepResult]);
    }
  }
  const verdicts = new Map<string, Verdict>();
  for (const [id, tc] of started) {
    const name = pickles.get(cases.get(tc) ?? "") ?? "?";
    const steps = results.get(id) ?? [];
    const bad = steps.find((r) => r.status !== "PASSED");
    verdicts.set(name, { name, status: steps.length === 0 ? "NO RESULT" : bad ? bad.status : "PASSED", failure: bad?.message });
  }
  return [...verdicts.values()];
}

async function runCi(history: History): Promise<CiRun> {
  const dir = scratchClone(history);
  try {
    const report = join(dir, "reports", "pbi997.ndjson");
    const bin = join(dir, "node_modules", "@cucumber", "cucumber", "bin", "cucumber.js");
    const args = [
      bin,
      "--import", "features/support/**/*.ts",
      "--import", "features/steps/**/*.ts",
      "--format", `message:${report}`,
      "--format", "progress",
      "--parallel", "2",
      "--force-exit",
      "--tags", "not @local",
      FEATURE_990,
    ];
    const out = await inNestedSlot(() => run(process.execPath, args, dir, cleanEnv(null), RUN_LIMIT_MS));
    const verdicts = readVerdicts(existsSync(report) ? readFileSync(report, "utf8") : "");
    console.log(`[pbi-997] ${JSON.stringify(history)}: ${out.stopped ? "killed at its time limit" : `exit ${out.status}`}`);
    for (const v of verdicts) console.log(`[pbi-997]   ${v.status}: ${v.name}${v.failure ? ` (${v.failure.split("\n")[0]})` : ""}`);
    return { out, verdicts };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// cucumber-js runs its workers as threads of one process, each with its own module state, so a Map alone would run a
// history once per worker that meets it, each run holding a nested-run slot for a minute or more. The workers share
// each history's run through a temp directory of the process's own (src/bdd/process-identity.ts), as the nested-run
// slots do: the worker whose mkdir of the history's directory succeeds runs it and writes the result there, and the
// others read that result once it's written. A run that throws writes its error, so no worker waits on it for good.
const SHARED = join(tmpdir(), `pbi997-runs-${processIdentity()}`);
const runs = new Map<string, Promise<CiRun>>();

async function sharedRun(history: History): Promise<CiRun> {
  const key = history.kind === "behind" ? `behind-${history.newer}` : history.kind;
  const dir = join(SHARED, key);
  const result = join(dir, "result.json");
  mkdirSync(SHARED, { recursive: true });
  let mine = true;
  try {
    mkdirSync(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    mine = false;
  }
  if (mine) {
    let written: { ok: CiRun } | { error: string };
    try {
      written = { ok: await runCi(history) };
    } catch (e) {
      written = { error: e instanceof Error ? (e.stack ?? e.message) : String(e) };
    }
    writeFileSync(`${result}.tmp`, JSON.stringify(written));
    renameSync(`${result}.tmp`, result);
  }
  while (!existsSync(result)) await new Promise((r) => setTimeout(r, 500));
  const read = JSON.parse(readFileSync(result, "utf8")) as { ok: CiRun } | { error: string };
  if ("error" in read) throw new Error(`the run of ${JSON.stringify(history)} failed: ${read.error}`);
  return read.ok;
}

function ciOn(history: History): Promise<CiRun> {
  const key = JSON.stringify(history);
  if (!runs.has(key)) runs.set(key, sharedRun(history));
  return runs.get(key)!;
}

function history(world: object): History {
  const c = ctx(world);
  assert.ok(c.kind, "no branch was set up");
  if (c.kind === "main") return { kind: "main" };
  if (c.kind === "without-fix") {
    assert.ok(c.originHoldsFix, "origin/main wasn't set to hold the fix");
    return { kind: "without-fix" };
  }
  assert.ok(c.newer && c.newer > 0, "origin/main wasn't set ahead of the branch");
  return { kind: "behind", newer: c.newer };
}

function ci(world: object): CiRun {
  const r = ctx(world).ci;
  assert.ok(r, "CI didn't run the #990 scenarios");
  return r;
}

function verdictOf(world: object, name: string): Verdict {
  const v = ci(world).verdicts.find((x) => x.name === name);
  assert.ok(v, `the run has no verdict for "${name}"`);
  return v;
}

const saysBehindMain = (msg: string) => /doesn't hold (origin\/)?main\b/i.test(msg);
const saysFixMissing = (msg: string) =>
  msg.split("\n").some((l) => /\bbranch\b/i.test(l) && /doesn't hold/i.test(l) && l.includes("#971") && l.includes(FIX));

// ---- Givens ----

Given("an item branch that holds #971's deadlock fix and one commit of its own that touches no deadlock code", function () {
  assert.ok(isAncestor(FIX, "HEAD", repo), `this repo's HEAD doesn't hold ${FIX}, so no branch holding it can be cut`);
  ctx(this).kind = "with-fix";
});

Given("origin\\/main has one newer commit that the branch doesn't hold", function () {
  assert.equal(ctx(this).kind, "with-fix");
  ctx(this).newer = 1;
});

Given("origin\\/main has {int} newer commits that the branch doesn't hold", function (n: number) {
  assert.equal(ctx(this).kind, "with-fix");
  ctx(this).newer = n;
});

Given("an item branch whose history doesn't hold #971's deadlock fix", function () {
  assert.ok(git(["rev-parse", "--verify", "--quiet", `${FIX}^^{commit}`]).trim(), `${FIX}^ isn't in the repo`);
  ctx(this).kind = "without-fix";
});

Given("origin\\/main holds #971's deadlock fix", function () {
  assert.equal(ctx(this).kind, "without-fix");
  ctx(this).originHoldsFix = true;
});

Given("a branch that is main as it stands, so origin\\/main and the branch are the same commit", function () {
  assert.equal(ctx(this).kind, undefined, "a branch was already set up");
  assert.ok(isAncestor(FIX, "HEAD", repo), `this repo's HEAD doesn't hold ${FIX}, so main as it stands can't be built from it`);
  ctx(this).kind = "main";
});

// ---- Whens ----

When("CI runs the #990 scenarios on that branch", ciRun, async function () {
  const r = await ciOn(history(this));
  assert.ok(!r.out.stopped, `the run was killed at its time limit:\n${tail(r.out.out)}`);
  assert.ok(r.verdicts.length > 0, `the run reported no scenario:\n${tail(r.out.out)}`);
  ctx(this).ci = r;
});

// ---- Thens ----

Then("every one of the #990 scenarios passes", function () {
  const r = ci(this);
  const expected = ciScenarios990();
  assert.ok(expected.length > 0, `${FEATURE_990} has no scenario CI runs`);
  const verdicts = expected.map((name) => r.verdicts.find((v) => v.name === name) ?? { name, status: "NOT RUN" });
  const bad = verdicts.filter((v) => v.status !== "PASSED");
  assert.deepEqual(bad.map((v) => `${v.status}: ${v.name}${v.failure ? `\n  ${v.failure.split("\n").slice(0, 5).join("\n  ")}` : ""}`), []);
});

Then("no failure says the branch doesn't hold origin\\/main", function () {
  const said = ci(this).verdicts.filter((v) => v.failure && saysBehindMain(v.failure));
  assert.deepEqual(said.map((v) => `${v.name}: ${v.failure!.split("\n")[0]}`), [], "failures say the branch doesn't hold origin/main");
});

Then("the scenario {string} passes", function (name: string) {
  const v = verdictOf(this, name);
  assert.equal(v.status, "PASSED", `"${name}" ${v.status}: ${v.failure ?? ""}`);
});

Then("the scenario {string} fails", function (name: string) {
  const v = verdictOf(this, name);
  assert.equal(v.status, "FAILED", `"${name}" ${v.status}: ${v.failure ?? ""}`);
});

const FOUR = [
  "On main as it stands with the fix merged, the scenario that takes the fix out passes",
  "On main, each source file the fix changed is put back as it stood before the fix",
  "On main, the deadlock's regression test hangs or fails against the copy without the fix",
  "A file named as one the fix changed, which the fix never changed, still fails the scenario, and only that file is named",
];

Then("each of those failures says the branch doesn't hold #971's deadlock fix, 1ba833e", function () {
  const wrong = FOUR.map((name) => verdictOf(this, name)).filter((v) => v.status !== "FAILED" || !saysFixMissing(v.failure ?? ""));
  assert.deepEqual(wrong.map((v) => `${v.name}: ${v.status}${v.failure ? `: ${v.failure.split("\n")[0]}` : ""}`), [], "failures that don't say the branch doesn't hold #971's fix, 1ba833e");
});
