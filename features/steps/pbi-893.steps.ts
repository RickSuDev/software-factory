// Step definitions for features/pbi-893-report-overdue-ci-wait.feature.
//
// Every scenario runs PBI 89's control plane on PBI 4's test database, with a fake board and a fake repo host, and
// the real scheduler's tick, as PBI 515's and PBI 711's do. Their steps are reused: PBI 515's clock and running
// checks, #725's "that cell resumes item ... at address", PBI 853's `ci_pending_minutes` and items whose address or
// pr-review stage ended its claim on running CI, PBI 711's WIP policy, new items and running items, PBI 735's claim
// order, PBI 515's "finishes and frees its WIP slot", and PBI 17's `item "A" is "Queued"`. PBI 265's "is on Hold",
// PBI 379's "is draining", PBI 140's "is preparing to restart" and #964's "Floor is read" act on this harness through
// `holdItem`, `drainFactory`, `preparingRestart` and `readFloor`.
//
// The scheduler, the API and the cell API that ends a claim all run on the scenario's clock, which stands still until a
// step moves it. Every cell still running is alive: before each tick its lease is renewed at the scenario's clock.
//
// The contract these steps set up, which the code reads:
// - A tick that doesn't claim an item whose CI wait has ended appends one event to the event log for that wait: its
//   `kind` is `ci_wait_overdue`, its `actor` is `system`, its `item_id` is the item, and its payload is
//   `{ sha, endedAt, reasons }`: the commit the stage waited on, when the wait ended as an ISO time, and a list of
//   strings, one for each thing that held the item back.
// - A wait CI ended, ended at the latest `completedAt` of the commit's checks, as the repo host's ciChecksOnSha gives
//   them. Any other ended when the pending-CI limit passed, counted from the `since` of its `ci_pending` transition.
// - A reason reads as the scenario words it, and names another item by its issue number, as "#102". REASONS below holds
//   the words each must have.
// - Floor's page shows such an item's row in "Production Line" as "overdue for its CI re-check", followed by how long
//   for, as "20 min" or "3 h" (web/src/lines.ts's `age`) or in full words, and each reason of the latest tick that
//   didn't claim it. The row doesn't say "waiting on CI".
// - "The worker restarts" loses all the scheduler holds in memory: the later ticks run a fresh copy of its module, with
//   fresh memos. What they know of earlier ticks is in the database.
//
// Each Given and When asserts that what it arranges stands, so a scenario can't pass on a set-up that didn't take. Every
// assertion about what the scheduler, the event log or Floor then does is in a Then.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { GitHubRateLimits } from "../../src/adapters/github/rate-limit.ts";
import type { CiCheck } from "../../src/adapters/types.ts";
import { cellApi, runToken } from "../../src/control/cell-api.ts";
import { tick, type TickDeps } from "../../src/scheduler/scheduler.ts";
import { withTx } from "../../src/store/db.ts";
import { mainIsRed, renewLease } from "../../src/store/items.ts";
import { activeOverrides, setOverride, type OverrideKind } from "../../src/store/overrides.ts";
import { renderPage } from "../support/split-services.ts";
import { serveCells } from "./pbi-140.steps.ts";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { itemOf, newItem, user } from "./pbi-265.steps.ts";
import { openPr, run, SO_FAR, stages } from "./pbi-320.steps.ts";
import { rowFor } from "./pbi-430.steps.ts";
import { ciRunning, ctx as p515, host, repo, utc, waitingOnCi } from "./pbi-515-db.steps.ts";
import { CELL_SECRET, ctx as p89, headers } from "./pbi-89.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const REPO = "octo/repo";
const MIN = 60_000;
const INSTALLATION = "pbi-893";
const LIST = `"(Production Line)"`;
const OVERDUE = /overdue for its CI re-check/i;
const WAITING_ON_CI = /waiting on CI/i;
const re = (s: string) => new RegExp(`^${s}$`);
const pool = () => need().pool;

type OverdueEvent = { actor: string; payload: { sha?: unknown; endedAt?: unknown; reasons?: unknown } };
type Memos = Required<Pick<TickDeps, "ciMemo" | "filesMemo" | "recheckHours">>;

type Ctx = {
  /** The scheduler the worker runs, and what it keeps in memory across its ticks. */
  tick: typeof tick;
  memos: Memos;
  restarts: number;
  limits: GitHubRateLimits;
  /** The cell API on the scenario's clock, once a cell called it. */
  cells?: Server;
  /** True once the person who reads Floor was added. */
  viewer?: boolean;
  /** The `ci_wait_overdue` events the last Then counted, oldest first. */
  events: OverdueEvent[];
};

function ctx(world: object): Ctx {
  const c = (world as { pbi893?: Ctx }).pbi893;
  assert.ok(c, "this isn't a #893 scenario");
  return c;
}

const freshMemos = (): Memos => ({ ciMemo: new Map(), filesMemo: new Map(), recheckHours: new Map() });

function clock(world: object): Date {
  const at = p515(world).clock;
  assert.ok(at, "no step set the clock");
  return at;
}

Before({ tags: "@pbi-893", ...long }, async function () {
  const now = () => p515(this).clock ?? new Date();
  (this as { pbi893?: Ctx }).pbi893 = { tick, memos: freshMemos(), restarts: 0, limits: new GitHubRateLimits({ now, log: () => {} }), events: [] };
  Object.assign(this, {
    // PBI 853's config steps set the file the fake repo host holds.
    pbi853db: true,
    // The API's clock, which Floor is read at.
    apiNow: now,
    holdItem: (name: string) => hold(this, name),
    drainFactory: () => factoryOverride(this, "drain"),
    preparingRestart: () => factoryOverride(this, "restart"),
    readFloor: () => readFloor(this),
  });
  const d = await testDb();
  if (!d) return;
  await d.pool.query(`truncate item, event, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 1, review_capacity = 4, usage_paused_until = null");
  p17(this).now = new Date();
  p17(this).ticked = true;
  p89(this).runTick = () => schedulerTick(this);
});

After({ tags: "@pbi-893", ...long }, async function () {
  // The policy is one row that other features' scenarios share.
  if (await testDb()) await pool().query("update wip_policy set usage_paused_until = null");
  const c = p89(this);
  await c.close?.();
  for (const s of [c.server, ctx(this).cells]) {
    if (!s) continue;
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

// ---- the scheduler ----

/** Renews the lease of each item's cell still running, at the scenario's clock, or of `only`'s alone. Gives how many it renewed. */
async function renewLeases(world: object, only?: string): Promise<number> {
  const rows = (await pool().query<{ id: string; generation: number }>(
    "select id, lease_generation as generation from item where state = 'InProgress' and ($1::uuid is null or id = $1)", [only ?? null])).rows;
  for (const r of rows) assert.equal(await withTx(pool(), (c) => renewLease(c, r.id, r.generation, clock(world))), "ok", `the lease of item ${r.id} wasn't renewed`);
  return rows.length;
}

async function schedulerTick(world: object): Promise<void> {
  const c = p89(world);
  const m = ctx(world);
  const started = p515(world).started;
  await renewLeases(world);
  await m.tick({
    pool: pool(), now: clock(world), killFlag: false, repoHost: host(world), backlogFor: () => c.fake!.adapter,
    secret: CELL_SECRET, controlUrl: "http://control.test", sopVersion: "0.1.0", ...m.memos,
    rateLimits: { limits: m.limits, installation: INSTALLATION },
    launcher: {
      async start(env) {
        started.push(env.ITEM_ID);
        p17(world).started.push(env);
        return `cell-${started.length}`;
      },
      async stop() {},
    },
  });
}

When("the worker restarts", long, async function () {
  const m = ctx(this);
  m.memos = freshMemos();
  // A query makes the module loader load the file again, with none of what its first copy holds.
  const again = `../../src/scheduler/scheduler.ts?pbi-893-restart=${++m.restarts}`;
  const before = m.tick;
  m.tick = ((await import(again)) as { tick: typeof tick }).tick;
  assert.equal(typeof m.tick, "function", "the scheduler loaded again has no tick");
  assert.notEqual(m.tick, before, "the worker still runs the scheduler it ran before, with what that holds in memory");
});

// ---- items ----

/** Fails unless the item is Queued with an open run at `stage`, its latest event the `ci_pending` move for `sha`, and has an open PR or none. */
async function waitsOnCi(world: object, name: string, stage: string, sha: string, since: Date, withPr: boolean): Promise<void> {
  const r = (await pool().query<{ state: string; stage: string; pr: boolean; event: string; sha: string; since: string }>(
    `select i.state, r.next_stage as stage, r.pr_number is not null as pr, e.payload->>'event' as event, e.payload->>'sha' as sha, e.payload->>'since' as since
     from item i join run r on r.item_id = i.id and r.ended_at is null
       join lateral (select payload from event where item_id = i.id and kind = 'transition' order by at desc, id desc limit 1) e on true
     where i.id = $1`, [itemOf(world, name).id])).rows;
  assert.deepEqual(r, [{ state: "Queued", stage, pr: withPr, event: "ci_pending", sha, since: since.toISOString() }], `item "${name}" isn't waiting on CI for ${sha}`);
}

Given(re(`item "([^"]+)"'s (green|open-pr) stage began waiting on CI for the commit "([^"]+)" at "([^"]+)" UTC and ended its claim`), long,
  async function (name: string, stage: string, sha: string, when: string) {
    await waitingOnCi(this, name, sha, stage, utc(when));
    await waitsOnCi(this, name, stage, sha, utc(when), true);
  });

Given(re(`item "([^"]+)" has no PR, and its green stage began waiting on CI for the commit "([^"]+)" at "([^"]+)" UTC and ended its claim`), long,
  async function (name: string, sha: string, when: string) {
    await waitingOnCi(this, name, sha, "green", utc(when), false);
    await waitsOnCi(this, name, "green", sha, utc(when), false);
  });

/** An item InProgress at `stage` in a cell of its own, every stage in `passed` behind it. */
async function inCell(world: object, name: string, stage: string, passed: string[]): Promise<{ id: string; runId: string }> {
  await repo(world);
  const id = await newItem(world, name, "InProgress");
  const runId = await run(id, stage);
  p515(world).runs.set(name, runId);
  await stages(runId, passed, stage);
  await pool().query("update item set lease_generation = 1, lease_owner = 'scheduler', lease_expires = $2 where id = $1",
    [id, new Date(clock(world).getTime() + 5 * MIN)]);
  await pool().query("update run set execution_name = $2 where id = $1", [runId, `cell-${name}`]);
  const now = (await pool().query<{ state: string; live: boolean; stage: string; cell: string }>(
    `select i.state, i.lease_expires > $2 as live, r.next_stage as stage, r.execution_name as cell
     from item i join run r on r.item_id = i.id and r.ended_at is null where i.id = $1`, [id, clock(world)])).rows;
  assert.deepEqual(now, [{ state: "InProgress", live: true, stage, cell: `cell-${name}` }], `item "${name}" isn't running at ${stage} in a cell of its own`);
  return { id, runId };
}

Given(re(`item "([^"]+)" is InProgress at address in a cell whose clock runs 30 minutes ahead of the control plane's`), long, async function (name: string) {
  const { runId } = await inCell(this, name, "address", SO_FAR);
  const pr = await openPr(this, name, runId);
  assert.ok(pr.open, `item "${name}" has no open PR`);
});

Given(re(`item "([^"]+)" is marked Start now and is running in a cell, in the only WIP slot, with no loan`), long, async function (name: string) {
  const { id } = await inCell(this, name, "green", ["understand", "specify", "sign-off", "red"]);
  await setOverride(pool(), { scope: "item", targetId: id, kind: "start_now", reason: "it blocks the next release", createdBy: await operator(), expiresAt: null });
  const r = (await pool().query<{ wip: number; running: number; lent_by: string | null }>(
    `select (select current_wip from wip_policy limit 1) as wip, (select count(*)::int from item where state = 'InProgress') as running, lent_by
     from item where id = $1`, [id])).rows[0];
  assert.deepEqual(r, { wip: 1, running: 1, lent_by: null }, `item "${name}" isn't alone in the only WIP slot with no loan`);
});

Given(re(`item "([^"]+)" depends on item "([^"]+)", which is still open`), long, async function (name: string, on: string) {
  // Eligible, the item it depends on is open, and not claimable itself.
  await newItem(this, on, "Eligible");
  const ext = itemOf(this, on).ext;
  p89(this).fake!.setDependencies(itemOf(this, name).ext, [ext]);
  await pool().query("update item set blocked_by = array[$2] where id = $1", [itemOf(this, name).id, ext]);
  const r = (await pool().query<{ blocked_by: string[]; state: string }>(
    "select i.blocked_by, o.state from item i join item o on o.external_id = any(i.blocked_by) where i.id = $1", [itemOf(this, name).id])).rows;
  assert.deepEqual(r, [{ blocked_by: [ext], state: "Eligible" }], `item "${name}" doesn't wait on item "${on}", still open`);
});

Given(re(`item "([^"]+)"'s PR has merged and the poller hasn't moved the item on yet`), long, async function (name: string) {
  const pr = host(this).prs.find((p) => p.repo === REPO && p.branch === `factory/pbi-${itemOf(this, name).ext}-r1`);
  assert.ok(pr, `item "${name}" has no PR`);
  pr.open = false;
  pr.merged = true;
  pr.mergeSha = "feedface00000000000000000000000000000893";
  const { state } = (await pool().query<{ state: string }>("select state from item where id = $1", [itemOf(this, name).id])).rows[0];
  assert.equal(state, "Queued", `item "${name}" was moved on after its PR merged`);
});

When(re(`item "([^"]+)"'s cell keeps working and renewing its lease`), long, async function (name: string) {
  // It renews again before each tick, as every running cell does here.
  assert.equal(await renewLeases(this, itemOf(this, name).id), 1, `item "${name}" has no running cell to renew its lease`);
});

// ---- a cell ends its claim on running CI ----

/** The cell API on the scenario's clock: PBI 89's own runs on the real one. */
async function cellApiUrl(world: object): Promise<string> {
  const m = ctx(world);
  const c = p89(world);
  m.cells ??= await serveCells(cellApi({
    pool: pool(), secret: CELL_SECRET, repoHost: host(world), backlogFor: () => c.fake!.adapter, stageAfter: () => null,
    uploadUrl: async (path) => `http://blob.test/${path}`, gateway: { upstream: "http://model.test", ownerToken: () => "unused" },
    webToolsOf: () => [], now: () => clock(world),
  }));
  return `http://127.0.0.1:${(m.cells.address() as AddressInfo).port}`;
}

/** The item's cell reports its stage stopped on running CI, as the engine does, which ends its claim through `ci_pending`. */
async function endsOnCi(world: object, name: string, sha: string, since: Date): Promise<void> {
  const it = itemOf(world, name);
  const r = (await pool().query<{ run_id: string; generation: number; stage: string; attempt: number }>(
    `select r.id as run_id, i.lease_generation as generation, r.next_stage as stage,
       (select coalesce(max(s.attempt) filter (where s.status = 'started'), coalesce(max(s.attempt), 0) + 1) from stage_run s
         where s.run_id = r.id and s.stage_id = r.next_stage)::int as attempt
     from item i join run r on r.item_id = i.id and r.ended_at is null where i.id = $1`, [it.id])).rows[0];
  const pr = host(world).prs.find((p) => p.repo === REPO && p.branch === `factory/pbi-${it.ext}-r1`);
  assert.ok(pr, `item "${name}" has no PR`);
  pr.headSha = sha;
  const answer = await fetch(`${await cellApiUrl(world)}/internal/cells/${r.run_id}/stage`, {
    method: "POST",
    headers: { authorization: `Bearer ${runToken(CELL_SECRET, r.run_id, r.generation)}`, "content-type": "application/json" },
    body: JSON.stringify({
      stageId: r.stage, attempt: r.attempt, status: "stopped", model: "claude-opus-5-5", effort: "medium", tokensIn: 0, tokensOut: 0, costUsd: 0,
      message: `CI on ${sha} is still running, so the claim ends until it finishes.`, ciPending: { sha, since: since.toISOString() },
    }),
  });
  assert.equal(answer.status, 200, `the cell API answered ${answer.status}: ${await answer.text()}`);
  const state = (await pool().query<{ state: string }>("select state from item where id = $1", [it.id])).rows[0].state;
  assert.equal(state, "Queued", `item "${name}"'s claim didn't end`);
}

Given(re(`the cell ends item "([^"]+)"'s claim through ci_pending, waiting on CI for the commit "([^"]+)" since "([^"]+)" UTC by its own clock`), long,
  async function (name: string, sha: string, when: string) {
    await endsOnCi(this, name, sha, utc(when));
  });

When(re(`item "([^"]+)"'s claim ends through ci_pending again, waiting on CI for the commit "([^"]+)" since "([^"]+)" UTC`), long,
  async function (name: string, sha: string, when: string) {
    // The stage began waiting then by the one clock there is, so it's that time now.
    const since = utc(when);
    assert.ok(since >= clock(this), `the clock is already past ${when} UTC`);
    p515(this).clock = since;
    await endsOnCi(this, name, sha, since);
  });

// ---- CI ----

Given(re(`the checks "([^"]+)" and "([^"]+)" are still running on "([^"]+)"`), async function (a: string, b: string, sha: string) {
  ciRunning(this, sha, a);
  ciRunning(this, sha, b);
  assert.deepEqual((await host(this).pendingChecksOnSha(REPO, sha)).sort(), [a, b].sort(), `the checks running on ${sha}`);
});

/** The check finishes on the commit at `at`. The commit's status is what its checks then say together. */
async function finishes(world: object, sha: string, check: string, conclusion: "success" | "failure", at: Date): Promise<void> {
  const h = host(world);
  const key = `${REPO}@${sha}`;
  const pending = (h.pendingChecks.get(key) ?? []).filter((x) => x !== check);
  const checks: CiCheck[] = [...(h.ciChecks.get(key) ?? []).filter((x) => x.name !== check),
    { name: check, conclusion, url: "https://github.com/octo/repo/actions/runs/893", completedAt: at.toISOString() }];
  h.pendingChecks.set(key, pending);
  h.ciChecks.set(key, checks);
  h.checks.set(key, checks.some((x) => x.conclusion === "failure") ? "failure" : pending.length ? "pending" : "success");
  const said = (await h.ciChecksOnSha(REPO, sha))?.filter((x) => x.name === check).map((x) => [x.conclusion, x.completedAt]);
  assert.deepEqual(said, [[conclusion, at.toISOString()]], `what the repo host says of the check "${check}" on ${sha}`);
  assert.ok(!(await h.pendingChecksOnSha(REPO, sha)).includes(check), `the check "${check}" still runs on ${sha}`);
}

When(re(`CI on "([^"]+)" finishes at "([^"]+)" UTC with the check "([^"]+)" (passed|failed)`), async function (sha: string, when: string, check: string, result: string) {
  await finishes(this, sha, check, result === "passed" ? "success" : "failure", utc(when));
});

When(re(`the check "([^"]+)" passes on "([^"]+)" at "([^"]+)" UTC`), async function (check: string, sha: string, when: string) {
  await finishes(this, sha, check, "success", utc(when));
});

// ---- what holds items back ----

const operator = () => user("pbi-893-operator", "operator");

/** The kinds of the factory's active overrides. */
const factoryKinds = async (world: object) => (await activeOverrides(pool(), clock(world))).filter((o) => o.scope === "factory").map((o) => o.kind);

/** Sets the factory's override and fails unless it's then active, or, for a resume, unless nothing it lifts still is. */
async function factoryOverride(world: object, kind: OverrideKind): Promise<void> {
  await setOverride(pool(), { scope: "factory", targetId: null, kind, reason: `the scenario's ${kind}`, createdBy: await operator(), expiresAt: null });
  const active = await factoryKinds(world);
  if (kind === "resume") assert.deepEqual(active.filter((k) => ["pause", "drain", "kill", "restart"].includes(k)), [], "the factory wasn't resumed");
  else assert.ok(active.includes(kind), `the factory's ${kind} isn't active`);
}

/** An operator's hold, in effect at once, with no tick of its own: a tick before the scenario's would log the overdue wait. */
async function hold(world: object, name: string): Promise<void> {
  const id = itemOf(world, name).id;
  await setOverride(pool(), { scope: "item", targetId: id, kind: "hold", reason: "on hold for the scenario", createdBy: await operator(), expiresAt: null });
  await pool().query("update item set held = true where id = $1", [id]);
  const { held } = (await pool().query<{ held: boolean }>("select held from item where id = $1", [id])).rows[0];
  const active = (await activeOverrides(pool(), clock(world))).some((o) => o.targetId === id && o.kind === "hold");
  assert.ok(held && active, `item "${name}" isn't on Hold`);
}

Given("the factory is paused", long, async function () {
  await factoryOverride(this, "pause");
});

When("the factory is resumed", long, async function () {
  await factoryOverride(this, "resume");
});

When(re(`item "([^"]+)" is put on Hold and the factory is resumed`), long, async function (name: string) {
  await hold(this, name);
  await factoryOverride(this, "resume");
});

Given("the kill switch is on", long, async function () {
  await factoryOverride(this, "kill");
});

Given(re(`usage is paused until "([^"]+)" UTC`), long, async function (when: string) {
  const r = await pool().query<{ until: Date }>("update wip_policy set usage_paused_until = $1 returning usage_paused_until as until", [utc(when)]);
  assert.deepEqual(r.rows, [{ until: utc(when) }], `usage isn't paused until ${when} UTC`);
});

Given(re(`another item's run waits for its usage reset at "([^"]+)" UTC`), long, async function (when: string) {
  const id = await newItem(this, "another", "Queued");
  const runId = await run(id, "green");
  await stages(runId, ["understand", "specify", "sign-off", "red"]);
  const r = await pool().query<{ at: Date }>("update run set resume_at = $2 where id = $1 and ended_at is null returning resume_at as at", [runId, utc(when)]);
  assert.deepEqual(r.rows, [{ at: utc(when) }], `no open run waits for its usage reset at ${when} UTC`);
});

Given(re(`GitHub's rate limit holds the factory back until "([^"]+)" UTC`), function (when: string) {
  ctx(this).limits.record(INSTALLATION, {
    status: 200,
    headers: {
      "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(utc(when).getTime() / 1000), "x-ratelimit-resource": "core",
    },
  });
  assert.deepEqual(ctx(this).limits.backgroundHold(INSTALLATION)?.until, utc(when), `GitHub's rate limit doesn't hold the factory back until ${when} UTC`);
});

Given("main is red and the break's bug item is already running", long, async function () {
  const { id: bug } = await inCell(this, "the bug item", "green", ["understand", "specify", "sign-off", "red"]);
  await pool().query("update item set bug_label = true where id = $1", [bug]);
  const charged = await newItem(this, "the charged item", "Failed");
  await pool().query(
    `insert into main_break (repo_id, branch, merge_sha, item_id, pr_number, failed_checks, bug_external_id, bug_item_id, at)
     values ((select id from repo where url = $1), 'main', 'bada550', $2, 57, $3, $4, $5, $6)`,
    [`https://github.com/${REPO}`, charged, JSON.stringify([{ name: "test", url: `https://github.com/${REPO}/runs/900`, tests: [] }]),
      itemOf(this, "the bug item").ext, bug, clock(this)]);
  assert.ok(await mainIsRed(pool()), "main isn't red");
});

// ---- reasons ----

/** The issue number a reason or a row names the item by. */
async function numberOf(world: object, name: string): Promise<string> {
  const id = p17(world).items[name];
  assert.ok(id, `no item "${name}" was set up`);
  return (await pool().query<{ n: string }>("select external_id as n from item where id = $1", [id])).rows[0].n;
}

/** The words a reason must have, by how the scenario puts it, with ITEM for the item it names. */
const REASONS: [phrase: RegExp, words: string][] = [
  [/^the factory is paused$/, "factory is paused"],
  [/^the item is on Hold$/, "on Hold"],
  [/^the factory is draining$/, "draining"],
  [/^the factory is preparing to restart$/, "preparing to restart"],
  [/^the kill switch is on$/, "kill switch is on"],
  [/^usage is paused$/, "usage is paused"],
  [/^a run waits for its usage reset$/, "waits for its usage reset"],
  [/^GitHub's rate limit holds the factory back$/, "GitHub's rate limit"],
  [/^main is red$/, "main is red"],
  [/^the item waits on item "([^"]+)"$/, "waits on .*ITEM"],
  [/^the item's PR has merged$/, "PR has merged"],
  [/^item "([^"]+)" is ahead of it in the claim order$/, "ITEM .*ahead of it in the claim order"],
  [/^every WIP slot is taken, naming item "([^"]+)"$/, "every WIP slot is taken.*ITEM"],
  [/^the open factory PRs are at review capacity$/, "open factory PRs are at review capacity"],
  [/^its kept slot is lent to item "([^"]+)"$/, "kept slot is lent to .*ITEM"],
  [/^its kept slot is taken by item "([^"]+)"$/, "kept slot is taken by .*ITEM"],
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const namesItem = (n: string) => `#${escape(n)}(?![\\w-])`;

async function reasonLike(world: object, phrase: string): Promise<RegExp> {
  for (const [said, words] of REASONS) {
    const m = said.exec(phrase);
    if (m) return new RegExp(m[1] === undefined ? words : words.replace("ITEM", namesItem(await numberOf(world, m[1]))), "i");
  }
  throw new Error(`no reason is worded "${phrase}"`);
}

// ---- the event log ----

async function overdueEvents(world: object, kind: string, name: string): Promise<OverdueEvent[]> {
  const id = p17(world).items[name];
  assert.ok(id, `no item "${name}" was set up`);
  const events = (await pool().query<OverdueEvent>("select actor, payload from event where kind = $1 and item_id = $2 order by at, id", [kind, id])).rows;
  ctx(world).events = events;
  return events;
}

Then(re(`the event log holds no "([^"]+)" event for item "([^"]+)"`), long, async function (kind: string, name: string) {
  assert.deepEqual(await overdueEvents(this, kind, name), [], `the event log holds a "${kind}" event for item "${name}"`);
});

Then(re(`the event log holds exactly one "([^"]+)" event for item "([^"]+)", logged by the system`), long, async function (kind: string, name: string) {
  const events = await overdueEvents(this, kind, name);
  assert.equal(events.length, 1, `the event log holds ${events.length} "${kind}" events for item "${name}": ${JSON.stringify(events)}`);
  assert.equal(events[0].actor, "system", "who logged it");
});

Then(re(`the event log holds exactly (\\d+) "([^"]+)" events for item "([^"]+)"`), long, async function (n: string, kind: string, name: string) {
  const events = await overdueEvents(this, kind, name);
  assert.equal(events.length, Number(n), `the event log holds ${events.length} "${kind}" events for item "${name}": ${JSON.stringify(events)}`);
});

function thatEvent(world: object): OverdueEvent["payload"] {
  const events = ctx(world).events;
  assert.equal(events.length, 1, "the last step read no single event");
  return events[0].payload;
}

function reasonsOf(world: object): string[] {
  const { reasons } = thatEvent(world);
  assert.ok(Array.isArray(reasons) && reasons.every((r) => typeof r === "string"), `the event's reasons aren't a list of strings: ${JSON.stringify(reasons)}`);
  return reasons as string[];
}

function endedAt(payload: OverdueEvent["payload"], when: string): void {
  assert.equal(typeof payload.endedAt, "string", `the event doesn't say when the wait ended: ${JSON.stringify(payload)}`);
  assert.equal(new Date(payload.endedAt as string).getTime(), utc(when).getTime(), `the event says the wait ended at ${String(payload.endedAt)}`);
}

Then(re(`that event names the commit "([^"]+)"`), function (sha: string) {
  assert.equal(thatEvent(this).sha, sha);
});

Then(re(`that event says the wait ended at "([^"]+)" UTC`), function (when: string) {
  endedAt(thatEvent(this), when);
});

Then(re(`the (first|second) of them names the commit "([^"]+)" and says the wait ended at "([^"]+)" UTC`), function (which: string, sha: string, when: string) {
  const e = ctx(this).events[which === "first" ? 0 : 1];
  assert.ok(e, `there is no ${which} event`);
  assert.equal(e.payload.sha, sha);
  endedAt(e.payload, when);
});

Then(re(`that event gives as a reason that (.+)`), long, async function (phrase: string) {
  const reasons = reasonsOf(this);
  const like = await reasonLike(this, phrase);
  assert.ok(reasons.some((r) => like.test(r)), `no reason says that ${phrase} (${like}): ${JSON.stringify(reasons)}`);
});

Then(re(`that event gives as its only reason that (.+)`), long, async function (phrase: string) {
  const reasons = reasonsOf(this);
  assert.equal(reasons.length, 1, `the event gives ${reasons.length} reasons: ${JSON.stringify(reasons)}`);
  assert.match(reasons[0], await reasonLike(this, phrase));
});

Then(re(`that event gives exactly (\\d+) reasons`), function (n: string) {
  const reasons = reasonsOf(this);
  assert.equal(reasons.length, Number(n), `the event's reasons are ${JSON.stringify(reasons)}`);
});

Then(re(`none of that event's reasons names item "([^"]+)"`), long, async function (name: string) {
  const names = new RegExp(namesItem(await numberOf(this, name)));
  assert.deepEqual(reasonsOf(this).filter((r) => names.test(r)), [], `a reason names item "${name}"`);
});

// ---- Floor ----

/** Reads Floor from the API at the scenario's clock, and draws the SPA's own page from the answer at that clock. */
async function readFloor(world: object): Promise<void> {
  const c = p89(world);
  // A scenario may read Floor more than once, as the same person.
  const m = ctx(world);
  if (!m.viewer) await user("pbi-893-viewer", "viewer");
  m.viewer = true;
  const r = await fetch(`${c.origin}/v1/floor`, { headers: headers("pbi-893-viewer") });
  const body = await r.text();
  assert.equal(r.status, 200, `GET /v1/floor answered ${r.status}: ${body.slice(0, 300)}`);
  c.status = r.status;
  c.json = JSON.parse(body);
  c.html = await renderPage("floor", c.json, { now: clock(world) });
}

Then(re(`item "([^"]+)"'s row in ${LIST} (shows|doesn't show) it as overdue for its CI re-check`), function (name: string, list: string, shows: string) {
  const { text } = rowFor(this, list, name);
  if (shows === "shows") assert.match(text, OVERDUE, `item "${name}"'s row doesn't show it as overdue for its CI re-check`);
  else assert.doesNotMatch(text, /overdue/i, `item "${name}"'s row shows it as overdue`);
});

Then(re(`item "([^"]+)"'s row in ${LIST} (shows|doesn't show) it as waiting on CI`), function (name: string, list: string, shows: string) {
  const { text } = rowFor(this, list, name);
  if (shows === "shows") assert.match(text, WAITING_ON_CI, `item "${name}"'s row doesn't show it as waiting on CI`);
  else assert.doesNotMatch(text, WAITING_ON_CI, `item "${name}"'s row shows it as waiting on CI`);
});

Then(re(`item "([^"]+)"'s row in ${LIST} says it has been overdue for (\\d+) (minutes|hours)`), function (name: string, list: string, n: string, unit: string) {
  const { text } = rowFor(this, list, name);
  const long = unit === "minutes" ? "min(?:utes?)?" : "h(?:ours?)?";
  assert.match(text, new RegExp(`\\boverdue\\b.*\\b${n} ${long}\\b`, "i"), `item "${name}"'s row doesn't say it has been overdue for ${n} ${unit}`);
});

Then(re(`item "([^"]+)"'s row in ${LIST} (gives|doesn't give) as a reason that (.+)`), long, async function (name: string, list: string, gives: string, phrase: string) {
  const { text } = rowFor(this, list, name);
  const like = await reasonLike(this, phrase);
  if (gives === "gives") assert.match(text, like, `item "${name}"'s row doesn't give as a reason that ${phrase}`);
  else assert.doesNotMatch(text, like, `item "${name}"'s row gives as a reason that ${phrase}`);
});
