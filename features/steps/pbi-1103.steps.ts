// Step definitions for features/pbi-1103-leaving-inprogress-closes-started-attempts.feature. Every scenario shares PBI
// 4's test database.
//
// The items and their started attempts are PBI 574's: an InProgress item on PBI 12's fake board, whose run has a PR on
// the fake repo host. PBI 239's steps read "<stage>'s attempt <n>" and write the attempts a cell reported, and PBI 12's
// run the poller and read the item's state. No step moves the item itself:
// - A criteria change and a rules edit are edits of the board item, which the real poller finds.
// - An operator's stop is a stop_run override, which the real scheduler's tick applies. Its launcher is a stand-in,
//   whose first stop throws when a scenario says so.
// - A merge is the PR's state on the fake repo host. The factory learns of it from the next poll, or from GitHub's
//   signed pull_request delivery through the real handleWebhook, with no poll.
//
// "The item's run" is the run the attempt belongs to, PBI 574's `runId`, even once the factory has started another.
//
// "The moment the item left InProgress" is during the poll or tick that moved it: the move's event and the attempt's
// end are both no earlier than its start, and no later than the Then that reads them, by the database's clock. A tick
// that couldn't stop the cell comes before that start, so an attempt closed by it fails. No step limits how long
// anything takes.
import { Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { parseGitHubWebhook } from "../../src/adapters/github/backlog.ts";
import type { FactoryItem } from "../../src/adapters/types.ts";
import { parseRuleChanges, ruleChangesHash, RULES_HEADING } from "../../src/gate/rule-changes.ts";
import { appendEvent } from "../../src/store/events.ts";
import { withTx } from "../../src/store/db.ts";
import { setOverride } from "../../src/store/overrides.ts";
import { RULE_CHANGE_APPROVED } from "../../src/store/rule-changes.ts";
import { handleWebhook } from "../../src/watcher/webhook.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";
import { ctx as pollCtx, poll, polled, REPO } from "./pbi-12.steps.ts";
import { ctx as itemCtx, mainItem, operator, tick, type Held } from "./pbi-574.steps.ts";

const WEBHOOK_SECRET = "scenario-1103-webhook";
const MERGE_SHA = "m1103";
const LEAD = "Leases run shorter, so a stuck cell frees its slot sooner.\n";

/** A rules section for spec §6 with this After. */
const rulesSection = (after: string) =>
  `${RULES_HEADING}\n\n### Spec §6\n**Before**\n> A lease lasts ten minutes.\n\n**After**\n> ${after}\n`;
const APPROVED = rulesSection("A lease lasts five minutes.");
const REWORDED = rulesSection("A lease lasts four minutes.");

/** What an attempt's message says of why it was stopped. */
const CRITERIA_CHANGED = /\bcriteria\b.*\bchanged\b.*\bwhile\b.*\battempt\b.*\bran\b/i;
const RULES_CHANGED = /\brules\b.*\bsection\b.*\bchanged\b.*\bwhile\b.*\battempt\b.*\bran\b/i;
const OPERATOR_STOPPED = /\boperator stopped\b|\bstopped by an operator\b/i;

type Ctx = {
  /** The database's time as the poll or tick that should move the item began. */
  from?: Date;
  /** The scheduler's launcher throws on its first stop. */
  firstStopFails?: boolean;
  /** Each stop the scheduler asked its launcher for, and whether it went through. */
  stops: { cell: string; ok: boolean }[];
};

function ctx(world: object): Ctx {
  const w = world as { pbi1103?: Ctx };
  w.pbi1103 ??= { stops: [] };
  return w.pbi1103;
}

const dbNow = async () => (await need().pool.query<{ now: Date }>("select clock_timestamp() as now")).rows[0].now;

Before({ tags: "@pbi-1103", ...long }, async function () {
  const d = await testDb();
  assert.ok(d, "src/store/test-db.ts doesn't exist");
  await d.pool.query(`truncate item, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 2, review_capacity = 3, usage_paused_until = null");
  pollCtx(this).beforePoll = async () => {
    ctx(this).from = await dbNow();
  };
});

// ---- the item as it stood before it left InProgress ----

/** Edits the board item as a person does on GitHub. */
async function edit(world: object, extId: string, change: (item: FactoryItem) => Partial<FactoryItem>): Promise<void> {
  const fake = pollCtx(world).fake!;
  const item = await fake.adapter.getItem(extId);
  assert.ok(item, `item ${extId} is not on the board`);
  await fake.seed({ ...item, ...change(item) });
}

const setBody = (world: object, section: string | null) =>
  edit(world, mainItem(world).extId, () => ({ body: section === null ? LEAD : `${LEAD}\n${section}` }));

/** The item's body on the board, and what its last readiness check read of it, with the owner's approval of a section it has. */
async function passedReadiness(world: object, section: string | null): Promise<void> {
  const { itemId } = mainItem(world);
  await setBody(world, section);
  const changes = parseRuleChanges(section ?? "");
  assert.equal(changes.length, section === null ? 0 : 1, "the scenario's rules section doesn't read as one rule change");
  await need().pool.query("update item set rule_changes = $2 where id = $1", [itemId, JSON.stringify(changes)]);
  if (section === null) return;
  const owner = await operator(world);
  await withTx(need().pool, (c) => appendEvent(c, {
    actor: "human", actorId: owner, itemId, kind: RULE_CHANGE_APPROVED, payload: { rulesHash: ruleChangesHash(changes), changes },
  }));
}

Given("the item, as it last passed readiness, has a rules section the owner approved", long, async function () {
  await passedReadiness(this, APPROVED);
});

Given("the item, as it last passed readiness, has no rules section", long, async function () {
  await passedReadiness(this, null);
});

/** The item's PR on the fake repo host, by the number its run holds. */
async function itemPr(world: object) {
  const r = await need().pool.query<{ pr_number: number | null }>("select pr_number from run where id = $1", [mainItem(world).runId]);
  const pr = pollCtx(world).host!.prs.find((p) => p.repo === REPO && p.number === r.rows[0]?.pr_number);
  assert.ok(pr, "the item's run has no PR");
  return pr;
}

Given("the item's run has an open PR", long, async function () {
  assert.equal((await itemPr(this)).open, true, "the item's PR isn't open");
});

Given("the first try to stop the item's cell fails", function () {
  ctx(this).firstStopFails = true;
});

// ---- the ways out of InProgress ----

const changeCriteria = (world: object, item: Held) =>
  edit(world, item.extId, (i) => ({ acceptanceCriteria: [...i.acceptanceCriteria, "it also works offline"] }));

When("a person changes the item's acceptance criteria on the board", long, async function () {
  await changeCriteria(this, mainItem(this));
});

When("a person changes the other item's acceptance criteria on the board", long, async function () {
  const other = itemCtx(this).other;
  assert.ok(other, "no other item was set up");
  await changeCriteria(this, other);
});

When("a person rewords the item's rules section", long, async function () {
  await setBody(this, REWORDED);
});

When("a person deletes the item's rules section", long, async function () {
  await setBody(this, null);
});

When("a person adds a rules section to the item", long, async function () {
  await setBody(this, APPROVED);
});

async function operatorStops(world: object): Promise<void> {
  await setOverride(need().pool, {
    scope: "item", targetId: mainItem(world).itemId, kind: "stop_run", reason: "scenario: wrong approach", createdBy: await operator(world), expiresAt: null,
  });
}

async function schedulerTick(world: object): Promise<void> {
  const c = ctx(world);
  c.from = await dbNow();
  await tick(world, async (cell) => {
    const ok = !(c.firstStopFails && c.stops.length === 0);
    c.stops.push({ cell, ok });
    if (!ok) throw new Error(`scenario: ${cell} couldn't be reached`);
  });
  pollCtx(world).ranOther = "the scheduler's tick";
}

When("an operator stops the item's run", long, async function () {
  await operatorStops(this);
});

When("the scheduler acts on the operator's stop", long, async function () {
  await schedulerTick(this);
  assert.deepEqual(ctx(this).stops, [{ cell: "cell-a", ok: true }], "the scheduler didn't stop the item's cell");
});

When("the scheduler acts on the operator's stop, and tries again after the failure", long, async function () {
  await schedulerTick(this);
  assert.deepEqual(ctx(this).stops, [{ cell: "cell-a", ok: false }], "the scheduler's first try to stop the cell didn't fail");
  await schedulerTick(this);
  assert.deepEqual(ctx(this).stops, [{ cell: "cell-a", ok: false }, { cell: "cell-a", ok: true }], "the scheduler didn't try the stop again");
});

async function mergePr(world: object): Promise<number> {
  const pr = await itemPr(world);
  Object.assign(pr, { open: false, merged: true, mergeSha: MERGE_SHA });
  return pr.number;
}

async function pollOnce(world: object): Promise<void> {
  const p = pollCtx(world);
  await poll(p);
  polled(p);
}

When("a person merges the item's PR, and the factory learns of it from the next poll", long, async function () {
  await mergePr(this);
  await pollOnce(this);
});

When("a person merges the item's PR, and the factory learns of it from GitHub's merge delivery", long, async function () {
  const number = await mergePr(this);
  const p = pollCtx(this);
  const raw = Buffer.from(JSON.stringify({
    action: "closed", repository: { full_name: REPO }, pull_request: { number, merged: true, merge_commit_sha: MERGE_SHA },
  }));
  const headers = {
    "x-github-delivery": randomUUID(), "x-github-event": "pull_request", "content-type": "application/json",
    "x-hub-signature-256": `sha256=${createHmac("sha256", WEBHOOK_SECRET).update(raw).digest("hex")}`,
  };
  const r = await handleWebhook({ pool: need().pool, secret: WEBHOOK_SECRET, parse: parseGitHubWebhook, repoHost: p.host! }, { headers, rawBody: raw });
  assert.equal(r.status, 204, "the factory didn't take the merge delivery");
  p.deliveries = (p.deliveries ?? 0) + 1;
});

When('the item leaves "InProgress" because its acceptance criteria changed', long, async function () {
  await changeCriteria(this, mainItem(this));
  await pollOnce(this);
});

When('the item leaves "InProgress" because its rules section was edited', long, async function () {
  await setBody(this, REWORDED);
  await pollOnce(this);
});

When('the item leaves "InProgress" because an operator stopped its run', long, async function () {
  await operatorStops(this);
  await schedulerTick(this);
});

When('the item leaves "InProgress" because its PR merged', long, async function () {
  await mergePr(this);
  await pollOnce(this);
});

// ---- where the item went ----

/** The item's one move out of InProgress: the event that logged it, a transition or an operator's override. */
async function leftInProgress(world: object): Promise<{ event: string | null; to: string; at: Date }> {
  const r = await need().pool.query<{ event: string | null; to: string; at: Date }>(
    `select payload->>'event' as event, payload->>'to' as "to", at from event
     where item_id = $1 and kind in ('transition', 'override') and payload->>'from' = 'InProgress'`,
    [mainItem(world).itemId],
  );
  assert.equal(r.rowCount, 1, `the item left InProgress ${r.rowCount} times`);
  return r.rows[0];
}

Then("the factory has started a new run for the item", long, async function () {
  const { itemId, runId } = mainItem(this);
  const r = await need().pool.query<{ id: string }>("select id from run where item_id = $1 and ended_at is null", [itemId]);
  assert.equal(r.rowCount, 1, `the item has ${r.rowCount} open runs`);
  assert.notEqual(r.rows[0].id, runId, "the item is still on the run it was on");
});

Then("the factory has sent the item back through the readiness check", long, async function () {
  polled(pollCtx(this));
  const left = await leftInProgress(this);
  assert.deepEqual({ event: left.event, to: left.to }, { event: "rules_edited", to: "Eligible" });
});

// ---- the attempts ----

type Attempt = { status: string; ended_at: Date | null; message: string | null };

async function attemptOf(runId: string, stage: string, n: number): Promise<Attempt> {
  const r = await need().pool.query<Attempt>(
    "select status, ended_at, message from stage_run where run_id = $1 and stage_id = $2 and attempt = $3", [runId, stage, n]);
  assert.equal(r.rowCount, 1, `the run has no ${stage} attempt ${n}`);
  return r.rows[0];
}

function says(a: Attempt, want: RegExp, why: string, what: string): void {
  assert.ok(a.message, `${what} has no message`);
  assert.match(a.message, want, `${what}'s message doesn't say ${why}: "${a.message}"`);
}

Then("{word}'s attempt {int} ended at the moment the item left {string}", long, async function (stage: string, n: number, state: string) {
  assert.equal(state, "InProgress", "these steps know only when the item left InProgress");
  const { from } = ctx(this);
  assert.ok(from, "no poll or tick ran");
  const a = await attemptOf(mainItem(this).runId, stage, n);
  const left = await leftInProgress(this);
  const to = await dbNow();
  const during = (at: Date, what: string) => assert.ok(at >= from && at <= to,
    `${what} at ${at.toISOString()}, not during the poll or tick that moved the item, from ${from.toISOString()} to ${to.toISOString()}`);
  during(left.at, "the item left InProgress");
  assert.ok(a.ended_at, `${stage}'s attempt ${n} has no end time`);
  during(a.ended_at, `${stage}'s attempt ${n} ended`);
});

const REASONS: [string, RegExp][] = [
  ["the acceptance criteria changed while the attempt ran", CRITERIA_CHANGED],
  ["the rules section changed while the attempt ran", RULES_CHANGED],
  ["an operator stopped it", OPERATOR_STOPPED],
];

for (const [why, want] of REASONS) {
  Then(`{word}'s attempt {int} has a message saying ${why}`, long, async function (stage: string, n: number) {
    says(await attemptOf(mainItem(this).runId, stage, n), want, why, `${stage}'s attempt ${n}`);
  });
}

Then("the other item's {word} attempt {int} is recorded as stopped, with a message saying the acceptance criteria changed while the attempt ran", long,
  async function (stage: string, n: number) {
    polled(pollCtx(this));
    const other = itemCtx(this).other;
    assert.ok(other, "no other item was set up");
    const a = await attemptOf(other.runId, stage, n);
    const what = `the other item's ${stage} attempt ${n}`;
    assert.equal(a.status, "stopped", `${what} is recorded as ${a.status}`);
    says(a, CRITERIA_CHANGED, REASONS[0][0], what);
  });

Then("no attempt of the item's run is still started", long, async function () {
  const r = await need().pool.query<{ stage_id: string; attempt: number }>(
    "select stage_id, attempt from stage_run where run_id = $1 and status = 'started' order by started_at", [mainItem(this).runId]);
  assert.deepEqual(r.rows.map((x) => `${x.stage_id} attempt ${x.attempt}`), [], "attempts of the item's run are still started");
});
