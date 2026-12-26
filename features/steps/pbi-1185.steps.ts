// Step definitions for features/pbi-1185-red-main-item-passes-readiness-as-filed.feature.
//
// The scenarios run on PBI 255's harness, as PBI 354's do: PBI 12's fake board and repo host on PBI 4's test database,
// PBI 255's item 482 merged into main as "m3rg001", main's commits and CI, and the logs of CI's checks. PBI 255's steps
// read the bug item; #1058's "the factory reads CI on commit" runs the scheduler's CI check on merged items,
// pollMergedCi, with no board poll, and its "names the failing test" sets one test in a check's log.
//
// The contract these steps set up, which the code reads:
// - A bug item's acceptance criteria are the list items (`- ` or `* `) under its body's "## Acceptance criteria"
//   heading, up to the next heading, as #1058 reads them.
// - A criterion is for a check, and names it, when it holds the check's name in backticks, as `test`, or the check's
//   URL. A bare word "test" doesn't name the check "test".
// - A criterion names a test when it holds the test's name, and a commit when it holds its 7-character sha.
// - A criterion reads as Given, When and Then when it holds the words "Given", "When" and "Then", in that order, in
//   any case.
// - A criterion says "on every run" when it holds those words, in any case.
// - An item on the fake board carries the acceptance criteria GitHub's backlog adapter reads from its body under the
//   "Acceptance criteria" heading, as it would on GitHub. The fake board's fileItem files none, so the steps fill them
//   in once the factory has filed the bug item, leaving its body and its updatedAt as they were.
// - "The readiness gate checks" an item is one poll of the board, PBI 12's pollOnce, which takes in the items the
//   factory hasn't seen and gates each Eligible one, followed, as every poll here is, by pollMergedCi. The repo
//   "acme/widgets" holds PBI 12's readiness files at its head, with the factory's own `.factory/dor.md` as its
//   Definition of Ready. The judge is the one PBI 13's "a judge that ..." steps set, or this file's "fails every
//   line"; PBI 12's harness counts each time it's asked about an item.
// - An item is ready when the gate moved it to Queued, and not ready when it moved it to NotReady.
// - A readiness comment asking a person to change an item is any comment on its issue from the readiness gate, which
//   quotes a Definition of Ready line; the factory makes no other comment on a bug item here.
import { Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { acceptanceCriteria } from "../../src/adapters/github/backlog.ts";
import type { FactoryItem } from "../../src/adapters/types.ts";
import { bugItem as bugItemText } from "../../src/scheduler/main-break.ts";
import { pollMergedCi } from "../../src/scheduler/scheduler.ts";
import { withTx } from "../../src/store/db.ts";
import { claimNext } from "../../src/store/items.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";
import { baseFiles, ctx as pollCtx, poll, polled } from "./pbi-12.steps.ts";
import { ctx as p13 } from "./pbi-13.steps.ts";
import { specLog } from "./pbi-255.steps.ts";

const REPO = "acme/widgets";
const REPO_URL = `https://github.com/${REPO}`;
const DOR = readFileSync(".factory/dor.md", "utf8");
const pool = () => need().pool;
const asGithubReads = (body: string) => acceptanceCriteria(body, "Acceptance criteria");
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type Ctx = {
  /** The criterion the last "exactly one acceptance criterion for the check" step found. */
  criterion?: string;
  /** The tests a "names <n> failing tests" step put in a check's log, by check. */
  tests: Map<string, string[]>;
  /** The external id of the item a person filed. */
  persons?: string;
};

function ctx(world: object): Ctx {
  const w = world as { pbi1185?: Ctx };
  w.pbi1185 ??= { tests: new Map() };
  return w.pbi1185;
}

Before({ tags: "@pbi-1185", ...long }, async function () {
  const d = await testDb();
  if (!d) return;
  await d.pool.query('truncate item, event, backlog_source, repo, "user", override cascade');
  await d.pool.query(
    `update wip_policy set mode = 'fixed', wip_min = 1, wip_max = 1, current_wip = 1, review_capacity = 3, usage_reserve_at = 0.7,
       usage_paused_until = null, daily_budget = null`,
  );
  const c = pollCtx(this);
  c.afterPoll = async () => {
    await pollMergedCi({ pool: pool(), repoHost: c.host!, backlogFor: () => c.fake!.adapter, now: new Date() });
  };
});

const host = (world: object) => {
  const h = pollCtx(world).host;
  assert.ok(h, "the fake repo host isn't set up");
  return h;
};
const board = (world: object) => {
  const f = pollCtx(world).fake;
  assert.ok(f, "the fake board isn't set up");
  return f;
};

// ---- CI ----

Given("the log of the check {string} on commit {string} names {int} failing tests", function (check: string, sha: string, n: number) {
  // No name is part of another, so naming one never names a second.
  const tests = Array.from({ length: n }, (_, i) => `parses fixture ${i + 1} of ${n}`);
  ctx(this).tests.set(check, tests);
  host(this).logs.set(`${REPO}@${sha}:${check}`, specLog(["loads the policy"], tests));
});

Given("the factory has read CI on commit {string} and filed its bug item", long, async function (sha: string) {
  const c = pollCtx(this);
  assert.ok(c.afterPoll, "the CI check on merged items isn't wired");
  await c.afterPoll();
  c.ranOther = "the scheduler's CI check on merged items";
  assert.equal(board(this).filed.length, 1, `reading CI on commit ${sha} filed ${board(this).filed.length} bug items`);
  const item = await board(this).adapter.getItem(board(this).filed[0]);
  assert.ok(item, "the filed bug item isn't on the board");
  await board(this).seed({ ...item, acceptanceCriteria: asGithubReads(item.body) });
});

// ---- the bug item's criteria ----

async function filedItem(world: object): Promise<FactoryItem> {
  polled(pollCtx(world));
  const ids = board(world).filed;
  assert.equal(ids.length, 1, `the factory has filed ${ids.length} bug items`);
  const item = await board(world).adapter.getItem(ids[0]);
  assert.ok(item, `the filed item ${ids[0]} isn't on the board`);
  return item;
}

function criteriaOf(body: string): string[] {
  const lines = body.split("\n");
  const at = lines.findIndex((l) => /^\s*#+\s*Acceptance criteria\s*$/i.test(l));
  if (at < 0) return [];
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((l) => /^\s*#/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).filter((l) => /^\s*[-*]\s+\S/.test(l)).map((l) => l.replace(/^\s*[-*]\s+/, "").trim());
}

const criteria = async (world: object) => criteriaOf((await filedItem(world)).body);

function urlOf(world: object, check: string): string | undefined {
  return host(world).runs.get(`${REPO}@m3rg001`)?.find((r) => r.name === check)?.url;
}

function namesCheck(world: object, criterion: string, check: string): boolean {
  const url = urlOf(world, check);
  return criterion.includes(`\`${check}\``) || (!!url && criterion.includes(url));
}

async function criterionFor(world: object, check: string): Promise<string> {
  const all = await criteria(world);
  const mine = all.filter((c) => namesCheck(world, c, check));
  assert.equal(mine.length, 1, `the bug item has ${mine.length} acceptance criteria for the check "${check}": ${JSON.stringify(all, null, 1)}`);
  return mine[0];
}

function that(world: object): string {
  const c = ctx(world).criterion;
  assert.ok(c, "no step found the criterion");
  return c;
}

function namesTest(criterion: string, test: string): void {
  assert.ok(criterion.includes(test), `the criterion doesn't name the test "${test}": ${criterion}`);
}

function namesNotTest(criterion: string, test: string): void {
  assert.ok(!criterion.includes(test), `the criterion names the test "${test}": ${criterion}`);
}

function namesCommit(criterion: string, sha: string): void {
  assert.ok(criterion.includes(sha), `the criterion doesn't name the commit ${sha}: ${criterion}`);
}

Then("the bug item has exactly one acceptance criterion for the check {string}", long, async function (check: string) {
  ctx(this).criterion = await criterionFor(this, check);
});

Then("the bug item has exactly {int} acceptance criteria", long, async function (n: number) {
  const all = await criteria(this);
  assert.equal(all.length, n, `the bug item has ${all.length} acceptance criteria: ${JSON.stringify(all, null, 1)}`);
});

Then("that criterion reads as Given, When and Then", function () {
  const c = that(this);
  assert.match(c, /\bGiven\b.*\bWhen\b.*\bThen\b/is, `the criterion doesn't read as Given, When and Then: ${c}`);
});

Then("that criterion names the test {string}", function (test: string) {
  namesTest(that(this), test);
});

Then("that criterion names the check {string}", function (check: string) {
  assert.ok(namesCheck(this, that(this), check), `the criterion doesn't name the check "${check}": ${that(this)}`);
});

Then("that criterion names the commit {string}", function (sha: string) {
  namesCommit(that(this), sha);
});

Then("that criterion names the first {int} of those tests and says {int} more failed", function (first: number, more: number) {
  const c = that(this);
  const all = [...ctx(this).tests.values()][0];
  assert.ok(all, "no step put a number of failing tests in a log");
  for (const t of all.slice(0, first)) namesTest(c, t);
  for (const t of all.slice(first)) namesNotTest(c, t);
  assert.match(c, new RegExp(`\\b${more} more\\b`), `the criterion doesn't say ${more} more failed: ${c}`);
});

Then("the bug item's criterion for the check {string} names the tests {string} and {string}", long, async function (check: string, a: string, b: string) {
  const c = await criterionFor(this, check);
  namesTest(c, a);
  namesTest(c, b);
});

Then("the bug item's criterion for the check {string} names the test {string}", long, async function (check: string, test: string) {
  namesTest(await criterionFor(this, check), test);
});

Then("the bug item's criterion for the check {string} names neither {string} nor {string}", long, async function (check: string, a: string, b: string) {
  const c = await criterionFor(this, check);
  namesNotTest(c, a);
  namesNotTest(c, b);
});

Then("the bug item's criterion for the check {string} names the check {string} and the commit {string}", long, async function (check: string, named: string, sha: string) {
  const c = await criterionFor(this, check);
  assert.ok(namesCheck(this, c, named), `the criterion doesn't name the check "${named}": ${c}`);
  namesCommit(c, sha);
});

Then("no acceptance criterion of the bug item names the check {string}", long, async function (check: string) {
  const naming = (await criteria(this)).filter((c) => namesCheck(this, c, check));
  assert.deepEqual(naming, [], `these acceptance criteria name the check "${check}"`);
});

Then("no acceptance criterion in the bug item's body says {string}", long, async function (words: string) {
  const all = await criteria(this);
  assert.ok(all.length > 0, `the bug item has no acceptance criteria:\n${(await filedItem(this)).body}`);
  const re = new RegExp(escapeRe(words).replace(/ /g, "\\s+"), "i");
  const saying = all.filter((c) => re.test(c));
  assert.deepEqual(saying, [], `these acceptance criteria say "${words}"`);
});

// ---- readiness ----

Given("a judge that fails every line", function () {
  p13(this).judge = async (_item, dor) =>
    [...dor.criteria.map((cr) => JSON.stringify({ index: cr.index, status: "failed", reason: "fails every line" })), JSON.stringify({ flags: [] })].join("\n");
});

Given("a person has edited the bug item's body to add the line {string}", long, async function (line: string) {
  const item = await filedItem(this);
  const body = `${item.body}\n\n${line}\n`;
  await board(this).seed({ ...item, body, acceptanceCriteria: asGithubReads(body), updatedAt: new Date(Date.now() + 1000).toISOString() });
});

Given("a person files an item whose body is word for word the body of a bug item the factory filed for a red main", long, async function () {
  // The body the factory files for item 482's merge "m3rg001" breaking main with the check "test".
  const { body } = bugItemText({
    sha: "m3rg001", branch: "main", prNumber: 57, prUrl: `${REPO_URL}/pull/57`, itemExternalId: "482",
    checks: [{ name: "test", url: `${REPO_URL}/runs/901`, tests: ["parses the config"] }],
  });
  const ext = await board(this).seed({ title: "Main is red after the merge of PR 57", body, acceptanceCriteria: asGithubReads(body), labels: ["factory"], repo: REPO });
  ctx(this).persons = ext;
  const c = pollCtx(this);
  if (!c.extIds.includes(ext)) c.extIds.push(ext);
});

/** One poll of the board, with the judge PBI 13's steps set, over "acme/widgets" holding its readiness files at its head. */
async function gateRuns(world: object): Promise<void> {
  const c = pollCtx(world);
  const judge = p13(world).judge;
  assert.ok(judge, "no step set the judge");
  c.judgeOverride = (item, dor, spent) => judge(item, dor as never, spent);
  const h = host(world);
  const head = h.heads.get(REPO);
  assert.ok(head, `"${REPO}" has no head`);
  for (const [path, text] of Object.entries({ ...baseFiles, ".factory/dor.md": DOR })) h.files.set(`${REPO}@${head}:${path}`, text);
  const before = c.polls;
  await poll(c);
  polled(c);
  assert.equal(c.polls, before + 1, "the poller didn't run");
}

When("the readiness gate checks the bug item", long, async function () {
  await gateRuns(this);
});

When("the readiness gate checks the person's item", long, async function () {
  await gateRuns(this);
});

function bugExt(world: object): string {
  const ids = board(world).filed;
  assert.equal(ids.length, 1, `the factory has filed ${ids.length} bug items`);
  return ids[0];
}

function personsExt(world: object): string {
  const ext = ctx(world).persons;
  assert.ok(ext, "no person filed an item");
  return ext;
}

async function rowOf(world: object, ext: string): Promise<{ id: string; state: string }> {
  const r = await pool().query<{ id: string; state: string }>("select id, state from item where source_id = $1 and external_id = $2", [pollCtx(world).sourceId, ext]);
  assert.ok(r.rows[0], `the factory holds no item for issue ${ext}`);
  return r.rows[0];
}

const asked = (world: object, ext: string) => pollCtx(world).asked.get(ext) ?? 0;

Then("the bug item is ready", long, async function () {
  const row = await rowOf(this, bugExt(this));
  assert.equal(row.state, "Queued", `the bug item is ${row.state}, not ready`);
});

Then("the bug item is not ready", long, async function () {
  const row = await rowOf(this, bugExt(this));
  assert.equal(row.state, "NotReady", `the bug item is ${row.state}`);
});

Then("the person's item is not ready", long, async function () {
  const row = await rowOf(this, personsExt(this));
  assert.equal(row.state, "NotReady", `the person's item is ${row.state}`);
});

Then("the judge was not asked about the bug item", function () {
  const n = asked(this, bugExt(this));
  assert.equal(n, 0, `the judge was asked about the bug item ${n} times`);
});

Then("the judge was asked about the bug item", function () {
  assert.ok(asked(this, bugExt(this)) > 0, "the judge wasn't asked about the bug item");
});

Then("the judge was asked about the person's item", function () {
  assert.ok(asked(this, personsExt(this)) > 0, "the judge wasn't asked about the person's item");
});

Then("the bug item has no readiness comment asking a person to change it", long, async function () {
  const comments = await board(this).comments(bugExt(this));
  assert.deepEqual(comments, [], `the bug item has comments:\n${comments.join("\n---\n")}`);
});

Then("the bug item has one comment, which quotes the failed line word for word", long, async function () {
  const comments = await board(this).comments(bugExt(this));
  assert.equal(comments.length, 1, `the bug item has ${comments.length} comments`);
  const first = DOR.split("\n").find((l) => l.startsWith("- [ ] "))!.slice(6).trim();
  assert.ok(comments[0].includes(first), `the comment doesn't quote the failed line "${first}":\n${comments[0]}`);
});

Then("the bug item is the next item the factory claims", long, async function () {
  const row = await rowOf(this, bugExt(this));
  const claimed = await withTx(pool(), (tx) => claimNext(tx, "scheduler", new Date()));
  assert.equal(claimed?.itemId ?? null, row.id, `the factory claimed ${claimed ? `item ${claimed.itemId}` : "nothing"}, not the bug item, which is ${row.state}`);
});
