// Step definitions for features/pbi-603-record-why-an-item-waits.feature.
//
// Every scenario runs PBI 89's control plane, the split services in this process, on PBI 4's test database, with a fake
// board and a fake repo host. PBI 265's "an operator {string} is signed in", its items and its overrides, and PBI 17's
// `item "A" is "InProgress"`, are reused. Each tick is the scheduler's own, at the time the scenario gives it, with a
// launcher that only records the cells it starts. The steps set up what the scheduler reads, and never a wait: only a
// tick can record one.
//
// The contract these steps set up, which the code reads:
// - An item's record is what `itemWaits` in src/store/waits.ts answers for it, oldest first. The stage an item that has
//   never run waits for is its first, `understand`.
// - The API's GET /v1/items/{id} answers the same waits as `waits`, each `{ before, reason, from, to }`, with `to` null
//   while the reason still holds the item, and each stage's totals as `waitTotals`.
// - Run detail has a section headed "Waits between stages". In it, each stage waited for has an h3 that names the stage,
//   then the wait's total, then a table or list with one row for each reason: its words as the feature writes them, when
//   it started and ended in the viewer's time zone, and how long it lasted. A wait that still goes on has no end, and its
//   total and its last reason's time end in "so far".
// - With no wait recorded, Run detail says "No wait between stages is recorded".
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { fakeLauncher } from "../../src/scheduler/launcher.ts";
import { tick, TICK_MS } from "../../src/scheduler/scheduler.ts";
import { appendEvent } from "../../src/store/events.ts";
import { withTx } from "../../src/store/db.ts";
import { nextUp } from "../../src/store/items.ts";
import { itemWaits, type WaitReason } from "../../src/store/waits.ts";
import { pollOnce } from "../../src/watcher/poller.ts";
import { renderPage } from "../support/split-services.ts";
import { viaBff } from "./pbi-19.steps.ts";
import { text } from "./pbi-175.steps.ts";
import { ctx as p265, itemOf, newItem, openRun, press } from "./pbi-265.steps.ts";
import { CELL_SECRET, ctx as p89 } from "./pbi-89.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

/** The viewer's time zone, 8 hours ahead of UTC all year, and the day every scenario's times are on there. */
const ZONE = "Asia/Taipei";
const DAY = "2026-12-07";
const HOUR_MS = 3_600_000;
/** The item whose cell holds the only WIP slot, and the unfinished one item "A" depends on. */
const HOLDER = "the slot's holder";
const BLOCKER = "the blocker";

const pool = () => need().pool;
const re = (s: string) => new RegExp(`^${s}$`);
const TIME = "([0-9]{2}:[0-9]{2})";
/** `t`, such as "10:00", on the scenarios' day in the viewer's time zone. */
const at = (t: string) => new Date(`${DAY}T${t}:00+08:00`);

const REASONS: Record<string, WaitReason> = {
  "the WIP limit": "wip_limit", "a usage pause": "usage_pause", "a drain": "drain", "a restart": "restart",
  "a hold": "hold", "a blocker": "blocker", "items ahead in the claim order": "claim_order",
};

function reasonOf(words: string): WaitReason {
  const r = REASONS[words];
  assert.ok(r, `no reason "${words}"`);
  return r;
}

type Ctx = {
  /** The API's clock, and the page's. */
  now: Date;
  launcher: ReturnType<typeof fakeLauncher>;
  /** The Run detail the operator last viewed. */
  page?: string;
};

const ctxs = new WeakMap<object, Ctx>();
function ctx(world: object): Ctx {
  let c = ctxs.get(world);
  if (!c) ctxs.set(world, c = { now: at("10:00"), launcher: fakeLauncher() });
  return c;
}

Before({ tags: "@pbi-603", ...long }, async function () {
  const d = await testDb();
  assert.ok(d, "src/store/test-db.ts doesn't exist");
  await d.pool.query(`truncate item, event, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 1, review_capacity = 3, usage_paused_until = null");
  (this as { apiNow?: () => Date }).apiNow = () => ctx(this).now;
});

After({ tags: "@pbi-603", ...long }, async function () {
  // PBI 89 closes its control plane only in its own scenarios.
  const c = p89(this);
  await c.close?.();
  if (c.server) {
    c.server.closeAllConnections();
    await new Promise<void>((resolve) => c.server!.close(() => resolve()));
  }
});

// ---- the scheduler ----

/** Ticks once at `now`, and answers the cells the tick says it started. */
async function tickAt(world: object, now: Date): Promise<string[]> {
  const c = ctx(world);
  c.now = now;
  const cp = p89(world);
  const { started } = await tick({
    pool: pool(), launcher: c.launcher, now, killFlag: false, repoHost: cp.host!, backlogFor: () => cp.fake!.adapter,
    secret: CELL_SECRET, controlUrl: "http://control.test", sopVersion: "default@1",
  });
  return started;
}

When(re(`the scheduler's clock reads ${TIME} and it ticks`), long, async function (t: string) {
  const { launcher } = ctx(this);
  const before = launcher.started.length;
  const started = await tickAt(this, at(t));
  assert.equal(launcher.started.length - before, started.length, `the tick at ${t} didn't start the cells it says it did`);
});

// A restarted scheduler keeps nothing the old one held, so it has a launcher of its own and only the database to read.
When(re(`a newly started scheduler's clock reads ${TIME} and it ticks`), long, async function (t: string) {
  const launcher = ctx(this).launcher = fakeLauncher();
  const started = await tickAt(this, at(t));
  assert.equal(launcher.started.length, started.length, `the new scheduler's tick at ${t} didn't start the cells it says it did`);
});

When(re(`the scheduler ticks ([0-9]+) times, 15 seconds apart, the first at ${TIME}`), long, async function (n: string, t: string) {
  assert.equal(TICK_MS, 15_000, "the scheduler doesn't tick every 15 seconds");
  for (let i = 0; i < Number(n); i++) await tickAt(this, new Date(at(t).getTime() + i * TICK_MS));
});

// ---- the WIP slot ----

async function running(): Promise<number> {
  return (await pool().query<{ n: number }>("select count(*)::int as n from item where state = 'InProgress'")).rows[0].n;
}

async function holdSlot(world: object): Promise<void> {
  const id = await newItem(world, HOLDER, "InProgress");
  await openRun(id, "green");
  // Its cell keeps its lease past every time a scenario names.
  await pool().query("update item set lease_generation = 1, lease_owner = 'scheduler', lease_expires = $2 where id = $1", [id, at("23:59")]);
  assert.equal(await running(), 1, "the other item's cell isn't the only one running");
}

async function freeSlot(world: object): Promise<void> {
  await pool().query("update item set state = 'Done', lease_owner = null, lease_expires = null where id = $1", [itemOf(world, HOLDER).id]);
  await pool().query("update run set ended_at = $2, outcome = 'done' where item_id = $1", [itemOf(world, HOLDER).id, ctx(world).now]);
  assert.equal(await running(), 0, "the WIP slot isn't free");
}

Given("another item's cell holds the only WIP slot", long, async function () {
  await holdSlot(this);
});

Given("the only WIP slot is free", long, async function () {
  assert.equal(await running(), 0, "a cell holds the WIP slot");
});

When("the other item's cell gives up its WIP slot", long, async function () {
  await freeSlot(this);
});

// ---- items ----

async function moved(id: string, from: string, to: string, when: Date): Promise<void> {
  await withTx(pool(), (c) => appendEvent(c, { actor: "system", actorId: "scenario", itemId: id, kind: "transition", payload: { from, to }, at: when }));
}

async function runIdOf(id: string): Promise<string> {
  return (await pool().query<{ id: string }>("select id from run where item_id = $1 and ended_at is null", [id])).rows[0].id;
}

/** The stage that comes before each one the scenarios wait for, which passed as the item became ready. */
const BEFORE: Record<string, string> = { green: "red", "self-review": "green", "open-pr": "self-review" };

async function passedBefore(id: string, stage: string, when: Date): Promise<void> {
  assert.ok(BEFORE[stage], `no stage before "${stage}"`);
  await pool().query(
    "insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at) values ($1, $2, 1, 'passed', $3, $4)",
    [await runIdOf(id), BEFORE[stage], new Date(when.getTime() - HOUR_MS / 2), when],
  );
}

/** Item `name`, Queued since `when` with its run to resume at `stage`. */
async function ready(world: object, name: string, stage: string, when: Date): Promise<string> {
  const id = await newItem(world, name, "Queued");
  await openRun(id, stage);
  await passedBefore(id, stage, when);
  await moved(id, "InProgress", "Queued", when);
  return id;
}

Given(re(`item "([^"]+)" is ready for "([^"]+)" from ${TIME}`), long, async function (name: string, stage: string, t: string) {
  await ready(this, name, stage, at(t));
});

Given(re(`item "([^"]+)" is Queued from ${TIME} and has run no stage`), long, async function (name: string, t: string) {
  const id = await newItem(this, name, "Queued");
  await moved(id, "Eligible", "Queued", at(t));
  assert.equal((await pool().query("select 1 from run where item_id = $1", [id])).rowCount, 0, `item "${name}" has a run`);
});

/** Item `name` waiting on a question asked an hour before `when`, and answered at `when` if `answered`. */
async function asked(world: object, name: string, kind: "sign_off" | "needs_input", stage: string, when: Date, answered: boolean): Promise<void> {
  const state = kind === "sign_off" ? "SignOff" : "NeedsInput";
  const id = await newItem(world, name, state);
  await openRun(id, stage);
  const askedAt = new Date(when.getTime() - HOUR_MS);
  await moved(id, "InProgress", state, askedAt);
  await pool().query(
    `insert into question (item_id, kind, body, asked_at, answer, answered_by, answered_at, decision)
     values ($1, $2, 'which way?', $3, $4, $5, $6, $7)`,
    [id, kind, askedAt, ...(answered
      ? [kind === "sign_off" ? "approved" : "this way", p265(world).operator, when, kind === "sign_off" ? "approve" : "answer"]
      : [null, null, null, null])],
  );
}

Given(
  re(`item "([^"]+)" is ready for "([^"]+)" from ${TIME} because its (scenarios were approved|question was answered)`), long,
  async function (name: string, stage: string, t: string, why: string) {
    await asked(this, name, why === "scenarios were approved" ? "sign_off" : "needs_input", stage, at(t), true);
  },
);

Given(re(`item "([^"]+)" still waits for a person to answer its question`), long, async function (name: string) {
  await asked(this, name, "needs_input", "green", at("10:00"), false);
});

Given(
  re(`item "([^"]+)" is ready for "([^"]+)" from ${TIME} and comes before item "([^"]+)" in the claim order`), long,
  async function (name: string, stage: string, t: string, behind: string) {
    const id = await ready(this, name, stage, at(t));
    // Of two items alike in all else, the one with the older issue is claimed first (PBI 514).
    const issued = "update item set issue_created_at = $2 where id = $1";
    await pool().query(issued, [id, new Date(at(t).getTime() - 48 * HOUR_MS)]);
    await pool().query(issued, [itemOf(this, behind).id, new Date(at(t).getTime() - 24 * HOUR_MS)]);
    assert.deepEqual((await nextUp(pool(), 2)).map((i) => i.id), [id, itemOf(this, behind).id], `item "${name}" doesn't come before item "${behind}"`);
  },
);

// ---- what holds an item back ----

Given(re(`the factory has paused on its usage reserve until ${TIME}`), long, async function (t: string) {
  const { rows } = await pool().query<{ until: Date }>("update wip_policy set usage_paused_until = $1 returning usage_paused_until as until", [at(t)]);
  assert.deepEqual(rows, [{ until: at(t) }], `the factory isn't paused on its usage reserve until ${t}`);
});

Given(re(`another item's run waits for the usage limit to be reset until ${TIME}`), long, async function (t: string) {
  const name = "the usage-limited one";
  const id = await ready(this, name, "green", at("09:30"));
  await pool().query("update run set resume_at = $2 where item_id = $1", [id, at(t)]);
});

Given(re(`an operator has started a (drain|restart) that is still under way`), long, async function (kind: string) {
  const c = p89(this);
  const b = c.dash?.browsers.get(c.login!);
  assert.ok(c.dash && b, "the operator isn't signed in through the BFF");
  const r = await viaBff(c.dash, b, "POST", "/bff/v1/overrides", { kind, reason: `a ${kind} for the scenario` });
  assert.equal(r.status, 201, `the ${kind} was turned down with ${r.status}: ${r.body}`);
});

/** Sends the item's override as the operator. The next tick applies it. */
async function operate(world: object, kind: "hold" | "unhold", name: string): Promise<void> {
  await press(world, kind, name, `${kind} for the scenario`);
  assert.equal(p89(world).status, 201, `the ${kind} was turned down with ${p89(world).status}`);
}

Given(re(`item "([^"]+)" is (?:put )?on hold`), long, async function (name: string) {
  await operate(this, "hold", name);
});

When(re(`item "([^"]+)"'s hold is lifted`), long, async function (name: string) {
  await operate(this, "unhold", name);
});

Given(re(`item "([^"]+)" depends on an item that is unfinished`), long, async function (name: string) {
  await newItem(this, BLOCKER, "Eligible");
  const on = itemOf(this, BLOCKER).ext;
  p89(this).fake!.setDependencies(itemOf(this, name).ext, [on]);
  await pool().query("update item set blocked_by = array[$2] where id = $1", [itemOf(this, name).id, on]);
});

When(re(`item "([^"]+)"'s issue is closed on the board and the factory withdraws the item at ${TIME}`), long, async function (name: string, t: string) {
  const c = p89(this);
  ctx(this).now = at(t);
  await c.fake!.closeAs(itemOf(this, name).ext, "not_planned");
  await pollOnce({
    pool: pool(), adapter: c.fake!.adapter, repoHost: c.host!, sourceId: c.sourceId!,
    judge: async () => {
      throw new Error("the judge isn't asked in this feature");
    },
    clock: { now: () => at(t), setTimeout: (fn, ms) => setTimeout(() => void fn(), ms), clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout) },
  });
  assert.equal(await stateOf(this, name), "Abandoned", `the factory didn't withdraw item "${name}"`);
});

async function stateOf(world: object, name: string): Promise<string> {
  return (await pool().query<{ state: string }>("select state from item where id = $1", [itemOf(world, name).id])).rows[0].state;
}

// The wait is the scheduler's own record: a tick at its start finds the item held back, and one at its end claims it.
Given(
  re(`item "([^"]+)" waited on "(the WIP limit|a usage pause)" before "([^"]+)" from ${TIME} to ${TIME}, and was then claimed`), long,
  async function (name: string, reason: string, stage: string, from: string, to: string) {
    if (p265(this).items.has(name)) {
      // An earlier wait ended with its claim, so the stage that claim ran has passed, and the item is Queued again.
      const id = itemOf(this, name).id;
      await pool().query("update item set state = 'Queued', lease_owner = null, lease_expires = null where id = $1", [id]);
      await pool().query("update run set next_stage = $2, execution_name = null where item_id = $1", [id, stage]);
      await passedBefore(id, stage, at(from));
      await moved(id, "InProgress", "Queued", at(from));
    } else {
      await ready(this, name, stage, at(from));
    }
    const onWip = reason === "the WIP limit";
    if (onWip) await holdSlot(this);
    else await pool().query("update wip_policy set usage_paused_until = $1", [at(to)]);
    await tickAt(this, at(from));
    assert.notEqual(await stateOf(this, name), "InProgress", `item "${name}" was claimed at ${from}`);
    if (onWip) await freeSlot(this);
    await tickAt(this, at(to));
    assert.equal(await stateOf(this, name), "InProgress", `item "${name}" wasn't claimed at ${to}`);
  },
);

// ---- the item's record ----

async function waitsOn(world: object, name: string, reason: string, before: string, t: string): Promise<void> {
  assert.deepEqual(
    await itemWaits(pool(), itemOf(world, name).id), [{ before, reason: reasonOf(reason), from: at(t), to: null }],
    `item "${name}"'s record doesn't say it waits on ${reason} before ${before} since ${t}`,
  );
}

Then(re(`item "([^"]+)"'s record says it waits on "([^"]+)" before "([^"]+)" since ${TIME}`), long, async function (name: string, reason: string, before: string, t: string) {
  await waitsOn(this, name, reason, before, t);
});

Then(re(`item "([^"]+)"'s record says it waits on "([^"]+)" before its first stage since ${TIME}`), long, async function (name: string, reason: string, t: string) {
  await waitsOn(this, name, reason, "understand", t);
});

Then(re(`item "([^"]+)"'s record holds no wait`), long, async function (name: string) {
  assert.deepEqual(await itemWaits(pool(), itemOf(this, name).id), [], `item "${name}"'s record holds a wait`);
});

// ---- Run detail ----

/** What the API answers the signed-in operator for the item's Run detail. */
async function readDetail(world: object, name: string): Promise<Record<string, unknown>> {
  const c = p89(world);
  const b = c.dash?.browsers.get(c.login!);
  assert.ok(c.dash && b, "the operator isn't signed in through the BFF");
  const r = await viaBff(c.dash, b, "GET", `/bff/v1/items/${itemOf(world, name).id}`);
  assert.equal(r.status, 200, `Run detail answered ${r.status}: ${r.body.slice(0, 300)}`);
  return JSON.parse(r.body) as Record<string, unknown>;
}

Then(re(`reading item "([^"]+)"'s Run detail gives exactly these waits:`), long, async function (name: string, table: { hashes(): Record<string, string>[] }) {
  const { waits } = await readDetail(this, name);
  assert.ok(Array.isArray(waits), `item "${name}"'s Run detail gives no waits`);
  const want = table.hashes().map((w) => ({
    before: w.before, reason: reasonOf(w.reason), from: at(w.from).toISOString(), to: w.to === "still held" ? null : at(w.to).toISOString(),
  }));
  assert.deepEqual(waits, want);
});

When(re(`the operator views item "([^"]+)"'s Run detail at ${TIME}`), long, async function (name: string, t: string) {
  const c = ctx(this);
  c.now = at(t);
  c.page = await renderPage("item", await readDetail(this, name), { zone: ZONE, now: c.now });
});

function viewed(world: object): string {
  const p = ctx(world).page;
  assert.ok(p, "no Run detail was viewed");
  return p;
}

/** The part of the page on the waits before `stage`: what it says outside its table or list, and that one's rows. */
function waitsBefore(world: object, stage: string): { said: string; rows: string[] } {
  const section = viewed(world).split(/(?=<h2\b)/).find((s) => /^<h2\b[^>]*>\s*Waits between stages\s*<\/h2>/i.test(s));
  assert.ok(section, `Run detail has no section "Waits between stages"`);
  const named = (s: string) => text(/^<h3\b[^>]*>([\s\S]*?)<\/h3>/.exec(s)?.[1] ?? "").split(/[^a-z-]+/i).includes(stage);
  const parts = section.split(/(?=<h3\b)/).filter(named);
  assert.equal(parts.length, 1, `"Waits between stages" has ${parts.length} parts for "${stage}": ${text(section)}`);
  const LISTED = /<(table|ul|ol)\b[\s\S]*?<\/\1>/g;
  return {
    said: text(parts[0].replace(LISTED, " ")),
    rows: [...parts[0].matchAll(LISTED)].flatMap((l) => [...l[0].matchAll(/<(tr|li)\b[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => text(m[2]))),
  };
}

/** Every duration in `s`, such as "4h 22m" or "1h 5m so far". */
const durations = (s: string) => [...s.matchAll(/\b(?:\d+d )?\d+h \d+m\b(?: so far\b)?/g)].map((m) => m[0]);

Then(re(`its waits before "([^"]+)" total "([^"]+)"`), function (stage: string, total: string) {
  const { said } = waitsBefore(this, stage);
  assert.deepEqual(durations(said), [total], `Run detail says of the waits before "${stage}": ${said}`);
});

function lists(world: object, stage: string, reason: string, times: string[], lasting: string): void {
  const { rows } = waitsBefore(world, stage);
  const mine = rows.filter((r) => r.toLowerCase().includes(reason.toLowerCase()));
  assert.equal(mine.length, 1, `Run detail lists ${reason} ${mine.length} times before "${stage}": ${rows.join(" | ")}`);
  assert.deepEqual(mine[0].match(/\b\d{2}:\d{2}\b/g) ?? [], times, `the times of ${reason} before "${stage}": ${mine[0]}`);
  assert.deepEqual(durations(mine[0]), [lasting], `how long ${reason} lasted before "${stage}": ${mine[0]}`);
}

Then(re(`its waits before "([^"]+)" list "([^"]+)" from ${TIME} to ${TIME}, lasting "([^"]+)"`), function (stage: string, reason: string, from: string, to: string, lasting: string) {
  lists(this, stage, reason, [from, to], lasting);
});

Then(re(`its waits before "([^"]+)" list "([^"]+)" from ${TIME} with no end, lasting "([^"]+)"`), function (stage: string, reason: string, from: string, lasting: string) {
  lists(this, stage, reason, [from], lasting);
});

Then(re(`item "([^"]+)"'s Run detail says no wait between stages is recorded`), function (name: string) {
  const page = viewed(this);
  assert.ok(page.includes(`Item ${name}`), `the page viewed isn't item "${name}"'s Run detail`);
  assert.match(text(page), /\bno wait between stages is recorded\b/i, `item "${name}"'s Run detail doesn't say that no wait between stages is recorded`);
});
