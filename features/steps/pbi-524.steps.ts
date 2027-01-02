// Step definitions for features/pbi-524-red-brief-and-scoped-test-command.feature.
//
// Each scenario runs the real cell engine (runCell) from Red, in a clone of a scratch git repo made for it, with a
// scripted agent, a recording cell API and a clock of its own. The scratch repo runs the real cucumber-js, from this
// repo's node_modules: `npm run bdd` is cucumber-js there, and its step files are real ones. So a dry run reports
// what it reports in any repo, and a command the brief gives really runs.
//
// The contract these steps read:
// - Red's prompt is the prompt the engine hands the agent's first call of a Red attempt. The red brief is the section of
//   it under the heading `## The red brief`, up to the next `## ` heading. It holds four parts, each under a `### `
//   heading:
//   - `### The item's scenarios`: a line for each, `` - `<feature file path>`: <scenario name> ``.
//   - `### Steps with no definition`: a line for each, `- <step text>`, the text without its keyword and with or without
//     backticks round it. With none missing it has no such line, and says "no step" or "every step" and "definition".
//     When the dry run fails it has no such line either, says they "couldn't be listed", and holds the dry run's error.
//   - `### Step-definition files`: a line for each, `` - `<path>` ``. With none it says "no step definitions yet".
//   - `### The test command`: the command alone in a fenced code block.
// - Red's prompt "tells the agent to run tests with the command" when the brief's test command is that one, and a line
//   of the prompt says to run tests or scenarios with the brief's command, or quotes the command itself. It "tells the
//   agent not to run the full suite" when a sentence holds "full suite" with "not", "never" or "don't". It says who
//   checks other items' scenarios when a line names CI, the other items' scenarios and a step file.
// - A stage record is the attempt's stage_run row, written by the real cell API on the shared test database from what the
//   engine reports. `tokens_in` is its input tokens, `wall_ms` its wall time in milliseconds, from its start to its end on
//   the cell's clock (CellDeps.now), and `test_runs` its number of test runs. The commands an agent ran are the Bash
//   tool calls of its transcript, which the scripted agent also tells onMessage of, as runAgent does.
// - The Retro's record of Red attempt 1 is stageRecords' "red attempt 1 transcript", and its detail gives the figures in
//   words: "120000 tokens in" or "120000 input tokens", "31 minutes" and "4 test runs".
// - The red proof of an attempt is accepted when the engine reports the attempt passed, and refused when it reports it
//   failed, with the reason in the report's `failureReason`.
import { After, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fakeBacklog, fakeRepoHost } from "../../src/adapters/fake.ts";
import type { AgentArgs, AgentResult } from "../../src/agent/run.ts";
import { httpCellApi, type StageReport } from "../../src/cell/api-client.ts";
import { runCell, sh } from "../../src/cell/engine.ts";
import { shellGit } from "../../src/cell/git.ts";
import { loadSop } from "../../src/config/sop.ts";
import { cellApi, runToken } from "../../src/control/cell-api.ts";
import { stageRecords, type RetroRecord } from "../../src/control/retro.ts";
import { parseCriteria } from "../../src/policy/policy.ts";
import { serveCells } from "./pbi-140.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";
import { answers } from "../support/structured-answer.ts";

const REPO = process.cwd();
const SECRET = "pbi-524-cell-secret";
const STOP = "pbi-524: the scenario has what it needs, so the cell stops";
const MINUTE = 60_000;
const TEN = Date.parse("2027-01-04T10:00:00Z");

type Step = { text: string; defined: boolean };
type Scenario = { file: string; name: string; tags: string[]; steps: Step[] };
/** How Red's agent leaves a scenario. */
type End = "then" | "undefined" | "given" | "when" | "passes";
/** What the scripted agent does in one Red attempt, and what the attempt costs. */
type Act = {
  /** How it leaves each scenario of the item, "then" for one not named. */
  ends?: Map<string, End>;
  otherwise?: End;
  /** The one step it defines, in place of every one of the item's. */
  only?: string;
  commands?: string[];
  tokensIn?: number;
  minutes?: number;
};

type Ctx = {
  item: number;
  bddRun: string;
  scenarios: Scenario[] | null;
  /** The scratch repo's own step files, by path, beside the one its `defined` steps get. */
  stepFiles: Map<string, string>;
  acts: Act[];
  root?: string;
  dir?: string;
  prompts: string[];
  /** Which of `prompts` the scenario's Then steps read. */
  at: number;
  reports: StageReport[];
  error?: unknown;
  server?: Server;
  runId?: string;
  itemId?: string;
  records?: RetroRecord[];
};

function ctx(world: object): Ctx {
  const w = world as { pbi524?: Ctx };
  w.pbi524 ??= { item: 482, bddRun: 'npm run bdd -- --tags "not @local"', scenarios: null, stepFiles: new Map(), acts: [], prompts: [], at: 0, reports: [] };
  return w.pbi524;
}

After({ tags: "@pbi-524", ...long }, async function () {
  const c = ctx(this);
  if (c.server) {
    c.server.closeAllConnections();
    await new Promise<void>((resolve) => c.server!.close(() => resolve()));
  }
  if (c.root) rmSync(c.root, { recursive: true, force: true });
});

// ---- the scratch repo ----

const KEYWORDS = ["Given", "When", "Then"] as const;

/** A scenario with a Given, a When and a Then of its own, none of them defined. */
function plain(file: string, name: string, tags: string[]): Scenario {
  const steps = [`the case "${name}" is set up`, `the case "${name}" runs`, `the case "${name}" holds`];
  return { file, name, tags, steps: steps.map((text) => ({ text, defined: false })) };
}

/** The scratch repo's scenarios: the ones the scenario gave, or two of the item's. */
function scenarios(c: Ctx): Scenario[] {
  c.scenarios ??= [
    plain(`features/pbi-${c.item}-totals.feature`, "Totals add up", [`@pbi-${c.item}`]),
    plain(`features/pbi-${c.item}-refunds.feature`, "Refunds show negative", [`@pbi-${c.item}`]),
  ];
  return c.scenarios;
}

const ofItem = (c: Ctx) => scenarios(c).filter((s) => s.tags.includes(`@pbi-${c.item}`));

/** The keyword of each step. The last is a Then, so a scenario of one step has a Then alone. */
const keyworded = (s: Scenario) => s.steps.map((step, i) => ({ ...step, keyword: KEYWORDS[KEYWORDS.length - s.steps.length + i]! }));

/** A feature file, its Feature line tagged with what all of its scenarios carry, as a signed-off one is. */
function featureText(file: string, all: Scenario[]): string {
  const shared = all[0]!.tags.filter((t) => all.every((s) => s.tags.includes(t)));
  const lines = [shared.join(" "), `Feature: ${file}`, ""];
  for (const s of all) {
    const own = s.tags.filter((t) => !shared.includes(t));
    if (own.length) lines.push(`  ${own.join(" ")}`);
    lines.push(`  Scenario: ${s.name}`, ...keyworded(s).map((x) => `    ${x.keyword} ${x.text}`), "");
  }
  return lines.join("\n");
}

/** A step file that defines each pattern, a cucumber expression or a regular expression's source, with its body. */
function stepFile(defs: { pattern: string; body?: string }[]): string {
  const patterns = defs.map(({ pattern, body }) => {
    const args = (pattern.match(/\{int\}|\((?!\?)/g) ?? []).map((_, i) => `a${i}`).join(", ");
    return `Given(${pattern.startsWith("/") ? pattern : JSON.stringify(pattern)}, function (${args}) {${body ? ` ${body} ` : ""}});`;
  });
  return ['import { Given } from "@cucumber/cucumber";', 'import assert from "node:assert/strict";', "", ...patterns, ""].join("\n");
}

/** A step's text as a regular expression, so a quote or a number in it stands for itself. */
const exactly = (text: string) => `/^${text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}$/`;

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=factory", "-c", "user.email=factory@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args],
    { cwd, encoding: "utf8" }).trim();

function put(dir: string, path: string, text: string) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

const branchOf = (c: Ctx) => `factory/pbi-${c.item}-r1`;

/** Makes the scratch repo, its item's branch at the lock commit, and the cell's clone of it. */
function makeRepo(c: Ctx): { dir: string; lockSha: string; lockedFiles: string[] } {
  const root = (c.root = mkdtempSync(join(tmpdir(), "pbi524-")));
  const [origin, seed, dir] = ["origin.git", "seed", "work"].map((n) => join(root, n)) as [string, string, string];
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(root, "init", "-q", "-b", "main", seed);
  put(seed, ".gitignore", "node_modules\nreports/\n");
  put(seed, "package.json", JSON.stringify({ name: "scratch", private: true, type: "module", scripts: { bdd: "cucumber-js" } }));
  put(seed, "cucumber.mjs", 'export default { import: ["features/steps/**/*.ts"], format: ["message:reports/bdd.ndjson"] };\n');
  for (const [path, text] of c.stepFiles) put(seed, path, text);
  const defined = new Set(scenarios(c).flatMap((s) => s.steps.filter((x) => x.defined).map((x) => x.text)));
  if (defined.size) put(seed, "features/steps/shared.steps.ts", stepFile([...defined].map((t) => ({ pattern: exactly(t) }))));
  git(seed, "add", "-A");
  git(seed, "commit", "-q", "-m", "init");
  git(seed, "remote", "add", "origin", origin);
  git(seed, "push", "-q", "origin", "main");
  git(seed, "checkout", "-q", "-b", branchOf(c));
  for (const file of new Set(scenarios(c).map((s) => s.file))) put(seed, file, featureText(file, scenarios(c).filter((s) => s.file === file)));
  git(seed, "add", "-A");
  git(seed, "commit", "-q", "-m", "specify");
  const lockSha = git(seed, "rev-parse", "HEAD");
  git(seed, "push", "-q", "origin", branchOf(c));
  git(root, "clone", "-q", "-b", branchOf(c), origin, dir);
  git(dir, "config", "user.email", "cell@example.com");
  git(dir, "config", "user.name", "cell");
  symlinkSync(join(REPO, "node_modules"), join(dir, "node_modules"), "dir");
  c.dir = dir;
  return { dir, lockSha, lockedFiles: [...new Set(ofItem(c).map((s) => s.file))].sort() };
}

// ---- Red's agent ----

/** Writes the step definitions of one attempt, over the ones of the attempt before. */
function writeSteps(c: Ctx, act: Act) {
  const defs = new Map<string, { pattern: string; body?: string }>();
  for (const s of ofItem(c)) {
    const end = act.ends?.get(s.name) ?? act.otherwise ?? "then";
    for (const step of keyworded(s)) {
      if (step.defined || (act.only !== undefined && step.text !== act.only)) continue;
      if (end === "undefined" && step.keyword === "When") continue;
      const fails = act.only === undefined && end === step.keyword.toLowerCase();
      defs.set(step.text, { pattern: exactly(step.text), ...(fails ? { body: `assert.fail("${step.keyword} fails");` } : {}) });
    }
  }
  put(c.dir!, `features/steps/pbi-${c.item}.steps.ts`, stepFile([...defs.values()]));
}

/** The transcript of an agent that ran these commands, one Bash tool call and its result each. */
const transcriptOf = (commands: string[]) => commands.flatMap((command, i) => [
  { type: "assistant", message: { id: `msg_${i}`, role: "assistant", content: [{ type: "tool_use", id: `toolu_${i}`, name: "Bash", input: { command } }] } },
  { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${i}`, content: "done" }] } },
]).map((m) => JSON.stringify(m));

// ---- the cell ----

/**
 * Runs the engine from Red until attempt `c.acts.length` has ended, or, when `prompt` is set, until the agent is handed
 * the prompt after it. With `record`, the cell API's own /stage route writes each of Red's reports to the test database.
 */
async function runRed(c: Ctx, o: { prompt?: boolean; record?: boolean } = {}): Promise<void> {
  const { dir, lockSha, lockedFiles } = makeRepo(c);
  const clock = { now: TEN };
  const real = o.record ? await realApi(c, clock) : null;
  const api = {
    async lease() { return { stop: false }; },
    async stage(b: StageReport) {
      // The stage or attempt after the scripted ones stops the cell as it starts, and its own reports are kept nowhere.
      const past = b.stageId !== "red" || b.attempt > c.acts.length + (o.prompt ? 1 : 0);
      if (past && b.status === "started") throw new Error(STOP);
      if (past || b.attempt > c.acts.length) return;
      c.reports.push(b);
      await real?.stage(b);
    },
    async transition() {},
    async policyResults() {},
    async pr() {},
    async checks() { return { status: "success", failedChecks: [] }; },
    async upload() {},
    async release() {},
  };
  const agent = async (a: AgentArgs): Promise<AgentResult> => {
    c.prompts.push(a.prompt);
    const act = c.acts[c.prompts.length - 1];
    if (!act) throw new Error(STOP);
    writeSteps(c, act);
    const lines = transcriptOf(act.commands ?? []);
    for (const l of lines) a.onMessage?.(l);
    clock.now += (act.minutes ?? 0) * MINUTE;
    return { ok: true, text: "The step definitions are written.", costUsd: 0.5, tokensIn: act.tokensIn ?? 10, tokensOut: 5, model: a.model, limit: null, usage: null,
      transcript: lines.map((l) => `${l}\n`).join("") };
  };
  const policy = (name: string, text: string) => ({ name, source: "repo", sha: name, text, criteria: name === "scenarios" || name === "risk" ? [] : parseCriteria(text) });
  try {
    await runCell({
      api: api as never,
      ctx: {
        externalId: String(c.item), title: `Item ${c.item}`, acceptanceCriteria: ["Criterion 1 holds"],
        nextStage: "red", decision: null, lockSha, lockedFiles, prNumber: null,
        repo: "acme/app", base: "main", branch: branchOf(c), configSha: "c0ffee", sopVersion: "0.1.0",
        dodVerdicts: [], dodCheckedSha: null, effort: "medium", trustedComments: [], stageAttempts: {},
      } as never,
      agent: answers(agent),
      git: shellGit(dir, branchOf(c)),
      dir,
      repoHost: {} as never,
      sop: loadSop(readFileSync(join(REPO, "sop/default.yml"), "utf8")),
      config: { sensitivePaths: [], reviewers: ["owner"], webTools: [],
        bdd: { parse: "npm run bdd -- --dry-run", run: c.bddRun, report: "reports/bdd.ndjson" }, commands: { test: "true", lint: "true" } } as never,
      policies: { scenarios: policy("scenarios", "Write in business language.\n"), prReview: policy("pr-review", "- [ ] Code is readable.\n"),
        risk: policy("risk", "Low by default.\n"), dod: policy("dod", "- [ ] Typecheck passes. `run: true`\n") } as never,
      now: () => new Date(clock.now),
      sleep: async () => {},
    });
  } catch (e) {
    if (!(e instanceof Error && e.message === STOP)) c.error = e;
  }
}

/** The real cell API over HTTP, for a run of the item at Red in the test database, on the cell's clock. */
async function realApi(c: Ctx, clock: { now: number }) {
  await storeRun(c, "InProgress");
  c.server = await serveCells(cellApi({
    pool: need().pool, secret: SECRET, repoHost: fakeRepoHost() as never, backlogFor: () => fakeBacklog().adapter as never,
    stageAfter: () => null, uploadUrl: async (path) => `http://blob.test/${path}`,
    gateway: { upstream: "http://model.test", ownerToken: () => "unused" }, webToolsOf: () => [], now: () => new Date(clock.now),
  }));
  const controlUrl = `http://127.0.0.1:${(c.server.address() as AddressInfo).port}`;
  return httpCellApi({ controlUrl, runId: c.runId!, runToken: runToken(SECRET, c.runId!, 1), generation: 1 }, { sleep: async () => {} });
}

/** Stores the item, in `state`, with a run of it at Red. */
async function storeRun(c: Ctx, state: "InProgress" | "Done"): Promise<void> {
  assert.ok(await testDb(), "src/store/test-db.ts doesn't exist");
  const pool = need().pool;
  const one = async (sql: string, values: unknown[] = []) => (await pool.query<{ id: string }>(sql, values)).rows[0]!.id;
  const source = await one("insert into backlog_source (adapter, url) values ('fake', 'test:' || gen_random_uuid()) returning id");
  c.itemId = await one(
    `insert into item (source_id, external_id, title, state, lease_generation, lease_owner, lease_expires)
     values ($1, $2, $3, $4, 1, $5, $6) returning id`,
    [source, String(c.item), `Item ${c.item}`, state, ...(state === "Done" ? [null, null] : ["pbi-524-cell", new Date("2100-01-01T00:00:00Z")])]);
  c.runId = await one("insert into run (item_id, next_stage, execution_name, branch, sop_version) values ($1, 'red', 'pbi-524-cell', $2, '0.1.0') returning id",
    [c.itemId, branchOf(c)]);
}

/** Starts attempt `n` of Red for the item, and keeps its prompt for the Then steps. */
async function startRed(world: object, item: number, n = 1): Promise<void> {
  const c = ctx(world);
  assert.ok(c.scenarios === null || c.item === item, `the scratch repo is item ${c.item}'s`);
  c.item = item;
  assert.equal(c.acts.length, n - 1, `the scenario scripts ${c.acts.length} attempts before attempt ${n}`);
  await runRed(c, { prompt: true });
  c.at = n - 1;
}

// ---- Given: the scratch repo ----

Given("the scratch repo's feature files hold these scenarios:", function (table: DataTable) {
  ctx(this).scenarios = table.hashes().map((r) => plain(r["feature file"]!, r.scenario!, r.tags!.split(/\s+/).filter(Boolean)));
});

Given("none of item {int}'s scenarios has a step definition yet", function (item: number) {
  const c = ctx(this);
  assert.equal(item, c.item);
  assert.ok(ofItem(c).length > 0 && ofItem(c).every((s) => s.steps.every((x) => !x.defined)));
});

Given("item {int}'s scenario {string} in the scratch repo has these steps:", function (item: number, name: string, table: DataTable) {
  const steps = table.hashes().map((r) => ({ text: r.step!, defined: r.defined === "yes" }));
  (ctx(this).scenarios ??= []).push({ file: `features/pbi-${item}-totals.feature`, name, tags: [`@pbi-${item}`], steps });
});

Given("item {int}'s scenario {string} in the scratch repo is tagged @regression", function (item: number, name: string) {
  scenarios(ctx(this)).push(plain(`features/pbi-${item}-totals.feature`, name, [`@pbi-${item}`, "@regression"]));
});

Given("a step file in the scratch repo has a syntax error, so the test runner's dry run fails", function () {
  ctx(this).stepFiles.set("features/steps/broken.steps.ts", 'import { Given } from "@cucumber/cucumber";\nGiven("a broken step" {\n');
});

Given("the scratch repo's step files define these step patterns:", function (table: DataTable) {
  const c = ctx(this);
  const byFile = Map.groupBy(table.hashes(), (r) => r["step file"]!);
  for (const [path, rows] of byFile) c.stepFiles.set(path, stepFile(rows.map((r) => ({ pattern: r.pattern! }))));
});

Given("the scratch repo has no step-definition file", function () {
  const c = ctx(this);
  assert.equal(c.stepFiles.size, 0);
  assert.ok(scenarios(c).every((s) => s.steps.every((x) => !x.defined)));
});

Given("the scratch repo's bdd.run is {string}", function (command: string) {
  ctx(this).bddRun = command;
});

// ---- Given: Red's attempts ----

Given("Red's first attempt on item {int} defines only {string}, and fails", function (item: number, step: string) {
  const c = ctx(this);
  assert.equal(item, c.item);
  assert.ok(ofItem(c).some((s) => s.steps.some((x) => x.text === step)), `no scenario of item ${item} has the step "${step}"`);
  c.acts.push({ only: step });
});

Given("Red's first attempt on item {int} failed", function (item: number) {
  const c = ctx(this);
  assert.equal(item, c.item);
  c.acts.push({ otherwise: "passes" });
});

Given(/^Red's agent used (\d+) input tokens in an attempt on item (\d+) that started at 10:00 and ended at 10:(\d\d)$/, function (tokens: string, item: string, minutes: string) {
  const c = ctx(this);
  assert.equal(Number(item), c.item);
  c.acts.push({ tokensIn: Number(tokens), minutes: Number(minutes) });
});

Given("in that attempt Red's agent ran these commands:", function (table: DataTable) {
  ctx(this).acts.at(-1)!.commands = table.hashes().map((r) => r.command!);
});

Given("Red's agent ran no test in an attempt on item {int}", function (item: number) {
  const c = ctx(this);
  assert.equal(item, c.item);
  c.acts.push({ commands: ["git status"] });
});

Given(/^Red's (first|second) attempt on item (\d+) (passed|failed) after its agent made (\d+) test runs?$/, function (which: string, item: string, ended: string, runs: string) {
  const c = ctx(this);
  assert.equal(Number(item), c.item);
  assert.equal(c.acts.length, which === "first" ? 0 : 1);
  c.acts.push({ otherwise: ended === "passed" ? "then" : "passes", commands: Array.from({ length: Number(runs) }, () => `npm run bdd -- --tags "@pbi-${item}"`) });
});

Given("a Done item whose Red attempt 1 has {int} input tokens, a wall time of {int} minutes and {int} test runs in its stage record", long,
  async function (tokens: number, minutes: number, runs: number) {
    const c = ctx(this);
    await storeRun(c, "Done");
    await need().pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, model, effort, tokens_in, tokens_out, cost_usd, started_at, ended_at, wall_ms, test_runs)
       values ($1, 'red', 1, 'passed', 'claude-opus-5-5', 'medium', $2, 5, 0.5, $3, $4, $5, $6)`,
      [c.runId, tokens, new Date(TEN), new Date(TEN + minutes * MINUTE), minutes * MINUTE, runs]);
  });

/** The agent of the scenario's one Red attempt. */
function onlyAct(c: Ctx): Act {
  if (!c.acts.length) c.acts.push({});
  return c.acts[0]!;
}

Given("Red's agent leaves every scenario of item {int} failing on an assertion in its Then", function (item: number) {
  const c = ctx(this);
  assert.equal(item, c.item);
  onlyAct(c).otherwise = "then";
});

Given("Red's agent leaves the other scenarios of item {int} failing on an assertion in their Then", function (item: number) {
  const c = ctx(this);
  assert.equal(item, c.item);
  onlyAct(c).otherwise = "then";
});

function leave(c: Ctx, name: string, end: End) {
  assert.ok(ofItem(c).some((s) => s.name === name), `item ${c.item} has no scenario "${name}"`);
  (onlyAct(c).ends ??= new Map()).set(name, end);
}

Given("Red's agent leaves {string} passing and the other scenarios of item {int} failing on an assertion in their Then", function (name: string, item: number) {
  const c = ctx(this);
  assert.equal(item, c.item);
  leave(c, name, "passes");
  onlyAct(c).otherwise = "then";
});

const ENDS: Record<string, End> = { "stops at an undefined step": "undefined", "fails in its Given": "given", "fails in its When": "when", passes: "passes" };

Given(/^Red's agent leaves the scenario "([^"]*)" of item (\d+) so that it (stops at an undefined step|fails in its Given|fails in its When|passes)$/,
  function (name: string, item: string, end: string) {
    const c = ctx(this);
    assert.equal(Number(item), c.item);
    leave(c, name, ENDS[end]!);
  });

// ---- When ----

When("the factory starts Red for item {int} in the scratch repo", long, async function (item: number) {
  await startRed(this, item);
});

When("the factory starts Red's second attempt on item {int} in the scratch repo", long, async function (item: number) {
  await startRed(this, item, 2);
});

When("the factory builds the red brief for item {int} in the scratch repo", long, async function (item: number) {
  await startRed(this, item);
});

When("the factory renders Red's prompt for item {int}", long, async function (item: number) {
  await startRed(this, item);
});

When("the factory renders the prompt of Red's second attempt on item {int}", long, async function (item: number) {
  await startRed(this, item, 2);
});

When(/^that Red attempt (passed|failed) and the factory writes its stage record$/, long, async function (ended: string) {
  const c = ctx(this);
  onlyAct(c).otherwise = ended === "passed" ? "then" : "passes";
  await runRed(c, { record: true });
});

When("the factory has written both stage records", long, async function () {
  const c = ctx(this);
  assert.equal(c.acts.length, 2);
  await runRed(c, { record: true });
});

When("the Retro's records are built for that item", long, async function () {
  const c = ctx(this);
  c.records = await stageRecords(need().pool, c.itemId!);
});

When("Red runs for item {int} in the scratch repo and its proof is checked", long, async function (item: number) {
  const c = ctx(this);
  assert.equal(item, c.item);
  await runRed(c);
});

// ---- Then: the prompt and the red brief ----

function prompt(c: Ctx): string {
  assert.equal(c.error, undefined, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  const p = c.prompts[c.at];
  assert.ok(p !== undefined, `Red's agent got no prompt for attempt ${c.at + 1}`);
  return p;
}

/** The text under `heading` in `text`, up to the next heading of its level or above, or null without one. */
function under(text: string, heading: string): string | null {
  const level = /^#+/.exec(heading)![0].length;
  const lines = text.split("\n");
  const from = lines.findIndex((l) => l.trim() === heading);
  if (from < 0) return null;
  const rest = lines.slice(from + 1);
  const to = rest.findIndex((l) => new RegExp(`^#{1,${level}} `).test(l));
  return (to < 0 ? rest : rest.slice(0, to)).join("\n").trim();
}

function brief(c: Ctx): string {
  const b = under(prompt(c), "## The red brief");
  assert.ok(b, 'Red\'s prompt holds no "## The red brief" section');
  return b;
}

function part(c: Ctx, heading: string): string {
  const p = under(brief(c), `### ${heading}`);
  assert.ok(p, `the red brief holds no "### ${heading}" part`);
  return p;
}

/** The part's list items, without their dash. */
const listed = (text: string) => text.split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2).trim());
const unquoted = (s: string) => s.replace(/^`(.*)`$/, "$1");

const STEPS = "Steps with no definition";

function command(c: Ctx): string {
  const fenced = /^(`{3,})[^\n]*\n([\s\S]*?)\n\1$/m.exec(part(c, "The test command"));
  assert.ok(fenced, "the red brief's test command isn't in a fenced code block");
  return fenced[2]!.trim();
}

Then("the red brief lists exactly these scenarios:", function (table: DataTable) {
  const want = table.hashes().map((r) => `\`${r["feature file"]}\`: ${r.scenario}`);
  assert.deepEqual(listed(part(ctx(this), "The item's scenarios")).sort(), want.sort());
});

Then("the red brief lists exactly these steps as having no definition:", function (table: DataTable) {
  assert.deepEqual(listed(part(ctx(this), STEPS)).map(unquoted).sort(), table.hashes().map((r) => r.step!).sort());
});

Then("the red brief says that no step of item {int}'s scenarios lacks a definition", function (item: number) {
  const c = ctx(this);
  assert.equal(item, c.item);
  const text = part(c, STEPS);
  assert.deepEqual(listed(text), []);
  assert.match(text, /\b(no|every) step\b[^.]*\bdefinition\b/i);
});

Then("the red brief says the undefined steps couldn't be listed, with the dry run's error", function () {
  const text = part(ctx(this), STEPS);
  assert.match(text, /couldn't be listed/);
  assert.match(text, /SyntaxError/, "the part doesn't hold the dry run's error");
});

Then("the red brief still gives the command that runs only item {int}'s scenarios", function (item: number) {
  assert.equal(command(ctx(this)), `npm run bdd -- --tags "not @local" --tags "@pbi-${item}"`);
});

Then("the red brief lists exactly these step files:", function (table: DataTable) {
  assert.deepEqual(listed(part(ctx(this), "Step-definition files")).sort(), table.hashes().map((r) => `\`${r["step file"]}\``).sort());
});

Then("Red's prompt holds none of these step patterns:", function (table: DataTable) {
  const p = prompt(ctx(this));
  assert.deepEqual(table.hashes().map((r) => r.pattern!).filter((x) => p.includes(x)), []);
});

Then("the red brief says the repo has no step definitions yet", function () {
  const text = part(ctx(this), "Step-definition files");
  assert.deepEqual(listed(text), []);
  assert.match(text, /no step definitions yet/i);
});

Then("running the brief's test command in the scratch repo executes exactly these scenarios:", long, async function (table: DataTable) {
  const c = ctx(this);
  const run = command(c);
  assert.doesNotMatch(run, /--dry-run/, "a dry run executes no scenario");
  const report = join(c.dir!, "reports/bdd.ndjson");
  rmSync(report, { force: true });
  const r = await sh(run, c.dir!);
  let messages: Record<string, any>[];
  try {
    messages = readFileSync(report, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch (e) {
    assert.fail(`\`${run}\` wrote no report: ${String(e)}\n${r.out}`);
  }
  const names = new Map(messages.flatMap((m) => (m.pickle ? [[m.pickle.id, m.pickle.name] as const] : [])));
  const cases = new Map(messages.flatMap((m) => (m.testCase ? [[m.testCase.id, m.testCase.pickleId] as const] : [])));
  const ran = messages.flatMap((m) => (m.testCaseStarted ? [names.get(cases.get(m.testCaseStarted.testCaseId))] : []));
  assert.deepEqual(ran.sort(), table.hashes().map((x) => x.scenario).sort());
});

Then("the brief's test command is {string}", function (want: string) {
  assert.equal(command(ctx(this)), want);
});

Then("Red's prompt tells the agent to run tests with the command {string}", function (want: string) {
  const c = ctx(this);
  assert.equal(command(c), want);
  const says = prompt(c).split("\n").some((l) => /\brun\b/i.test(l) && /\b(tests?|scenarios?)\b/i.test(l) && (l.includes(want) || /\bbrief\b.*\bcommand\b|\bcommand\b.*\bbrief\b/i.test(l)));
  assert.ok(says, "no line of Red's prompt says to run tests with the brief's command");
});

Then("Red's prompt tells the agent not to run the full suite", function () {
  const sentences = prompt(ctx(this)).split(/\n|(?<=[.!?])\s/);
  assert.ok(sentences.some((s) => /\bfull suite\b/i.test(s) && /\b(not|never|don't)\b/i.test(s)), "no sentence of Red's prompt says not to run the full suite");
});

Then("Red's prompt says that CI runs the other items' scenarios, so CI checks a step file Red edits that they also use", function () {
  const lines = prompt(ctx(this)).split("\n");
  assert.ok(lines.some((l) => /\bCI\b/.test(l) && /\bother items' scenarios\b/i.test(l) && /\bstep[- ](definition )?file\b/i.test(l)),
    "no line of Red's prompt says CI runs the other items' scenarios and so checks a shared step file");
});

// ---- Then: the stage record ----

/** The stage record of Red's attempt `n`. `select *`, so a figure the record lacks reads as missing. */
async function stageRecord(c: Ctx, n: number): Promise<Record<string, unknown>> {
  assert.equal(c.error, undefined, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  const rows = (await need().pool.query("select * from stage_run where run_id = $1 and stage_id = 'red' and attempt = $2", [c.runId, n])).rows;
  assert.equal(rows.length, 1, `Red's attempt ${n} has no stage record`);
  assert.equal(rows[0].status, c.acts[n - 1]!.otherwise === "passes" ? "failed" : "passed", "the attempt didn't end as the scenario says");
  return rows[0];
}

Then("the stage record holds {int} input tokens, a wall time of {int} minutes and {int} test runs", long, async function (tokens: number, minutes: number, runs: number) {
  const r = await stageRecord(ctx(this), 1);
  assert.deepEqual({ tokens: r.tokens_in, wallMs: r.wall_ms, runs: r.test_runs }, { tokens, wallMs: minutes * MINUTE, runs });
});

Then("the stage record holds {int} test runs", long, async function (runs: number) {
  assert.equal((await stageRecord(ctx(this), 1)).test_runs, runs);
});

Then(/^the stage record of Red's (first|second) attempt holds (\d+) test runs?$/, long, async function (which: string, runs: string) {
  assert.equal((await stageRecord(ctx(this), which === "first" ? 1 : 2)).test_runs, Number(runs));
});

Then("the Retro's record of Red attempt {int} gives {int} input tokens, a wall time of {int} minutes and {int} test runs",
  function (n: number, tokens: number, minutes: number, runs: number) {
    const record = ctx(this).records?.find((r) => r.record === `red attempt ${n} transcript`);
    assert.ok(record, `the Retro has no record of Red attempt ${n}`);
    const detail = record.detail ?? "";
    for (const figure of [`\\b${tokens} (tokens in|input tokens)\\b`, `\\b${minutes} minutes\\b`, `\\b${runs} test runs\\b`]) assert.match(detail, new RegExp(figure));
  });

// ---- Then: the red proof ----

Then("the prompt of that Red attempt held the red brief", function () {
  const c = ctx(this);
  for (const heading of ["The item's scenarios", STEPS, "Step-definition files", "The test command"]) part(c, heading);
});

/** How the engine ended the scenario's Red attempt. */
function proof(c: Ctx): StageReport {
  assert.equal(c.error, undefined, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  const r = c.reports.find((x) => x.status !== "started");
  assert.ok(r, "Red's attempt never ended");
  return r;
}

Then("the red proof of item {int} is accepted", function (item: number) {
  const c = ctx(this);
  assert.equal(item, c.item);
  const r = proof(c);
  assert.equal(r.status, "passed", `the proof was refused: ${r.failureReason}`);
});

Then("the red proof of item {int} is refused, naming {string}", function (item: number, name: string) {
  const c = ctx(this);
  assert.equal(item, c.item);
  const r = proof(c);
  assert.equal(r.status, "failed");
  assert.ok(r.failureReason?.includes(name), `the reason doesn't name "${name}": ${r.failureReason}`);
  const others = ofItem(c).map((s) => s.name).filter((n) => n !== name && r.failureReason?.includes(n));
  assert.deepEqual(others, [], "the reason names a scenario that is as it should be");
});
