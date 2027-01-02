// Step definitions for features/pbi-528-readiness-record-holds-what-was-judged.feature.
//
// The scenarios run on PBI 339's set-up: PBI 89's control plane on PBI 4's test database with a fake board and a fake
// repo host, PBI 265's signed-in operator, PBI 339's "item N is on the board" and its setDor, and PBI 329's "the operator
// opens item N's item page", which these Thens read through its pageOf.
//
// The contract these steps set up, which the code reads:
// - A readiness check is one pass of the real poller, pollOnce, over an item that's Eligible, or NotReady and edited.
//   Its record is read back with readinessRecords (src/store/readiness-records.ts), oldest first.
// - The fake judge replies as the real one is asked to, one JSON object a line:
//   - per dor.md line, {"index": n, "status": "passed" | "failed", "reason": "..."}, as today
//   - per acceptance criterion, {"criterion": k, "scenario": true | false, "reason": "..."}, k counting from 1 in the
//     item's order
//   - last, {"flags": [], "oversized": false, "doubts": ["..."]}
//   It leaves out an answer, or a reason, where the scenario says so. #1817's steps also have it number an acceptance
//   criterion another way, add a field to an answer, or answer a dor.md line with fields of their own.
// - The bug item of a red main is the one a main_break row names, whose body is bugItem's for two failed checks.
// - A stored record is saved with saveReadinessRecord. Several Givens describe one record, so what they describe is
//   saved as the scenario's When starts.
// - A check from before records were kept is a passed readiness_check row with no record.
// - On the item page, the "Readiness checks" section holds one <article> for each check's record, and for each check
//   with none. An article holds a <time> with when the check ran, "Verdict: Passed" or "Verdict: Failed", a table with
//   the columns "Line", "Result" and "Reason", a table with the columns "Acceptance criterion", "Can become a scenario"
//   (yes or no) and "Reason", and a list item for each open question, or "No open questions". One for a check with no
//   record says that what it judged wasn't recorded.
// - The Retro's inputs are the prompt its agent gets, with the records stageRecords gives. Each readiness check is one
//   record of the stage Readiness, which says "verdict: passed" or "verdict: failed", then gives each entry as its text,
//   its result (passed or failed, or yes or no for an acceptance criterion) and its reason, in that order, then "Open
//   questions" with each doubt, or "No open questions". One for a check with no record says that what it judged wasn't
//   recorded.
import { After, Before, BeforeStep, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { acceptanceCriteria } from "../../src/adapters/github/backlog.ts";
import type { FactoryItem } from "../../src/adapters/types.ts";
import { runDueRetros, stageRecords } from "../../src/control/retro.ts";
import type { Policy, ReadinessLogic } from "../../src/policy/policy.ts";
import { bugItem } from "../../src/scheduler/main-break.ts";
import { withTx } from "../../src/store/db.ts";
import { transitionItem } from "../../src/store/items.ts";
import { recordReadinessCheck } from "../../src/store/readiness-checks.ts";
import {
  readinessRecords, saveReadinessRecord, type CriteriaEntry, type JudgedAcceptanceCriterion, type ReadinessRecord,
} from "../../src/store/readiness-records.ts";
import { pollOnce } from "../../src/watcher/poller.ts";
import { ctx as p89 } from "./pbi-89.steps.ts";
import { ctx as p265 } from "./pbi-265.steps.ts";
import { all, section, text, type El } from "./pbi-279.steps.ts";
import { pageOf } from "./pbi-329.steps.ts";
import { ctx as p339, setDor } from "./pbi-339.steps.ts";
import { ranStages } from "./pbi-451.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const pool = () => need().pool;
const CHECKED = new Date("2026-12-20T09:00:00Z");
const CLOSED = new Date("2026-12-21T09:00:00Z");

type LineAnswer = { result: "passed" | "failed"; reason?: string };
type CriterionAnswer = { scenario: boolean; reason: string };

/** What the fake judge answers. What a scenario leaves out is a pass, a yes, a reason for each and no doubts. */
type Script = {
  lines: Map<string, LineAnswer>;
  criteria: Map<string, CriterionAnswer>;
  /** The dor.md lines and the acceptance criteria it gives no answer for. */
  leftOut: Set<string>;
  twice: Set<string>;
  doubts: string[];
  /** The whole reply, in place of any answer. */
  reply?: string;
  /** #1817: the fields that number acceptance criterion k. Left out, they're {"criterion": k}. */
  numbers?: (k: number) => Record<string, number>;
  /** #1817: fields added to the answer on an acceptance criterion. */
  added: Map<string, Record<string, unknown>>;
  /** #1817: each answer on a dor.md line, as its fields beside `index`, in place of the one `lines` gives. */
  raw: Map<string, Record<string, unknown>[]>;
};

type Ctx = {
  script: Script;
  /** How many times the judge was asked about the item. */
  asked: number;
  /** Each reply the judge gave, oldest first. */
  replies: string[];
  /** The records the Givens describe, saved as the When starts. */
  stored: ReadinessRecord[];
  saved: boolean;
  /** Set by the step that tries a save: why it was rejected, or null when it wasn't. */
  rejected?: string | null;
  /** The prompts the Retro agent was given. */
  prompts: string[];
};

const freshScript = (): Script => ({ lines: new Map(), criteria: new Map(), leftOut: new Set(), twice: new Set(), doubts: [], added: new Map(), raw: new Map() });

export function ctx(world: object): Ctx {
  const w = world as { pbi528?: Ctx };
  w.pbi528 ??= { script: freshScript(), asked: 0, replies: [], stored: [], saved: false, prompts: [] };
  return w.pbi528;
}

Before({ tags: "@pbi-528 or @pbi-1817", ...long }, async function () {
  const d = await testDb();
  if (!d) return;
  await d.pool.query(`truncate item, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 1, usage_paused_until = null");
});

After({ tags: "@pbi-528 or @pbi-1817", ...long }, async function () {
  // PBI 89 and PBI 265 close their control plane only in their own scenarios.
  const c = p89(this);
  await c.close?.();
  if (c.server) {
    c.server.closeAllConnections();
    await new Promise<void>((resolve) => c.server!.close(() => resolve()));
  }
});

BeforeStep({ tags: "@pbi-528", ...long }, async function ({ pickleStep }) {
  const c = ctx(this);
  if (pickleStep.type !== "Action" || c.saved) return;
  c.saved = true;
  for (const r of c.stored) await saveReadinessRecord(pool(), itemId(this, 51), r);
});

// ---- the item ----

function itemId(world: object, n: number): string {
  const it = p265(world).items.get(String(n));
  assert.ok(it, `no item ${n} was set up`);
  return it.id;
}

export async function boardItem(world: object, n: number): Promise<FactoryItem> {
  const fi = await p89(world).fake!.adapter.getItem(String(n));
  assert.ok(fi, `item ${n} isn't on the board`);
  return fi;
}

/** Changes the item on the board, as a person's edit does. */
async function edit(world: object, n: number, change: Partial<FactoryItem>): Promise<void> {
  await p89(world).fake!.seed({ ...(await boardItem(world, n)), ...change, updatedAt: new Date().toISOString() });
}

async function stateOf(world: object, n: number): Promise<string> {
  return (await pool().query<{ state: string }>("select state from item where id = $1", [itemId(world, n)])).rows[0].state;
}

const dorLines = (world: object): string[] => {
  const { lines } = p339(world);
  assert.ok(lines, "no step set the Definition of Ready");
  return lines;
};

Given("the Definition of Ready that item {int} is judged against has these lines:", function (_n: number, t: DataTable) {
  setDor(this, t.hashes().map((r) => r.line));
});

Given("the Definition of Ready that item {int} is judged against has {int} lines", function (_n: number, count: number) {
  setDor(this, Array.from({ length: count }, (_, i) => `The item meets rule ${i + 1} of ${count}`));
});

Given("the Definition of Ready that item {int} is judged against has no lines", function (_n: number) {
  setDor(this, []);
});

Given("item {int} has these acceptance criteria to judge:", async function (n: number, t: DataTable) {
  await edit(this, n, { acceptanceCriteria: t.hashes().map((r) => r["acceptance criterion"]) });
});

Given("item {int} has {int} acceptance criteria to judge", async function (n: number, count: number) {
  await edit(this, n, { acceptanceCriteria: Array.from({ length: count }, (_, i) => `Search ${i + 1} of ${count} lists the matching items`) });
});

Given("item {int} is the bug item the factory filed for a red main, with its body unchanged", async function (n: number) {
  const repo = p339(this).repo;
  const url = `https://github.com/${repo}`;
  const checks = ["test", "lint"].map((name, i) => ({ name, url: `${url}/runs/${901 + i}`, tests: [] }));
  const { title, body } = bugItem({ sha: "m3rg001", branch: "main", prNumber: 57, prUrl: `${url}/pull/57`, itemExternalId: "40", checks });
  await edit(this, n, { title, body, acceptanceCriteria: acceptanceCriteria(body, "Acceptance criteria") });
  const broke = (await pool().query<{ id: string }>(
    "insert into item (source_id, external_id, title, state, repo) values ($1, '40', 'Add a header', 'Failed', $2) returning id", [p89(this).sourceId, repo],
  )).rows[0].id;
  await pool().query(
    `insert into main_break (repo_id, branch, merge_sha, item_id, pr_number, failed_checks, bug_external_id, bug_body)
     select id, 'main', 'm3rg001', $2, 57, $3, $4, $5 from repo where url = $1`,
    [url, broke, JSON.stringify(checks), String(n), body],
  );
});

Given("item {int} was edited after its first readiness check", async function (n: number) {
  await edit(this, n, { body: "The index is left as it is." });
});

Given("the acceptance criterion {string} of item {int} was then edited to {string}", async function (from: string, n: number, to: string) {
  const before = (await boardItem(this, n)).acceptanceCriteria;
  assert.ok(before.includes(from), `item ${n} has no acceptance criterion "${from}"`);
  await edit(this, n, { acceptanceCriteria: before.map((a) => (a === from ? to : a)) });
});

Given("item {int} is waiting for its readiness check", async function (n: number) {
  assert.equal(await stateOf(this, n), "Eligible");
});

// ---- the judge ----

/** The dor.md line `line`, which has to be one the item is judged against. */
export function known(world: object, line: string): string {
  assert.ok(dorLines(world).includes(line), `"${line}" isn't a line of the Definition of Ready`);
  return line;
}

Given("the judge will answer item {int}'s Definition of Ready lines with:", function (_n: number, t: DataTable) {
  for (const r of t.hashes()) ctx(this).script.lines.set(known(this, r.line), { result: passedOrFailed(r.result), reason: r.reason });
});

Given("the judge will answer item {int}'s acceptance criteria with:", function (_n: number, t: DataTable) {
  for (const a of judgedCriteria(t)) ctx(this).script.criteria.set(a.text, { scenario: a.canBeScenario, reason: a.reason });
});

Given("the judge will pass the line {string} on item {int} and give no reason", function (line: string, _n: number) {
  ctx(this).script.lines.set(known(this, line), { result: "passed" });
});

Given("the judge will fail the line {string} on item {int} because {string}", function (line: string, _n: number, reason: string) {
  ctx(this).script.lines.set(known(this, line), { result: "failed", reason });
});

Given("the judge will leave the line {string} out of its answer on item {int}", function (line: string, _n: number) {
  ctx(this).script.leftOut.add(known(this, line));
});

Given("the judge will leave the acceptance criterion {string} out of its answer on item {int}", async function (criterion: string, n: number) {
  assert.ok((await boardItem(this, n)).acceptanceCriteria.includes(criterion), `item ${n} has no acceptance criterion "${criterion}"`);
  ctx(this).script.leftOut.add(criterion);
});

Given("the judge will answer the line {string} on item {int} twice", function (line: string, _n: number) {
  ctx(this).script.twice.add(known(this, line));
});

Given("the judge will answer {string} on item {int}, with no result for any line", function (reply: string, _n: number) {
  ctx(this).script.reply = reply;
});

Given("the judge will have no doubts left about item {int}", function (_n: number) {
  ctx(this).script.doubts = [];
});

Given("the judge will have these doubts left about item {int}:", function (_n: number, t: DataTable) {
  ctx(this).script.doubts = doubtsOf(t);
});

function judgeReply(s: Script, item: FactoryItem, dor: Policy): string {
  if (s.reply !== undefined) return s.reply;
  const lines = dor.criteria.filter((c) => !s.leftOut.has(c.text)).flatMap((c) => {
    const raw = s.raw.get(c.text);
    if (raw) return raw.map((fields) => JSON.stringify({ index: c.index, ...fields }));
    const a = s.lines.get(c.text) ?? { result: "passed", reason: `The item meets line ${c.index}.` };
    const answer = JSON.stringify({ index: c.index, status: a.result, reason: a.reason });
    return s.twice.has(c.text) ? [answer, answer] : [answer];
  });
  const criteria = item.acceptanceCriteria.flatMap((t, i) => {
    if (s.leftOut.has(t)) return [];
    const a = s.criteria.get(t) ?? { scenario: true, reason: `A test can check criterion ${i + 1}.` };
    return [JSON.stringify({ ...(s.numbers?.(i + 1) ?? { criterion: i + 1 }), ...a, ...s.added.get(t) })];
  });
  return [...lines, ...criteria, JSON.stringify({ flags: [], oversized: false, doubts: s.doubts })].join("\n");
}

// ---- the readiness check ----

/** One pass of the poller, under the factory's current readiness logic unless `logic` gives another. */
export async function check(world: object, logic?: ReadinessLogic): Promise<void> {
  const c = p89(world);
  const m = ctx(world);
  await pollOnce({
    pool: pool(), adapter: c.fake!.adapter, repoHost: c.host!, sourceId: c.sourceId!, ...(logic ? { logic } : {}),
    judge: async (item: FactoryItem, dor: Policy, spent) => {
      m.asked++;
      spent?.({ model: "claude-haiku-4-5", effort: "medium", tokensIn: 1000, tokensOut: 50, costUsd: 0.003 });
      const reply = judgeReply(m.script, item, dor);
      m.replies.push(reply);
      return reply;
    },
  });
}

When("the poller runs a readiness check on item {int}", long, async function (_n: number) {
  await check(this);
});

/** The item's first check, which fails `line`. The judge then answers the next one as if no step had scripted it. */
export async function firstCheckFails(world: object, n: number, line: string, reason: string, logic?: ReadinessLogic): Promise<void> {
  ctx(world).script.lines.set(known(world, line), { result: "failed", reason });
  await check(world, logic);
  assert.equal(await stateOf(world, n), "NotReady", `item ${n}'s first readiness check didn't turn it away`);
  ctx(world).script = freshScript();
}

Given("the judge failed the line {string} in item {int}'s first readiness check because {string}", long, async function (line: string, n: number, reason: string) {
  await firstCheckFails(this, n, line, reason);
});

Given("the poller ran a readiness check on item {int} that failed the line {string}", long, async function (n: number, line: string) {
  await firstCheckFails(this, n, line, "It also rebuilds the whole index.");
});

Then("the judge isn't asked about item {int}", function (n: number) {
  assert.equal(ctx(this).asked, 0, `the judge was asked about item ${n} ${ctx(this).asked} times`);
});

// ---- reading a record ----

function passedOrFailed(s: string): "passed" | "failed" {
  assert.ok(s === "passed" || s === "failed", `"${s}" isn't a result`);
  return s;
}

export function yes(s: string): boolean {
  assert.ok(s === "yes" || s === "no", `"${s}" isn't yes or no`);
  return s === "yes";
}

const criteriaEntries = (t: DataTable): CriteriaEntry[] =>
  t.hashes().map((r) => ({ line: r.line, result: passedOrFailed(r.result), reason: r.reason }));
const judgedCriteria = (t: DataTable): JudgedAcceptanceCriterion[] =>
  t.hashes().map((r) => ({ text: r["acceptance criterion"], canBeScenario: yes(r["can become a scenario"]), reason: r.reason }));
const doubtsOf = (t: DataTable): string[] => t.hashes().map((r) => r.doubt);

const records = (world: object, n: number) => readinessRecords(pool(), itemId(world, n));

/** The item's only readiness record. */
export async function theRecord(world: object, n: number): Promise<ReadinessRecord> {
  const rs = await records(world, n);
  assert.equal(rs.length, 1, `item ${n} has ${rs.length} readiness records`);
  return rs[0];
}

async function nthRecord(world: object, n: number, which: string): Promise<ReadinessRecord> {
  const i = ["first", "second"].indexOf(which);
  assert.ok(i >= 0, `"${which}" isn't first or second`);
  const rs = await records(world, n);
  assert.ok(rs[i], `item ${n} has ${rs.length} readiness records, so no ${which} one`);
  return rs[i];
}

const notEmpty = (reason: string, of: string) => assert.ok(reason.trim(), `"${of}" has an empty reason`);

/** What a reason has to say, by the words of the step that asks for it. */
const SAYS: Record<string, RegExp[]> = {
  "the judge gave none": [/\bjudge\b/i, /\bno reason\b|\bgave none\b|\bwithout a reason\b|n't give (a|any) reason\b/i],
  "it wasn't judged": [/\b(not|wasn't) judged\b|\bdidn't judge\b/i],
  "the judge's answer couldn't be read": [/\bjudge\b/i, /\bcouldn't (be )?read\b|\bunreadable\b/i],
  "the factory filed the item for a red main": [/\bfactory filed\b/i, /\bred main\b/i],
};
const SAYING = `with a reason that says (${Object.keys(SAYS).join("|")})`;

function says(reason: string, what: string): void {
  for (const re of SAYS[what]) assert.match(reason, re, `the reason doesn't say that ${what}`);
}

Then("item {int}'s readiness record has the verdict {string}", async function (n: number, verdict: string) {
  assert.equal((await theRecord(this, n)).verdict, verdict);
});

Then("item {int}'s readiness record holds exactly these criteria entries:", async function (n: number, t: DataTable) {
  assert.deepEqual((await theRecord(this, n)).criteria, criteriaEntries(t));
});

Then("item {int}'s readiness record holds exactly {int} criteria entries, one for each line of the Definition of Ready in order", async function (n: number, count: number) {
  const got = (await theRecord(this, n)).criteria;
  assert.deepEqual(got.map((e) => e.line), dorLines(this));
  assert.equal(got.length, count);
});

Then("each criteria entry in item {int}'s readiness record has a result of {string} or {string} and a reason that isn't empty", async function (n: number, a: string, b: string) {
  const got = (await theRecord(this, n)).criteria;
  assert.ok(got.length > 0, "the record holds no criteria entries");
  for (const e of got) {
    assert.ok([a, b].includes(e.result), `"${e.line}" has the result "${e.result}"`);
    notEmpty(e.reason, e.line);
  }
});

Then(new RegExp(`^the criteria entry for "([^"]+)" in item (\\d+)'s readiness record is "(passed|failed)" ${SAYING}$`),
  async function (line: string, n: string, result: string, what: string) {
    const e = (await theRecord(this, Number(n))).criteria.find((x) => x.line === line);
    assert.ok(e, `the record has no criteria entry for "${line}"`);
    assert.equal(e.result, result);
    says(e.reason, what);
  });

Then(new RegExp(`^each criteria entry in item (\\d+)'s readiness record is "(passed|failed)" ${SAYING}$`),
  async function (n: string, result: string, what: string) {
    const got = (await theRecord(this, Number(n))).criteria;
    assert.ok(got.length > 0, "the record holds no criteria entries");
    for (const e of got) {
      assert.equal(e.result, result, `"${e.line}" is ${e.result}`);
      says(e.reason, what);
    }
  });

Then("item {int} has {int} readiness records", async function (n: number, count: number) {
  assert.equal((await records(this, n)).length, count);
});

Then(/^item (\d+)'s (first|second) readiness record has the verdict "(passed|failed)" and exactly (\d+) criteria entries$/,
  async function (n: string, which: string, verdict: string, count: string) {
    const r = await nthRecord(this, Number(n), which);
    assert.equal(r.verdict, verdict);
    assert.equal(r.criteria.length, Number(count));
  });

Then("item {int}'s readiness record lists exactly these acceptance criteria:", async function (n: number, t: DataTable) {
  assert.deepEqual((await theRecord(this, n)).acceptanceCriteria, judgedCriteria(t));
});

/** The record's acceptance criteria, which have to be the item's own, word for word and in order. */
async function ownCriteria(world: object, n: number): Promise<JudgedAcceptanceCriterion[]> {
  const got = (await theRecord(world, n)).acceptanceCriteria;
  const own = (await boardItem(world, n)).acceptanceCriteria;
  assert.ok(own.length > 0, `item ${n} has no acceptance criteria`);
  assert.deepEqual(got.map((a) => a.text), own);
  return got;
}

Then("item {int}'s readiness record lists exactly {int} acceptance criteria, each with the item's own words in order", async function (n: number, count: number) {
  assert.equal((await ownCriteria(this, n)).length, count);
});

Then("item {int}'s readiness record lists every acceptance criterion of the bug item, each with the item's own words in order", async function (n: number) {
  await ownCriteria(this, n);
});

Then("each acceptance criterion in item {int}'s readiness record says whether it can become a scenario and has a reason that isn't empty", async function (n: number) {
  for (const a of await ownCriteria(this, n)) {
    assert.equal(typeof a.canBeScenario, "boolean", `"${a.text}" doesn't say whether it can become a scenario`);
    notEmpty(a.reason, a.text);
  }
});

Then(new RegExp(`^the acceptance criterion "([^"]+)" in item (\\d+)'s readiness record is marked "(yes|no)" ${SAYING}$`),
  async function (criterion: string, n: string, mark: string, what: string) {
    const a = (await theRecord(this, Number(n))).acceptanceCriteria.find((x) => x.text === criterion);
    assert.ok(a, `the record doesn't list "${criterion}"`);
    assert.equal(a.canBeScenario, yes(mark));
    says(a.reason, what);
  });

Then(new RegExp(`^each acceptance criterion in item (\\d+)'s readiness record is marked "(yes|no)" ${SAYING}$`),
  async function (n: string, mark: string, what: string) {
    for (const a of await ownCriteria(this, Number(n))) {
      assert.equal(a.canBeScenario, yes(mark), `"${a.text}" isn't marked ${mark}`);
      says(a.reason, what);
    }
  });

Then(/^item (\d+)'s (first|second) readiness record (lists|doesn't list) the acceptance criterion "([^"]+)"$/,
  async function (n: string, which: string, lists: string, criterion: string) {
    const got = (await nthRecord(this, Number(n), which)).acceptanceCriteria.map((a) => a.text);
    assert.equal(got.includes(criterion), lists === "lists", `the ${which} record lists ${JSON.stringify(got)}`);
  });

Then("item {int}'s readiness record has an open questions field that is an empty list", async function (n: number) {
  assert.deepEqual((await theRecord(this, n)).openQuestions, []);
});

Then("item {int}'s readiness record holds exactly these open questions:", async function (n: number, t: DataTable) {
  assert.deepEqual((await theRecord(this, n)).openQuestions, doubtsOf(t));
});

// ---- a passed record with no criteria entries ----

When("the factory tries to save a readiness record for item {int} with the verdict {string} and no criteria entries", async function (n: number, verdict: string) {
  const c = ctx(this);
  const own = (await boardItem(this, n)).acceptanceCriteria;
  const record: ReadinessRecord = {
    checkedAt: CHECKED, verdict: passedOrFailed(verdict), criteria: [],
    acceptanceCriteria: own.map((t) => ({ text: t, canBeScenario: true, reason: "A test can check it." })), openQuestions: [],
  };
  try {
    await saveReadinessRecord(pool(), itemId(this, n), record);
    c.rejected = null;
  } catch (e) {
    c.rejected = e instanceof Error ? e.message : String(e);
  }
});

Then("the save is rejected with a reason that says a passed record needs its criteria entries", function () {
  const why = ctx(this).rejected;
  assert.ok(typeof why === "string", "the save wasn't rejected");
  assert.match(why, /\bpassed\b/i);
  assert.match(why, /\bcriteria entr(y|ies)\b/i);
});

Then("item {int} has no readiness record", async function (n: number) {
  assert.deepEqual(await records(this, n), []);
});

Then("item {int} has no readiness record with the verdict {string}", async function (n: number, verdict: string) {
  assert.deepEqual((await records(this, n)).filter((r) => r.verdict === verdict), []);
});

Then("item {int} isn't Queued", async function (n: number) {
  assert.notEqual(await stateOf(this, n), "Queued");
});

Then("item {int} has moved to Queued", async function (n: number) {
  assert.equal(await stateOf(this, n), "Queued");
});

// ---- stored records ----

function store(world: object, r: Partial<ReadinessRecord> & Pick<ReadinessRecord, "verdict" | "criteria">): void {
  ctx(world).stored.push({
    checkedAt: CHECKED, acceptanceCriteria: [{ text: "A search lists the matching items", canBeScenario: true, reason: "A test can read the list." }],
    openQuestions: [], ...r,
  });
}

/** The one record the scenario's Givens stored, which "that readiness record" names. */
function that(world: object): ReadinessRecord {
  const { stored } = ctx(world);
  assert.equal(stored.length, 1, `the scenario stored ${stored.length} readiness records`);
  return stored[0];
}

Given("item {int} has a stored readiness record with the verdict {string} and these criteria entries:", function (_n: number, verdict: string, t: DataTable) {
  store(this, { verdict: passedOrFailed(verdict), criteria: criteriaEntries(t) });
});

Given("that readiness record lists these acceptance criteria:", function (t: DataTable) {
  that(this).acceptanceCriteria = judgedCriteria(t);
});

Given("that readiness record holds these open questions:", function (t: DataTable) {
  that(this).openQuestions = doubtsOf(t);
});

Given("that readiness record holds no open questions", function () {
  that(this).openQuestions = [];
});

Given(/^item (\d+) has a stored readiness record from "([^"]+)" UTC that (passed|failed) "([^"]+)" because "([^"]+)"$/,
  function (_n: string, when: string, result: string, line: string, reason: string) {
    store(this, { checkedAt: utc(when), verdict: passedOrFailed(result), criteria: [{ line, result: passedOrFailed(result), reason }] });
  });

Given("item {int} has a stored readiness record with {int} criteria entries and {int} acceptance criteria, each with a reason of {int} characters",
  function (_n: number, lines: number, criteria: number, length: number) {
    const reason = (of: string) => `The reason for ${of} `.padEnd(length - 1, "is long ").trimEnd().padEnd(length, ".");
    store(this, {
      verdict: "passed",
      criteria: Array.from({ length: lines }, (_, i) => ({ line: `The item meets rule ${i + 1} of ${lines}`, result: "passed" as const, reason: reason(`line ${i + 1}`) })),
      acceptanceCriteria: Array.from({ length: criteria }, (_, i) => ({ text: `Search ${i + 1} of ${criteria} lists the matching items`, canBeScenario: true, reason: reason(`criterion ${i + 1}`) })),
    });
  });

Given("item {int} has a passed readiness check from before the factory kept what a check judged", async function (n: number) {
  await recordReadinessCheck(pool(), itemId(this, n), {
    model: "claude-haiku-4-5", effort: "medium", tokensIn: 1000, tokensOut: 50, costUsd: 0.003, ranAt: CHECKED, verdict: { outcome: "passed" },
  });
});

/** The time `when` names, in UTC. */
function utc(when: string): Date {
  const at = new Date(`${when.replace(" ", "T")}:00Z`);
  assert.ok(!Number.isNaN(at.getTime()), `"${when}" isn't a time`);
  return at;
}

// ---- the item page ----

const NOT_RECORDED = /\bjudged (wasn't|was not) recorded\b/i;

const articles = (world: object): El[] => all(section(pageOf(world, "51"), "Readiness checks")).filter((e) => e.tag === "article");

/** The page's only readiness check. */
function shownCheck(world: object): El {
  const found = articles(world);
  assert.equal(found.length, 1, `the item page shows ${found.length} readiness records`);
  return found[0];
}

/** The readiness check the page shows as run at `at`. */
function shownAt(world: object, at: Date): El {
  const found = articles(world).filter((e) => all(e).some((x) => x.tag === "time" && x.attrs.datetime === at.toISOString()));
  assert.equal(found.length, 1, `the item page shows ${found.length} readiness records from ${at.toISOString()}`);
  return found[0];
}

/** The rows of the article's table whose columns are `columns`. */
function tableRows(article: El, columns: string[]): string[][] {
  const cells = (e: El, tag: string) => all(e).filter((x) => x.tag === tag).map(text);
  const tables = all(article).filter((e) => e.tag === "table" && JSON.stringify(cells(e, "th")) === JSON.stringify(columns));
  assert.equal(tables.length, 1, `the readiness record has ${tables.length} tables with the columns ${columns.join(", ")}`);
  return all(tables[0]).filter((e) => e.tag === "tr").map((tr) => cells(tr, "td")).filter((r) => r.length > 0);
}

const lineRows = (article: El) => tableRows(article, ["Line", "Result", "Reason"]);

function showsVerdict(article: El, verdict: string): void {
  assert.ok(text(article).includes(`Verdict: ${verdict}`), `the readiness record doesn't show "Verdict: ${verdict}": ${text(article)}`);
}

Then("the item page shows that readiness record's verdict as {string}", function (verdict: string) {
  showsVerdict(shownCheck(this), verdict);
});

Then("the item page shows that older readiness check's verdict as {string}", function (verdict: string) {
  showsVerdict(shownCheck(this), verdict);
});

Then("the item page shows each criteria entry of that readiness record with its line, result and reason", function () {
  assert.deepEqual(lineRows(shownCheck(this)), that(this).criteria.map((e) => [e.line, e.result, e.reason]));
});

Then("the item page shows each acceptance criterion of that readiness record with whether it can become a scenario and the reason", function () {
  assert.deepEqual(tableRows(shownCheck(this), ["Acceptance criterion", "Can become a scenario", "Reason"]),
    that(this).acceptanceCriteria.map((a) => [a.text, a.canBeScenario ? "yes" : "no", a.reason]));
});

Then("the item page shows the open question {string} in that readiness record", function (doubt: string) {
  const items = all(shownCheck(this)).filter((e) => e.tag === "li").map(text);
  assert.ok(items.includes(doubt), `the readiness record lists ${JSON.stringify(items)}`);
});

Then("the item page says that readiness record has no open questions", function () {
  assert.match(text(shownCheck(this)), /\bno open questions\b/i);
});

Then("the readiness record from {string} on the item page shows {string} as {string} because {string}", function (when: string, line: string, result: string, reason: string) {
  assert.deepEqual(lineRows(shownAt(this, utc(when))), [[line, result, reason]]);
});

Then("the item page says that what the older readiness check judged wasn't recorded", function () {
  assert.match(text(shownCheck(this)), NOT_RECORDED);
});

// ---- the Retro ----

When("item {int} closes as Done and the factory runs its Retro", long, async function (n: number) {
  const id = itemId(this, n);
  const c = ctx(this);
  // Only an item that ran a stage gets a Retro (PBI 710), and one that merged waits in Accepted for its close.
  await ranStages(id, [{ stage: "Green", record: "Green attempt 1 transcript" }]);
  await pool().query("update item set state = 'Accepted' where id = $1", [id]);
  await withTx(pool(), (tx) => transitionItem(tx, id, "dod_verified", { actor: "system", actorId: "scheduler" }, {}, { at: CLOSED }));
  await runDueRetros({
    pool: pool(), model: "claude-opus-5-5", now: () => CLOSED, records: (item) => stageRecords(pool(), item),
    agent: async (a) => {
      c.prompts.push(a.prompt);
      return {
        ok: true, text: JSON.stringify({ "What went well": [], "What can be improved": [] }), model: a.model,
        tokensIn: 1000, tokensOut: 50, costUsd: 0.01, usage: null, transcript: "", limit: null,
      };
    },
  });
});

/** The one record of the stage Readiness in the Retro's prompt. */
function retroInput(world: object): string {
  const { prompts } = ctx(world);
  assert.equal(prompts.length, 1, `the Retro agent was called ${prompts.length} times`);
  const list = prompts[0].split("\n\nLook back over the run")[0];
  const found = list.split(/^(?=- Stage: )/m).filter((r) => r.startsWith("- Stage: Readiness."));
  assert.equal(found.length, 1, `the Retro's inputs hold ${found.length} readiness records`);
  return found[0];
}

/** Checks that the input gives each entry as its text, its result and its reason, with no other entry in between. */
function holdsEntries(input: string, entries: { text: string; result: string; reason: string }[]): void {
  for (const e of entries) {
    const at = input.indexOf(e.text);
    assert.ok(at >= 0, `the Retro's inputs don't hold "${e.text}": ${input}`);
    const from = at + e.text.length;
    const to = input.indexOf(e.reason, from);
    assert.ok(to >= 0, `the Retro's inputs don't hold the reason for "${e.text}" after it: ${input}`);
    const between = input.slice(from, to);
    assert.ok(!entries.some((x) => between.includes(x.text)), `another entry stands between "${e.text}" and its reason`);
    assert.match(between, new RegExp(`\\b${e.result}\\b`), `the Retro's inputs don't give "${e.text}" as ${e.result}`);
  }
}

Then("the Retro's inputs hold that readiness record's verdict {string}", function (verdict: string) {
  assert.match(retroInput(this), new RegExp(`\\bverdict: ${verdict}\\b`, "i"));
});

Then("the Retro's inputs hold each criteria entry of that readiness record with its line, result and reason", function () {
  holdsEntries(retroInput(this), that(this).criteria.map((e) => ({ text: e.line, result: e.result, reason: e.reason })));
});

Then("the Retro's inputs hold each acceptance criterion of that readiness record with whether it can become a scenario and the reason", function () {
  holdsEntries(retroInput(this), that(this).acceptanceCriteria.map((a) => ({ text: a.text, result: a.canBeScenario ? "yes" : "no", reason: a.reason })));
});

Then("the Retro's inputs hold the open question {string}", function (doubt: string) {
  const [, questions] = retroInput(this).split(/\bopen questions\b/i);
  assert.ok(questions?.includes(doubt), `the Retro's inputs don't hold "${doubt}" under its open questions`);
});

Then("the Retro's inputs say that readiness record has no open questions", function () {
  assert.match(retroInput(this), /\bno open questions\b/i);
});

Then("the Retro's inputs say that what the older readiness check judged wasn't recorded", function () {
  assert.match(retroInput(this), NOT_RECORDED);
});
