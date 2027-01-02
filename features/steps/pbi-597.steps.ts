// Step definitions for features/pbi-597-split-check-outcome.feature.
//
// PBI 131's steps make the item in its GitHub repo and open its Run detail on PBI 4's shared test database. A readiness
// check is one run of the real gate on the item, with a judge that finds it oversized and a scripted coding model. The
// gate's recordCheck hands each check it records, unchanged, to the store's recordReadinessCheck, as the poller does, and
// these steps read the record back with readinessChecks. Each AI call runs at its own minute of a fake clock, so a row is
// found by when its call ran. Splits are set up to be filed on a scripted board, so the gate judges each proposed child.
//
// The contract these steps read:
// - In the record, a split check's row has `split`, a SplitCheckOutcome (src/store/readiness-checks.ts).
// - On Run detail, the outcome shows in the check's own row of the Readiness checks table, outside its Verdict cell, which
//   stays empty. The row shows each proposed child's title, or the rejection's reason, word for word, or says "no split
//   was proposed" or "the coding model gave no answer", in any letter case.
// - A row with no outcome, recorded before outcomes were kept or for the rewrite of a child, doesn't say "no split was
//   proposed".
import { After, Before, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { BacklogAdapter, FactoryItem } from "../../src/adapters/types.ts";
import type { AgentArgs, AgentResult, JudgeSpend } from "../../src/agent/run.ts";
import type { SplitBoard } from "../../src/gate/file-split.ts";
import { gate, type GateResult } from "../../src/gate/readiness.ts";
import { SPLIT_NO_ANSWER, type SplitOutcome } from "../../src/gate/split.ts";
import { cost, tokens } from "../../src/http/format.ts";
import { parseCriteria, type Policy } from "../../src/policy/policy.ts";
import { readinessChecks, recordReadinessCheck, type SplitCheckOutcome, type StoredReadinessCheck } from "../../src/store/readiness-checks.ts";
import { ctx as itemCtx, open, type Item } from "./pbi-131.steps.ts";
import { section, text } from "./pbi-189.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";
import { keepNoRecord } from "../support/gate-records.ts";

type Child = { title: string; criteria: number[]; needs: number[] };
/** The coding model's answer to a split check: its reply, or a run that fails. */
type Answer = { reply: string } | { fails: true };
type Call = "judge" | "split" | "rewrite";

type Ctx = {
  criteria: string[];
  body: string;
  oversized: boolean;
  answer?: Answer;
  /** How many more times the judge fails each proposed child, by title. */
  failures: Map<string, number>;
  /** The split answers already given, by item text, as the poller keeps them between its checks. */
  seen: Map<string, SplitOutcome>;
  /** Each check recorded, in order, with which call it was. */
  recorded: { ranAt: Date; call: Call }[];
  /** The title of each child the factory filed. */
  filed: string[];
  minute: number;
  /** When the call of "that row" ran. */
  row?: Date;
};

function ctx(world: object): Ctx {
  const w = world as { pbi597?: Ctx };
  w.pbi597 ??= {
    criteria: [], body: "Redesign the checkout so a shopper can pay more ways.", oversized: false, failures: new Map(), seen: new Map(),
    recorded: [], filed: [], minute: 0,
  };
  return w.pbi597;
}

const pool = () => need().pool;
const DOR_MD = "# Definition of Ready\n\n- [ ] Says what the shopper sees\n";
const DOR: Policy = { name: "dor", source: "repo", sha: "pbi-597-dor", text: DOR_MD, criteria: parseCriteria(DOR_MD) };
const JUDGE_SPEND: JudgeSpend = { model: "claude-haiku-4-5", effort: "medium", tokensIn: 1000, tokensOut: 50, costUsd: 0.0031 };
const SPLIT_SPEND: JudgeSpend = { model: "claude-sonnet-4-6", effort: "high", tokensIn: 4000, tokensOut: 600, costUsd: 0.0412 };
const REWRITE_SPEND: JudgeSpend = { model: "claude-sonnet-4-6", effort: "high", tokensIn: 2000, tokensOut: 300, costUsd: 0.0205 };

Before({ tags: "@pbi-597", ...long }, async function () {
  const d = await testDb();
  assert.ok(d, "src/store/test-db.ts doesn't exist");
  await d.pool.query('truncate item, event, backlog_source, repo, "user", override cascade');
});

After({ tags: "@pbi-597", ...long }, async function () {
  // PBI 131's After only closes its API for its own scenarios.
  const c = itemCtx(this);
  await c.api?.close();
  c.api = undefined;
});

function item(world: object): Item {
  const it = itemCtx(world).items.at(-1);
  assert.ok(it, "no item was set up");
  return it;
}

function nextMinute(c: Ctx): Date {
  return new Date(Date.parse("2026-11-09T07:00:00Z") + c.minute++ * 60_000);
}

// ---- the item and its judge ----

Given("the split-checked item has these acceptance criteria:", function (table: DataTable) {
  ctx(this).criteria = table.hashes().map((r) => r.text);
});

Given("the readiness judge finds the item oversized each time it checks it", function () {
  ctx(this).oversized = true;
});

Given("the item's text then changed", function () {
  ctx(this).body += " The order summary stays on screen while a shopper pays.";
});

// ---- the coding model's answers ----

const indices = (cell: string) => cell.split(",").map((s) => s.trim()).filter(Boolean).map(Number);

const splitOf = (children: Child[]): Answer =>
  ({ reply: JSON.stringify({ children: children.map((ch) => ({ ...ch, body: `${ch.title || "A part"} for the checkout redesign.` })) }) });

/** A valid split of the item's four criteria, for a fault to be put in. */
const sound = (): Child[] => [
  { title: "Card payments", criteria: [1, 3], needs: [] },
  { title: "Bank transfers", criteria: [2], needs: [1] },
  { title: "Payment receipts", criteria: [4], needs: [] },
];

function noTitle(): Answer {
  const s = sound();
  s[1].title = "";
  return splitOf(s);
}

const criterion4Missing = (): Answer => splitOf(sound().slice(0, 2));

Given("the coding model will answer the split check with this split:", function (table: DataTable) {
  ctx(this).answer = splitOf(table.hashes().map((r) => ({ title: r.title, criteria: indices(r.criteria), needs: indices(r.needs) })));
});

Given("the coding model will answer the split check with a split that has 5 children", function () {
  ctx(this).answer = splitOf([1, 2, 3, 4, 4].map((n, i) => ({ title: `Part ${i + 1}`, criteria: [n], needs: [] })));
});

Given("the coding model will answer the split check with a split that gives its second child no title", function () {
  ctx(this).answer = noTitle();
});

Given("the coding model will answer the split check with a split that gives criterion 4 to no child", function () {
  ctx(this).answer = criterion4Missing();
});

Given("the coding model will answer the split check with a split that gives criterion 3 to two children", function () {
  const s = sound();
  s[1].criteria = [2, 3];
  ctx(this).answer = splitOf(s);
});

Given("the coding model will answer the split check with a split that has its second child need its third", function () {
  const s = sound();
  s[1].needs = [3];
  ctx(this).answer = splitOf(s);
});

Given("the coding model will answer the split check with the words {string}", function (words: string) {
  ctx(this).answer = { reply: words };
});

Given("the coding model will answer the split check with a split that has an empty list of children", function () {
  ctx(this).answer = splitOf([]);
});

Given("the coding model's run will fail during the split check", function () {
  ctx(this).answer = { fails: true };
});

Given("the proposed child {string} fails the repo's dor.md before and after its one rewrite", function (title: string) {
  ctx(this).failures.set(title, Infinity);
});

// ---- running a readiness check ----

function board(c: Ctx): SplitBoard {
  return {
    subIssues: async () => [],
    findIssues: async () => [],
    createIssue: async (repo, title) => {
      c.filed.push(title);
      const externalId = String(1000 + c.filed.length);
      return { externalId, title, url: `https://github.com/${repo}/issues/${externalId}` };
    },
    addSubIssue: async () => {},
    boardStatus: async () => null,
    addToBoard: async () => {},
    blockedBy: async () => [],
    addBlockedBy: async () => {},
    removeLabel: async () => {},
  };
}

/** Runs the real gate on the item once, recording each of its AI calls against the item's row. */
async function readinessCheck(world: object): Promise<GateResult> {
  const c = ctx(world);
  const it = item(world);
  const { answer } = c;
  assert.ok(answer, "no answer was set up for the coding model");
  assert.ok(c.criteria.length > 0, "the item has no acceptance criteria");
  const subject: FactoryItem = {
    sourceId: it.sourceId, externalId: it.ext, title: it.title,
    body: `${c.body}\n\n## Acceptance criteria\n\n${c.criteria.map((a) => `- ${a}`).join("\n")}\n`,
    acceptanceCriteria: c.criteria, labels: ["factory"], status: "Backlog", rank: 1, repo: "acme/shop",
    fields: {}, closed: false, updatedAt: nextMinute(c).toISOString(),
  };
  let call: Call = "judge";
  const agent = async (a: AgentArgs): Promise<AgentResult> => {
    call = a.prompt.includes("Propose splitting") ? "split" : "rewrite";
    const { tokensIn, tokensOut, costUsd } = call === "split" ? SPLIT_SPEND : REWRITE_SPEND;
    const spent = { model: a.model, tokensIn, tokensOut, costUsd, limit: null, usage: null, transcript: "" };
    if (call === "rewrite") return { ...spent, ok: true, text: JSON.stringify({ body: "The shopper sees each way to pay, for the checkout redesign." }) };
    return "fails" in answer ? { ...spent, ok: false, text: "API Error: 529 Overloaded" } : { ...spent, ok: true, text: answer.reply };
  };
  return gate(subject, {
    readinessSha: "pbi-597", dor: DOR, dodExists: true, configValid: true, repoKnown: true, saveRecord: keepNoRecord,
    adapter: { comment: async () => {} } as unknown as BacklogAdapter,
    now: () => nextMinute(c),
    judge: async (fi, dor, spent) => {
      call = "judge";
      spent?.(JUDGE_SPEND);
      const left = c.failures.get(fi.title) ?? 0;
      if (left > 0) c.failures.set(fi.title, left - 1);
      return [
        ...dor.criteria.map((k) => JSON.stringify(left > 0
          ? { index: k.index, status: "failed", reason: "It doesn't say what the shopper sees." } : { index: k.index, status: "passed", reason: "Met." })),
        JSON.stringify({ flags: [], oversized: c.oversized && fi.externalId === it.ext }),
      ].join("\n");
    },
    recordCheck: async (_fi, check) => {
      c.recorded.push({ ranAt: check.ranAt, call });
      await recordReadinessCheck(pool(), it.id, check);
    },
    // The gate logs a run that gave no answer. Anything else it logs, such as a check it couldn't record, is a broken setup.
    log: (line) => { if (!line.includes(SPLIT_NO_ANSWER)) throw new Error(line); },
    split: {
      sop: { models: { coding: SPLIT_SPEND.model } }, agent, effort: async () => SPLIT_SPEND.effort, seen: c.seen,
      file: { board: board(c), optInLabel: "factory", backlogStatus: "Backlog", criteriaHeading: "Acceptance criteria" },
    },
  });
}

When("the item's readiness check ends", long, async function () {
  await readinessCheck(this);
});

const callsOf = (c: Ctx, call: Call) => c.recorded.filter((r) => r.call === call);

/** The item's `n`th readiness check, whose split check gets `answer` and comes out as `want` in the stage. */
async function ranSplitCheck(world: object, n: number, answer: Answer, want: (s: SplitOutcome) => boolean): Promise<void> {
  const c = ctx(world);
  c.answer = answer;
  const { split } = await readinessCheck(world);
  assert.equal(callsOf(c, "split").length, n, "the readiness check recorded no split check of its own");
  assert.ok(split && want(split), `the split check came out as ${JSON.stringify(split)}`);
}

const REJECTED: Record<string, () => Answer> = { "criterion 4 goes to no child": criterion4Missing, "child 2 has no title": noTitle };

async function ranRejected(world: object, n: number, reason: string): Promise<void> {
  const faulty = REJECTED[reason];
  assert.ok(faulty, `no split is set up to be rejected because "${reason}"`);
  await ranSplitCheck(world, n, faulty(), (s) => !s.proposed && s.reason === reason);
}

const pair = (a: string, b: string): Answer => splitOf([{ title: a, criteria: [1, 3], needs: [] }, { title: b, criteria: [2, 4], needs: [1] }]);

Given("the item's first readiness check ran a split check whose proposal was rejected because {string}", long, async function (reason: string) {
  await ranRejected(this, 1, reason);
});

Given("the item's second readiness check ran a split check whose proposal was rejected because {string}", long, async function (reason: string) {
  await ranRejected(this, 2, reason);
});

Given("the item's first readiness check ran a split check that proposed no split", long, async function () {
  await ranSplitCheck(this, 1, splitOf([]), (s) => !s.proposed);
});

Given("the item's first readiness check ran a split check that the coding model never answered", long, async function () {
  await ranSplitCheck(this, 1, { fails: true }, (s) => !s.proposed && s.reason === SPLIT_NO_ANSWER);
});

Given("the item's second readiness check ran a split check that proposed the children {string} and {string}", long, async function (a: string, b: string) {
  await ranSplitCheck(this, 2, pair(a, b), (s) => s.proposed);
});

Given("the item has a split check recorded with its spend and no outcome", long, async function () {
  const c = ctx(this);
  const ranAt = nextMinute(c);
  await recordReadinessCheck(pool(), item(this).id, { ...SPLIT_SPEND, kind: "split", ranAt });
  c.recorded.push({ ranAt, call: "split" });
});

Given("the item's readiness check proposed a split and then asked the coding model to rewrite the child {string}", long, async function (title: string) {
  const c = ctx(this);
  c.failures.set(title, 1);
  await ranSplitCheck(this, 1, pair("Card payments", title), (s) => s.proposed);
  assert.equal(callsOf(c, "rewrite").length, 1, "the coding model wasn't asked for one rewrite");
});

// ---- the readiness record ----

/** When the split check's call ran. A scenario that reads the record has one. */
function onlySplitCheck(c: Ctx): Date {
  const calls = callsOf(c, "split");
  assert.equal(calls.length, 1, `the readiness check recorded ${calls.length} split checks`);
  return calls[0].ranAt;
}

async function storedRow(world: object): Promise<StoredReadinessCheck> {
  const c = ctx(world);
  const ranAt = (c.row ??= onlySplitCheck(c));
  const rows = (await readinessChecks(pool(), item(world).id)).filter((r) => r.ranAt.getTime() === ranAt.getTime());
  assert.equal(rows.length, 1, `the readiness record holds ${rows.length} rows for the split check`);
  return rows[0];
}

async function storedOutcome(world: object): Promise<SplitCheckOutcome> {
  const { split } = await storedRow(world);
  assert.ok(split, "the split check's row in the readiness record holds no outcome");
  return split;
}

Then("the split check's row in the readiness record holds these proposed children, in order:", long, async function (table: DataTable) {
  assert.deepEqual(await storedOutcome(this), { outcome: "proposed", children: table.hashes().map((r) => r.title) });
});

Then("the split check's row in the readiness record holds the rejection reason {string}", long, async function (reason: string) {
  assert.deepEqual(await storedOutcome(this), { outcome: "rejected", reason });
});

Then("the split check's row in the readiness record says that no split was proposed", long, async function () {
  assert.deepEqual(await storedOutcome(this), { outcome: "no split" });
});

Then("the split check's row in the readiness record says that the coding model gave no answer", long, async function () {
  assert.deepEqual(await storedOutcome(this), { outcome: "no answer" });
});

Then("that row still holds the model, effort, tokens and cost of the split check", long, async function () {
  const { model, effort, tokensIn, tokensOut, costUsd } = await storedRow(this);
  assert.deepEqual({ model, effort, tokensIn, tokensOut, costUsd }, SPLIT_SPEND);
});

Then("that row holds no rejection reason", long, async function () {
  assert.ok(!("reason" in (await storedOutcome(this))), "the row holds a rejection reason");
});

Then("that row holds no proposed child", long, async function () {
  assert.ok(!("children" in (await storedOutcome(this))), "the row holds proposed children");
});

Then("that row doesn't say that no split was proposed", long, async function () {
  assert.notEqual((await storedOutcome(this)).outcome, "no split");
});

Then("the factory has filed no child of the item", function () {
  const c = ctx(this);
  assert.equal(callsOf(c, "rewrite").length, 1, "the failing child didn't get its one rewrite");
  assert.deepEqual(c.filed, []);
});

// ---- Run detail ----

When("Run detail is viewed for the split-checked item", long, async function () {
  await open(this, `/items/${item(this).id}`);
});

type Row = { text: string; cells: string[]; verdict: string };

/** The Readiness checks row of the check whose call ran at `ranAt`. */
function pageRow(world: object, ranAt: Date): Row {
  const body = section(world, "Readiness checks");
  assert.ok(body !== null, 'Run detail has no "Readiness checks" section');
  const table = /<table\b[^>]*>([\s\S]*?)<\/table>/i.exec(body)?.[1];
  assert.ok(table, "the Readiness checks section has no table");
  const headings = [...table.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => text(m[1]));
  const [ran, verdict] = ["Ran", "Verdict"].map((h) => headings.indexOf(h));
  assert.ok(ran >= 0 && verdict >= 0, `the Readiness checks table's headings are: ${headings.join(" | ")}`);
  const at = ranAt.toISOString().slice(0, 16).replace("T", " ");
  const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((m) => [...m[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((td) => text(td[1])))
    .filter((cells) => cells[ran] === at);
  assert.equal(rows.length, 1, `the Readiness checks table has ${rows.length} rows that ran at ${at}:\n${text(table)}`);
  return { text: rows[0].join(" | "), cells: rows[0], verdict: rows[0][verdict] ?? "" };
}

function nthRow(world: object, n: number): Row {
  const calls = callsOf(ctx(world), "split");
  assert.ok(calls[n - 1], `the item has ${calls.length} split checks`);
  return pageRow(world, calls[n - 1].ranAt);
}

const NO_SPLIT = /\bno split was proposed\b/i;

function shows(row: Row, ...said: string[]): void {
  for (const s of said) assert.ok(row.text.includes(s), `the row doesn't show "${s}": ${row.text}`);
}

function showsNone(row: Row, ...said: string[]): void {
  for (const s of said) assert.ok(!row.text.includes(s), `the row shows "${s}": ${row.text}`);
}

function listsSpend(row: Row, s: JudgeSpend): void {
  for (const want of [`${tokens(s.tokensIn)} in, ${tokens(s.tokensOut)} out`, cost(s.costUsd)]) {
    assert.ok(row.cells.includes(want), `the row has no cell "${want}": ${row.text}`);
  }
  assert.ok(row.text.includes(s.model), `the row doesn't name ${s.model}: ${row.text}`);
}

for (const [nth, n] of [["first", 1], ["second", 2]] as const) {
  const row = `the ${nth} split check's row on Run detail`;
  Then(`${row} shows the rejection reason {string}`, function (reason: string) {
    shows(nthRow(this, n), reason);
  });
  Then(`${row} shows the proposed children {string} and {string}`, function (a: string, b: string) {
    shows(nthRow(this, n), a, b);
  });
  Then(`${row} doesn't show {string}`, function (said: string) {
    showsNone(nthRow(this, n), said);
  });
  Then(`${row} doesn't show {string} or {string}`, function (a: string, b: string) {
    showsNone(nthRow(this, n), a, b);
  });
  Then(`${row} says that no split was proposed`, function () {
    assert.match(nthRow(this, n).text, NO_SPLIT);
  });
  Then(`${row} doesn't say that no split was proposed`, function () {
    assert.doesNotMatch(nthRow(this, n).text, NO_SPLIT);
  });
  Then(`${row} says that the coding model gave no answer`, function () {
    assert.match(nthRow(this, n).text, /\bthe coding model gave no answer\b/i);
  });
}

Then("both split checks' rows on Run detail have an empty Verdict cell", function () {
  for (const n of [1, 2]) assert.equal(nthRow(this, n).verdict, "", `split check ${n}'s Verdict cell`);
});

Then("Run detail lists that split check with what it spent", function () {
  listsSpend(nthRow(this, 1), SPLIT_SPEND);
});

Then("that split check's row on Run detail doesn't say that no split was proposed", function () {
  assert.doesNotMatch(nthRow(this, 1).text, NO_SPLIT);
});

function rewriteRow(world: object): Row {
  const calls = callsOf(ctx(world), "rewrite");
  assert.equal(calls.length, 1, `the item has ${calls.length} rewrite calls`);
  return pageRow(world, calls[0].ranAt);
}

Then("Run detail lists the rewrite call with what it spent", function () {
  listsSpend(rewriteRow(this), REWRITE_SPEND);
});

Then("the rewrite call's row on Run detail doesn't say that no split was proposed", function () {
  assert.doesNotMatch(rewriteRow(this).text, NO_SPLIT);
});
