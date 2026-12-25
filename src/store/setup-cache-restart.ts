// The restart test of the setup cache (#1243), as a function, so the suite's test "a worker that restarts still gives
// cells the filled cache on the host" (src/store/setup-cache.test.ts) and the scenarios of
// features/pbi-1243-setup-cache-restart-test-waits-for-recorded-fill.feature run the very same test.
//
// A first worker fills the cache of acme/restart at aaa111 and records the fill in the database. The test waits, through
// the shared wait helper (src/testing/wait.ts), until that fill is recorded, and only then starts a second worker, as
// the worker does after a restart, while main has moved on to bbb222 with no lockfile change. It fails when the second
// worker fills the cache again, with a message that says "the restarted worker filled the cache again". When the fill
// is never recorded, it fails once its wait runs out, with the wait helper's message, which says it was waiting until
// the first worker's fill was recorded, and it never starts the second worker.
import assert from "node:assert/strict";
import type pg from "pg";
import { pgCacheStore } from "./setup-cache.ts";
import { waitFor } from "../testing/wait.ts";
import { setupCacheKeeper } from "../worker/setup-cache.ts";
import type { Clock } from "../clock.ts";
import type { CacheStore } from "../worker/setup-cache.ts";

export type RestartTestDeps = {
  /** The test database. */
  pool: pg.Pool;
  /** Wraps the first worker's store, so a scenario can slow down, or drop, its record of the fill. */
  firstStore?: (store: CacheStore) => CacheStore;
  /** Wraps the second worker's store, so a scenario can make it ignore the recorded cache. */
  secondStore?: (store: CacheStore) => CacheStore;
  /** The real clock the test's wait counts by; the process's own when not given. */
  clock?: Clock;
  /** Called as the test starts the second worker. */
  secondStarted?: () => void;
};

const REPO = "acme/restart";
const FILLED = "factory-cache-acme-restart-aaa111";

/** Runs the restart test: resolves when it passes, and rejects with its failure when it fails. */
export async function restartTest(d: RestartTestDeps): Promise<void> {
  const onHost = new Set<string>();
  const world = (head: string, store: CacheStore, fill: (v: string) => Promise<void>) => setupCacheKeeper({
    repos: async () => [{ repo: REPO, folder: ".npm", setup: "npm ci" }],
    mainHead: async () => head, changedFiles: async () => ["README.md"], store,
    fill: (j) => fill(j.volume), remove: async (v) => void onHost.delete(v), listVolumes: async () => [...onHost], log: () => {},
  });
  // The first worker's record of its fill counts once its store's set() has resolved, after the row reached the database.
  let recorded = false;
  const firstInner = (d.firstStore ?? ((s) => s))(pgCacheStore(d.pool));
  const firstStore: CacheStore = {
    ...firstInner,
    async set(repo, filled) {
      await firstInner.set(repo, filled);
      if (repo === REPO && filled.volume === FILLED) recorded = true;
    },
  };
  const first = world("aaa111", firstStore, async (v) => void onHost.add(v));
  // The poll doesn't wait for the fill, nor for its record, which a busy database may take a while to write, so the test
  // waits for the record. The wait's limit counts from the start of the test, so it runs out even while the poll's own
  // database calls are still under way: Promise.all rejects as soon as the wait does, even while the poll never returns.
  const wait = waitFor("the first worker's fill was recorded", () => recorded, d.clock ? { clock: d.clock } : {});
  await Promise.all([first.poll(), wait]);
  // main moved on with no lockfile change, and the worker restarts.
  let filled = false;
  const second = world("bbb222", (d.secondStore ?? ((s) => s))(pgCacheStore(d.pool)), async () => { filled = true; });
  d.secondStarted?.();
  await second.poll();
  assert.equal(filled, false, "the restarted worker filled the cache again");
  assert.ok(onHost.has(FILLED), "the filled volume was removed");
  assert.equal(await second.volumeFor(REPO), FILLED);
}
