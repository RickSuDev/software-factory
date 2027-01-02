// Step definitions for features/pbi-1753-ci-leaves-out-suite-checks-on-branches.feature.
//
// The practice repo. Each scenario builds a git repo in a temp directory: this checkout's package.json, scripts/ and src/
// without the unit tests, the practice feature files, each with a step file of its own, and a small file for each other
// path the scenarios change. Its list is src/bdd/suite-checks-list.ts, written with the practice scenarios marked as
// listed, so `npm run bdd` there runs this checkout's code with the practice list. The Givens that add to the suite come
// before the one that makes the branch, which writes and commits the repo.
//
// CI's checkout is a clone of the practice repo with the pushed branch checked out, as actions/checkout leaves it with
// the whole history. Each machine is a run of `npm run bdd -- --tags "not @local" --shard <machine>/<machines>` there,
// with GitHub Actions' variables for a push. A cell's run has the environment a cell gives its commands (commandEnv),
// and a person's has none of GitHub's variables. What ran is read from each run's Cucumber Messages report.
//
// What the output must say, on one line of each machine's output, and on no more than one:
// - `the list left out <n> scenarios of the suite, because <why>`, with `1 scenario` for one; or
// - `the list left out no scenario, because <why>`. When what the branch changes couldn't be read, `: ` and the reason
//   follow.
//
// This repo's own suite is asked of src/bdd/suite-checks.ts's withoutSuiteChecks and src/bdd/shares.ts's shareOf, as each
// machine asks them, from a git repo that holds a copy of this repo's feature and step files.
//
// The unit tests that check the list are the test files under the copy's src that name SUITE_CHECKS. One of their tests
// is named "each name on the list matches a scenario of the suite".
import { After, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import { AstBuilder, compile, GherkinClassicTokenMatcher, Parser } from "@cucumber/gherkin";
import { IdGenerator, type GherkinDocument } from "@cucumber/messages";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { runNested } from "../../src/bdd/nested-runs.ts";
import { shareOf, TIMES_FILE } from "../../src/bdd/shares.ts";
import { SUITE_CHECKS } from "../../src/bdd/suite-checks-list.ts";
import { withoutSuiteChecks, type SuiteScenario } from "../../src/bdd/suite-checks.ts";
import { commandEnv } from "../../src/cell/engine.ts";
import { cleanEnv, run } from "./pbi-390.steps.ts";

const repo = process.cwd();
const LIST_FILE = "src/bdd/suite-checks-list.ts";
const CI_TAGS = ["--tags", "not @local"];
const RUN_LIMIT_MS = 10 * 60_000;
/** Two runs of the practice suite, or a copy of the repo and its git commands, on a busy machine. */
const long = { timeout: 3 * RUN_LIMIT_MS };

/** A scenario of the practice suite: `name` as its feature file writes it, and the names its rows run under. */
type Practice = { file: string; name: string; rows?: string[]; local: boolean; listed: boolean };
type Ran = { file: string; name: string };
type MachineRun = { status: number | null; out: string; ran: Ran[] };
type Own = { all: number; kept: number; shares: { machines: number; count: Map<string, number> }[]; listed: Set<string>; others: Set<string> };

type Ctx = {
  cleanup: string[];
  suite: Practice[];
  secondSteps?: { feature: string; file: string };
  failing?: string;
  /** The practice repo, once the branch is made, and the branch pushed. */
  origin?: string;
  branch?: string;
  problem?: string;
  ci?: MachineRun[];
  elsewhere: Map<string, MachineRun[]>;
  ownSuite?: boolean;
  ownRepo?: string;
  own?: Own;
  copy?: string;
  renamed?: string;
  tests?: { status: number | null; out: string };
};

function ctx(world: object): Ctx {
  const w = world as { pbi1753?: Ctx };
  w.pbi1753 ??= { cleanup: [], suite: [], elsewhere: new Map() };
  return w.pbi1753;
}

After({ tags: "@pbi-1753", timeout: 120_000 }, function () {
  for (const d of ctx(this).cleanup) rmSync(d, { recursive: true, force: true });
});

function tempDir(world: object, name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pbi1753-${name}-`));
  ctx(world).cleanup.push(dir);
  return dir;
}

const tail = (s: string) => s.split("\n").slice(-40).join("\n");

/** `env` without what the outer run, its CI or its git hands on, which would pass for the nested run's own. */
function without(env: NodeJS.ProcessEnv, prefixes: RegExp): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !prefixes.test(k)));
}
const OUTER = /^(?:GITHUB_|RUNNER_|GIT_|npm_|CI$)/i;

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024,
    env: {
      ...without(process.env, OUTER), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
    },
  });
}

function commit(dir: string, message: string): void {
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
}

function write(dir: string, file: string, text: string): void {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
}

const listSource = (list: Readonly<Record<string, readonly string[]>>) =>
  `export const SUITE_CHECKS: Readonly<Record<string, readonly string[]>> = ${JSON.stringify(list, null, 2)};\n`;

// ---- the practice repo ----

/** The files the scenarios change that are neither copied from this checkout nor part of the practice suite. */
const OTHER_FILES: Record<string, string> = {
  "src/worker/desk.ts": "export const desk = 1;\n",
  "docs/desk.md": "# The desk\n",
  "src/bdd/fixtures/a/b.txt": "b\n",
  "features/support/memory.ts": "export {};\n",
  "features/support/practice.ts": "export {};\n",
  "package-lock.json": '{ "name": "practice", "lockfileVersion": 3, "packages": {} }\n',
  "cucumber.json": '{ "default": {} }\n',
  ".github/workflows/ci.yml": "name: ci\n",
  ".gitignore": "node_modules\nreports/\n",
};

/** `pbi-9001` for features/pbi-9001-desk.feature. */
function itemOf(feature: string): string {
  const m = /^features\/(pbi-\d+)-[\w-]+\.feature$/.exec(feature);
  assert.ok(m, `${feature} isn't named as an item's feature file`);
  return m[1]!;
}

function featureText(c: Ctx, file: string): string {
  const item = itemOf(file);
  const second = c.secondSteps?.feature === file ? `    And the second step file of ${item} is there\n` : "";
  const scenarios = c.suite.filter((s) => s.file === file).map((s) => {
    const tag = s.local ? "  @local\n" : "";
    if (!s.rows) return `${tag}  Scenario: ${s.name}\n    Given a practice scenario of ${item} runs "${s.name}"\n${second}`;
    return `${tag}  Scenario Outline: ${s.name}\n    Given a practice scenario of ${item} runs "<part>"\n${second}\n    Examples:\n      | part |\n${PARTS.slice(0, s.rows.length).map((p) => `      | ${p} |\n`).join("")}`;
  });
  return `Feature: The practice feature of ${item}\n\n${scenarios.join("\n")}`;
}

/** Writes the practice repo and commits it on main. */
function build(world: object): string {
  const c = ctx(world);
  assert.ok(!c.origin, "the practice repo was already made");
  assert.ok(c.suite.length > 0, "the practice suite holds no scenario");
  const dir = tempDir(world, "origin");
  cpSync(join(repo, "src"), join(dir, "src"), { recursive: true, filter: (from) => !from.endsWith(".test.ts") });
  cpSync(join(repo, "scripts"), join(dir, "scripts"), { recursive: true });
  cpSync(join(repo, "package.json"), join(dir, "package.json"));
  for (const [file, text] of Object.entries(OTHER_FILES)) write(dir, file, text);
  const list: Record<string, string[]> = {};
  for (const s of c.suite) if (s.listed) (list[s.file] ??= []).push(s.name);
  write(dir, LIST_FILE, listSource(list));
  for (const file of new Set(c.suite.map((s) => s.file))) {
    const item = itemOf(file);
    write(dir, file, featureText(c, file));
    write(dir, `features/steps/${item}.steps.ts`, `import { Given } from "@cucumber/cucumber";\n\nGiven("a practice scenario of ${item} runs {string}", function (name: string) {\n  if (name === ${JSON.stringify(c.failing ?? "")}) throw new Error("the practice scenario fails, as the test planned");\n});\n`);
  }
  if (c.secondSteps) {
    write(dir, c.secondSteps.file, `import { Then } from "@cucumber/cucumber";\n\nThen("the second step file of ${itemOf(c.secondSteps.feature)} is there", function () {});\n`);
  }
  git(dir, "init", "-q", "-b", "main");
  commit(dir, "The practice repo");
  c.origin = dir;
  return dir;
}

/** Changes `file` in `dir` without changing what it does. */
function change(dir: string, file: string): void {
  assert.ok(existsSync(join(dir, file)), `the practice repo has no ${file} to change`);
  const line = /\.ts$/.test(file) ? "// changed\n" : /\.(?:feature|yml)$/.test(file) ? "# changed\n" : /\.json$/.test(file) ? "\n" : "changed\n";
  appendFileSync(join(dir, file), line);
}

/** Makes the practice repo and a branch named `name` in it, with a commit for each of `commits`. */
function branch(world: object, commits: ((dir: string) => void)[], name = "factory/pbi-9000-r1"): void {
  const dir = build(world);
  if (name !== "main") git(dir, "checkout", "-q", "-b", name);
  commits.forEach((make, i) => {
    make(dir);
    commit(dir, `Change ${i + 1}`);
  });
  ctx(world).branch = name;
}

const changing = (...files: string[]) => (dir: string) => files.forEach((f) => change(dir, f));

Given("a practice repo whose suite holds these scenarios, each feature file with a step file of its own:", function (table: DataTable) {
  for (const r of table.hashes()) {
    const listed = r["on the list"];
    assert.ok(listed === "yes" || listed === "no", `"on the list" is "${listed}"`);
    assert.ok(r.tag === "" || r.tag === "@local", `unknown tag "${r.tag}"`);
    ctx(this).suite.push({ file: r["feature file"]!, name: r.scenario!, local: r.tag === "@local", listed: listed === "yes" });
  }
});

Given("the practice suite also holds a scenario {string} in {string}, which isn't on the list", function (name: string, file: string) {
  ctx(this).suite.push({ file, name, local: false, listed: false });
});

const PARTS = ["head", "body", "foot"];
const OUTLINE = "The <part> of the report is whole";

// The outline's name holds a placeholder, so each row runs under a name of its own, which the list doesn't hold.
Given("the practice suite also holds an outline of {int} rows in {string}, which is on the list", function (rows: number, file: string) {
  assert.ok(rows <= PARTS.length, `the practice outline has no ${rows} rows`);
  ctx(this).suite.push({ file, name: OUTLINE, rows: PARTS.slice(0, rows).map((p) => OUTLINE.replace("<part>", p)), local: false, listed: true });
});

Given("{string} has a second step file, {string}", function (feature: string, file: string) {
  ctx(this).secondSteps = { feature, file };
});

Given("the practice scenario {string} fails", function (name: string) {
  assert.ok(ctx(this).suite.some((s) => s.name === name), `the practice suite has no scenario "${name}"`);
  ctx(this).failing = name;
});

Given("a branch that changes only {string}", long, function (file: string) {
  branch(this, [changing(file)]);
});

Given("a branch that changes only {string} and {string}", long, function (a: string, b: string) {
  branch(this, [changing(a, b)]);
});

Given("a branch that changes {string} and {string}", long, function (a: string, b: string) {
  branch(this, [changing(a, b)]);
});

Given("a branch named {string} that changes only {string}", long, function (name: string, file: string) {
  branch(this, [changing(file)], name);
});

Given("a branch that deletes {string}", long, function (file: string) {
  branch(this, [(dir) => git(dir, "rm", "-q", file)]);
});

Given("a branch that moves {string} to {string} unchanged", long, function (from: string, to: string) {
  branch(this, [(dir) => git(dir, "mv", from, to)]);
});

Given("a branch that changes {string} in its first commit and {string} in its newest one", long, function (first: string, newest: string) {
  branch(this, [changing(first), changing(newest)]);
});

Given("a push to {string} that changes only {string}", long, function (name: string, file: string) {
  assert.equal(name, "main");
  branch(this, [changing(file)], name);
});

Given("{string} has changed {string} since the branch left it", long, function (name: string, file: string) {
  const { origin, branch: pushed } = ctx(this);
  assert.ok(origin && pushed && pushed !== name, "no branch was made");
  git(origin, "checkout", "-q", name);
  change(origin, file);
  commit(origin, `Change ${file} on ${name}`);
});

const NO_MAIN = 'there is no "origin/main"';
const SHORT = "the history stops short of where the branch left main";
const NO_GIT = "there is no git history at all";
/** What the reason in the output names, for each way the branch's changes can't be read. */
const REASONS: Record<string, RegExp> = {
  [NO_MAIN]: /origin\/main/,
  [SHORT]: /merge base|shallow|history/i,
  [NO_GIT]: /not a git repository|no git/i,
};

Given(/^in CI's checkout of the branch (there is no "origin\/main"|the history stops short of where the branch left main|there is no git history at all)$/, function (problem: string) {
  ctx(this).problem = problem;
});

// ---- the runs ----

/** A clone of the practice repo with the pushed branch checked out, its packages linked, and `problem` in it. */
function checkout(world: object, name: string, problem?: string): string {
  const { origin, branch: pushed } = ctx(world);
  assert.ok(origin && pushed, "no branch was made");
  const dir = join(tempDir(world, name), "repo");
  git(dirname(dir), "clone", "-q", "--no-checkout", ...(problem === SHORT ? ["--depth", "1", "--no-single-branch"] : []), `file://${origin}`, dir);
  git(dir, "checkout", "-q", "-B", pushed, `refs/remotes/origin/${pushed}`);
  if (problem === NO_MAIN) {
    rmSync(join(dir, ".git", "refs", "remotes", "origin", "HEAD"), { force: true });
    git(dir, "update-ref", "-d", "refs/remotes/origin/main");
  } else if (problem === NO_GIT) rmSync(join(dir, ".git"), { recursive: true });
  symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"), "dir");
  return dir;
}

/** GitHub Actions' variables on a push of `name`. */
const actionsEnv = (name: string): NodeJS.ProcessEnv => ({
  CI: "true", GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "push", GITHUB_REF: `refs/heads/${name}`, GITHUB_REF_NAME: name, GITHUB_REF_TYPE: "branch",
  GITHUB_BASE_REF: "", GITHUB_HEAD_REF: "",
});

/** The scenarios a Cucumber Messages report says started. */
function startedIn(report: string): Ran[] {
  const pickles = new Map<string, Ran>();
  const cases = new Map<string, string>();
  const ran: Ran[] = [];
  for (const line of report.split("\n").filter(Boolean)) {
    const m = JSON.parse(line) as {
      pickle?: { id: string; uri: string; name: string };
      testCase?: { id: string; pickleId: string };
      testCaseStarted?: { testCaseId: string };
    };
    if (m.pickle) pickles.set(m.pickle.id, { file: m.pickle.uri, name: m.pickle.name });
    else if (m.testCase) cases.set(m.testCase.id, m.testCase.pickleId);
    else if (m.testCaseStarted) ran.push(pickles.get(cases.get(m.testCaseStarted.testCaseId)!)!);
  }
  return ran;
}

/** Runs `npm run bdd` in `dir` with CI's tag filter, once for each of `shards`, or once whole with none. */
async function runSuite(dir: string, env: NodeJS.ProcessEnv, shards?: number): Promise<MachineRun[]> {
  const runs: MachineRun[] = [];
  for (let machine = 1; machine <= (shards ?? 1); machine++) {
    const report = join(dir, "reports", "bdd.ndjson");
    rmSync(report, { force: true });
    mkdirSync(dirname(report), { recursive: true });
    // No practice scenario needs a database, so the run needn't ask Docker for its images.
    const r = await run("npm", ["run", "bdd", "--", ...CI_TAGS, ...(shards ? ["--shard", `${machine}/${shards}`] : [])], dir, { ...env, FACTORY_DB_TESTS: "skip" }, RUN_LIMIT_MS);
    assert.ok(!r.stopped && existsSync(report), `the run of the practice suite exited ${r.status} with no report:\n${tail(r.out)}`);
    runs.push({ status: r.status, out: r.out, ran: startedIn(readFileSync(report, "utf8")) });
  }
  return runs;
}

const plainEnv = () => without(cleanEnv("1"), OUTER);

async function ciRuns(world: object, name: string, machines: number): Promise<void> {
  const c = ctx(world);
  c.ci = await runSuite(checkout(world, "ci", c.problem), { ...plainEnv(), ...actionsEnv(name) }, machines);
}

When("CI runs the suite on the branch over {int} machines", long, async function (machines: number) {
  const name = ctx(this).branch;
  assert.ok(name && name !== "main", "no branch was made");
  await ciRuns(this, name, machines);
});

When("CI runs the suite on {string} over {int} machines", long, async function (name: string, machines: number) {
  assert.equal(name, ctx(this).branch, `${name} wasn't pushed`);
  await ciRuns(this, name, machines);
});

const ELSEWHERE: Record<string, { env: () => NodeJS.ProcessEnv; shards?: number }> = {
  "a cell": { env: () => commandEnv({ ...plainEnv() }) },
  "a person's machine": { env: plainEnv },
  "a person's machine that shares the suite out in two": { env: plainEnv, shards: 2 },
};

When(/^(a cell|a person's machine|a person's machine that shares the suite out in two) runs the scenarios CI selects on the same branch$/, long, async function (where: string) {
  const { env, shards } = ELSEWHERE[where]!;
  ctx(this).elsewhere.set(where, await runSuite(checkout(this, "elsewhere"), env(), shards));
});

// ---- what ran ----

/** CI's machines, each having run its share to the end: only a scenario the test made fail may fail one. */
function machines(world: object): MachineRun[] {
  const c = ctx(world);
  assert.ok(c.ci, "CI never ran the suite");
  return ended(c, c.ci);
}

function ended(c: Ctx, runs: MachineRun[]): MachineRun[] {
  if (!c.failing) runs.forEach((r, i) => assert.equal(r.status, 0, `run ${i + 1} of ${runs.length} exited ${r.status}:\n${tail(r.out)}`));
  return runs;
}

/** Each scenario `keep` keeps of those CI selects, an outline's rows each as one. */
const selected = (world: object, keep: (s: Practice) => boolean = () => true): Ran[] =>
  ctx(world).suite.filter((s) => !s.local && keep(s)).flatMap((s) => (s.rows ?? [s.name]).map((name) => ({ file: s.file, name })));

const same = (a: Ran, b: Ran) => a.file === b.file && a.name === b.name;
const shown = (runs: MachineRun[]) => runs.map((r, i) => `  run ${i + 1}: ${r.ran.map((x) => `${x.file} "${x.name}"`).join(", ") || "none"}`).join("\n");

function assertTimes(runs: MachineRun[], scenarios: Ran[], times: number): void {
  assert.ok(scenarios.length > 0, "the practice suite holds no such scenario");
  const all = runs.flatMap((r) => r.ran);
  const wrong = scenarios.map((s) => ({ s, n: all.filter((x) => same(x, s)).length })).filter(({ n }) => n !== times);
  assert.equal(wrong.length, 0, `these scenarios didn't run ${times} times:\n${wrong.map(({ s, n }) => `  ${s.file} "${s.name}": ${n}`).join("\n")}\nwhat ran:\n${shown(runs)}`);
}

/** No listed scenario ran, one tagged @local included. */
function assertNoListed(world: object): void {
  const listed = ctx(world).suite.filter((s) => s.listed).flatMap((s) => (s.rows ?? [s.name]).map((name) => ({ file: s.file, name })));
  assertTimes(machines(world), listed, 0);
}

Then("no listed scenario ran on any machine", function () {
  assertNoListed(this);
});

Then("no listed scenario ran on any of CI's machines", function () {
  assertNoListed(this);
});

Then("every other scenario CI selects ran on exactly one machine", function () {
  assertTimes(machines(this), selected(this, (s) => !s.listed), 1);
});

Then("every scenario CI selects that isn't on the list ran on exactly one machine", function () {
  assertTimes(machines(this), selected(this, (s) => !s.listed), 1);
});

Then("every scenario CI selects ran on exactly one machine, the listed ones included", function () {
  assertTimes(machines(this), selected(this), 1);
});

Then("every scenario CI selects from {string} ran on exactly one machine, the listed ones included", function (file: string) {
  const from = selected(this, (s) => s.file === file);
  assert.ok(ctx(this).suite.some((s) => s.file === file && s.listed), `no listed scenario is in ${file}`);
  assertTimes(machines(this), from, 1);
});

Then("the scenario {string} of {string} ran on exactly one machine", function (name: string, file: string) {
  assertTimes(machines(this), selected(this, (s) => s.file === file && s.name === name), 1);
});

Then("the listed scenario {string} ran on no machine", function (name: string) {
  assertTimes(machines(this), selected(this, (s) => s.listed && s.name === name), 0);
});

Then("no row of that outline ran on any machine", function () {
  assertTimes(machines(this), selected(this, (s) => s.rows !== undefined), 0);
});

Then(/^every scenario CI selects ran in (a cell|a person's machine|a person's machine that shares the suite out in two), the listed ones included$/, function (where: string) {
  const runs = ctx(this).elsewhere.get(where);
  assert.ok(runs, `${where} never ran the suite`);
  assertTimes(ended(ctx(this), runs), selected(this), 1);
});

Then("the machine that ran {string} ended with a failure", function (name: string) {
  const on = machines(this).filter((r) => r.ran.some((x) => x.name === name));
  assert.equal(on.length, 1, `"${name}" ran on ${on.length} machines`);
  assert.notEqual(on[0]!.status, 0, `the machine that ran "${name}" passed:\n${tail(on[0]!.out)}`);
});

// ---- what the output says ----

/** What each machine's output says the list left out, and why. */
function said(world: object): { left: string; why: string }[] {
  return machines(world).map((r, i) => {
    const lines = r.out.split("\n").filter((l) => l.includes("the list left out"));
    assert.equal(lines.length, 1, `machine ${i + 1}'s output has ${lines.length} lines that say what the list left out:\n${tail(r.out)}`);
    const m = /the list left out (no scenario|1 scenario of the suite|\d+ scenarios of the suite), because (.+?)\.?\s*$/.exec(lines[0]!);
    assert.ok(m, `machine ${i + 1}'s output doesn't say how many the list left out and why: ${lines[0]}`);
    return { left: m[1]!, why: m[2]! };
  });
}

Then(/^each machine's output says the list left out (no scenario|\d+ scenarios? of the suite), because (.+)$/, function (left: string, why: string) {
  for (const s of said(this)) {
    assert.equal(s.left, left);
    // Only what couldn't be read is followed by its reason, which has a step of its own.
    assert.equal(ctx(this).problem ? s.why.split(": ")[0] : s.why, why);
  }
});

Then("each machine's output gives the reason it couldn't be read", function () {
  const { problem } = ctx(this);
  assert.ok(problem, "CI's checkout has no problem");
  for (const s of said(this)) {
    const reason = s.why.split(": ").slice(1).join(": ");
    assert.match(reason, REASONS[problem]!, `the output doesn't say that ${problem}: ${s.why}`);
  }
});

// ---- this repo's own suite ----

Given("this repo's own suite and its own list", function () {
  ctx(this).ownSuite = true;
});

Given("a practice branch that changes no test tooling and no listed scenario's files", long, function () {
  assert.ok(ctx(this).ownSuite, "this repo's own suite wasn't asked for");
  const dir = tempDir(this, "own");
  cpSync(join(repo, "features"), join(dir, "features"), { recursive: true });
  write(dir, "docs/desk.md", "# The desk\n");
  git(dir, "init", "-q", "-b", "main");
  commit(dir, "This repo's suite");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(dir, "checkout", "-q", "-b", "factory/pbi-9000-r1");
  change(dir, "docs/desk.md");
  commit(dir, "Change the desk");
  ctx(this).ownRepo = dir;
});

/** The names the feature file writes for its scenarios and outlines, by their ids. */
function writtenNames(doc: GherkinDocument): Map<string, string> {
  const children = (doc.feature?.children ?? []).flatMap((ch) => (ch.rule ? ch.rule.children : [ch]));
  return new Map(children.flatMap((ch) => (ch.scenario ? [[ch.scenario.id, ch.scenario.name] as const] : [])));
}

/** The scenarios of the feature files under `dir` that CI's tag filter selects, as cucumber-js gives them to a plugin. */
function suiteOf(dir: string): SuiteScenario[] {
  const newId = IdGenerator.incrementing();
  return (readdirSync(join(dir, "features"), { recursive: true, encoding: "utf8" }))
    .filter((f) => f.endsWith(".feature")).sort()
    .flatMap((f) => {
      const uri = `features/${f}`;
      const gherkinDocument: GherkinDocument = { ...new Parser(new AstBuilder(newId), new GherkinClassicTokenMatcher()).parse(readFileSync(join(dir, uri), "utf8")), uri };
      return compile(gherkinDocument, uri, newId).filter((p) => !p.tags.some((t) => t.name === "@local")).map((pickle) => ({ pickle, gherkinDocument }));
    });
}

When("the scenarios CI selects are shared out for that branch over each number of machines from {int} to {int}", long, function (from: number, to: number) {
  const dir = ctx(this).ownRepo;
  assert.ok(dir, "no practice branch was made");
  const all = suiteOf(dir);
  const listed = new Set<string>();
  const others = new Set<string>();
  for (const { pickle, gherkinDocument } of all) {
    const name = pickle.astNodeIds.map((id) => writtenNames(gherkinDocument).get(id)).find((n) => n !== undefined);
    assert.ok(name !== undefined, `${pickle.uri} has no scenario for "${pickle.name}"`);
    (SUITE_CHECKS[pickle.uri]?.includes(name) ? listed : others).add(pickle.id);
  }
  const { kept } = withoutSuiteChecks(all, { cwd: dir, env: { ...plainEnv(), ...actionsEnv("factory/pbi-9000-r1") } });
  const pickles = kept.map((s) => s.pickle);
  const shares = Array.from({ length: to - from + 1 }, (_, i) => from + i).map((machines) => {
    const count = new Map<string, number>();
    for (let machine = 1; machine <= machines; machine++) {
      for (const p of shareOf(pickles, { machine, machines, timesFile: join(dir, TIMES_FILE) })) count.set(p.id, (count.get(p.id) ?? 0) + 1);
    }
    return { machines, count };
  });
  ctx(this).own = { all: all.length, kept: kept.length, shares, listed, others };
});

function own(world: object): Own {
  const o = ctx(world).own;
  assert.ok(o && o.shares.length > 0, "this repo's suite was never shared out");
  return o;
}

Then("at least one scenario was left out", function () {
  const { all, kept } = own(this);
  assert.ok(kept < all, `all ${all} scenarios CI selects were kept`);
});

Then("for each number of machines no listed scenario went to any machine", function () {
  const { shares, listed } = own(this);
  assert.ok(listed.size > 0, "the list names no scenario CI selects");
  for (const { machines, count } of shares) {
    assert.equal([...listed].filter((id) => count.has(id)).length, 0, `on ${machines} machines listed scenarios were shared out`);
  }
});

Then("for each number of machines every other scenario CI selects went to exactly one machine", function () {
  const { shares, others } = own(this);
  assert.ok(others.size > 0, "every scenario CI selects is on the list");
  for (const { machines, count } of shares) {
    assert.equal([...others].filter((id) => count.get(id) !== 1).length, 0, `on ${machines} machines scenarios that aren't on the list didn't go to exactly one`);
  }
});

// ---- the list's unit tests ----

Given("a scratch copy of this repo", long, function () {
  const dir = tempDir(this, "copy");
  const out = new Set([".git", "node_modules", "reports", "wt"]);
  cpSync(repo, dir, { recursive: true, filter: (from) => from === repo || !out.has(basename(from)) });
  symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"), "dir");
  ctx(this).copy = dir;
});

function copyDir(world: object): string {
  const dir = ctx(world).copy;
  assert.ok(dir, "there is no scratch copy");
  return dir;
}

// The name goes under a feature file the suite has, so only the name is wrong.
Given("the copy's list also names {string}", function (name: string) {
  const file = Object.keys(SUITE_CHECKS)[0] ?? "features/pbi-376-standby-takeover-passes-every-time.feature";
  const dir = copyDir(this);
  assert.ok(existsSync(join(dir, file)), `the copy has no ${file}`);
  write(dir, LIST_FILE, listSource({ ...SUITE_CHECKS, [file]: [...(SUITE_CHECKS[file] ?? []), name] }));
});

// With no name on the list there's no scenario to rename, and the Thens fail on the empty list.
Given("in the copy's feature files the first scenario on the list has been given another name", function () {
  const [file, names] = Object.entries(SUITE_CHECKS).find(([, n]) => n.length > 0) ?? [];
  if (!file || !names) return;
  const name = names[0]!;
  const path = join(copyDir(this), file);
  let renamed = 0;
  const text = readFileSync(path, "utf8").split("\n").map((line) => {
    const m = /^(\s*(?:Scenario Outline|Scenario Template|Scenario|Example):\s*)(.*?)\s*$/.exec(line);
    if (m?.[2] !== name) return line;
    renamed++;
    return `${m[1]}A name the list doesn't hold`;
  });
  assert.ok(renamed > 0, `${file} holds no scenario named "${name}"`);
  writeFileSync(path, text.join("\n"));
  ctx(this).renamed = name;
});

When("the unit tests that check the list run in that copy", long, async function () {
  const dir = copyDir(this);
  const files = readdirSync(join(dir, "src"), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".test.ts") && /\bSUITE_CHECKS\b/.test(readFileSync(join(dir, "src", f), "utf8")))
    .map((f) => join("src", f));
  // With no such file there's nothing to run, and the Thens fail on the check that never ran.
  if (files.length === 0) {
    ctx(this).tests = { status: null, out: "no unit test file names SUITE_CHECKS" };
    return;
  }
  const r = await runNested({ command: process.execPath, args: ["--test", "--test-reporter=spec", ...files], cwd: dir, env: { ...plainEnv(), NO_COLOR: "1", FORCE_COLOR: "0" } });
  ctx(this).tests = { status: r.code, out: r.out };
});

/** The unit tests' run, whose check of the list's names ended as `mark`, or either way. */
function checked(world: object, mark = "[✔✖]"): NonNullable<Ctx["tests"]> {
  const t = ctx(world).tests;
  assert.ok(t, "the unit tests didn't run");
  assert.match(t.out, new RegExp(`^\\s*${mark} each name on the list matches a scenario of the suite\\b`, "m"), `the unit tests' output:\n${tail(t.out)}`);
  return t;
}

Then("they ran a check that each name on the list matches a scenario of the suite", function () {
  checked(this);
});

Then("the list's unit tests pass", function () {
  const t = checked(this, "✔");
  assert.equal(t.status, 0, `the unit tests failed:\n${tail(t.out)}`);
});

Then("the list's unit tests fail", function () {
  const t = checked(this, "✖");
  assert.notEqual(t.status, 0, `the unit tests passed:\n${tail(t.out)}`);
});

Then("the failure gives the listed name {string}", function (name: string) {
  const t = checked(this, "✖");
  assert.ok(t.out.includes(name), `the failure doesn't give "${name}":\n${tail(t.out)}`);
});

Then("the failure gives the name that is still on the list", function () {
  const name = ctx(this).renamed;
  assert.ok(name, "the list names no scenario, so none was renamed");
  const t = checked(this, "✖");
  assert.ok(t.out.includes(name), `the failure doesn't give "${name}":\n${tail(t.out)}`);
});
