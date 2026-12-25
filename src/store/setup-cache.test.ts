import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { setupCacheKeeper } from "../worker/setup-cache.ts";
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
    const onHost = new Set<string>();
    const world = (head: string, fill: (v: string) => Promise<void>) => setupCacheKeeper({
      repos: async () => [{ repo: "acme/restart", folder: ".npm", setup: "npm ci" }],
      mainHead: async () => head, changedFiles: async () => ["README.md"], store: pgCacheStore(db.pool),
      fill: (j) => fill(j.volume), remove: async (v) => void onHost.delete(v), listVolumes: async () => [...onHost], log: () => {},
    });
    const first = world("aaa111", async (v) => void onHost.add(v));
    await first.poll();
    await new Promise((r) => setImmediate(r));
    // main moved on with no lockfile change, and the worker restarts.
    let filled = false;
    const second = world("bbb222", async () => { filled = true; });
    await second.poll();
    assert.ok(onHost.has("factory-cache-acme-restart-aaa111"), "the filled volume was removed");
    assert.equal(await second.volumeFor("acme/restart"), "factory-cache-acme-restart-aaa111");
    assert.equal(filled, false, "the restarted worker filled the cache again");
  });
});
