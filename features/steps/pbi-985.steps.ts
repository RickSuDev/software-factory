// Step definitions for features/pbi-985-no-merge-over-failed-dod-line-at-head.feature.
//
// Every scenario runs PBI 89's control plane on PBI 4's test database, with a fake board and a fake repo host, signed
// in as PBI 265's operator, as PBI 474's scenarios do. "The poller" is PBI 12's poller harness, the real pollOnce, on
// the control plane's board and repo host, so the poll and Floor read the same items. PBI 181's merge harness puts each
// item's PR on that repo host and sets its approvals, checks, body and merge state. PBI 194's and PBI 262's question
// steps, PBI 142's merge commit, PBI 168's "the factory holds item <n> in state", PBI 140's "the operator opens Floor"
// and PBI 430's "Waiting on you" steps are reused. An item the feature names by number is that issue on the board:
// item 482 is issue #482.
//
// Two reused steps hand their work to this file through hooks on the world: PBI 18's "the repo's Definition of Done
// has these lines" (`dodLines`) keeps the lines, and PBI 317's "PR <n>'s head is commit" (`prHeadIs`) moves the PR's
// head on the fake repo host.
//
// The contract these steps set up, which the code reads:
// - The cell's check of the Definition of Done at a commit is what it records today through the cell API's
//   policy-results: one `policy_result` row per line, `file` 'dod', on the item's open run, with `checked_sha` the
//   commit, `criterion_index` the line's number, `criterion` its text, `status` and `reason`. The rows of one check
//   share their `at`. The last check at a commit is the one with the latest `at` among the run's rows at that commit.
// - The poller doesn't merge a PR, nor ask GitHub to, while the last check at the PR's head failed a line. The item
//   stays where it is, its question open and with no note about a merge. With every line passed at the head, the
//   poller merges as today, at that head.
// - While the poller passes a PR over for a failed line, the item's row in Floor's "Waiting on you" says the factory
//   won't merge the PR, naming it as "PR #N", while a Definition of Done line fails at its head. The row names each
//   failed line as "line N" with its text, and the head's commit. It keeps showing the question.
import { After, Before, BeforeStep, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { long, need, testDb } from "./pbi-8.steps.ts";
import { ctx as pollCtx, polled, stateOf } from "./pbi-12.steps.ts";
import { holdItem, prOf } from "./pbi-181.steps.ts";
import { ctx as p265 } from "./pbi-265.steps.ts";
import { rowFor } from "./pbi-430.steps.ts";
import { ctx as p89, startControlPlane } from "./pbi-89.steps.ts";

const REPO = "acme/widgets";
const WAITING = "Waiting on you";
const pool = () => need().pool;
const re = (s: string) => new RegExp(`^${s}$`);

type Verdict = { line: number; status: "passed" | "failed"; reason: string };
type Ctx = {
  /** The repo's Definition of Done, line number to text, as the Background gives it. */
  dod: Map<number, string>;
  /** Each item the scenario put in place, in order: its number, id and PR. */
  items: { n: number; id: string; pr: number }[];
  /** The `at` of the latest check recorded, in ms, so each later check is later. */
  lastAt: number;
  /** How many checks were recorded, each one attempt. */
  checks: number;
};

function ctx(world: object): Ctx {
  const w = world as { pbi985?: Ctx };
  w.pbi985 ??= { dod: new Map(), items: [], lastAt: 0, checks: 0 };
  return w.pbi985;
}

Before({ tags: "@pbi-985", ...long }, async function () {
  const d = await testDb();
  if (!d) return;
  await d.pool.query(`truncate item, event, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await startControlPlane(this);
  // The poller polls the control plane's board and repo host.
  const control = p89(this);
  const poll = pollCtx(this);
  poll.fake = control.fake as never;
  poll.host = control.host as never;
  poll.sourceId = control.sourceId;
  await d.pool.query("insert into repo (host_adapter, url) values ('fake', $1) on conflict do nothing", [`https://github.com/${REPO}`]);
  const w = this as Record<string, unknown>;
  w.dodLines = (rows: Record<string, string>[]) => {
    const c = ctx(this);
    assert.ok(rows.length > 0, "the Definition of Done table has no lines");
    for (const r of rows) {
      const line = Number(r.line);
      assert.ok(r.line?.trim() && Number.isInteger(line), `Definition of Done line number "${r.line}" isn't an integer`);
      assert.ok(r.text?.trim(), `Definition of Done line ${line} has no text`);
      assert.ok(!c.dod.has(line), `Definition of Done line ${line} appears twice`);
      c.dod.set(line, r.text);
    }
  };
  w.prHeadIs = (n: number, sha: string) => {
    prOf(this, n).headSha = sha;
  };
});

After({ tags: "@pbi-985", ...long }, async function () {
  const c = p89(this);
  await c.close?.();
  if (c.server) {
    c.server.closeAllConnections();
    await new Promise<void>((resolve) => c.server!.close(() => resolve()));
  }
});

// PBI 181's "are allowlisted users" adds "octo" as an owner. PBI 265's sign-in adds them again as an operator, and a
// GitHub login is unique, so the sign-in takes the place of the first. Either way "octo" is allowlisted.
BeforeStep({ tags: "@pbi-985" }, async function ({ pickleStep }) {
  const m = /^an operator "([^"]+)" is signed in$/.exec(pickleStep.text);
  if (m) await pool().query(`delete from "user" where lower(github_login) = lower($1)`, [m[1]]);
});

// ---- items ----

function itemNumbered(world: object, n: number) {
  const it = ctx(world).items.find((i) => i.n === n);
  assert.ok(it, `item ${n} wasn't set up`);
  return it;
}

Given("the factory holds item {int} {string} in state {string} whose open run has PR {int} in {string}", long, async function (n: number, title: string, state: string, pr: number, repo: string) {
  assert.equal(repo, REPO);
  const c = pollCtx(this);
  const ext = await holdItem(this, c, state, pr, [], { ext: String(n), title });
  assert.equal(ext, String(n));
  c.extIds.push(ext);
  c.pr ??= pr;
  const id = (await pool().query<{ id: string }>("select id from item where source_id = $1 and external_id = $2", [c.sourceId, ext])).rows[0].id;
  const m = p265(this);
  m.items.set(String(n), { id, ext, rank: m.nextRank++ });
  ctx(this).items.push({ n, id, pr });
  assert.equal(await stateOf(c, ext), state);
});

Given("item {int} waits on an open question {string}", long, async function (n: number, body: string) {
  await pool().query("insert into question (item_id, kind, body) values ($1, 'needs_input', $2)", [itemNumbered(this, n).id, body]);
});

// ---- the cell's checks ----

/** The item a check at `sha` is for: the one whose PR's head it is, or else the item the scenario put in place last. */
function itemFor(world: object, sha: string) {
  const c = ctx(world);
  const host = pollCtx(world).host!;
  const at = c.items.find((i) => host.prs.some((p) => p.repo === REPO && p.number === i.pr && p.headSha === sha));
  const it = at ?? c.items[c.items.length - 1];
  assert.ok(it, "no item was set up");
  return it;
}

/** The Definition of Done's lines, each passed unless `verdicts` says otherwise. */
function everyLine(world: object, verdicts: Verdict[] = []): Verdict[] {
  const dod = ctx(world).dod;
  assert.ok(dod.size > 0, "the repo's Definition of Done has no lines");
  for (const v of verdicts) assert.ok(dod.has(v.line), `the repo's Definition of Done has no line ${v.line}`);
  return [...dod.keys()].sort((a, b) => a - b).map((line) => verdicts.find((v) => v.line === line) ?? { line, status: "passed", reason: "the check held" });
}

/**
 * Records the cell's check at `sha` on the item's open run, as the cell API's policy-results does, at a time after
 * every check recorded so far, or before every one of them when `earlier`.
 */
async function check(world: object, sha: string, verdicts: Verdict[], earlier = false): Promise<void> {
  const c = ctx(world);
  const it = itemFor(world, sha);
  const run = (await pool().query<{ id: string }>("select id from run where item_id = $1 and ended_at is null", [it.id])).rows[0];
  assert.ok(run, `item ${it.n} has no open run`);
  let at: Date;
  if (earlier) {
    const first = (await pool().query<{ at: Date | null }>("select min(at) as at from policy_result where run_id = $1", [run.id])).rows[0]?.at;
    at = new Date((first ? new Date(first).getTime() : Date.now()) - 60_000);
  } else {
    c.lastAt = Math.max(Date.now(), c.lastAt + 1_000);
    at = new Date(c.lastAt);
  }
  const attempt = ++c.checks;
  for (const v of verdicts) {
    await pool().query(
      `insert into policy_result (item_id, run_id, file, source, stage_id, attempt, checked_sha, criterion_index, criterion, status, reason, at)
       values ($1, $2, 'dod', 'repo', 'green', $3, $4, $5, $6, $7, $8, $9)`,
      [it.id, run.id, attempt, sha, v.line, c.dod.get(v.line), v.status, v.reason, at],
    );
  }
}

Given("the cell checked the Definition of Done at commit {string} with these verdicts:", long, async function (sha: string, table: { hashes(): Record<string, string>[] }) {
  const verdicts = table.hashes().map((r) => {
    assert.ok(r.status === "passed" || r.status === "failed", `"${r.status}" isn't a verdict`);
    return { line: Number(r.line), status: r.status, reason: r.reason } as Verdict;
  });
  await check(this, sha, everyLine(this, verdicts));
});

Given(re(`the cell (?:checks|checked) the Definition of Done at commit "([^"]+)" with every line passed`), long, async function (sha: string) {
  await check(this, sha, everyLine(this));
});

Given(re(`the cell (?:checks|checked) the Definition of Done at commit "([^"]+)", failing line (\\d+) with the reason "([^"]*)"`), long, async function (sha: string, line: string, reason: string) {
  await check(this, sha, everyLine(this, [{ line: Number(line), status: "failed", reason }]));
});

Given(re(`the cell (?:checks|checked) the Definition of Done at commit "([^"]+)", passing line (\\d+) and failing line (\\d+) with the reason "([^"]*)"`), long, async function (sha: string, passed: string, failed: string, reason: string) {
  await check(this, sha, everyLine(this, [
    { line: Number(passed), status: "passed", reason: "the check held" },
    { line: Number(failed), status: "failed", reason },
  ]));
});

Given("the cell had earlier checked the Definition of Done at commit {string} with every line passed", long, async function (sha: string) {
  await check(this, sha, everyLine(this), true);
});

Given("the cell's later check at commit {string} failed line {int} with the reason {string}", long, async function (sha: string, line: number, reason: string) {
  await check(this, sha, everyLine(this, [{ line, status: "failed", reason }]));
});

// ---- a later attempt ----

When("a later attempt pushes commit {string} as PR {int}'s head", function (sha: string, n: number) {
  const p = prOf(this, n);
  assert.notEqual(p.headSha, sha, `PR ${n}'s head is already ${sha}`);
  p.headSha = sha;
  // CI passes at the new head. GitHub reads the merge state again after a push, until a step says how it reads.
  pollCtx(this).host!.checks.set(`${p.repo}@${sha}`, "success");
  p.mergeState = "unknown";
});

// ---- the merge ----

Then("the factory never asked GitHub to merge PR {int}", function (n: number) {
  const c = pollCtx(this);
  polled(c);
  const calls = c.host!.mergeCalls.filter((m) => m.prNumber === n);
  assert.deepEqual(calls, [], `the factory asked GitHub to merge PR ${n} ${calls.length} time(s)`);
});

Then("the factory asked GitHub to merge PR {int} at head {string}", function (n: number, sha: string) {
  const c = pollCtx(this);
  polled(c);
  const calls = c.host!.mergeCalls.filter((m) => m.prNumber === n);
  assert.ok(calls.length > 0, `the factory never asked GitHub to merge PR ${n}`);
  assert.deepEqual(calls.map((m) => m.headSha), calls.map(() => sha), `the factory asked GitHub to merge PR ${n} at other heads`);
});

Then("the item's history for item {int} shows exactly one move to {string}, by the {string} event", long, async function (n: number, state: string, event: string) {
  polled(pollCtx(this));
  const r = await pool().query<{ event: string | null }>(
    `select payload->>'event' as event from event where item_id = $1 and kind in ('transition', 'override') and payload->>'to' = $2`,
    [itemNumbered(this, n).id, state],
  );
  assert.deepEqual(r.rows.map((x) => x.event), [event]);
});

// ---- Floor ----

const ROW = `item ([0-9]+)'s row in "Waiting on you"`;

Then(re(`${ROW} says the factory won't merge PR ([0-9]+) while a Definition of Done line fails at its head`), function (n: string, pr: string) {
  const r = rowFor(this, WAITING, n);
  assert.match(r.text, /\b(won't|will not|doesn't|does not|can't|cannot) merge\b/i, `item ${n}'s row doesn't say the factory won't merge: ${r.text}`);
  // The row's name holds the PR too (#717), so the PR is looked for in the sentence itself.
  assert.match(r.text, new RegExp(`\\bmerge PR #${pr}\\b`), `item ${n}'s row doesn't say it's PR #${pr} the factory won't merge: ${r.text}`);
  assert.match(r.text, /Definition of Done line/i, `item ${n}'s row doesn't say a Definition of Done line fails: ${r.text}`);
  assert.match(r.text, /\bhead\b/i, `item ${n}'s row doesn't say the line fails at the PR's head: ${r.text}`);
});

Then(re(`${ROW} names Definition of Done line ([0-9]+) "([^"]+)"`), function (n: string, line: string, text: string) {
  const r = rowFor(this, WAITING, n);
  assert.match(r.text, new RegExp(`\\bline ${line}\\b`, "i"), `item ${n}'s row doesn't name line ${line}: ${r.text}`);
  assert.ok(r.text.includes(text), `item ${n}'s row doesn't name the line "${text}": ${r.text}`);
});

Then(re(`${ROW} names the head "([^"]+)"`), function (n: string, sha: string) {
  const r = rowFor(this, WAITING, n);
  assert.ok(r.text.includes(sha), `item ${n}'s row doesn't name the head ${sha}: ${r.text}`);
});

Then(re(`${ROW} doesn't name the head "([^"]+)"`), function (n: string, sha: string) {
  const r = rowFor(this, WAITING, n);
  assert.ok(!r.text.includes(sha), `item ${n}'s row names the head ${sha}: ${r.text}`);
});
