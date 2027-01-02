// Step definitions for features/pbi-574-withdrawal-closes-started-attempts.feature. Every scenario shares PBI 4's test
// database.
//
// The withdrawal scenarios reuse PBI 12's poller harness: its fake board and fake repo host, its "a person closes the
// item on the board", "the poller runs once" and "the factory holds the item in state". The item is withdrawn by the
// real poller, never by writing its state here. Its run's attempts are written as a cell's reports would have left
// them, and PBI 239's steps read them: the Givens here name the run PBI 239's "the item's run" and "<stage>'s attempt
// <n>" mean, so its "the item's run has <stage> attempt <n> that <status> at ..." and its Thens work on this item too.
//
// The item runs on PR 57 on the fake repo host, as a run at pr-review does. The poller closes that PR when it withdraws
// the item. The re-queue is an operator's requeue override, which the real scheduler applies, and the claim is the
// real scheduler's tick. The new claim's cell is a scripted stand-in that speaks to the real cell API: it reads its
// context, passes open-pr on a new PR (the withdrawal closed PR 57), and then runs pr-review's attempts the way the
// engine runs a stage's attempts, moving the item to InReview through pr_opened once one passes. They number
// on from the run's highest attempt at the stage, which the context names, and the claim has the stage's retries plus
// one tries, less any tries the context carries over for pr-review from an earlier claim (PBI 393). Once they're spent
// without a pass, the cell reports retries_exhausted.
//
// "The moment of the withdrawal" is when the poller logged the item's move to Abandoned through `withdrawn`. An attempt
// the withdrawal closed ends within a second of it, and not before the poll began.
//
// The @regression scenarios are PBI 239's: its Givens, PBI 9's "leases expire at" and PBI 8's "the stored item's state".
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { loadSop, stageAfter } from "../../src/config/sop.ts";
import { cellApi, runToken } from "../../src/control/cell-api.ts";
import { setOverride } from "../../src/store/overrides.ts";
import { criteriaHash } from "../../src/watcher/poller.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";
import { ctx as pollCtx, poll, polled, REPO, setup } from "./pbi-12.steps.ts";
import { CELL_SECRET } from "./pbi-89.steps.ts";
import { serveCells } from "./pbi-140.steps.ts";

const SOP_TEXT = readFileSync(join(process.cwd(), "sop/default.yml"), "utf8");
const PR = 57;
/** The PR the new claim's open-pr opens, once the withdrawal closed PR 57. */
const NEW_PR = 58;

/** A message that says the item was withdrawn while the attempt ran. */
const WITHDRAWN = /\bwithdrawn\b/i;
/** A message that says the cell's lease ran out, as PBI 239's steps read one. */
const LEASE_RAN_OUT = /\blease\b.*\b(ran out|run out|expired)\b/i;
/** How far an attempt the withdrawal closed may end from the logged move, both being the database's clock. */
const SLACK_MS = 1_000;

export type Held = { extId: string; itemId: string; runId: string };
type Call = { route: string; body: Record<string, unknown>; status: number; answer: Record<string, unknown> };

export type Ctx = {
  item?: Held;
  other?: Held;
  /** When the poll that withdrew the item began. */
  pollFrom?: Date;
  /** pr-review's retries in the SOP the new claim's cell runs with. Unset, the SOP's own. */
  prReviewRetries?: number;
  /** Cells the scheduler started, by the env it handed each. */
  started: Record<string, string>[];
  operator?: string;
  cellServer?: Server;
  /** The new claim's cell: its context and every call it made to the cell API. */
  cell?: { context: Record<string, any>; calls: Call[]; error: unknown };
};

export function ctx(world: object): Ctx {
  const w = world as { pbi574?: Ctx };
  w.pbi574 ??= { started: [] };
  return w.pbi574;
}

/** Names `runId` as the run PBI 239's "the item's run" and "<stage>'s attempt <n>" steps read. */
function shareRun(world: object, runId: string): void {
  const w = world as { pbi239?: { runId?: string } };
  w.pbi239 ??= { clock: new Date(), restore: [], ended: new Map() } as never;
  w.pbi239!.runId = runId;
}

Before({ tags: "(@pbi-574 or @pbi-1525 or @pbi-1792) and @db", ...long }, async function () {
  const d = await testDb();
  if (!d) return;
  await d.pool.query(`truncate item, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 2, review_capacity = 3, usage_paused_until = null");
});

After({ tags: "@pbi-574 or @pbi-1525 or @pbi-1792", ...long }, async function () {
  const s = ctx(this).cellServer;
  if (!s) return;
  s.closeAllConnections();
  await new Promise<void>((resolve) => s.close(() => resolve()));
});

// ---- the item and its attempts ----

/**
 * An InProgress item on the board, leased by `cell` for five more minutes, whose open run is at pr-review on `pr`. It
 * holds the hash of its acceptance criteria, as a claim records it.
 */
async function heldItem(world: object, cell: string, pr: number): Promise<Held> {
  const c = pollCtx(world);
  assert.ok(await setup(c), "the poller's fakes or database aren't available");
  const extId = await c.fake!.seed({ labels: ["factory"], repo: REPO });
  c.extIds.push(extId);
  const branch = `factory/pbi-${extId}-r1`;
  c.host!.prs.push({
    number: pr, repo: REPO, branch, base: "main", title: "t", body: "b", headSha: null, open: true, merged: false,
    mergeSha: null, mergeable: true, reviewers: [], comments: [], reviews: [],
  });
  const pool = need().pool;
  const criteria = (await c.fake!.adapter.getItem(extId))!.acceptanceCriteria;
  const item = await pool.query<{ id: string }>(
    `insert into item (source_id, external_id, title, state, repo, lease_generation, lease_owner, lease_expires, criteria_hash)
     values ($1, $2, 'test item', 'InProgress', $3, 1, $4, now() + interval '5 minutes', $5) returning id`,
    [c.sourceId, extId, REPO, cell, criteriaHash(criteria)],
  );
  const run = await pool.query<{ id: string }>(
    `insert into run (item_id, run_number, next_stage, execution_name, branch, repo_id, config_sha, sop_version, pr_number, pr_url, reviews_seen_at)
     values ($1, 1, 'open-pr', $2, $3, (select id from repo where url = $4), 'c0ffee0', '0.1.0', $5, $6, now() - interval '1 hour') returning id`,
    [item.rows[0].id, cell, branch, `https://github.com/${REPO}`, pr, `https://github.com/${REPO}/pull/${pr}`],
  );
  return { extId, itemId: item.rows[0].id, runId: run.rows[0].id };
}

/** An attempt as the cell's `started` report leaves it, with 0 tokens and no cost. */
async function startedAttempt(runId: string, stage: string, n: number, minutesAgo: number): Promise<void> {
  await need().pool.query(
    "insert into stage_run (run_id, stage_id, attempt, status, started_at, model, effort, tokens_in, tokens_out, cost_usd) values ($1, $2, $3, 'started', now() - make_interval(mins => $4), 'claude-opus-5-5', 'medium', 0, 0, 0)",
    [runId, stage, n, minutesAgo],
  );
}

export function mainItem(world: object): Held {
  const item = ctx(world).item;
  assert.ok(item, "no item was set up");
  return item;
}

Given("the factory holds an item in state {string}, running in cell {string} with a live lease", long, async function (state: string, cell: string) {
  assert.equal(state, "InProgress", "these steps hold only an InProgress item");
  const item = await heldItem(this, cell, PR);
  ctx(this).item = item;
  shareRun(this, item.runId);
});

Given("the item's run has {word} attempt {int} started and not yet reported", long, async function (stage: string, n: number) {
  await startedAttempt(mainItem(this).runId, stage, n, 10);
});

Given("the item's run has {word} attempt {int} started and never reported, by a cell that died", long, async function (stage: string, n: number) {
  await startedAttempt(mainItem(this).runId, stage, n, 90);
});

Given("another item in state {string}, whose run has {word} attempt {int} started and not yet reported", long, async function (state: string, stage: string, n: number) {
  assert.equal(state, "InProgress", "these steps hold only an InProgress item");
  const other = await heldItem(this, "cell-b", PR + 1);
  ctx(this).other = other;
  await startedAttempt(other.runId, stage, n, 10);
});

When("a person closes the other item on the board", async function () {
  const other = ctx(this).other;
  assert.ok(other, "no other item was set up");
  await pollCtx(this).fake!.adapter.close(other.extId);
});

/** Times the next poll, so a Then can tell an attempt the withdrawal closed from one closed before it. */
function timePolls(world: object): void {
  const p = pollCtx(world);
  const mine = ctx(world);
  const before = p.beforePoll;
  p.beforePoll = async () => {
    await before?.();
    mine.pollFrom ??= (await need().pool.query<{ now: Date }>("select clock_timestamp() as now")).rows[0].now;
  };
}

Before({ tags: "@pbi-574" }, function () {
  timePolls(this);
});

Given("the factory held an item in state {string} with pr-review attempt {int} started, and withdrew it to {string} when its issue closed", long,
  async function (state: string, n: number, to: string) {
    assert.equal(state, "InProgress", "these steps hold only an InProgress item");
    const item = await heldItem(this, "cell-a", PR);
    ctx(this).item = item;
    shareRun(this, item.runId);
    await startedAttempt(item.runId, "pr-review", n, 10);
    const p = pollCtx(this);
    await p.fake!.adapter.close(item.extId);
    await poll(p);
    polled(p);
    const r = await need().pool.query<{ state: string }>("select state from item where id = $1", [item.itemId]);
    assert.equal(r.rows[0].state, to, "the poller didn't withdraw the item");
  });

// ---- the moment of the withdrawal ----

async function withdrawnAt(world: object, itemId: string): Promise<Date> {
  const r = await need().pool.query<{ at: Date }>(
    `select at from event where item_id = $1 and kind = 'transition' and payload->>'event' = 'withdrawn' and payload->>'to' = 'Abandoned'
     order by at desc limit 1`,
    [itemId],
  );
  assert.ok(r.rowCount, "the item was never withdrawn to Abandoned");
  return r.rows[0].at;
}

// ---- reading attempts ----

type Attempt = { status: string; started_at: Date; ended_at: Date | null; message: string | null };

async function attemptOf(runId: string, stage: string, n: number): Promise<Attempt> {
  const r = await need().pool.query<Attempt>(
    "select status, started_at, ended_at, message from stage_run where run_id = $1 and stage_id = $2 and attempt = $3", [runId, stage, n]);
  assert.equal(r.rowCount, 1, `the run has no ${stage} attempt ${n}`);
  return r.rows[0];
}

function stopped(a: Attempt, what: string): void {
  assert.equal(a.status, "stopped", `${what} is recorded as ${a.status}`);
}

function withdrawnMessage(a: Attempt, what: string): void {
  assert.ok(a.message, `${what} has no message`);
  assert.match(a.message, WITHDRAWN, `${what}'s message doesn't say the item was withdrawn while the attempt ran: "${a.message}"`);
}

async function endedAtWithdrawal(world: object, itemId: string, a: Attempt, what: string): Promise<void> {
  assert.ok(a.ended_at, `${what} has no end time`);
  const at = await withdrawnAt(world, itemId);
  const from = ctx(world).pollFrom;
  assert.ok(from, "no poll ran");
  assert.ok(a.ended_at.getTime() >= from.getTime() - SLACK_MS, `${what} ended at ${a.ended_at.toISOString()}, before the poll that withdrew the item began at ${from.toISOString()}`);
  assert.ok(Math.abs(a.ended_at.getTime() - at.getTime()) <= SLACK_MS,
    `${what} ended at ${a.ended_at.toISOString()}, not at the moment of the withdrawal, ${at.toISOString()}`);
}

const mine = (world: object, stage: string, n: number) => attemptOf(mainItem(world).runId, stage, n);

Then("{word}'s attempt {int} ended at the moment of the withdrawal", long, async function (stage: string, n: number) {
  polled(pollCtx(this));
  await endedAtWithdrawal(this, mainItem(this).itemId, await mine(this, stage, n), `${stage}'s attempt ${n}`);
});

Then("{word}'s attempt {int} has a message saying the item was withdrawn while the attempt ran", long, async function (stage: string, n: number) {
  polled(pollCtx(this));
  withdrawnMessage(await mine(this, stage, n), `${stage}'s attempt ${n}`);
});

Then("{word}'s attempt {int} has no message saying the cell's lease ran out", long, async function (stage: string, n: number) {
  const a = await mine(this, stage, n);
  assert.ok(!a.message || !LEASE_RAN_OUT.test(a.message), `${stage}'s attempt ${n}'s message says the cell's lease ran out: "${a.message}"`);
});

Then("{word}'s attempt {int} is recorded as stopped, ended at the moment of the withdrawal, with a message saying the item was withdrawn while the attempt ran", long,
  async function (stage: string, n: number) {
    polled(pollCtx(this));
    const a = await mine(this, stage, n);
    const what = `${stage}'s attempt ${n}`;
    stopped(a, what);
    await endedAtWithdrawal(this, mainItem(this).itemId, a, what);
    withdrawnMessage(a, what);
  });

Then(/^(\S+)'s attempt (\d+) is (?:still )?recorded as stopped, with a message saying the item was withdrawn while the attempt ran$/, long, async function (stage: string, n: string) {
  const a = await mine(this, stage, Number(n));
  const what = `${stage}'s attempt ${n}`;
  stopped(a, what);
  withdrawnMessage(a, what);
});

Then("the other item's {word} attempt {int} is recorded as stopped, with a message saying the item was withdrawn while the attempt ran", long, async function (stage: string, n: number) {
  polled(pollCtx(this));
  const other = ctx(this).other;
  assert.ok(other, "no other item was set up");
  const a = await attemptOf(other.runId, stage, n);
  const what = `the other item's ${stage} attempt ${n}`;
  stopped(a, what);
  withdrawnMessage(a, what);
});

Then("the item's {word} attempt {int} is still recorded as started, with no end time and no message", long, async function (stage: string, n: number) {
  const a = await mine(this, stage, n);
  assert.equal(a.status, "started", `the item's ${stage} attempt ${n} is recorded as ${a.status}`);
  assert.equal(a.ended_at, null, `the item's ${stage} attempt ${n} has an end time`);
  assert.equal(a.message, null, `the item's ${stage} attempt ${n} has a message`);
});

// The @regression scenario's: the lease's message, not the withdrawal's. PBI 239's Given names the run.
Then("{word}'s attempt {int} has no message saying the item was withdrawn while the attempt ran", long, async function (stage: string, n: number) {
  const runId = (this as { pbi239?: { runId?: string } }).pbi239?.runId;
  assert.ok(runId, "no run was set up");
  const a = await attemptOf(runId, stage, n);
  assert.ok(!a.message || !WITHDRAWN.test(a.message), `${stage}'s attempt ${n}'s message says the item was withdrawn: "${a.message}"`);
});

// ---- re-queue and the new claim ----

When("a person reopens the item on the board", async function () {
  await pollCtx(this).fake!.reopen(mainItem(this).extId);
});

export async function operator(world: object): Promise<string> {
  const c = ctx(world);
  c.operator ??= (await need().pool.query<{ id: string }>(
    `insert into "user" (issuer, subject, role) values ('https://unsigned.test/dev', 'operator-574', 'owner') returning id`)).rows[0].id;
  return c.operator;
}

/** An operator re-queues the item. The scheduler's next tick applies it. */
async function requeue(world: object): Promise<void> {
  await setOverride(need().pool, { scope: "item", targetId: mainItem(world).itemId, kind: "requeue", reason: "scenario: re-queue", createdBy: await operator(world), expiresAt: null });
}

When("the item is re-queued", long, async function () {
  await requeue(this);
});

/** One tick of the real scheduler. `stop` is how its launcher stops a cell, which does nothing unless a scenario sets it. */
export async function tick(world: object, stop: (name: string) => Promise<void> = async () => {}): Promise<void> {
  const p = pollCtx(world);
  const c = ctx(world);
  const { tick: schedulerTick } = await import("../../src/scheduler/scheduler.ts");
  await schedulerTick({
    pool: need().pool, now: new Date(), killFlag: false, repoHost: p.host as never, backlogFor: () => p.fake!.adapter as never,
    launcher: { async start(env: Record<string, string>) { c.started.push(env); return `exec-${c.started.length}`; }, stop },
    secret: "scenario-secret", controlUrl: "http://control.test:7400", sopVersion: "default@1",
  } as never);
}

/** The scheduler ticks until it starts a cell for the item, twice at most: once to apply the re-queue, once to claim. */
async function claim(world: object): Promise<{ runId: string; generation: number }> {
  const c = ctx(world);
  const id = mainItem(world).itemId;
  for (let i = 0; i < 2; i++) {
    await tick(world);
    const env = c.started.find((e) => e.ITEM_ID === id);
    if (env) return { runId: env.RUN_ID, generation: Number(env.GENERATION) };
  }
  const r = await need().pool.query<{ state: string }>("select state from item where id = $1", [id]);
  assert.fail(`no cell was started for the item, which is ${r.rows[0]?.state}`);
}

/** The control plane's cell API on the shared database. */
export async function cellServer(world: object): Promise<Server> {
  const c = ctx(world);
  if (!c.cellServer) {
    const p = pollCtx(world);
    const sop = loadSop(SOP_TEXT);
    c.cellServer = await serveCells(cellApi({
      pool: need().pool, secret: CELL_SECRET, repoHost: p.host as never, backlogFor: () => p.fake!.adapter as never,
      stageAfter: (_version, stageId) => stageAfter(sop, stageId), uploadUrl: async (path) => `http://blob.test/${path}`,
      gateway: { upstream: "http://model.test", ownerToken: () => "unused" }, webToolsOf: () => [],
      now: () => new Date(),
    }));
  }
  return c.cellServer;
}

async function call(world: object, run: { runId: string; generation: number }, method: "GET" | "POST", route: string, body?: Record<string, unknown>): Promise<Call> {
  const port = ((await cellServer(world)).address() as AddressInfo).port;
  const res = await fetch(`http://127.0.0.1:${port}/internal/cells/${run.runId}/${route}`, {
    method,
    headers: { authorization: `Bearer ${runToken(CELL_SECRET, run.runId, run.generation)}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let answer: Record<string, unknown> = {};
  try {
    answer = text ? JSON.parse(text) : {};
  } catch {
    answer = { text };
  }
  return { route, body: body ?? {}, status: res.status, answer };
}

const REPORT = { model: "claude-opus-5-5", effort: "medium", tokensIn: 0, tokensOut: 0, costUsd: 0 };

/**
 * The new claim's cell. It reads its context, and with `prReview` set passes open-pr and runs pr-review's attempts, each
 * failing or the first passing, numbered and counted as the engine counts a stage's (see the header). Each call that
 * the cell API turns down ends the cell there, as an error a Then reads.
 */
async function newClaim(world: object, prReview?: "fail" | "pass" | "start"): Promise<void> {
  const run = await claim(world);
  const c = ctx(world);
  const got = await call(world, run, "GET", "context");
  assert.equal(got.status, 200, `the new cell's context: ${JSON.stringify(got.answer)}`);
  const context = got.answer as Record<string, any>;
  const cell: NonNullable<Ctx["cell"]> = { context, calls: [], error: null };
  c.cell = cell;
  if (!prReview) return;
  const send = async (route: string, body: Record<string, unknown>) => {
    const r = await call(world, run, "POST", route, body);
    cell.calls.push(r);
    if (r.status !== 200) throw new Error(`the cell API answered ${route} ${JSON.stringify(body)} with ${r.status}: ${JSON.stringify(r.answer)}`);
  };
  const attempts = { ...(context.stageAttempts ?? {}) } as Record<string, number>;
  const begin = async (stageId: string) => {
    const attempt = (attempts[stageId] ?? 0) + 1;
    attempts[stageId] = attempt;
    await send("stage", { stageId, attempt, status: "started", ...REPORT });
    return attempt;
  };
  try {
    if (context.nextStage === "open-pr") {
      // The withdrawal closed the run's PR, so open-pr opens a new one from the kept branch.
      const attempt = await begin("open-pr");
      if (context.prNumber === null || context.prNumber === undefined) await send("pr", { prNumber: NEW_PR, prUrl: `https://github.com/${REPO}/pull/${NEW_PR}` });
      await send("stage", { stageId: "open-pr", attempt, status: "passed", ...REPORT });
    }
    if (prReview === "start") {
      await begin("pr-review");
      return;
    }
    const sop = loadSop(SOP_TEXT);
    const stage = sop.stages.find((s) => s.id === "pr-review") as { retries?: unknown } | undefined;
    const retries = c.prReviewRetries ?? Number(stage?.retries ?? 0);
    const carry = context.retry?.stageId === "pr-review" ? Number(context.retry.tried ?? 0) : 0;
    for (let i = carry; i < retries + 1; i++) {
      const attempt = await begin("pr-review");
      if (prReview === "pass") {
        await send("stage", { stageId: "pr-review", attempt, status: "passed", ...REPORT });
        // A pr-review that passes hands the PR to people: the item goes to InReview.
        await send("transition", { event: "pr_opened", tier: "Low" });
        return;
      }
      await send("stage", { stageId: "pr-review", attempt, status: "failed", message: "1 finding", ...REPORT });
    }
    await send("transition", { event: "retries_exhausted", question: { kind: "needs_input", body: "pr-review's retries are used up." } });
  } catch (e) {
    cell.error = e;
  }
}

When("the scheduler ticks and a cell claims the item", long, async function () {
  await newClaim(this);
});

When("the scheduler ticks and a cell claims the item, and starts a pr-review attempt", long, async function () {
  await newClaim(this, "start");
  assert.equal(ctx(this).cell?.error, null, `the new cell failed: ${String(ctx(this).cell?.error)}`);
});

/** Other features' handlers of "pr-review allows N retries": each answers whether the scenario was its own. */
export const prReviewRetriesFor: ((world: object, retries: number) => boolean)[] = [];
const prReviewRetriesElsewhere = (world: object, retries: number) => prReviewRetriesFor.some((h) => h(world, retries));

Given(/^pr-review allows (\d+) retr(?:y|ies)$/, function (n: string) {
  const retries = Number(n);
  assert.ok(Number.isInteger(retries) && retries >= 0, `"${n}" isn't a number of retries`);
  // #1167's scenarios say it of the run PBI 18's harness runs, whose SOP the setting edits.
  if (prReviewRetriesElsewhere(this, retries)) return;
  const sop = loadSop(SOP_TEXT);
  assert.ok(sop.stages.some((s) => s.id === "pr-review"), "the SOP the new claim's cell runs with has no pr-review stage");
  ctx(this).prReviewRetries = retries;
});

export async function reopenRequeueClaim(world: object, mode: "fail" | "pass" | "start"): Promise<void> {
  await pollCtx(world).fake!.reopen(mainItem(world).extId);
  await requeue(world);
  await newClaim(world, mode);
}

When("the item is reopened, re-queued and claimed again at pr-review, and every pr-review attempt fails", long, async function () {
  await reopenRequeueClaim(this, "fail");
});

When("the item is reopened, re-queued and claimed again at pr-review, and its pr-review attempt passes", long, async function () {
  await reopenRequeueClaim(this, "pass");
});

function cellRan(world: object): NonNullable<Ctx["cell"]> {
  const cell = ctx(world).cell;
  assert.ok(cell, "no cell claimed the item");
  return cell;
}

const prReviewReports = (cell: NonNullable<Ctx["cell"]>, status: string) =>
  cell.calls.filter((x) => x.route === "stage" && x.body.stageId === "pr-review" && x.body.status === status);

// ---- the new claim's Thens ----

Then("no attempt of the item that started before the withdrawal is recorded as started", long, async function () {
  const item = mainItem(this);
  const at = await withdrawnAt(this, item.itemId);
  const r = await need().pool.query<{ stage_id: string; attempt: number }>(
    `select s.stage_id, s.attempt from stage_run s join run r on r.id = s.run_id
     where r.item_id = $1 and s.status = 'started' and s.started_at < $2 order by s.started_at`,
    [item.itemId, at],
  );
  assert.deepEqual(r.rows.map((x) => `${x.stage_id} attempt ${x.attempt}`), [], "attempts from before the withdrawal are still started");
});

async function startedPrReviews(world: object): Promise<{ attempt: number; started_at: Date }[]> {
  return (await need().pool.query<{ attempt: number; started_at: Date }>(
    `select s.attempt, s.started_at from stage_run s join run r on r.id = s.run_id
     where r.item_id = $1 and s.stage_id = 'pr-review' and s.status = 'started' order by s.attempt`,
    [mainItem(world).itemId],
  )).rows;
}

Then("exactly one pr-review attempt of the item is recorded as started", long, async function () {
  const rows = await startedPrReviews(this);
  assert.equal(rows.length, 1, `the item has pr-review attempts ${rows.map((x) => x.attempt).join(", ") || "none"} recorded as started`);
});

Then("that started attempt began after the withdrawal", long, async function () {
  const rows = await startedPrReviews(this);
  assert.equal(rows.length, 1, `the item has ${rows.length} pr-review attempts recorded as started`);
  const at = await withdrawnAt(this, mainItem(this).itemId);
  assert.ok(rows[0].started_at.getTime() > at.getTime(),
    `pr-review attempt ${rows[0].attempt} began at ${rows[0].started_at.toISOString()}, not after the withdrawal at ${at.toISOString()}`);
});

Then("the cell makes {int} pr-review attempts after attempt {int} before it reports pr-review's retries used up", function (n: number, after: number) {
  const cell = cellRan(this);
  assert.equal(cell.error, null, `the cell failed: ${String(cell.error)}`);
  assert.deepEqual(prReviewReports(cell, "started").map((x) => x.body.attempt), Array.from({ length: n }, (_, i) => after + 1 + i));
  assert.equal(cell.calls.filter((x) => x.route === "transition").at(-1)?.body.event, "retries_exhausted");
});

Then("the item's run moves on past pr-review", long, async function () {
  const cell = cellRan(this);
  assert.equal(cell.error, null, `the cell failed: ${String(cell.error)}`);
  assert.equal(prReviewReports(cell, "passed").length, 1, "pr-review never passed");
  // Past pr-review, the PR is people's to review: the item is InReview.
  const r = await need().pool.query<{ state: string }>("select state from item where id = $1", [mainItem(this).itemId]);
  assert.equal(r.rows[0].state, "InReview", "the item didn't move on to InReview after pr-review passed");
});

Then("pr-review's attempt {int} is recorded as stopped, with a message saying the item was withdrawn while the attempt ran, and pr-review's attempt {int} as passed", long,
  async function (first: number, second: number) {
    const a = await mine(this, "pr-review", first);
    stopped(a, `pr-review's attempt ${first}`);
    withdrawnMessage(a, `pr-review's attempt ${first}`);
    const b = await mine(this, "pr-review", second);
    assert.equal(b.status, "passed", `pr-review's attempt ${second} is recorded as ${b.status}`);
  });

Then("the item wasn't failed for using up pr-review's retries", long, async function () {
  const cell = cellRan(this);
  assert.deepEqual(cell.calls.filter((x) => x.route === "transition" && x.body.event === "retries_exhausted").map((x) => x.body), []);
  const r = await need().pool.query<{ state: string }>("select state from item where id = $1", [mainItem(this).itemId]);
  assert.notEqual(r.rows[0].state, "Failed");
});
