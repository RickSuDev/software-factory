// Step definitions for features/pbi-1243-setup-cache-restart-test-waits-for-recorded-fill.feature: the setup cache's
// restart test waits until the first worker's fill is recorded before it starts the second worker.
//
// The contract these steps set up, which the code reads:
// - The restart test is restartTest(deps) in src/store/setup-cache-restart.ts, which the suite's test "a worker that
//   restarts still gives cells the filled cache on the host" runs too. It resolves when the test passes and rejects
//   with its failure when it fails. It runs against the test database, `deps.pool`, on the repo acme/restart.
// - `deps.firstStore` wraps the first worker's store, and `deps.secondStore` the second's. The steps slow down the first
//   worker's record of its fill by delaying its store's set() before it reaches the database, or drop it by never
//   settling that set(). They make the second worker ignore the recorded cache by giving it a store that finds none.
// - `deps.clock` is the real clock the test's wait counts by, the process's own when not given. `deps.secondStarted`
//   is called as the test starts the second worker.
// - When the second worker fills the cache again, the failure message says "the restarted worker filled the cache
//   again". When the wait runs out, the message says it was waiting until the fill was recorded.
import { Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { fakeClock, type FakeClock } from "../../src/clock.ts";
import { restartTest } from "../../src/store/setup-cache-restart.ts";
import { LEAST_LIMIT_MS, waitForSettled } from "../../src/testing/wait.ts";
import type { CacheStore } from "../../src/worker/setup-cache.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const REPO = "acme/restart";

type Ctx = {
  /** How the first worker's record of its fill is slowed down. */
  delay?: { turns: number } | { ms: number } | "never";
  ignores?: boolean;
  clock?: FakeClock;
  /** The order in which the first worker's fill was recorded and the second worker started, counted from 1. */
  seq: number;
  recordedAt?: number;
  secondAt?: number;
  run?: Promise<void>;
  outcome?: { passed: true } | { passed: false; error: unknown };
};

function ctx(world: object): Ctx {
  const w = world as { pbi1243?: Ctx };
  w.pbi1243 ??= { seq: 0 };
  return w.pbi1243;
}

Before({ tags: "@pbi-1243", ...long }, async function () {
  const d = await testDb();
  assert.ok(d, "src/store/test-db.ts doesn't exist");
  // The test database is shared with earlier scenarios, so none of their records of acme/restart's fill remains.
  await d.pool.query("delete from setup_cache where repo = $1", [REPO]);
});

const turn = () => new Promise<void>((r) => setImmediate(r));
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The first worker's store, with its record of the fill slowed down as the scenario says. */
function slowed(c: Ctx, store: CacheStore): CacheStore {
  return {
    ...store,
    async set(repo, filled) {
      const d = c.delay;
      if (d === "never") return new Promise<void>(() => {});
      if (d && "turns" in d) for (let i = 0; i < d.turns; i++) await turn();
      if (d && "ms" in d) await new Promise<void>((r) => setTimeout(r, d.ms));
      await store.set(repo, filled);
      c.recordedAt ??= ++c.seq;
    },
  };
}

/** The second worker's store, which finds no recorded cache when the scenario says it ignores it. */
function second(c: Ctx, store: CacheStore): CacheStore {
  if (!c.ignores) return store;
  return { ...store, get: async () => null, all: async () => [] };
}

Given("the first worker's record of its fill is slowed down by {int} turns of the event loop", function (turns: number) {
  ctx(this).delay = { turns };
});

Given("the first worker's record of its fill is slowed down by {int} seconds", function (s: number) {
  ctx(this).delay = { ms: s * 1000 };
});

Given("the first worker never records its fill", function () {
  const c = ctx(this);
  c.delay = "never";
  // The wait runs out on a clock the scenario moves on, not after a minute of real time.
  c.clock = fakeClock(new Date("2026-12-25T00:00:00Z"));
});

Given("the second worker ignores the recorded cache and fills it again", function () {
  ctx(this).ignores = true;
});

When("the restart test runs", async function () {
  const c = ctx(this);
  let run: Promise<void>;
  try {
    run = restartTest({
      pool: need().pool,
      firstStore: (s) => slowed(c, s),
      secondStore: (s) => second(c, s),
      ...(c.clock ? { clock: c.clock } : {}),
      secondStarted: () => void (c.secondAt ??= ++c.seq),
    });
  } catch (e) {
    run = Promise.reject(e);
  }
  c.run = run.then(
    () => void (c.outcome = { passed: true }),
    (error: unknown) => void (c.outcome = { passed: false, error }),
  );
  // A test whose wait runs out on the scenario's clock goes on waiting till the next step moves that clock on.
  if (c.clock) for (let i = 0; i < 20; i++) await turn();
  else await waitForSettled("the restart test has ended", c.run);
});

When("the restart test's wait runs out", async function () {
  const c = ctx(this);
  assert.ok(c.clock, "the scenario has no clock of its own to move on");
  await c.clock.advance(LEAST_LIMIT_MS + 1000);
  await waitForSettled("the restart test has ended once its wait ran out", c.run);
});

Then("the restart test passes", function () {
  const o = ctx(this).outcome;
  assert.ok(o, "the restart test hasn't ended");
  assert.ok(o.passed, `the restart test failed: ${o.passed ? "" : message(o.error)}`);
});

Then("the restart test fails", function () {
  const o = ctx(this).outcome;
  assert.ok(o, "the restart test hasn't ended");
  assert.equal(o.passed, false, "the restart test passed");
});

Then("its failure message says the restarted worker filled the cache again", function () {
  const o = ctx(this).outcome;
  assert.ok(o && !o.passed, "the restart test didn't fail");
  assert.match(message(o.error), /the restarted worker filled the cache again/, `its failure message is: ${message(o.error)}`);
});

Then("its failure message says it was waiting for the fill to be recorded", function () {
  const o = ctx(this).outcome;
  assert.ok(o && !o.passed, "the restart test didn't fail");
  assert.match(message(o.error), /waiting\b.*\bfill\b.*\brecorded/i, `its failure message is: ${message(o.error)}`);
});

Then("the second worker started only once the first worker's fill was recorded", function () {
  const c = ctx(this);
  assert.ok(c.secondAt !== undefined, "the second worker never started");
  assert.ok(c.recordedAt !== undefined, "the first worker's fill was never recorded");
  assert.ok(c.recordedAt < c.secondAt, "the second worker started before the first worker's fill was recorded");
});

Then("the second worker never started", function () {
  assert.equal(ctx(this).secondAt, undefined, "the second worker started");
});
