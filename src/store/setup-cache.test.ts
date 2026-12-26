import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type pg from "pg";
import { fakeClock } from "../clock.ts";
import { LEAST_LIMIT_MS } from "../testing/wait.ts";
import type { CacheStore } from "../worker/setup-cache.ts";
import { restartTest } from "./setup-cache-restart.ts";
import { pgCacheStore } from "./setup-cache.ts";
import { dbTest, startTestDb } from "./test-db.ts";

describe("the setup_cache table (#1076)", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db.stop();
  });

  test("records, replaces and forgets a repo's filled cache", async () => {
    const store = pgCacheStore(db.pool);
    assert.equal(await store.get("acme/app"), null);
    await store.set("acme/app", { sha: "aaa111", volume: "factory-cache-acme-app-aaa111" });
    await store.set("acme/app", { sha: "bbb222", volume: "factory-cache-acme-app-aaa111" });
    assert.deepEqual(await store.get("acme/app"), { sha: "bbb222", volume: "factory-cache-acme-app-aaa111" });
    await store.delete("acme/app");
    assert.equal(await store.get("acme/app"), null);
  });

  test("a worker that restarts still gives cells the filled cache on the host", async () => {
    await db.pool.query("delete from setup_cache where repo = 'acme/restart'");
    await restartTest({ pool: db.pool });
  });

  test("the restart test waits for a record of the fill that reaches the database late (#1243)", async () => {
    await db.pool.query("delete from setup_cache where repo = 'acme/restart'");
    const slow = (s: CacheStore): CacheStore => ({
      ...s, async set(repo, filled) { for (let i = 0; i < 1000; i++) await new Promise((r) => setImmediate(r)); await s.set(repo, filled); },
    });
    await restartTest({ pool: db.pool, firstStore: slow });
  });

  test("the restart test fails, saying what it waited for, when the fill is never recorded (#1243)", async () => {
    await db.pool.query("delete from setup_cache where repo = 'acme/restart'");
    const clock = fakeClock(new Date("2026-12-25T00:00:00Z"));
    let started = false;
    const run = restartTest({
      pool: db.pool, clock, firstStore: (s) => ({ ...s, set: () => new Promise<void>(() => {}) }), secondStarted: () => { started = true; },
    });
    const outcome = run.then(() => null, (e: unknown) => e);
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    await clock.advance(LEAST_LIMIT_MS + 1000);
    const error = await outcome;
    assert.ok(error instanceof Error, "the restart test passed");
    assert.match(error.message, /waiting until the first worker's fill was recorded/);
    assert.equal(started, false, "the second worker started");
  });
});

test("the restart test fails once its wait runs out, even while the first poll waits on the database (#1243)", async () => {
  const clock = fakeClock(new Date("2026-12-25T00:00:00Z"));
  // The first worker's store never answers, as on a stuck database, so its poll never returns.
  const run = restartTest({ pool: {} as pg.Pool, clock, firstStore: (s) => ({ ...s, all: () => new Promise(() => {}), get: () => new Promise(() => {}) }) });
  const outcome = run.then(() => "passed", (e: Error) => e.message);
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  await clock.advance(LEAST_LIMIT_MS + 1000);
  assert.equal(await outcome, "timed out after 60 seconds waiting until the first worker's fill was recorded");
});
