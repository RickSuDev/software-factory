// Step definitions for features/pbi-540-readiness-checks-criteria-against-shipped-pbis.feature.
//
// "Readiness runs" is the real pollOnce on PBI 4's shared test database, with a fake board and a fake repo host. The
// repo's .factory/dor.md is this repo's own file, from the working tree. The judge is the real haikuJudge, so it sends
// the real judgePrompt, to a stand-in model that knows nothing but the prompt it's sent.
//
// The contract these steps set up, which the code reads and writes:
// - A repo's feature files are read through RepoHost.featureFiles(repo, ref), at the default branch's head. File names
//   here carry no PBI number, so a file's PBI comes from its @pbi-N tag. An item's own PBI number is its external id.
// - A prompt shows a shipped scenario as its Gherkin line, `Scenario: <name>`, or as JSON with the name under "scenario"
//   or "name". The scenario is marked as PBI 41's by `"pbi":41` earlier on the same line, or else by the nearest line
//   above it that holds only "PBI 41", with any Markdown heading marks or a colon around it.
// - The item stays in its fenced JSON block, and each dor.md line to judge stays a {"index":n,"criterion":"..."} line.
//   One readiness check may send several prompts, and each gets a reply on the lines it holds.
// - The stand-in refuses a prompt longer than MAX_PROMPT, as the model's API refuses one over its context window.
//
// The item from #435 is features/support/issue-435.md, the issue's body as GitHub holds it. Its first criterion is the
// one Readiness passed.
import { Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fakeBacklog, fakeRepoHost } from "../../src/adapters/fake.ts";
import { haikuJudge, type AgentArgs, type AgentResult } from "../../src/agent/run.ts";
import { pollOnce } from "../../src/watcher/poller.ts";
import { baseFiles } from "./pbi-12.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const REPO = "acme/exports";
const HEAD = "main-head";
const DOR = ".factory/dor.md";
const LINE = "No acceptance criterion contradicts behaviour that a scenario of an earlier shipped PBI checks, unless the item says it replaces that behaviour and names that PBI.";
const FITTING = "An export names its month in the file name";
/** The stand-in model's context window in characters: 200,000 tokens of 3 characters each. */
const MAX_PROMPT = 600_000;

type BoardItem = { title: string; criteria: string[]; lead: string; body?: string };
type Conflict = { criterion: string; scenario: string };
type Ctx = {
  board: ReturnType<typeof fakeBacklog>;
  host: ReturnType<typeof fakeRepoHost>;
  sourceId: string;
  items: Map<number, BoardItem>;
  /** What the test says contradicts what, which the stand-in applies only to what its prompt shows. */
  conflicts: Conflict[];
  /** The scenario the last Given named, for a following "that scenario". */
  scenario?: string;
  prompts: string[];
  unreadable: boolean;
  /** The results the "Readiness failed item 61" Given left, which the scenario's first Then checks. */
  before?: { item: number; pbi: number; state: string; results: Result[] };
};
type Result = { criterion: string; status: string; reason: string | null };

function ctx(world: object): Ctx {
  const c = (world as { pbi540?: Ctx }).pbi540;
  assert.ok(c, "no item was set up");
  return c;
}

function itemOf(c: Ctx, n: number): BoardItem {
  const it = c.items.get(n);
  assert.ok(it, `item ${n} wasn't set up`);
  return it;
}

Before({ tags: "@pbi-540 and not @ac-1", ...long }, async function () {
  const d = await testDb();
  assert.ok(d, "src/store/test-db.ts doesn't exist");
  await d.pool.query('truncate item, event, backlog_source, repo, "user", override cascade');
});

// ---- the stand-in model ----

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type PromptItem = { title: string; body: string; acceptanceCriteria: string[] };

/** The item a prompt holds in a fenced JSON block, and the prompt without that block. */
function readPrompt(prompt: string): { item: PromptItem; rest: string } {
  for (const m of prompt.matchAll(/^(`{3,})json\n([\s\S]*?)\n\1$/gm)) {
    let data: Partial<PromptItem>;
    try {
      data = JSON.parse(m[2]);
    } catch {
      continue;
    }
    if (typeof data?.title !== "string" || !Array.isArray(data.acceptanceCriteria)) continue;
    return { item: data as PromptItem, rest: prompt.slice(0, m.index) + prompt.slice(m.index + m[0].length) };
  }
  throw new Error("the judge's prompt holds no item as fenced JSON");
}

/** The PBI each showing of `scenario` in the prompt is marked with, null for one with no mark. Empty when it isn't shown. */
function marksOf(rest: string, scenario: string): (number | null)[] {
  const name = escaped(scenario);
  const shown = new RegExp(`Scenario(?: Outline)?:[ \\t]*${name}(?=[ \\t]*(?:$|\\\\n|"))|"(?:scenario|name)":[ \\t]*"${name}"`, "gm");
  return [...rest.matchAll(shown)].map((m) => {
    const above = rest.slice(0, m.index);
    const mark = [...above.slice(above.lastIndexOf("\n") + 1).matchAll(/"pbi":[ \t]*"?(\d+)/g)].at(-1)
      ?? [...above.matchAll(/^[ \t#*]*PBI (\d+)[ \t:*]*$/gm)].at(-1);
    return mark ? Number(mark[1]) : null;
  });
}

const replaces = (pbi: number) => `This item replaces the behaviour of PBI ${pbi}.`;

/** Answers as a judge that fails only the earlier-behaviour line, and only for a conflict the prompt shows both sides of. */
function answer(prompt: string, conflicts: Conflict[]): string {
  const { item, rest } = readPrompt(prompt);
  const found = conflicts.filter((k) => item.acceptanceCriteria.includes(k.criterion)).flatMap((k) =>
    marksOf(rest, k.scenario)
      .filter((pbi) => pbi === null || !item.body.includes(replaces(pbi)))
      .map((pbi) => `The criterion contradicts the scenario "${k.scenario}" of ${pbi === null ? "an earlier PBI" : `PBI ${pbi}`}.`));
  const lines = [...rest.matchAll(/^\{"index":\d+,"criterion":.*\}$/gm)].map((m) => JSON.parse(m[0]) as { index: number; criterion: string });
  return [
    ...lines.map((l) => JSON.stringify(l.criterion === LINE && found.length > 0
      ? { index: l.index, status: "failed", reason: found.join(" ") }
      : { index: l.index, status: "passed", reason: "ok" })),
    ...item.acceptanceCriteria.map((_, i) => JSON.stringify({ criterion: i + 1, scenario: true, reason: "A test can check it." })),
    JSON.stringify({ flags: [], oversized: false, rules: [], doubts: [] }),
  ].join("\n");
}

const model = (c: Ctx) => async (a: AgentArgs): Promise<AgentResult> => {
  c.prompts.push(a.prompt);
  const fits = a.prompt.length <= MAX_PROMPT;
  return {
    ok: fits, text: fits ? answer(a.prompt, c.conflicts) : "Prompt is too long", costUsd: 0, tokensIn: 1, tokensOut: 1,
    model: a.model, limit: null, usage: null, transcript: "",
  };
};

// ---- the board, the repo and the poll ----

async function setUp(world: object, n: number, item: BoardItem): Promise<Ctx> {
  const host = fakeRepoHost();
  for (const [path, text] of Object.entries({ ...baseFiles, [DOR]: readFileSync(join(process.cwd(), DOR), "utf8") }))
    host.files.set(`${REPO}@${HEAD}:${path}`, text);
  host.heads.set(REPO, HEAD);
  const pool = need().pool;
  const source = await pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'test:' || gen_random_uuid()) returning id");
  await pool.query("insert into repo (host_adapter, url) values ('fake', $1)", [`https://github.com/${REPO}`]);
  const c: Ctx = { board: fakeBacklog(), host, sourceId: source.rows[0].id, items: new Map([[n, item]]), conflicts: [], prompts: [], unreadable: false };
  const { featureFiles, readFile } = host;
  const check = () => {
    if (c.unreadable) throw new Error("the repo host can't read the feature files");
  };
  host.featureFiles = async (repo, ref) => {
    check();
    return featureFiles!.call(host, repo, ref);
  };
  host.readFile = async (repo, ref, path) => {
    if (path.startsWith("features/")) check();
    return readFile.call(host, repo, ref, path);
  };
  // "Then item {int} isn't Queued" is #528's step (pbi-528.steps.ts), which reads the item's state through this.
  Object.assign(world, { pbi540: c, itemState: (k: number) => stateOf(c, k) });
  return c;
}

const bodyOf = (it: BoardItem) => it.body ?? `${it.lead}\n\n## Acceptance criteria\n\n${it.criteria.map((a) => `- ${a}`).join("\n")}\n`;

/** Puts the item on the board as its text reads now. An edit seeds it again, as an edit on GitHub changes the issue. */
async function put(c: Ctx, n: number): Promise<void> {
  const it = itemOf(c, n);
  await c.board.seed({ externalId: String(n), title: it.title, body: bodyOf(it), acceptanceCriteria: it.criteria, repo: REPO });
}

async function runReadiness(c: Ctx, n: number): Promise<void> {
  if (!(await c.board.adapter.getItem(String(n)))) await put(c, n);
  c.prompts = [];
  await pollOnce({
    pool: need().pool, adapter: c.board.adapter, repoHost: c.host, sourceId: c.sourceId,
    judge: haikuJudge({ models: { triage: "claude-haiku-4-5" } }, model(c), async () => "medium"),
  });
}

function featureText(pbi: number, scenario: string, extra = ""): string {
  return `@pbi-${pbi}\nFeature: Monthly exports\n  A person exports a month of records.\n\n  @ac-1\n  Scenario: ${scenario}\n`
    + `    Given a month of records\n    When a person exports the month\n    Then the export does what the scenario's name says\n${extra}`;
}

const fileName = (scenario: string) => `features/${scenario.toLowerCase().replace(/[^a-z]+/g, "-")}.feature`;

function ship(c: Ctx, pbi: number, scenario: string, sha = HEAD): void {
  c.host.files.set(`${REPO}@${sha}:${fileName(scenario)}`, featureText(pbi, scenario));
  c.scenario = scenario;
}

Given("item {int} is an issue in a repo with this repo's Definition of Ready", long, async function (n: number) {
  await setUp(this, n, { title: "Export an empty month", criteria: [FITTING], lead: "People export months that hold no records." });
});

Given("PBI {int} shipped the scenario {string}", function (pbi: number, scenario: string) {
  ship(ctx(this), pbi, scenario);
});

Given("item {int}'s own scenario {string} is on the default branch", function (n: number, scenario: string) {
  const c = ctx(this);
  itemOf(c, n);
  ship(c, n, scenario);
});

Given(/^PBI (\d+)'s scenario "([^"]+)" is only on PBI (\d+)'s own branch$/, function (pbi: string, scenario: string, owner: string) {
  assert.equal(pbi, owner);
  const c = ctx(this);
  const sha = `branch-head-${pbi}`;
  ship(c, Number(pbi), scenario, sha);
  c.host.branches.set(`${REPO}@factory/pbi-${pbi}-r1`, [HEAD, sha]);
});

Given("the repo has no feature files", function () {
  assert.ok(![...ctx(this).host.files.keys()].some((k) => k.includes(":features/")), "the repo holds a feature file");
});

Given("the repo also holds the scenarios of so many other shipped PBIs that one judge call can't hold them all", function () {
  const c = ctx(this);
  // PBI 41's file is neither first nor last, by file name or by PBI number, so a list cut short at either end misses it.
  const others = [...Array(30).keys()].flatMap((i) => [{ pbi: 10 + i, at: i % 2 ? "a" : "z" }, { pbi: 100 + i, at: i % 2 ? "z" : "a" }]);
  let size = 0;
  for (const { pbi, at } of others) {
    const more = [...Array(100).keys()].map((k) =>
      `\n  @ac-1\n  Scenario: Report ${pbi} shows total ${k + 1}\n    Given report ${pbi} has ${k + 1} totals\n    When a person opens report ${pbi}\n    Then report ${pbi} shows total ${k + 1} beside its label\n`).join("");
    const text = featureText(pbi, `Report ${pbi} opens`, more);
    size += text.length;
    c.host.files.set(`${REPO}@${HEAD}:features/${at}-report-${pbi}.feature`, text);
  }
  assert.ok(size > MAX_PROMPT, `the other scenarios take only ${size} characters, which one judge call can hold`);
});

Given("the repo's shipped scenarios can't be read", function () {
  ctx(this).unreadable = true;
});

// ---- the item's text ----

Given(/^item (\d+) has the criterion "([^"]+)", which contradicts that scenario$/, function (n: string, criterion: string) {
  const c = ctx(this);
  assert.ok(c.scenario, "no scenario was named");
  itemOf(c, Number(n)).criteria = [criterion];
  c.conflicts.push({ criterion, scenario: c.scenario });
});

Given(/^item (\d+) has the criterion "([^"]+)", which contradicts no shipped scenario$/, function (n: string, criterion: string) {
  itemOf(ctx(this), Number(n)).criteria = [criterion];
});

Given("item {int}'s criterion {string} contradicts that scenario too", function (n: number, criterion: string) {
  const c = ctx(this);
  assert.ok(itemOf(c, n).criteria.includes(criterion), `item ${n} has no such criterion`);
  assert.ok(c.scenario, "no scenario was named");
  c.conflicts.push({ criterion, scenario: c.scenario });
});

Given("every acceptance criterion of item {int} can be tested", function (n: number) {
  // The stand-in judge passes every line but the earlier-behaviour line, so each criterion counts as testable.
  assert.ok(itemOf(ctx(this), n).criteria.length > 0);
});

Given("item {int}'s text doesn't say it replaces any earlier behaviour", function (n: number) {
  assert.doesNotMatch(bodyOf(itemOf(ctx(this), n)), /replaces/i);
});

Given("item {int}'s text doesn't name PBI {int}", function (n: number, pbi: number) {
  assert.doesNotMatch(bodyOf(itemOf(ctx(this), n)), names(pbi));
});

Given("item {int}'s text says it replaces the behaviour of PBI {int}", function (n: number, pbi: number) {
  itemOf(ctx(this), n).lead += ` ${replaces(pbi)}`;
});

Given("item {int}'s text says only that PBI {int} is related", function (n: number, pbi: number) {
  itemOf(ctx(this), n).lead += ` PBI ${pbi} is related.`;
});

Given("Readiness failed item {int} on the earlier-behaviour line, naming PBI {int}", long, async function (n: number, pbi: number) {
  const c = ctx(this);
  await runReadiness(c, n);
  c.before = { item: n, pbi, state: await stateOf(c, n), results: await resultsOf(c, n) };
});

When("the author edits item {int} to say it replaces the behaviour of PBI {int}", async function (n: number, pbi: number) {
  const c = ctx(this);
  itemOf(c, n).lead += ` ${replaces(pbi)}`;
  await put(c, n);
});

// ---- the item from #435 ----

Given("an item with the title, text and original criteria of #435, in a repo that holds this repo's Definition of Ready and feature files", long, async function () {
  const body = readFileSync(join(process.cwd(), "features", "support", "issue-435.md"), "utf8");
  const criteria = [...body.matchAll(/^- \[ \] (.+)$/gm)].map((m) => m[1]);
  assert.equal(criteria.length, 3);
  const c = await setUp(this, 435, {
    title: "The PBI 157 standby takeover scenario passes every time, so a late takeover stops failing CI after #386", criteria, lead: "", body,
  });
  const dir = join(process.cwd(), "features");
  for (const f of readdirSync(dir).filter((name) => name.endsWith(".feature")))
    c.host.files.set(`${REPO}@${HEAD}:features/${f}`, readFileSync(join(dir, f), "utf8"));
});

Given("its first criterion says the standby takes over within 30 seconds {string}", function (words: string) {
  const first = itemOf(ctx(this), 435).criteria[0];
  assert.ok(first.includes("the standby launches a cell for a queued item within 30 seconds"), first);
  assert.ok(first.includes(words), first);
});

Given("that criterion contradicts PBI {int}'s scenario {string}", function (pbi: number, scenario: string) {
  const c = ctx(this);
  const holds = [...c.host.files.values()].filter((t) => new RegExp(`^\\s*Scenario: ${escaped(scenario)}$`, "m").test(t));
  assert.equal(holds.length, 1, `${holds.length} feature files hold the scenario`);
  assert.match(holds[0], new RegExp(`^@pbi-${pbi}\\b`));
  c.conflicts.push({ criterion: itemOf(c, 435).criteria[0], scenario });
});

// ---- Readiness runs ----

When("Readiness runs on item {int}", long, async function (n: number) {
  await runReadiness(ctx(this), n);
});

When("Readiness runs on the item from #435", long, async function () {
  await runReadiness(ctx(this), 435);
});

When("the repo's shipped scenarios can be read again and Readiness next runs on item {int}", long, async function (n: number) {
  const c = ctx(this);
  c.unreadable = false;
  await runReadiness(c, n);
});

// ---- what Readiness decided ----

/** "PBI 41" or "#41", and not "#410". */
const names = (pbi: number) => new RegExp(`(?:\\bPBI |#)${pbi}\\b`);

async function stateOf(c: Ctx, n: number): Promise<string> {
  const r = await need().pool.query<{ state: string }>("select state from item where source_id = $1 and external_id = $2", [c.sourceId, String(n)]);
  assert.equal(r.rowCount, 1, `the factory holds no item ${n}`);
  return r.rows[0].state;
}

/** The dor.md results of the item's last readiness check. */
async function resultsOf(c: Ctx, n: number): Promise<Result[]> {
  const r = await need().pool.query<Result>(
    `select p.criterion, p.status, p.reason from policy_result p join item i on i.id = p.item_id
     where i.source_id = $1 and i.external_id = $2 and p.file = 'dor' and p.run_id is null
       and p.at = (select max(q.at) from policy_result q where q.item_id = i.id and q.file = 'dor' and q.run_id is null)`,
    [c.sourceId, String(n)]);
  return r.rows;
}

function lineIn(results: Result[], n: number): Result {
  const found = results.filter((r) => r.criterion === LINE);
  assert.equal(found.length, 1, `the last readiness check of item ${n} holds ${found.length} results for the earlier-behaviour line: ${JSON.stringify(results)}`);
  return found[0];
}

function failedNaming(results: Result[], n: number, pbis: number[]): void {
  const line = lineIn(results, n);
  assert.equal(line.status, "failed", `the line ${line.status}: ${line.reason}`);
  for (const pbi of pbis) assert.match(line.reason ?? "", names(pbi));
}

async function commentNames(c: Ctx, n: number, pbi: number): Promise<void> {
  const comment = (await c.board.comments(String(n))).filter((b) => b.includes("failed these readiness checks")).at(-1);
  assert.ok(comment, `item ${n}'s issue has no readiness comment`);
  assert.match(comment.split(LINE)[1] ?? "", names(pbi), `the comment doesn't name PBI ${pbi} under the earlier-behaviour line: ${comment}`);
}

Then(/^item (\d+) is in (NotReady|Queued)$/, async function (n: string, state: string) {
  assert.equal(await stateOf(ctx(this), Number(n)), state);
});

Then("the item from #435 is in NotReady", async function () {
  assert.equal(await stateOf(ctx(this), 435), "NotReady");
});

Then(/^the earlier-behaviour line failed for item (\d+), with a reason that names PBI (\d+)(?: and PBI (\d+))?$/, async function (n: string, a: string, b: string | null) {
  failedNaming(await resultsOf(ctx(this), Number(n)), Number(n), [a, b].filter((p) => p != null).map(Number));
});

Then("the earlier-behaviour line failed for the item from #435, with a reason that names PBI {int}", async function (pbi: number) {
  failedNaming(await resultsOf(ctx(this), 435), 435, [pbi]);
});

Then("the earlier-behaviour line passed for item {int}", async function (n: number) {
  const c = ctx(this);
  if (c.before) {
    assert.equal(c.before.state, "NotReady", "the readiness check before the author's edit didn't turn the item away");
    failedNaming(c.before.results, c.before.item, [c.before.pbi]);
  }
  const line = lineIn(await resultsOf(c, n), n);
  assert.equal(line.status, "passed", `the line ${line.status}: ${line.reason}`);
});

Then("the readiness comment on item {int}'s issue names PBI {int}", async function (n: number, pbi: number) {
  await commentNames(ctx(this), n, pbi);
});

Then("the readiness comment on the issue of the item from #435 names PBI {int}", async function (pbi: number) {
  await commentNames(ctx(this), 435, pbi);
});

// ---- what the judge was given ----

Then(/^the judge was given PBI (\d+)'s scenario "([^"]+)", marked as PBI (\d+)'s$/, function (pbi: string, scenario: string, marked: string) {
  assert.equal(pbi, marked);
  const c = ctx(this);
  assert.ok(c.prompts.length > 0, "the judge was never asked");
  const marks = c.prompts.flatMap((p) => marksOf(readPrompt(p).rest, scenario));
  assert.ok(marks.length > 0, "no prompt of the judge's holds the scenario");
  assert.deepEqual([...new Set(marks)], [Number(pbi)], "the scenario isn't marked as its PBI's");
});

Then("the judge was told to name the earlier PBI in its reason when a criterion contradicts a shipped scenario", function () {
  const c = ctx(this);
  assert.ok(c.prompts.length > 0, "the judge was never asked");
  for (const p of c.prompts) {
    // The dor.md line itself says "contradicts" and "names that PBI", so it doesn't count as the instruction.
    const own = readPrompt(p).rest.split("\n").filter((l) => !l.includes(LINE));
    assert.ok(own.some((l) => [/contradict/i, /\bnam(?:e|es|ing)\b/i, /\bPBI\b/, /\breason\b/i].every((w) => w.test(l))),
      "no line of the judge's prompt tells it to name the earlier PBI in its reason");
  }
});

// ---- this repo's Definition of Ready ----

// "Given this repo's {string}" is #604's step (pbi-604.steps.ts). The Then reads the file itself.
Then("the line directly after its Given\\/When\\/Then line is exactly:", function (expected: string) {
  const lines = readFileSync(join(process.cwd(), DOR), "utf8").split(/\r?\n/);
  const at = lines.flatMap((l, i) => (l.startsWith("- [ ] ") && l.includes("Given/When/Then") ? [i] : []));
  assert.equal(at.length, 1, `${at.length} lines of ${DOR} ask for a Given/When/Then scenario`);
  assert.equal(lines[at[0] + 1], expected);
});
