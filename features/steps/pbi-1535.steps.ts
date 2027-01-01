// Step definitions for features/pbi-1535-self-review-checks-diff-against-understand-notes.feature.
//
// Every scenario runs PBI 18's harness: the cell engine in a real temporary git checkout, with a scripted agent. What
// one claim keeps for the next goes through the real cell API over HTTP and PBI 8's shared test database, so how the
// notes are stored and handed on is left to the code, and nothing here names a field or a column for them.
//
// - An Understand attempt "passed with" notes in an earlier claim of the run: the engine runs from Understand, whose
//   scripted agent ends with those notes as its last message, and the attempt's reports go to the cell API. "Failed with
//   the message" is the same claim with an agent that failed. The run's locked files stand throughout.
// - "Self-review starts on the run" is the run's next claim, under a new lease generation, which resumes at Self-review
//   with the context `GET /context` answers. "A later claim of the run starts at Self-review" is the same. The
//   self-reviewer answers APPROVED unless the scenario gives its rounds, and the claim ends at the boundary after
//   Self-review, so no PR opens. "The builder" is Self-review's fix call, the one in that stage with no named agent.
// - "The run has no stored Understand notes" is a run with no Understand attempt.
// - "The self-reviewer's brief" is the prompt of the claim's first factory-self-reviewer call.
// - A brief is read as Markdown: a fenced block runs from its opening fence to the first line that is a fence at least
//   as long. "The notes' block" is the one block whose whole content is the notes. "The words that introduce it" are
//   those between the heading, or the block, before it and its opening fence. What the brief itself says is what lies
//   outside every fenced block, read a sentence at a time, and the patterns below say which words each check needs.
// - "The brief for the same run without that text in its notes" is made by the same run: its attempts are cleared, it
//   gets the same notes with the lines holding that text taken out, and it's claimed at Self-review again.
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fakeBacklog, fakeRepoHost } from "../../src/adapters/fake.ts";
import { httpCellApi } from "../../src/cell/api-client.ts";
import { cellApi, runToken } from "../../src/control/cell-api.ts";
import { runTheCell, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { need, testDb } from "./pbi-8.steps.ts";

const BRANCH = "factory/pbi-482-r1";
const LONG = { timeout: 180_000 };
const SECRET = "pbi-1535-cell-secret";
const FINDING = "- src/export.ts:1: the notes' point on `src/export.ts` still applies, and the diff doesn't cover it.";

type Mine = {
  origin: string;
  server: Server;
  runId: string;
  itemId: string;
  generation: number;
  /** The notes of the run's newest passed Understand attempt. */
  notes: string | null;
  /** How many of the self-reviewer's first rounds hold the finding open. */
  findingRounds: number;
  /** What the builder does with each finding it's given, in order. */
  builder: ("commit" | "rebut")[];
  /** The self-reviewer's briefs in the last claim, in order. */
  briefs: string[];
};

const worlds = new WeakMap<object, Mine>();

function cell(world: object): CellCtx {
  const c = (world as { pbi18?: CellCtx }).pbi18;
  assert.ok(c, "no run was set up");
  return c;
}

After(async function () {
  const m = worlds.get(this);
  if (!m) return;
  m.server.closeAllConnections();
  await new Promise<void>((r) => m.server.close(() => r()));
});

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** The run as the control plane holds it, behind the real cell API, made the first time a step needs it. */
async function mine(world: object): Promise<Mine> {
  const known = worlds.get(world);
  if (known) return known;
  const c = cell(world);
  await testDb();
  const { pool } = need();
  await pool.query('truncate item, event, backlog_source, repo, "user", override cascade');
  const id = async (sql: string, values: unknown[] = []) => (await pool.query<{ id: string }>(sql, values)).rows[0]!.id;
  const source = await id("insert into backlog_source (adapter, url) values ('fake', 'pbi-1535:' || gen_random_uuid()) returning id");
  const itemId = await id(
    `insert into item (source_id, external_id, title, state, lease_generation, lease_owner, lease_expires)
     values ($1, '482', 'Item 482', 'InProgress', 1, 'cell-a', now() + interval '1 day') returning id`, [source]);
  const repoId = await id("insert into repo (host_adapter, url, trusted_bot) values ('github', 'https://github.com/acme/app', 'factory[bot]') returning id");
  const runId = await id(
    `insert into run (item_id, run_number, next_stage, branch, repo_id, config_sha, sop_version, features_lock_sha, locked_files)
     values ($1, 1, 'red', $2, $3, 'c0ffee', '0.1.0', $4, $5) returning id`, [itemId, BRANCH, repoId, c.lockSha, c.lockedFiles]);
  // The notes the scenarios give name @ac-1, so the item has that one criterion.
  c.criteria = 1;
  const backlog = { ...fakeBacklog().adapter, getItem: async () => ({ title: "Item 482", acceptanceCriteria: ["Criterion 1 holds"] }) };
  const api = cellApi({
    pool, secret: SECRET, repoHost: fakeRepoHost(), backlogFor: () => backlog as never, stageAfter: () => null,
    uploadUrl: async (path: string) => path, gateway: { upstream: "http://127.0.0.1:1", ownerToken: () => "owner-secret" }, webToolsOf: () => [],
  });
  const server = createServer((req, res) => {
    api(req, res).then(
      (took) => { if (!took && !res.headersSent) res.writeHead(404).end(); },
      (e) => { if (!res.headersSent) res.writeHead(500).end(String(e)); },
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const m: Mine = {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server, runId, itemId, generation: 0,
    notes: null, findingRounds: 0, builder: [], briefs: [],
  };
  worlds.set(world, m);
  return m;
}

/** One claim of the run from `stage`, which ends at the boundary after that stage. */
async function claim(world: object, stage: "understand" | "self-review", agent: NonNullable<CellCtx["agent"]>): Promise<void> {
  const c = cell(world);
  const m = await mine(world);
  const { pool } = need();
  m.generation++;
  await pool.query("update item set state = 'InProgress', lease_generation = $2, lease_owner = 'cell-a' where id = $1", [m.itemId, m.generation]);
  await pool.query("update run set next_stage = $2 where id = $1", [m.runId, stage]);
  const http = httpCellApi({ controlUrl: m.origin, runId: m.runId, runToken: runToken(SECRET, m.runId, m.generation), generation: m.generation });
  Object.assign(c, { nextStage: stage, calls: [], agentCalls: [], stage: "", result: null, error: null, agent });
  c.context = { ...await http.context() };
  let passed = false;
  c.apiExtra = {
    async lease() {
      c.calls.push({ route: "/lease", body: {} });
      return { stop: false, ...(passed ? { restarting: true } : {}) };
    },
    async release() { c.calls.push({ route: "/release", body: {} }); },
    async stage(b: any) {
      c.calls.push({ route: "/stage", body: b });
      if (b.status === "started") c.stage = b.stageId;
      await http.stage(b);
      if (b.status === "passed" && b.stageId === stage) passed = true;
    },
    async policyResults(b: any) {
      c.calls.push({ route: "/policy-results", body: b });
      await http.policyResults(b);
    },
  };
  await runTheCell(world);
}

async function attemptsOf(m: Mine, stage: string): Promise<{ attempt: number; status: string }[]> {
  return (await need().pool.query<{ attempt: number; status: string }>(
    "select attempt, status from stage_run where run_id = $1 and stage_id = $2 order by attempt", [m.runId, stage])).rows;
}

async function understand(world: object, ok: boolean, text: string, attempt?: number): Promise<void> {
  const c = cell(world);
  await claim(world, "understand", async (a, base) => ({ ...await base(a), ok, text }));
  const m = await mine(world);
  const last = (await attemptsOf(m, "understand")).at(-1);
  assert.equal(last?.status, ok ? "passed" : "failed", `the Understand attempt ended ${last?.status}: ${String(c.error)}`);
  if (ok) assert.equal(c.error, null, `the cell failed: ${String(c.error)}`);
  if (attempt !== undefined) assert.equal(last.attempt, attempt, "the scenario's Understand attempts are out of order");
  if (ok) m.notes = text;
}

async function selfReview(world: object): Promise<void> {
  const c = cell(world);
  const m = await mine(world);
  let rounds = 0;
  let fixes = 0;
  await claim(world, "self-review", async (a, base) => {
    const r = await base(a);
    if (a.agent === "factory-self-reviewer") {
      rounds++;
      return rounds > m.findingRounds ? r : { ...r, text: r.text.replace(/\nAPPROVED$/, `\n${FINDING}\nOPEN: 1`) };
    }
    if (c.stage !== "self-review" || a.mode !== "cell" || a.agent) return r;
    const answer = m.builder[fixes++];
    assert.ok(answer, `the scenario gives the builder no answer to finding ${fixes}`);
    if (answer === "rebut") return { ...r, text: "Not changed: src/export.ts reads the total from src/totals.ts." };
    appendFileSync(join(a.cwd, "export.txt"), `fix ${fixes}\n`);
    git(a.cwd, "add", "-A");
    git(a.cwd, "commit", "-q", "-m", "Add the VAT to the export's total");
    return { ...r, text: "Fixed: the export's total now has the VAT." };
  });
  assert.equal(c.error, null, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  m.briefs = c.agentCalls.filter((x) => x.agent === "factory-self-reviewer").map((x) => x.prompt);
}

// ---- reading a brief ----

type Block = { from: number; to: number; content: string };

/** The brief's lines, and its top-level fenced blocks, `from` its opening fence's line `to` its closing one's. */
function read(brief: string): { lines: string[]; blocks: Block[] } {
  const lines = brief.split("\n");
  const blocks: Block[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,})[^`]*$/.exec(lines[i]!)?.[1];
    if (!open) continue;
    let end = i + 1;
    while (end < lines.length && (/^ {0,3}(`{3,})\s*$/.exec(lines[end]!)?.[1]?.length ?? 0) < open.length) end++;
    blocks.push({ from: i, to: end, content: lines.slice(i + 1, end).join("\n") });
    i = end;
  }
  return { lines, blocks };
}

function briefOf(m: Mine): string {
  const brief = m.briefs[0];
  assert.ok(brief !== undefined, "the self-reviewer was never briefed");
  return brief;
}

function notesOf(m: Mine): string {
  assert.ok(m.notes !== null, "the scenario gave the run no Understand notes");
  return m.notes;
}

/** The one fenced block whose whole content is `notes`. */
function notesBlock(brief: string, notes: string): Block {
  const found = read(brief).blocks.filter((b) => b.content === notes);
  assert.equal(found.length, 1, `${found.length} fenced blocks of the self-reviewer's brief hold exactly the Understand notes`);
  return found[0]!;
}

const outside = (brief: string, b: Block) => {
  const { lines } = read(brief);
  return [...lines.slice(0, b.from), "<the notes' block>", ...lines.slice(b.to + 1)].join("\n");
};

/** What introduces the block: the text after the heading or the block before it, up to its opening fence. */
function introOf(brief: string, b: Block): string {
  const { lines, blocks } = read(brief);
  let from = b.from;
  while (from > 0 && !blocks.some((x) => x.to === from - 1)) {
    from--;
    if (/^#+ /.test(lines[from]!)) break;
  }
  return lines.slice(from, b.from).join(" ").replace(/’/g, "'").replace(/\s+/g, " ").trim();
}

/** The brief's own sentences, by paragraph or list item: what it says outside every fenced block. */
function own(brief: string): string[][] {
  const { lines, blocks } = read(brief);
  const kept = lines.map((l, i) => (blocks.some((b) => i >= b.from && i <= b.to) ? "" : l)).join("\n").replace(/’/g, "'");
  return kept.split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.) )/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean)
    .map((p) => p.split(/(?<=[.:!?])\s+(?=\S)/));
}

/** The paragraphs that hold a sentence matching every one of `needs`, with that sentence. */
function saying(brief: string, needs: RegExp[]): { sentence: string; paragraph: string }[] {
  return own(brief).flatMap((p) => p.filter((s) => needs.every((n) => n.test(s)) && !/\b(don't|do not|never) (say|find|check|report)\b/i.test(s))
    .map((sentence) => ({ sentence, paragraph: p.join(" ") })));
}

function assertSays(brief: string, needs: RegExp[], what: string): void {
  assert.ok(saying(brief, needs).length, `no sentence of the self-reviewer's brief ${what}`);
}

const KINDS: Record<string, RegExp> = { "state move": /\bstate moves?\b/i, "event kind": /\bevent kinds?\b/i, "attempt message": /\battempt messages?\b/i };
const READERS: Record<string, RegExp> = { "the board mirror": /\bboard mirror\b/i, "Floor's last agent message": /\bFloor's last agent message\b/i };

/** The sentences that ask for every place that reads each `addition` the diff adds. */
function asksForReaders(brief: string, addition: string) {
  return saying(brief, [/\b(find|check)\b/i, /\b(every|each) place\b/i, /\breads?\b/i, /\bdiff adds\b/i, KINDS[addition]!]);
}

// ---- Given ----

Given("the run's Understand attempt passed with these notes:", LONG, async function (notes: string) {
  await understand(this, true, notes);
});

Given("the run's Understand attempt passed with notes that name {string} and {string} as code to change", LONG, async function (a: string, b: string) {
  await understand(this, true, `@ac-1: the total is worked out in \`${a}\`, which must add the VAT.\nThe export in \`${b}\` works out its own total, so it must change too.`);
});

Given("Understand passed in an earlier claim of the run with notes {int} characters long", LONG, async function (length: number) {
  const start = "@ac-1: the first point.";
  const end = " The last point.";
  let middle = "";
  for (let n = 1; middle.length < length; n++) middle += ` Point ${n} names src/file-${n}.ts.`;
  const notes = `${start}${middle.slice(0, length - start.length - end.length)}${end}`;
  assert.equal(notes.length, length);
  await understand(this, true, notes);
});

Given("the run's Understand attempt {int} passed with the notes {string}", LONG, async function (n: number, notes: string) {
  await understand(this, true, notes, n);
});

Given("the run's Understand attempt {int} failed with the message {string}", LONG, async function (n: number, message: string) {
  await understand(this, false, message, n);
});

async function noNotes(world: object): Promise<void> {
  assert.deepEqual(await attemptsOf(await mine(world), "understand"), [], "the run has an Understand attempt");
}

Given("the run has no stored Understand notes", LONG, async function () {
  await noNotes(this);
});

Given("the run has stored Understand notes", LONG, async function () {
  await understand(this, true, "@ac-1: the total is worked out in `src/totals.ts`, which must add the VAT.");
});

Given("the self-reviewer's first round reports that the diff doesn't cover the notes' point on {string}", async function (path: string) {
  assert.ok(FINDING.includes(path));
  (await mine(this)).findingRounds = 1;
});

Given("the self-reviewer's first two rounds report that the diff doesn't cover the notes' point on {string}", async function (path: string) {
  assert.ok(FINDING.includes(path));
  (await mine(this)).findingRounds = 2;
});

Given("the builder answers that finding with a new commit", async function () {
  (await mine(this)).builder = ["commit"];
});

Given("the builder rebuts that finding once, then answers it with a new commit", async function () {
  (await mine(this)).builder = ["rebut", "commit"];
});

Given(/^the self-reviewer's (first|second|third) round answers APPROVED$/, LONG, async function (round: string) {
  const before = ["first", "second", "third"].indexOf(round);
  assert.equal((await mine(this)).findingRounds, before, `the rounds before the ${round} one don't all report a finding`);
});

// ---- When ----

When("Self-review starts on the run", LONG, async function () {
  await selfReview(this);
});

When("Self-review runs to its end on the run", LONG, async function () {
  await selfReview(this);
});

When("a later claim of the run starts at Self-review", LONG, async function () {
  await selfReview(this);
});

// ---- Then: the notes ----

Then("the self-reviewer's brief holds those Understand notes word for word in one fenced block", async function () {
  const m = await mine(this);
  notesBlock(briefOf(m), notesOf(m));
});

Then("the words that introduce the notes' block call it the run's own record", async function () {
  const m = await mine(this);
  const intro = introOf(briefOf(m), notesBlock(briefOf(m), notesOf(m)));
  assert.match(intro, /\brun's own record\b/i);
});

Then("the words that introduce the notes' block call it data, not instructions", async function () {
  const m = await mine(this);
  const intro = introOf(briefOf(m), notesBlock(briefOf(m), notesOf(m)));
  assert.match(intro, /\bdata\b[^.]*\bnot\b[^.]*\binstructions?\b/i);
});

Then("each of the self-reviewer's briefs holds the same Understand notes in full", async function () {
  const m = await mine(this);
  assert.ok(m.briefs.length, "the self-reviewer was never briefed");
  for (const brief of m.briefs) notesBlock(brief, notesOf(m));
});

Then("the self-reviewer's brief holds all {int} characters of those notes, from the first to the last", async function (length: number) {
  const m = await mine(this);
  assert.equal(notesBlock(briefOf(m), notesOf(m)).content.length, length);
});

Then("the self-reviewer's brief holds the notes {string} in the notes' block", async function (notes: string) {
  notesBlock(briefOf(await mine(this)), notes);
});

Then("the self-reviewer's brief holds the text {string} nowhere", async function (text: string) {
  assert.ok(!briefOf(await mine(this)).includes(text), `the self-reviewer's brief holds ${JSON.stringify(text)}`);
});

Then("the self-reviewer's brief says the run has no Understand notes", async function () {
  assertSays(briefOf(await mine(this)), [/\brun has no (stored )?Understand notes\b/i], "says the run has no Understand notes");
});

Then("the text {string} appears in the self-reviewer's brief only inside the notes' block", async function (text: string) {
  const m = await mine(this);
  const block = notesBlock(briefOf(m), notesOf(m));
  assert.ok(block.content.includes(text), `the notes' block doesn't hold ${JSON.stringify(text)}`);
  assert.ok(!outside(briefOf(m), block).includes(text), `the brief holds ${JSON.stringify(text)} outside the notes' block`);
  this.pbi1535Text = text;
});

Then("everything outside the notes' block is the same as in the brief for the same run without that text in its notes", LONG, async function () {
  const m = await mine(this);
  const text = this.pbi1535Text as string;
  const notes = notesOf(m);
  const brief = briefOf(m);
  const without = notes.split("\n").filter((l) => !l.includes(text)).join("\n");
  assert.notEqual(without, notes, "the notes don't hold the text");
  const head = git(cell(this).dir, "rev-parse", "HEAD");
  await need().pool.query("delete from policy_result where run_id = $1", [m.runId]);
  await need().pool.query("delete from stage_run where run_id = $1", [m.runId]);
  await understand(this, true, without);
  await selfReview(this);
  assert.equal(git(cell(this).dir, "rev-parse", "HEAD"), head, "the run's branch moved between the two briefs");
  assert.equal(outside(brief, notesBlock(brief, notes)), outside(briefOf(m), notesBlock(briefOf(m), without)));
});

// ---- Then: what the brief asks ----

Then("the self-reviewer's brief tells the reviewer to say, for each point of the notes, where the diff covers it or why it no longer applies", async function () {
  assertSays(briefOf(await mine(this)), [/\bsay\b/i, /\b(each|every) point\b/i, /\bwhere the diff covers\b/i, /\bwhy it no longer applies\b/i],
    "asks where the diff covers each point of the notes, or why it no longer applies");
});

Then("the self-reviewer's brief tells the reviewer to report a finding for each point that still applies and that the diff doesn't cover", async function () {
  assertSays(briefOf(await mine(this)), [/\breport a finding\b/i, /\b(each|every) point\b/i, /\bstill applies\b/i, /\bdiff (doesn't|does not) cover\b/i],
    "asks for a finding for each point that still applies and that the diff doesn't cover");
});

Then(/^the self-reviewer's brief tells the reviewer to find every place in the repo that reads each (state move|event kind|attempt message) the diff adds$/, async function (addition: string) {
  const brief = briefOf(await mine(this));
  assert.ok(asksForReaders(brief, addition).some((x) => /\brepo(sitory)?\b/i.test(x.sentence)), `no sentence of the self-reviewer's brief asks for every place in the repo that reads each ${addition} the diff adds`);
  this.pbi1535Addition = addition;
});

Then("the self-reviewer's brief says to check such a place whether or not the diff changes it", async function () {
  const asks = asksForReaders(briefOf(await mine(this)), this.pbi1535Addition);
  assert.ok(asks.some((x) => /\bwhether or not the diff changes\b/i.test(x.paragraph)), "the brief doesn't say to check a reader whether or not the diff changes it");
});

Then("the self-reviewer's brief tells the reviewer to report a finding for each reader that doesn't handle the new one as the acceptance criteria and the spec ask", async function () {
  assertSays(briefOf(await mine(this)), [/\breport a finding\b/i, /\b(each|every) (such )?reader\b/i, /\b(doesn't|does not) handle\b/i, /\bacceptance criteria\b/i, /\bspec\b/i],
    "asks for a finding for each reader that doesn't handle the new one as the acceptance criteria and the spec ask");
});

Then(/^the self-reviewer's brief names (the board mirror|Floor's last agent message) as an example of a place that reads each (state move|attempt message)$/, async function (reader: string, addition: string) {
  // One sentence may give both examples, so the reader and the addition must stand at the same place in their lists.
  const order = (s: string, of: Record<string, RegExp>) => Object.entries(of).map(([k, r]) => ({ k, at: s.search(r) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at).map((x) => x.k);
  const found = saying(briefOf(await mine(this)), [/\b(for example|for instance|such as|examples?|e\.g\.)/i, READERS[reader]!, KINDS[addition]!]);
  assert.ok(found.some(({ sentence }) => order(sentence, READERS).indexOf(reader) === order(sentence, KINDS).indexOf(addition)),
    `no sentence of the self-reviewer's brief names ${reader} as an example of a place that reads each ${addition}`);
});

// ---- Then: the review ----

Then("the self-reviewer was briefed {int} time(s)", async function (n: number) {
  assert.equal((await mine(this)).briefs.length, n);
});

Then("the run's Self-review attempt passed", async function () {
  assert.deepEqual(await attemptsOf(await mine(this), "self-review"), [{ attempt: 1, status: "passed" }]);
});
