// #1562: what features/pbi-1562-hold-set-while-release-applies.feature leaves out of applying a release.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { applyRelease } from "./overrides.ts";
import { withTx } from "./db.ts";
import { dbTest, startTestDb } from "./test-db.ts";

const NOW = new Date("2026-11-06T10:00:00Z");

describe("applying a release", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  let id: string;

  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db?.stop();
  });
  beforeEach(async () => {
    await db.pool.query("truncate item, override, backlog_source cascade");
    const source = (await db.pool.query("insert into backlog_source (adapter, url) values ('fake', 'unit') returning id")).rows[0].id;
    id = (await db.pool.query("insert into item (source_id, external_id, title, state, held) values ($1, '7', 't', 'Queued', true) returning id", [source])).rows[0].id;
  });

  /** Sets an override at a time given to the microsecond, which a JavaScript Date can't hold. */
  const set = async (kind: string, at: string, expiresAt: string | null = null): Promise<string> =>
    (await db.pool.query(
      "insert into override (scope, target_id, kind, reason, created_at, expires_at) values ('item', $1, $2, 'unit', $3, $4) returning id", [id, kind, at, expiresAt],
    )).rows[0].id;
  const release = (releaseId: string) => withTx(db.pool, (c) => applyRelease(c, id, releaseId, NOW));
  const held = async () => (await db.pool.query("select held from item where id = $1", [id])).rows[0].held;
  const active = async () =>
    (await db.pool.query("select id from override where cleared_at is null order by created_at")).rows.map((r) => r.id);

  test("a hold set in the same millisecond is told from one set before the release", async () => {
    await set("hold", "2026-11-06T09:00:00.000100Z");
    const released = await set("unhold", "2026-11-06T09:00:00.000200Z");
    const again = await set("hold", "2026-11-06T09:00:00.000300Z");
    await release(released);
    assert.deepEqual(await active(), [again]);
    assert.equal(await held(), true);
  });

  test("a later release stays for its own turn, and the item is off hold", async () => {
    const first = await set("unhold", "2026-11-06T09:00:00Z");
    const hold = await set("hold", "2026-11-06T09:00:01Z");
    const second = await set("unhold", "2026-11-06T09:00:02Z");
    await release(first);
    assert.deepEqual(await active(), [hold, second]);
    assert.equal(await held(), false);
    await release(second);
    assert.deepEqual(await active(), []);
    assert.equal(await held(), false);
  });

  test("a later hold that has expired doesn't keep the item on hold", async () => {
    const released = await set("unhold", "2026-11-06T09:00:00Z");
    await set("hold", "2026-11-06T09:00:01Z", "2026-11-06T09:30:00Z");
    await release(released);
    assert.equal(await held(), false);
  });

  test("an item held with no hold override, as for a repo that isn't configured, is released, and its other overrides stay", async () => {
    const start = await set("start_now", "2026-11-06T08:00:00Z");
    await release(await set("unhold", "2026-11-06T09:00:00Z"));
    assert.deepEqual(await active(), [start]);
    assert.equal(await held(), false);
  });
});
