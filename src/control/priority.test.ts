// #755: what features/pbi-755-item-page-priority-picker.feature leaves out of setting an item's priority.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { fakeBacklog, fakeRepoHost } from "../adapters/fake.ts";
import { dbTest, startTestDb } from "../store/test-db.ts";
import { pollOnce } from "../watcher/poller.ts";
import { changePriority, priorityPicker } from "./priority.ts";

describe("setting an item's priority", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  let backlog: ReturnType<typeof fakeBacklog>;
  let source: string;
  let id: string;

  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db?.stop();
  });
  beforeEach(async () => {
    await db.pool.query("truncate item, backlog_source cascade");
    source = (await db.pool.query("insert into backlog_source (adapter, url) values ('fake', 'unit') returning id")).rows[0].id;
    backlog = fakeBacklog();
    await backlog.seed({ externalId: "7", labels: ["factory"], fields: { Priority: "3" } });
    id = (await db.pool.query("insert into item (source_id, external_id, title, state, board_priority) values ($1, '7', 't', 'Accepted', 3) returning id", [source])).rows[0].id;
  });

  const change = (priority: number, itemId = id) => changePriority(db.pool, () => backlog.adapter, { itemId, priority, userId: "u" });
  const own = async () => (await db.pool.query("select board_priority from item where id = $1", [id])).rows[0].board_priority;
  const events = async () => (await db.pool.query("select payload from event where item_id = $1 and kind = 'priority' order by at, id", [id])).rows.map((r) => r.payload);
  const poll = () => pollOnce({
    pool: db.pool, adapter: backlog.adapter, repoHost: fakeRepoHost(), sourceId: source,
    judge: async () => { throw new Error("nothing here is judged"); },
  });

  test("a poll that read the board before the pick leaves the picked priority, and the next poll reads the board's again", async () => {
    const { listEligible } = backlog.adapter;
    backlog.adapter.listEligible = async (cursor) => {
      const old = await listEligible(cursor);
      assert.equal((await change(1)).outcome, "changed");
      return old;
    };
    await poll();
    assert.equal(await own(), 1, "the older read put the old priority back");
    backlog.adapter.listEligible = listEligible;
    await poll();
    assert.equal(await own(), 1);
    await backlog.adapter.setPriority("7", 4);
    await poll();
    assert.equal(await own(), 4, "a later change on the board counts");
  });

  test("two changes at once go one after the other, so the board, the item and the log end on the same priority", async () => {
    await Promise.all([change(1), change(2)]);
    const log = await events();
    assert.equal(log.length, 2);
    assert.equal(log[0].from, 3);
    assert.equal(log[1].from, log[0].to);
    assert.equal(await own(), log[1].to);
    assert.equal((await backlog.adapter.getItem("7"))?.fields.Priority, String(log[1].to));
  });

  test("the priority the item has already is set on the board again and logs no change", async () => {
    await backlog.adapter.setPriority("7", 5);
    assert.deepEqual(await change(3), { outcome: "changed", from: 3 });
    assert.equal((await backlog.adapter.getItem("7"))?.fields.Priority, "3");
    assert.deepEqual(await events(), []);
  });

  test("an unknown item is answered as one", async () => {
    const unknown = "00000000-0000-4000-8000-0000000000aa";
    assert.deepEqual(await change(1, unknown), { outcome: "unknown" });
    assert.equal(await priorityPicker(db.pool, () => backlog.adapter, unknown), null);
  });

  test("a board that fails or never answers gives the picker no options, and the item's own priority still", async () => {
    backlog.adapter.priorityOptions = async () => { throw new Error("rate limited"); };
    assert.deepEqual(await priorityPicker(db.pool, () => backlog.adapter, id), { own: 3, options: [] });
    backlog.adapter.priorityOptions = () => new Promise(() => {});
    assert.deepEqual(await priorityPicker(db.pool, () => backlog.adapter, id, 1), { own: 3, options: [] });
  });
});
