import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { dbTest, startTestDb } from "../store/test-db.ts";
import { readFactorySettings, restoreFactorySettings, SharedTestDbSettings } from "./factory-settings.ts";

const settings = async (pool: { query: (q: string) => Promise<{ rows: { s: Record<string, unknown> }[] }> }) =>
  (await pool.query("select to_jsonb(w) as s from wip_policy w")).rows.map((r) => r.s);

describe("restoreFactorySettings", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  before(async () => { db = await startTestDb(); });
  after(async () => { await db.stop(); });

  test("puts back every setting a scenario changed, keeping the row's id", async () => {
    const fresh = await readFactorySettings(db.pool);
    await db.pool.query(
      "update wip_policy set current_wip = 0, wip_min = 0, wip_max = 0, mode = 'adaptive', review_capacity = 0, usage_paused_until = now() + interval '1 day', effort = 'high', inputs = '{\"x\":1}'",
    );
    await restoreFactorySettings(db.pool, fresh);
    assert.deepEqual(await settings(db.pool), [fresh]);
  });

  test("leaves exactly one row, as a new database holds, after a scenario deleted it or added another", async () => {
    const fresh = await readFactorySettings(db.pool);
    await db.pool.query("delete from wip_policy");
    await restoreFactorySettings(db.pool, fresh);
    assert.deepEqual(await settings(db.pool), [fresh]);
    await db.pool.query("insert into wip_policy (mode) values ('adaptive')");
    await restoreFactorySettings(db.pool, fresh);
    assert.deepEqual(await settings(db.pool), [fresh]);
  });
});

describe("SharedTestDbSettings", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  before(async () => { db = await startTestDb(); });
  after(async () => { await db.stop(); });

  test("does nothing before a shared test database started, and resets it to how it started after", async () => {
    const shared = new SharedTestDbSettings();
    assert.equal(await shared.reset(), false);
    const fresh = await readFactorySettings(db.pool);
    await shared.started(db.pool);
    await db.pool.query("update wip_policy set current_wip = 0, review_capacity = 0");
    assert.equal(await shared.reset(), true);
    assert.deepEqual(await settings(db.pool), [fresh]);
  });
});
