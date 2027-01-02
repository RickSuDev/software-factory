// Step definitions for features/pbi-541-specify-tags-scenarios-that-already-pass.feature. Each scenario runs the real
// cell engine from Specify, in a temporary git repo cloned from a bare origin, against a recording cell API, a scripted
// agent and a fake BDD runner. "The scenarios put up for sign-off" are read from the commit Specify names for sign-off,
// on the origin. Specify's findings are the "- " lines of the question it blocks with.
//
// The contract these steps read:
// - The unchanged code is the default branch's code with the item's feature files added and none of the item's own
//   change. The fake runner tells the two apart by app.txt in the folder it runs in, which holds CHANGE on the branch
//   of an item that was unlocked, and never on main.
// - The fake runner stands in for cucumber-js. It compiles the feature files under features/ of the folder it runs in,
//   so a tag the factory writes into one is a tag the next run sees. It honours `--dry-run`, `--name`, feature file
//   paths, and every `--tags`, all of which must hold, and refuses any other argument. It writes its report to
//   reports/bdd.ndjson in that folder, and logs each repetition it runs for real to a file outside the repo.
// - Specify's agent gives its word on a scenario that can't be run in a line of its last message, naming the scenario,
//   or the outline, by the title the feature file gives it:
//     FAILS BEFORE: "<scenario>": <why it fails before the change>
//     PASSES BEFORE: "<scenario>": <why it is expected to pass>
//   Specify's brief names both lines.
// - "Specify's output" is the `message` of the stage report that ends its passed attempt, which Run detail shows. For each
//   scenario the check saw pass it has one line that names the scenario in double quotes and says "observed passing
//   before any change". For each one tagged on the agent's word, one line names it the same way and says it was "tagged
//   @regression because it is expected to pass".
import { After, Given, Then, When } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import { AstBuilder, compile, GherkinClassicTokenMatcher, Parser } from "@cucumber/gherkin";
import { IdGenerator } from "@cucumber/messages";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { runCell, type CellDeps } from "../../src/cell/engine.ts";
import { shellGit } from "../../src/cell/git.ts";
import { loadSop } from "../../src/config/sop.ts";
import { parseCriteria } from "../../src/policy/policy.ts";
import { answers } from "../support/structured-answer.ts";

const repo = process.cwd();
// A cell run makes a few git clones and a runner process for each command, which a busy machine runs slowly.
const long = { timeout: 10 * 60_000 };
const STOP = "pbi-541: the scenario stops the cell once Red is judged";
const CHANGE = "totals hold VAT";
const REGRESSION = "@regression";

/** How a scenario goes when the runner runs it, and the repetitions of its work it makes. */
type Behaviour = { how: "passes" | "fails" | "undefined" | "stops in a Given" | "no report"; repetitions: number };
type Scenario = {
  /** The title in the feature file: an outline's holds its placeholder. */
  title: string;
  tagged: boolean;
  /** An outline's placeholder and rows, by the value each row gives it. */
  outline?: { placeholder: string; rows: string[] };
};
/** What the agent says of a scenario that can't be run, on its first attempt and on a later one. */
type Word = { title: string; first: string | null; later: string | null };
type Call = { route: string; body: Record<string, any> };
/** One repetition the fake runner ran for real. */
type Ran = { stage: string; name: string; changed: boolean; run: string };

type Ctx = {
  item: number;
  root: string | null;
  scenarios: Scenario[];
  /** Each pickle's behaviour by its name, against the unchanged code and with the item's change. */
  plan: Record<string, { unchanged: Behaviour; changed: Behaviour }>;
  words: Word[];
  unlocked: boolean;
  approves: boolean;
  calls: Call[];
  briefs: { stage: string; prompt: string }[];
  error: unknown;
};

function mine(world: object): Ctx {
  const w = world as { pbi541?: Ctx };
  w.pbi541 ??= { item: 0, root: null, scenarios: [], plan: {}, words: [], unlocked: false, approves: false, calls: [], briefs: [], error: null };
  return w.pbi541;
}

After({ tags: "@pbi-541" }, function () {
  const c = (this as { pbi541?: Ctx }).pbi541;
  if (c?.root) rmSync(c.root, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=factory", "-c", "user.email=factory@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args],
    { cwd, encoding: "utf8" }).trim();
const fwd = (p: string) => p.replace(/\\/g, "/");
const featurePath = (c: Ctx) => `features/pbi-${c.item}-totals.feature`;
const branchOf = (c: Ctx) => `factory/pbi-${c.item}-r1`;
const moduleUrl = (path: string) => JSON.stringify(pathToFileURL(join(repo, "node_modules", path)).href);

// ---- the fake BDD runner ----

const RUNNER = `
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AstBuilder, compile, GherkinClassicTokenMatcher, Parser } from ${moduleUrl("@cucumber/gherkin/dist/index.js")};
import { IdGenerator } from ${moduleUrl("@cucumber/messages/dist/index.js")};
import parseTags from ${moduleUrl("@cucumber/tag-expressions/dist/index.js")};
const here = dirname(fileURLToPath(import.meta.url));
const { plan, stage, change } = JSON.parse(readFileSync(join(here, "plan.json"), "utf8"));
let dry = false;
const tags = [], names = [], paths = [];
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const [flag, value] = args[i].startsWith("--") && args[i].includes("=") ? [args[i].slice(0, args[i].indexOf("=")), args[i].slice(args[i].indexOf("=") + 1)] : [args[i], undefined];
  if (flag === "--dry-run") dry = true;
  else if (flag === "--tags") tags.push(parseTags(value ?? args[++i]));
  else if (flag === "--name") names.push(new RegExp(value ?? args[++i]));
  else if (!flag.startsWith("-")) paths.push(resolve(flag));
  else { console.error("the fake runner takes no argument " + flag); process.exit(2); }
}
const files = existsSync("features") ? readdirSync("features", { recursive: true }).map(String).filter((f) => f.endsWith(".feature")).map((f) => join("features", f)).sort() : [];
const newId = IdGenerator.uuid();
const picked = files.filter((f) => !paths.length || paths.includes(resolve(f)))
  .flatMap((f) => compile(new Parser(new AstBuilder(newId), new GherkinClassicTokenMatcher()).parse(readFileSync(f, "utf8")), f, newId))
  .filter((p) => tags.every((t) => t.evaluate(p.tags.map((x) => x.name))) && (!names.length || names.some((n) => n.test(p.name))));
const changed = readFileSync("app.txt", "utf8").includes(change);
const run = newId();
const OUTCOMES = {
  passes: ["PASSED", "PASSED", "PASSED"], fails: ["PASSED", "PASSED", "FAILED"],
  undefined: ["UNDEFINED", "SKIPPED", "SKIPPED"], "stops in a Given": ["FAILED", "SKIPPED", "SKIPPED"],
};
const behaviourOf = (p) => {
  const b = plan[p.name];
  if (!b) { console.error("the fake runner has no plan for " + p.name); process.exit(2); }
  return changed ? b.changed : b.unchanged;
};
if (!dry && picked.some((p) => behaviourOf(p).how === "no report")) { console.error("the test run ended early"); process.exit(1); }
const lines = [{ testRunStarted: { timestamp: { seconds: 0, nanos: 0 } } }];
let failed = false;
for (const p of picked) {
  const b = behaviourOf(p);
  const testCase = newId(), started = newId();
  const steps = p.steps.map((s) => ({ id: newId(), pickleStepId: s.id }));
  if (!dry) for (let i = 0; i < b.repetitions; i++) appendFileSync(join(here, "ran.ndjson"), JSON.stringify({ stage, name: p.name, changed, run }) + "\\n");
  const outcome = dry ? [b.how === "undefined" ? "UNDEFINED" : "SKIPPED", "SKIPPED", "SKIPPED"] : OUTCOMES[b.how];
  if (!dry && b.how !== "passes") failed = true;
  lines.push({ pickle: p }, { testCase: { id: testCase, pickleId: p.id, testSteps: steps } }, { testCaseStarted: { id: started, testCaseId: testCase, attempt: 0 } },
    ...steps.map((s, i) => ({ testStepFinished: { testCaseStartedId: started, testStepId: s.id, testStepResult: { status: outcome[i], ...(outcome[i] === "FAILED" ? { message: "AssertionError" } : {}) } } })),
    { testCaseFinished: { testCaseStartedId: started, willBeRetried: false } });
}
lines.push({ testRunFinished: { success: !failed } });
mkdirSync("reports", { recursive: true });
writeFileSync(join("reports", "bdd.ndjson"), lines.map((l) => JSON.stringify(l)).join("\\n") + "\\n");
process.exit(failed ? 1 : 0);
`;

function writeRunner(c: Ctx, stage: string) {
  const fake = join(c.root!, "fake");
  mkdirSync(fake, { recursive: true });
  writeFileSync(join(fake, "bdd.mjs"), RUNNER);
  writeFileSync(join(fake, "plan.json"), JSON.stringify({ plan: c.plan, stage, change: CHANGE }));
}

/** Each repetition the fake runner ran for real, in order. */
function repetitions(c: Ctx): Ran[] {
  const log = join(c.root!, "fake", "ran.ndjson");
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Ran) : [];
}

// ---- the item, its feature file and its repo ----

function featureText(c: Ctx, scenarios = c.scenarios): string {
  const lines = [`@pbi-${c.item}`, `Feature: Item ${c.item}`, ""];
  for (const s of scenarios) {
    lines.push(`  @ac-1${s.tagged ? ` ${REGRESSION}` : ""}`, `  Scenario${s.outline ? " Outline" : ""}: ${s.title}`,
      "    Given an order", "    When its totals are worked out", "    Then they are right", "");
    if (s.outline) lines.push("    Examples:", `      | ${s.outline.placeholder} |`, ...s.outline.rows.map((r) => `      | ${r} |`), "");
  }
  return lines.join("\n");
}

function write(dir: string, path: string, text: string) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

/** A bare origin with main and the item's branch. An unlocked item's branch holds what it was signed off with, and its change. */
function setUp(c: Ctx) {
  c.root = mkdtempSync(join(tmpdir(), "pbi541-"));
  const origin = join(c.root, "origin.git");
  const seed = join(c.root, "seed");
  git(c.root, "init", "-q", "--bare", "-b", "main", origin);
  git(c.root, "init", "-q", "-b", "main", seed);
  write(seed, ".gitignore", "reports/\n");
  write(seed, "app.txt", "totals round down\n");
  git(seed, "add", "-A");
  git(seed, "commit", "-q", "-m", "init");
  git(seed, "remote", "add", "origin", origin);
  git(seed, "push", "-q", "origin", "main");
  git(seed, "checkout", "-q", "-b", branchOf(c));
  if (c.unlocked) {
    write(seed, featurePath(c), featureText(c, c.scenarios.slice(0, 1)));
    write(seed, `features/steps/pbi-${c.item}.steps.ts`, "// the step definitions Red wrote\n");
    write(seed, "app.txt", `totals round down\n${CHANGE}\n`);
    git(seed, "add", "-A");
    git(seed, "commit", "-q", "-m", "the item's change");
  }
  git(seed, "push", "-q", "origin", branchOf(c));
}

/** The last message of Specify's agent on its `nth` attempt: its word on each scenario that it gives one for. */
function reply(c: Ctx, nth: number): string {
  const lines = c.words.flatMap((w) => {
    const word = nth === 1 ? w.first : w.later;
    return word === null ? [] : [word];
  });
  return ["I wrote the item's scenarios and committed them.", ...lines].join("\n");
}

const specifyBriefs = (c: Ctx) => c.briefs.filter((b) => b.stage === "specify").map((b) => b.prompt);
const transitions = (c: Ctx, event?: string) => c.calls.filter((x) => x.route === "/transition" && (!event || x.body.event === event)).map((x) => x.body);
const ends = (c: Ctx, stage: string) => c.calls.filter((x) => x.route === "/stage" && x.body.stageId === stage && x.body.status !== "started").map((x) => x.body);

/** One claim of the item, from `nextStage`, in a fresh clone of its branch. It stops as Green starts, since nothing after Red is judged. */
async function claim(c: Ctx, nextStage: "specify" | "red", lockSha: string | null, lockedFiles: string[]) {
  const dir = join(c.root!, `work-${nextStage}`);
  git(c.root!, "clone", "-q", "-b", branchOf(c), join(c.root!, "origin.git"), dir);
  git(dir, "config", "user.email", "cell@example.com");
  git(dir, "config", "user.name", "cell");
  writeRunner(c, nextStage);
  const record = (route: string, body: Record<string, any> = {}) => void c.calls.push({ route, body });
  const api = {
    async lease() { return { stop: false }; },
    async stage(b: Record<string, any>) {
      record("/stage", b);
      if (b.stageId === "green" && b.status === "started") throw new Error(STOP);
    },
    async transition(b: Record<string, any>) { record("/transition", b); },
    async policyResults() {}, async pr() {}, async upload() {}, async release() {},
    async checks() { return { status: "success", failedChecks: [] }; },
  };
  const agent = async (a: { prompt: string; cwd: string; model: string }) => {
    const stage = String(c.calls.filter((x) => x.route === "/stage" && x.body.status === "started").at(-1)?.body.stageId);
    c.briefs.push({ stage, prompt: a.prompt });
    let text = "done";
    if (stage === "specify") {
      write(a.cwd, featurePath(c), featureText(c));
      text = reply(c, specifyBriefs(c).length);
    }
    if (stage === "red") write(a.cwd, `features/steps/pbi-${c.item}.steps.ts`, "// the step definitions Red wrote\n");
    return { ok: true, text, costUsd: 0.5, tokensIn: 10, tokensOut: 5, model: a.model, limit: null, usage: null, transcript: "{}\n" };
  };
  const policy = (name: string, text: string) => ({ name, source: "repo", sha: name, text, criteria: name === "scenarios" || name === "risk" ? [] : parseCriteria(text) });
  const runner = `node "${fwd(join(c.root!, "fake", "bdd.mjs"))}"`;
  const deps = {
    api, agent: answers(agent), dir, git: shellGit(dir, branchOf(c)),
    ctx: {
      externalId: String(c.item), title: `Item ${c.item}`, acceptanceCriteria: ["Totals are right"], nextStage,
      decision: nextStage === "red" ? { kind: "approve", text: "" } : c.unlocked ? { kind: "unlocked", text: "the scenarios left out old totals" } : null,
      lockSha, lockedFiles, prNumber: null, repo: "acme/app", base: "main", branch: branchOf(c), configSha: "c0ffee", sopVersion: "0.1.0",
      dodVerdicts: [], dodCheckedSha: null, effort: "medium", trustedComments: [], stageAttempts: {},
    },
    repoHost: { async openOrUpdatePr() { throw new Error(STOP); }, async requestReviewers() { return []; }, async openReviewComments() { return []; } },
    sop: loadSop(readFileSync(join(repo, "sop/default.yml"), "utf8")),
    config: { sensitivePaths: [], reviewers: ["owner"], webTools: [],
      bdd: { parse: `${runner} --dry-run`, run: `${runner} --tags "not @local"`, report: "reports/bdd.ndjson" }, commands: { test: "true", lint: "true" } },
    policies: { scenarios: policy("scenarios", "Write in business language.\n"), prReview: policy("pr-review", "- [ ] Code is readable.\n"),
      risk: policy("risk", "Low by default.\n"), dod: policy("dod", "- [ ] Typecheck passes. `run: true`\n") },
    now: () => new Date(),
    sleep: async () => {},
  };
  try {
    await runCell(deps as unknown as CellDeps);
  } catch (e) {
    if (!(e instanceof Error && e.message === STOP)) c.error = e;
  }
}

async function specify(c: Ctx) {
  assert.ok(c.scenarios.length, "Specify's agent writes no scenario");
  for (const s of c.scenarios) {
    for (const name of pickleNames(s)) assert.ok(c.plan[name], `the scenario doesn't say how "${name}" goes when it runs`);
  }
  setUp(c);
  await claim(c, "specify", null, []);
}

// ---- Given ----

Given("item {int} is at Specify", function (item: number) {
  mine(this).item = item;
});

const pickleNames = (s: Scenario) => s.outline ? s.outline.rows.map((r) => s.title.replace(`<${s.outline!.placeholder}>`, r)) : [s.title];

function behaviour(cell: string): Behaviour {
  const each = /^passes on each of (\d+) repetitions$/.exec(cell);
  if (each) return { how: "passes", repetitions: Number(each[1]) };
  const last = /^fails on the last of (\d+) repetitions$/.exec(cell);
  if (last) return { how: "fails", repetitions: Number(last[1]) };
  if (cell === "passes") return { how: "passes", repetitions: 1 };
  assert.equal(cell, "fails on its Then", `the steps don't know what "${cell}" means`);
  return { how: "fails", repetitions: 1 };
}

function scenariosFrom(c: Ctx, table: DataTable) {
  for (const r of table.hashes()) {
    const title = r.scenario!;
    const unchanged = behaviour(r["against the unchanged code"]!);
    const changed = r["with the item's change"];
    c.scenarios.push({ title, tagged: r.tagged === REGRESSION });
    c.plan[title] = { unchanged, changed: changed === undefined ? unchanged : behaviour(changed) };
  }
}

Given("Specify's agent writes these scenarios:", function (table: DataTable) {
  scenariosFrom(mine(this), table);
});

Given("Specify's agent writes these scenarios, none tagged @regression:", function (table: DataTable) {
  scenariosFrom(mine(this), table);
});

Given("Specify's agent writes these scenarios on every attempt, none tagged @regression:", function (table: DataTable) {
  scenariosFrom(mine(this), table);
});

Given("item {int} was unlocked from InReview, with its change already on its branch", function (item: number) {
  const c = mine(this);
  assert.equal(c.item, item);
  c.unlocked = true;
});

Given("Specify's agent writes the outline {string} on every attempt, without the @regression tag", function (title: string) {
  const placeholder = /<([^>]+)>/.exec(title)?.[1];
  assert.ok(placeholder, `the outline "${title}" has no placeholder`);
  mine(this).scenarios.push({ title, tagged: false, outline: { placeholder, rows: [] } });
});

Given("against the unchanged code, its row {string} passes and its row {string} fails on its Then", function (passes: string, fails: string) {
  const c = mine(this);
  const outline = c.scenarios.at(-1)!;
  outline.outline!.rows = [passes, fails];
  const [passing, failing] = pickleNames(outline);
  c.plan[passing!] = { unchanged: behaviour("passes"), changed: behaviour("passes") };
  c.plan[failing!] = { unchanged: behaviour("fails on its Then"), changed: behaviour("fails on its Then") };
});

function cannotRun(c: Ctx, title: string, how: Behaviour["how"]) {
  c.plan[title] = { unchanged: { how, repetitions: 1 }, changed: { how, repetitions: 1 } };
}

Given("Specify's agent writes the scenario {string}, whose steps aren't defined", function (title: string) {
  const c = mine(this);
  c.scenarios.push({ title, tagged: false });
  cannotRun(c, title, "undefined");
});

/** The agent's word on the scenario it wrote last. */
function word(c: Ctx, verdict: "FAILS" | "PASSES", why: string): { title: string; line: string } {
  const title = c.scenarios.at(-1)!.title;
  return { title, line: `${verdict} BEFORE: "${title}": ${why}` };
}

Given("the agent says it fails before the change because {string}", function (why: string) {
  const c = mine(this);
  const { title, line } = word(c, "FAILS", why);
  c.words.push({ title, first: line, later: line });
});

Given("the agent says it is expected to pass before the change, but leaves it untagged", function () {
  const c = mine(this);
  const { title, line } = word(c, "PASSES", "totals round down today");
  c.words.push({ title, first: line, later: line });
});

Given("the agent says nothing of it on its first attempt", function () {
  const c = mine(this);
  c.words.push({ title: c.scenarios.at(-1)!.title, first: null, later: null });
});

Given("on its retry the agent says it fails before the change because {string}", function (why: string) {
  const c = mine(this);
  const { title, line } = word(c, "FAILS", why);
  const said = c.words.find((w) => w.title === title);
  assert.ok(said, `no step says what the agent said of "${title}" first`);
  said.later = line;
});

Given("Specify's agent writes the scenario {string} on every attempt, and says nothing of whether it fails before the change", function (title: string) {
  mine(this).scenarios.push({ title, tagged: false });
});

Given("{string} can't be run against the unchanged code, because its steps aren't defined", function (title: string) {
  cannotRun(mine(this), title, "undefined");
});

Given("{string} can't be run against the unchanged code, because it stops in a Given, before it reaches a Then", function (title: string) {
  cannotRun(mine(this), title, "stops in a Given");
});

Given("{string} can't be run against the unchanged code, because the test run ends without writing a report", function (title: string) {
  cannotRun(mine(this), title, "no report");
});

Given("the owner approves the scenarios Specify puts up for sign-off", function () {
  mine(this).approves = true;
});

// ---- When ----

When("Specify runs its check and hands off", long, async function () {
  await specify(mine(this));
});

When("Specify runs its check until its retries are spent", long, async function () {
  await specify(mine(this));
});

When("Specify's agent is briefed", long, async function () {
  const c = mine(this);
  c.scenarios.push({ title: "Totals include VAT", tagged: false });
  c.plan["Totals include VAT"] = { unchanged: behaviour("fails on its Then"), changed: behaviour("fails on its Then") };
  await specify(c);
});

When("item {int} goes through Specify and then Red", long, async function (item: number) {
  const c = mine(this);
  assert.equal(c.item, item);
  await specify(c);
  // Red's claim starts only from scenarios the owner approved, at the commit the approval locks.
  const posted = transitions(c, "scenarios_written").at(-1);
  if (c.approves && posted && !c.error) await claim(c, "red", posted.scenariosSha, posted.lockedFiles);
  const reds = ends(c, "red");
  const findings = transitions(c, "blocked").flatMap((t) => findingLines(t));
  // PBI 185's "Red reports no finding about" step reads PBI 14's gate. With no Red attempt there is no gate to read.
  if (reds.length) (this as { pbi14?: object }).pbi14 = { gate: { ok: reds.at(-1)!.status === "passed", findings } };
});

// ---- Then ----

function ran(c: Ctx) {
  assert.equal(c.error, null, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
}

const findingLines = (t: Record<string, any> | undefined): string[] =>
  String(t?.question?.body ?? "").split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2));

/** The tags of each scenario named `name` in the feature files at the commit put up for sign-off. */
function signOffTags(c: Ctx, name: string): string[][] {
  ran(c);
  const posted = transitions(c, "scenarios_written");
  assert.equal(posted.length, 1, `Specify put up no scenarios for sign-off: ${JSON.stringify(transitions(c))}`);
  const newId = IdGenerator.uuid();
  const found = (posted[0]!.lockedFiles as string[]).flatMap((path) => {
    const text = git(c.root!, "--git-dir", join(c.root!, "origin.git"), "show", `${posted[0]!.scenariosSha}:${path}`);
    assert.ok(String(posted[0]!.question.body).includes(text), `the sign-off question doesn't show ${path} as it is at the commit it names`);
    return compile(new Parser(new AstBuilder(newId), new GherkinClassicTokenMatcher()).parse(text), path, newId).filter((p) => p.name === name);
  });
  assert.ok(found.length, `"${name}" isn't among the scenarios put up for sign-off`);
  return found.map((p) => p.tags.map((t) => t.name));
}

Then("{string} is tagged @regression in the scenarios put up for sign-off", function (name: string) {
  for (const tags of signOffTags(mine(this), name)) assert.ok(tags.includes(REGRESSION), `"${name}" is tagged only ${tags.join(" ")}`);
});

Then("{string} isn't tagged @regression in the scenarios put up for sign-off", function (name: string) {
  for (const tags of signOffTags(mine(this), name)) assert.ok(!tags.includes(REGRESSION), `"${name}" is tagged ${tags.join(" ")}`);
});

Then("Specify's check ran {int} repetitions of {string}", function (n: number, name: string) {
  const c = mine(this);
  ran(c);
  const runs = new Map<string, number>();
  for (const r of repetitions(c)) if (r.stage === "specify" && r.name === name && !r.changed) runs.set(r.run, (runs.get(r.run) ?? 0) + 1);
  assert.ok(runs.size > 0, `Specify never ran "${name}" against the unchanged code`);
  for (const count of runs.values()) assert.equal(count, n, `a run of "${name}" made ${count} repetitions`);
});

/** The findings Specify blocked with, its retries spent. */
function failedFindings(c: Ctx): string[] {
  ran(c);
  const how = ends(c, "specify").map((b) => String(b.status));
  assert.ok(how.length > 1 && how.every((s) => s === "failed"), `Specify's attempts ended ${JSON.stringify(how)}, not each one failed until its retries were spent`);
  return findingLines(transitions(c, "blocked").at(-1));
}

function hasFinding(findings: string[], what: string, ...parts: RegExp[]) {
  assert.ok(findings.some((f) => parts.every((p) => p.test(f))), `no finding ${what}: ${JSON.stringify(findings)}`);
}

const named = (title: string) => new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

Then("Specify fails with a finding that every scenario of the item already passes", function () {
  hasFinding(failedFindings(mine(this)), "says every scenario already passes", /\bevery scenario\b/i, /\balready pass(es)?\b/i);
});

Then("Specify fails with a finding that names {string} and says some of its rows already pass", function (title: string) {
  hasFinding(failedFindings(mine(this)), `says some rows of "${title}" already pass`, named(title), /\bsome of its rows already pass\b/i);
});

const needsReason = (title: string) => [named(title), /\breason\b/i, /\bfails before the change\b/i];

Then("Specify fails with a finding that {string} needs a reason why it fails before the change", function (title: string) {
  hasFinding(failedFindings(mine(this)), `says "${title}" needs a reason`, ...needsReason(title));
});

Then("no scenarios are put up for sign-off", function () {
  const c = mine(this);
  ran(c);
  assert.deepEqual(transitions(c, "scenarios_written"), [], "Specify put scenarios up for sign-off");
});

/** The lines of Specify's output that name `title`. */
function outputLines(c: Ctx, title: string): string[] {
  ran(c);
  const last = ends(c, "specify").at(-1);
  assert.equal(last?.status, "passed", "Specify didn't pass");
  return String(last.message ?? "").split("\n").filter((l) => l.includes(`"${title}"`));
}

const OBSERVED = /\bobserved passing\b/i;

Then("Specify's output records that {string} was observed passing before any change", function (title: string) {
  const lines = outputLines(mine(this), title);
  assert.ok(lines.some((l) => OBSERVED.test(l) && /\bbefore any change\b/i.test(l)), `Specify's output says of "${title}" only ${JSON.stringify(lines)}`);
});

Then("Specify's output doesn't record that {string} was observed passing", function (title: string) {
  assert.deepEqual(outputLines(mine(this), title).filter((l) => OBSERVED.test(l)), []);
});

Then("Specify's output gives {string} as the reason {string} fails before the change", function (why: string, title: string) {
  const lines = outputLines(mine(this), title);
  assert.ok(lines.some((l) => /\bfails before\b/i.test(l) && l.includes(why)), `Specify's output says of "${title}" only ${JSON.stringify(lines)}`);
});

Then("Specify's output says {string} was tagged @regression because it is expected to pass", function (title: string) {
  const lines = outputLines(mine(this), title);
  assert.ok(lines.some((l) => /\btagged @regression because it is expected to pass\b/i.test(l)), `Specify's output says of "${title}" only ${JSON.stringify(lines)}`);
});

/** Checks that one paragraph or list item of Specify's first brief holds every one of `parts`. */
function briefSays(c: Ctx, what: string, ...parts: RegExp[]) {
  ran(c);
  const brief = specifyBriefs(c)[0];
  assert.ok(brief, "Specify's agent was never briefed");
  assert.ok(brief.split(/\n\s*\n|\n(?=\s*[-*] )/).some((p) => parts.every((x) => x.test(p))), `Specify's brief doesn't ${what}`);
}

Then("Specify's brief asks, for each new scenario that can't be run yet, why it fails before the change", function () {
  briefSays(mine(this), "ask why a scenario that can't be run fails before the change", /can't (be )?run/i, /FAILS BEFORE:/, /fails before the change/i);
});

Then("Specify's brief says to tag such a scenario @regression, and to say so, when it is expected to pass", function () {
  briefSays(mine(this), "say to tag a scenario that is expected to pass, and to say so", /PASSES BEFORE:/, /@regression/, /expected to pass/i);
});

Then("Specify's brief says a scenario that passes before any change is tagged @regression", function () {
  briefSays(mine(this), "say a scenario that passes before any change is tagged", /passes before any change/i, /@regression/);
});

Then("Specify's first attempt failed", function () {
  const c = mine(this);
  ran(c);
  assert.equal(ends(c, "specify")[0]?.status, "failed");
});

Then("the retry's brief says {string} needs a reason why it fails before the change", function (title: string) {
  const retry = specifyBriefs(mine(this))[1];
  assert.ok(retry, "Specify never retried");
  const at = retry.indexOf("## Your last attempt failed");
  assert.ok(at >= 0, "the retry's brief doesn't say the last attempt failed");
  hasFinding(retry.slice(at).split("\n").filter((l) => l.startsWith("- ")), `in the retry's brief says "${title}" needs a reason`, ...needsReason(title));
});

Then("Red passes on its first attempt", function () {
  const c = mine(this);
  ran(c);
  assert.deepEqual(ends(c, "red").map((b) => b.status), ["passed"], `Red's attempts ended otherwise: ${JSON.stringify(transitions(c, "blocked"))}`);
});

Then("the owner was asked only for the sign-off, and for no feature change", function () {
  const c = mine(this);
  ran(c);
  assert.deepEqual(transitions(c).map((t) => [t.event, t.question?.kind]), [["scenarios_written", "sign_off"]]);
});
