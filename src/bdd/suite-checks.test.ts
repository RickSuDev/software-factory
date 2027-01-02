import { AstBuilder, compile, GherkinClassicTokenMatcher, Parser } from "@cucumber/gherkin";
import { IdGenerator } from "@cucumber/messages";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { isStepFileOf, isTestTooling, withoutSuiteChecks, type SuiteScenario } from "./suite-checks.ts";

const root = mkdtempSync(join(tmpdir(), "suite-checks-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

const STEADY = "features/pbi-2-steady.feature";
const DESK = "features/pbi-1-desk.feature";
const newId = IdGenerator.incrementing();
function scenariosOf(uri: string, text: string): SuiteScenario[] {
  const gherkinDocument = { ...new Parser(new AstBuilder(newId), new GherkinClassicTokenMatcher()).parse(text), uri };
  return compile(gherkinDocument, uri, newId).map((pickle) => ({ pickle, gherkinDocument }));
}
const suite = [
  ...scenariosOf(DESK, "Feature: Desk\n  Scenario: Opens\n    Given a\n  Scenario: Is steady\n    Given a\n"),
  ...scenariosOf(STEADY, "Feature: Steady\n  Scenario: Is steady\n    Given a\n  Rule: r\n    Scenario Outline: Row <n>\n      Given <n>\n      Examples:\n        | n |\n        | 1 |\n        | 2 |\n"),
];
const list = { [STEADY]: ["Is steady", "Row <n>"] };

/** `env` without what an outer git or CI run hands on. */
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:GITHUB_|GIT_)/i.test(k)));
const ci = (ref = "refs/heads/factory/pbi-1-r1") => ({ ...clean, GITHUB_ACTIONS: "true", GITHUB_REF: ref });
function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, env: clean, stdio: "pipe" });
}

/** A repo whose branch, cut from origin/main, holds a commit that adds `files`. */
function repoWith(...files: string[]): string {
  const dir = mkdtempSync(join(root, "repo-"));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "commit", "-q", "--allow-empty", "-m", "main");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  for (const f of files) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), "x\n");
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--allow-empty", "-m", "branch");
  return dir;
}
function run(cwd: string, env: NodeJS.ProcessEnv = ci(), scenarios = suite) {
  const { kept, says } = withoutSuiteChecks(scenarios, { cwd, env, list });
  return { kept: kept.map((s) => s.pickle.name), says };
}
const ALL = ["Opens", "Is steady", "Is steady", "Row 1", "Row 2"];

test("a branch that changes no test tooling leaves out the listed scenarios, an outline's rows each as one", () => {
  // The other feature's scenario shares its name with a listed one.
  assert.deepEqual(run(repoWith("src/worker/desk.ts")), {
    kept: ["Opens", "Is steady"],
    says: "the list left out 3 scenarios of the suite, because the branch doesn't change the test tooling",
  });
});

test("a branch that changes a listed scenario's own files keeps that feature's scenarios", () => {
  for (const file of [STEADY, "features/steps/pbi-2.steps.ts", "features/steps/pbi-2-more.steps.ts"]) {
    assert.deepEqual(run(repoWith(file)), { kept: ALL, says: "the list left out no scenario, because the branch changes the listed scenarios' own files" });
  }
});

test("a branch that changes the test tooling keeps every scenario, one whose path git would quote included", () => {
  for (const file of ["src/bdd/run.ts", "src/bdd/fixtures/é.txt"]) {
    assert.deepEqual(run(repoWith("src/a.ts", file)), { kept: ALL, says: "the list left out no scenario, because the branch changes the test tooling" });
  }
});

test("a branch with an empty diff keeps every scenario, as one whose tooling change landed on main between two machines' checkouts", () => {
  const empty = { kept: ALL, says: "the list left out no scenario, because nothing differs between the branch and its merge base with origin/main" };
  assert.deepEqual(run(repoWith()), empty);
  const landed = repoWith("src/bdd/run.ts");
  const before = run(landed);
  git(landed, "update-ref", "refs/remotes/origin/main", "HEAD");
  assert.deepEqual(run(landed), empty);
  assert.deepEqual(before.kept, empty.kept);
});

test("a run on main, or on no branch, keeps every scenario", () => {
  const dir = repoWith("src/a.ts");
  assert.deepEqual(run(dir, ci("refs/heads/main")), { kept: ALL, says: "the list left out no scenario, because this is a run on main" });
  assert.deepEqual(run(dir, ci("refs/tags/v1")), { kept: ALL, says: "the list left out no scenario, because this run is on no branch" });
});

test("a run outside GitHub Actions keeps every scenario and says nothing", () => {
  assert.deepEqual(run(repoWith("src/a.ts"), { ...clean, GITHUB_REF: "refs/heads/x" }), { kept: ALL, says: undefined });
});

test("a run that holds no listed scenario says so", () => {
  const desk = suite.filter((s) => s.pickle.uri === DESK);
  assert.deepEqual(run(repoWith("src/a.ts"), ci(), desk), { kept: ["Opens", "Is steady"], says: "the list left out no scenario, because the run selects no listed scenario" });
});

test("a branch whose changes can't be read keeps every scenario, and the line gives the reason", () => {
  const unread = "the list left out no scenario, because what the branch changes couldn't be read: ";
  const noMain = repoWith("src/a.ts");
  git(noMain, "update-ref", "-d", "refs/remotes/origin/main");
  const unrelated = repoWith("src/a.ts");
  git(unrelated, "checkout", "-q", "--orphan", "other");
  git(unrelated, "commit", "-q", "--allow-empty", "-m", "other");
  for (const [dir, why] of [
    [noMain, /^there is no origin\/main in this checkout$/],
    [unrelated, /^the history holds no merge base of origin\/main and HEAD$/],
    [mkdtempSync(join(root, "bare-")), /not a git repository/],
  ] as const) {
    const { kept, says } = run(dir, { ...ci(), GIT_CEILING_DIRECTORIES: root });
    assert.deepEqual(kept, ALL);
    assert.ok(says !== undefined && says.startsWith(unread) && !says.includes("\n"), says ?? "it said nothing");
    assert.match(says.slice(unread.length), why);
  }
  assert.match(run(noMain, { ...ci(), PATH: "" }).says ?? "", /couldn't be read: .*git/);
});

test("the test tooling is the suite's code, its support code, the scripts that run it and its configuration", () => {
  for (const f of [
    "src/bdd/run.ts", "features/support/a/b.ts", "scripts/bdd.ts", "scripts/bdd-repeat.ts", "scripts/fetch-test-images.ts", "scripts/coverage.ts",
    "package.json", "package-lock.json", "cucumber.json", "cucumber.mjs", ".github/workflows/ci.yml",
  ]) assert.ok(isTestTooling(f), f);
  for (const f of [
    "src/bddx.ts", "features/steps/pbi-1.steps.ts", "scripts/build-spa.ts", "web/package.json", "docs/cucumber.json", ".github/workflows/prose.yml",
  ]) assert.ok(!isTestTooling(f), f);
});

test("a step file belongs to the feature file of its issue number", () => {
  const feature = "features/pbi-900-desk.feature";
  for (const f of ["pbi-900.steps.ts", "pbi-900-report.steps.ts", "pbi-900-helper.ts"]) assert.ok(isStepFileOf(`features/steps/${f}`, feature), f);
  for (const f of ["pbi-9001.steps.ts", "pbi-90.steps.ts", "start-step.steps.ts"]) assert.ok(!isStepFileOf(`features/steps/${f}`, feature), f);
  assert.ok(!isStepFileOf("features/steps/pbi-900.steps.ts", "features/desk.feature"));
});
