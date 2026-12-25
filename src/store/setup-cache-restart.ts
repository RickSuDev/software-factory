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
import type pg from "pg";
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

/** Runs the restart test: resolves when it passes, and rejects with its failure when it fails. */
export async function restartTest(_d: RestartTestDeps): Promise<void> {
  throw new Error("restartTest is not written yet (#1243)");
}
