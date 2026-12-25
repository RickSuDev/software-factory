// Step definitions for features/pbi-812-three-workers-leave-exactly-one-working.feature.
//
// The three workers are PBI 157's, started in this process by its step "three workers start at the same time", each on
// a pool of its own through a proxy of PBI 157's, on a fake clock of its own (PBI 396). PBI 157's hooks don't run for
// @pbi-812, so this file's hooks end the workers, as PBI 157's After does.
//
// "The check" is exactlyOneCell, in src/bdd/one-cell-check.ts. It is handed each worker's name, the cells it launched,
// whether it has ticked (its scheduler tick has run at least once) and whether its session holds the worker lock in
// Postgres, read from pg_locks. It first waits in real time for the lock holder's first tick to end, for a tick the
// fake clock doesn't hold. Its limit is LIMIT_MS of the workers' time: it lets them run on by moving every fake
// clock of the scenario on together. A real guard of GUARD_MS ends a check that hangs before the step's own timeout, so
// "it fails with its own message, not with the step's timeout" can tell the two apart.
//
// "The winner" is the worker whose lock connection Postgres answers "true" to pg_try_advisory_lock, seen at its proxy.
//
// The faults:
// - "Postgres answers the winner's queries late": from that "true" on, the winner's proxy holds every answer Postgres
//   sends it LATE_MS (1 second) before passing it on, the "true" itself included. The others' answers come on time.
//   Every worker then ticks every SLOW_TICK_MS, so the scenario's run of longer than one scheduler tick holds a few of
//   the winner's ticks, each made of late answers, and not a run every 300 ms. It polls and works through the outbox
//   every SLOW_POLL_MS, so each of those runs once, at start, and their late answers don't add minutes to the run.
// - "Every worker's scheduler is kept from claiming item A": item A is held once it's queued, as PBI 581 holds its item.
// - "The winner's first scheduler tick is held back": just after the winner's "true" has passed, its proxy stalls, so
//   its first tick never gets an answer and never ends. Every worker's clock waits for no work started outside a timer
//   here, so the stalled tick holds no move of the clocks, and the winner's lock check runs only once an hour, so no
//   timer of its clock waits on the stalled database either.
// - "The worker lock is held in Postgres by another session before the workers start": a session of the test's own
//   takes the worker lock first and keeps it until the scenario ends.
// - "Two of the three workers each launch a cell for item A": as the winner's launcher starts the cell for A, another
//   worker, the earliest started of the other two, launches one for A too, at once or, with "the second one a scheduler
//   tick after the first", once the clocks have moved one of the winner's tick intervals on.
//
// The check's message is expected to say, on lines this file reads with these words:
// - when no worker started a cell: "the <name> worker held the worker lock" for the worker that held it, and no such
//   line for another; "the <name> worker had ticked" or "the <name> worker had not ticked" for it; and "none of the
//   three workers held the worker lock" when none did;
// - when more than one did: "the <name> worker launched a cell for item A" for each that did, and for no other;
// - when its limit passed: that "no cell for item A had started" when it passed, and how long it waited, in seconds or
//   milliseconds.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import pg from "pg";
import { exactlyOneCell } from "../../src/bdd/one-cell-check.ts";
import { WORKER_LOCK_KEY } from "../../src/worker/main.ts";
import type { FakeClock } from "../../src/clock.ts";
import { long, need } from "./pbi-8.steps.ts";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { learnItems, rehome } from "./pbi-156.steps.ts";
import { ctx as p157, dbUrl, endWorkers, lockSessions, ONE_CELL_LIMIT_MS, oneCellCheck, type Tap, type Worker } from "./pbi-157.steps.ts";
import { ctx as p581 } from "./pbi-581.steps.ts";
import { clockTimeout, pass } from "../support/worker-clocks.ts";

/** How late Postgres answers the winner. */
const LATE_MS = 1_000;
/** Every worker's tick interval under the late-answer fault. */
const SLOW_TICK_MS = 3_000;
/**
 * Every worker's poll and outbox interval under the late-answer fault: longer than the scenario's whole run of the
 * workers' time, so each runs once, at start, and not every few seconds on late answers.
 */
const SLOW_POLL_MS = 600_000;
/** The longest of PBI 157's tick intervals, which "longer than one scheduler tick" outlasts by a second. */
const SLOWEST_TICK_MS = 3_000;
/** How long the check waits for a cell, in the workers' time. */
const LIMIT_MS = ONE_CELL_LIMIT_MS;
/** The real time the check may take before the step gives up on it, well short of the step's own timeout. */
const GUARD_MS = 200_000;
const ITEM = "A";

type Check = { error?: Error; timedOut?: boolean };
type Ctx = {
  late?: boolean;
  holdBack?: boolean;
  /** Two workers launch a cell for item A, the second `laterMs` after the first when set. */
  twoLaunch?: { laterMs?: number; done?: boolean };
  /** The test's own session holding the worker lock. */
  foreign?: pg.Client;
  /** The winner's name, once Postgres has answered it "true". */
  winner?: string;
  check?: Check;
};

function ctx(world: object): Ctx {
  const w = world as { pbi812?: Ctx };
  w.pbi812 ??= {};
  return w.pbi812;
}

// ---- Seeing the winner, and the faults on its proxy ----

const TRY_LOCK = "pg_try_advisory_lock";
/** A DataRow of one column, one byte long, holding "t": Postgres's answer "true" to pg_try_advisory_lock. */
const TRUE_ROW = Buffer.from([0x44, 0, 0, 0, 0x0b, 0, 1, 0, 0, 0, 1, 0x74]);
const FALSE_ROW = Buffer.from([0x44, 0, 0, 0, 0x0b, 0, 1, 0, 0, 0, 1, 0x66]);

/** A tap on one worker's proxy that sees Postgres answer its lock connection "true", and sets the scenario's faults on it. */
function winnerTap(world: object, name: string): Tap {
  return () => {
    let asking = false;
    let carry = "";
    let answer = Buffer.alloc(0);
    return {
      client(b: Buffer) {
        const text = carry + b.toString("latin1");
        if (text.includes(TRY_LOCK)) {
          asking = true;
          answer = Buffer.alloc(0);
        }
        carry = text.slice(-(TRY_LOCK.length - 1));
      },
      server(b: Buffer) {
        if (!asking) return;
        answer = Buffer.concat([answer, b]);
        if (answer.includes(FALSE_ROW)) asking = false;
        if (!answer.includes(TRUE_ROW)) return;
        asking = false;
        won(world, name);
      },
      close() {},
    };
  };
}

function won(world: object, name: string): void {
  const c = ctx(world);
  if (c.winner) return;
  c.winner = name;
  const w = p157(world).workers.find((x) => x.name === name);
  assert.ok(w, `the ${name} worker took the worker lock before it was recorded`);
  // Called before the proxy forwards these bytes, so the "true" itself comes late.
  if (c.late) w.proxy.lag(LATE_MS);
  // Once the "true" has passed, nothing more gets through: the first tick waits on its first query.
  if (c.holdBack) setImmediate(() => w.proxy.stall());
}

/** The deps each worker gets beside PBI 157's, for the scenario's faults. */
function deps(world: object, name: string): Record<string, unknown> {
  const c = ctx(world);
  const w = p157(world).workers.find((x) => x.name === name);
  const out: Record<string, unknown> = {};
  if (c.late) Object.assign(out, { tickMs: SLOW_TICK_MS, pollMs: SLOW_POLL_MS, outboxMs: SLOW_POLL_MS });
  if (c.holdBack && w?.clock) {
    const clock: FakeClock = w.clock;
    Object.assign(out, { clock: { ...clock, hold() {} }, lockCheckMs: 3_600_000 });
  }
  if (c.twoLaunch && w) Object.assign(out, { launcher: launcher(world, w) });
  return out;
}

/** PBI 157's recording launcher, with another worker launching a cell for item A beside the first. */
function launcher(world: object, w: Worker) {
  const s = p17(world);
  const record = (by: Worker, env: Record<string, string>) => {
    s.started.push(env);
    by.launched.push(env.ITEM_ID);
    return `${by.name}-cell-${by.launched.length}`;
  };
  return {
    async start(env: Record<string, string>) {
      const name = record(w, env);
      const two = ctx(world).twoLaunch!;
      if (env.ITEM_ID === s.items[ITEM] && !two.done) {
        two.done = true;
        const other = p157(world).workers.find((x) => x !== w)!;
        const again = () => void record(other, { ...env });
        if (two.laterMs === undefined) again();
        else clockTimeout(world, again, two.laterMs);
      }
      return name;
    },
    async stop(cell: string) {
      s.stopped.push(cell);
    },
  };
}

// ---- Hooks ----

Before({ tags: "@pbi-812", ...long }, function () {
  const c157 = p157(this);
  c157.deps = (name) => deps(this, name);
  c157.tap = (name) => winnerTap(this, name);
});

After({ tags: "@pbi-812", ...long }, async function () {
  const c = ctx(this);
  // Nothing held back keeps a worker from stopping.
  for (const w of p157(this).workers) {
    w.proxy.lag(0);
    w.proxy.answer();
  }
  await endWorkers(this);
  await c.foreign?.end().catch(() => {});
});

// ---- Given ----

Given("Postgres answers the winner's queries late", function () {
  ctx(this).late = true;
});

Given("every worker's scheduler is kept from claiming item {string}", long, async function (name: string) {
  const id = p17(this).items[name];
  assert.ok(id, `item ${name} was never queued`);
  await need().pool.query("update item set held = true where id = $1", [id]);
});

Given("the winner's first scheduler tick is held back", function () {
  ctx(this).holdBack = true;
});

Given("the worker lock is held in Postgres by another session before the workers start", long, async function () {
  const client = new pg.Client({ connectionString: await dbUrl() });
  await client.connect();
  ctx(this).foreign = client;
  await client.query("select pg_advisory_lock($1)", [WORKER_LOCK_KEY]);
});

Given("two of the three workers each launch a cell for item {string}", function (name: string) {
  assert.equal(name, ITEM);
  ctx(this).twoLaunch = {};
});

Given("two of the three workers each launch a cell for item {string}, the second one a scheduler tick after the first", function (name: string) {
  assert.equal(name, ITEM);
  ctx(this).twoLaunch = { laterMs: SLOWEST_TICK_MS };
});

// ---- When ----

/** Moves every worker's clock `ms` on, as PBI 157's runFor does. */
async function runFor(world: object, ms: number): Promise<void> {
  await rehome(world);
  await pass(world, ms);
  await rehome(world);
  await learnItems(world);
}

/** Makes the check, once, and keeps how it ended. A check that outlasts GUARD_MS is noted as the step's timeout. */
async function makeCheck(world: object): Promise<Check> {
  const c = ctx(world);
  if (c.check) return c.check;
  let guard: NodeJS.Timeout | undefined;
  const timeout = new Promise<Check>((resolve) => {
    guard = setTimeout(() => resolve({ timedOut: true, error: new Error(`the step's timeout: the check was still waiting after ${GUARD_MS} ms`) }), GUARD_MS);
  });
  const made = oneCellCheck(world, ITEM, LIMIT_MS).then(exactlyOneCell)
    .then((): Check => ({}), (e: unknown): Check => ({ error: e instanceof Error ? e : new Error(String(e)) }));
  c.check = await Promise.race([made, timeout]);
  clearTimeout(guard);
  // PBI 581's "that check fails" reads the check from its own context.
  p581(world).check = { error: c.check.error, ticks: [], launched: [] };
  return c.check;
}

When("the check that exactly one cell started for item {string} is made", long, async function (name: string) {
  assert.equal(name, ITEM);
  await makeCheck(this);
});

When("all three run for another scheduler tick", long, async function () {
  await runFor(this, SLOWEST_TICK_MS + 1_000);
});

// ---- Then ----

const cellsFor = (world: object, name: string) => p17(world).started.filter((env) => env.ITEM_ID === p17(world).items[name]);
const launchers = (world: object, name: string) => p157(world).workers.filter((w) => w.launched.includes(p17(world).items[name]));

Then("the check finds exactly one cell for item {string}", long, async function (name: string) {
  assert.equal(name, ITEM);
  const k = await makeCheck(this);
  assert.ok(!k.error, `the check failed: ${k.error?.message}`);
});

Then("the worker that launched it is the one holding the worker lock", long, async function () {
  const by = launchers(this, ITEM);
  assert.equal(by.length, 1, `workers that launched a cell for item ${ITEM}: ${JSON.stringify(by.map((w) => w.name))}`);
  assert.ok((await lockSessions(by[0].app)).length, `the ${by[0].name} worker launched item ${ITEM}'s cell without holding the worker lock`);
});

Then("the other two workers launched no cell", function () {
  const by = launchers(this, ITEM);
  assert.equal(by.length, 1, `workers that launched a cell for item ${ITEM}: ${JSON.stringify(by.map((w) => w.name))}`);
  const others = p157(this).workers.filter((w) => w !== by[0]);
  assert.equal(others.length, 2, "there aren't three workers");
  for (const w of others) assert.deepEqual(w.launched, [], `the ${w.name} worker launched a cell`);
});

Then("still exactly one cell has started for item {string}", function (name: string) {
  assert.equal(cellsFor(this, name).length, 1, `cells started for item ${name}: ${cellsFor(this, name).length}`);
});

function failed(world: object): Error {
  const k = ctx(world).check;
  assert.ok(k, "the check was never made");
  assert.ok(k.error, "the check passed");
  return k.error;
}

const message = (world: object) => failed(world).message;
const messageLines = (world: object) => message(world).split("\n");
const says = (world: object, re: RegExp) => messageLines(world).some((l) => re.test(l));

/** The worker whose session holds the worker lock in Postgres now. */
async function holder(world: object): Promise<Worker> {
  const held: Worker[] = [];
  for (const w of p157(world).workers) if ((await lockSessions(w.app)).length) held.push(w);
  assert.equal(held.length, 1, `workers holding the worker lock: ${JSON.stringify(held.map((w) => w.name))}`);
  return held[0];
}

const heldLock = (name: string) => new RegExp(`\\b${name} worker held the worker lock\\b`, "i");
const hadTicked = (name: string) => new RegExp(`\\b${name} worker had ticked\\b`, "i");
const hadNotTicked = (name: string) => new RegExp(`\\b${name} worker had not ticked\\b`, "i");
const launchedA = (name: string) => new RegExp(`\\b${name} worker launched a cell for item "?${ITEM}"?`, "i");

Then("its message names the worker that held the worker lock", long, async function () {
  const w = await holder(this);
  assert.ok(says(this, heldLock(w.name)), `the check's message doesn't say the ${w.name} worker held the worker lock:\n${message(this)}`);
});

Then("its message says that worker had ticked", long, async function () {
  const w = await holder(this);
  assert.ok((w.running?.runs.get("scheduler tick") ?? 0) > 0, `the ${w.name} worker never ticked`);
  assert.ok(says(this, hadTicked(w.name)), `the check's message doesn't say the ${w.name} worker had ticked:\n${message(this)}`);
  assert.ok(!says(this, hadNotTicked(w.name)), `the check's message says the ${w.name} worker had not ticked:\n${message(this)}`);
});

Then("its message says that worker had not ticked", long, async function () {
  const w = await holder(this);
  assert.equal(w.running?.runs.get("scheduler tick") ?? 0, 0, `the ${w.name} worker ticked`);
  assert.ok(says(this, hadNotTicked(w.name)), `the check's message doesn't say the ${w.name} worker had not ticked:\n${message(this)}`);
  assert.ok(!says(this, hadTicked(w.name)), `the check's message says the ${w.name} worker had ticked:\n${message(this)}`);
});

Then("its message names neither of the other two workers as holding the worker lock", long, async function () {
  const w = await holder(this);
  const m = message(this);
  for (const o of p157(this).workers.filter((x) => x !== w)) {
    assert.ok(!says(this, heldLock(o.name)), `the check's message says the ${o.name} worker held the worker lock:\n${m}`);
  }
  assert.ok(says(this, heldLock(w.name)), `the check's message names no worker as holding the worker lock:\n${m}`);
});

Then("its message says none of the three workers held the worker lock", long, async function () {
  for (const w of p157(this).workers) assert.equal((await lockSessions(w.app)).length, 0, `the ${w.name} worker holds the worker lock`);
  assert.ok(says(this, /\bnone of the three workers held the worker lock\b/i),
    `the check's message doesn't say none of the three workers held the worker lock:\n${message(this)}`);
});

Then("its message names both workers that launched a cell for item {string}", function (name: string) {
  assert.equal(name, ITEM);
  const by = launchers(this, name);
  assert.equal(by.length, 2, `workers that launched a cell for item ${name}: ${JSON.stringify(by.map((w) => w.name))}`);
  for (const w of by) assert.ok(says(this, launchedA(w.name)), `the check's message doesn't name the ${w.name} worker as launching a cell for item ${name}:\n${message(this)}`);
});

Then("its message doesn't name the third worker as launching a cell", function () {
  const by = launchers(this, ITEM);
  const rest = p157(this).workers.filter((w) => !by.includes(w));
  assert.equal(rest.length, 1, `workers that launched no cell for item ${ITEM}: ${JSON.stringify(rest.map((w) => w.name))}`);
  assert.ok(by.every((w) => says(this, launchedA(w.name))), `the check's message doesn't name both workers that launched a cell:\n${message(this)}`);
  assert.ok(!says(this, launchedA(rest[0].name)), `the check's message names the ${rest[0].name} worker as launching a cell:\n${message(this)}`);
});

Then("it fails with its own message, not with the step's timeout", function () {
  const k = ctx(this).check;
  failed(this);
  assert.ok(!k?.timedOut, `the check was still waiting when the step gave up on it: ${k?.error?.message}`);
  assert.doesNotMatch(message(this), /function timed out|step's timeout|isn't written yet/i, "the check didn't fail with its own message");
});

Then("its message says no cell for item {string} had started when its limit passed", function (name: string) {
  assert.equal(name, ITEM);
  assert.equal(cellsFor(this, name).length, 0, `a cell started for item ${name}`);
  assert.ok(says(this, new RegExp(`\\bno cell for item "?${name}"? had started\\b`, "i")),
    `the check's message doesn't say no cell for item ${name} had started:\n${message(this)}`);
});

Then("its message says how long it waited", function () {
  const s = LIMIT_MS / 1_000;
  const waited = new RegExp(`\\b(${s}(\\.0+)? ?(s|secs?|seconds?)|${LIMIT_MS}|${LIMIT_MS.toLocaleString("en")}) ?(ms|milliseconds)?\\b`, "i");
  assert.match(message(this), waited, `the check's message doesn't say it waited ${s} seconds:\n${message(this)}`);
});
