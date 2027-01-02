// #755: what features/pbi-755-item-page-priority-picker.feature leaves out of setting an item's priority.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { fakeBacklog, fakeRepoHost } from "../adapters/fake.ts";
import { dbTest, startTestDb } from "../store/test-db.ts";
import { pollOnce } from "../watcher/poller.ts";
import { API_TIMEOUT_MS } from "../bff/app.ts";
import { changePriority, PRIORITY_CHANGE_MS, priorityPicker } from "./priority.ts";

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

  test("the board is given the repo the item's issue is in, so it finds the item without reading the whole board", async () => {
    await db.pool.query("update item set repo = 'o/r' where id = $1", [id]);
    const repos: unknown[] = [];
    backlog.adapter.setPriority = async (_id, _priority, _signal, repo) => void repos.push(repo);
    await change(1);
    assert.deepEqual(repos, ["o/r"]);
  });

  test("the priority the item has already is set on the board again and logs no change", async () => {
    await backlog.adapter.setPriority("7", 5);
    assert.deepEqual(await change(3), { outcome: "changed", from: 3 });
    assert.equal((await backlog.adapter.getItem("7"))?.fields.Priority, "3");
    assert.deepEqual(await events(), []);
  });

  /** Runs a poll while the board answers a pick, before or after the board has taken it. */
  const pollWhilePicking = (when: "before" | "after") => {
    const { setPriority } = backlog.adapter;
    backlog.adapter.setPriority = async (...args) => {
      if (when === "before") await poll();
      await setPriority(...args);
      if (when === "after") await poll();
    };
  };
  for (const { name, board, pick, when, from, logged } of [
    { name: "stores another priority: the change is from that one", board: 2, pick: 1, when: "before", from: 2, logged: true },
    { name: "moves the item off the picked priority: the change back is logged", board: 5, pick: 3, when: "before", from: 5, logged: true },
    { name: "reads the pick itself: the change is from the one before it", board: 3, pick: 1, when: "after", from: 3, logged: true },
    { name: "reads the pick of the priority the item has: no change is logged", board: 5, pick: 3, when: "after", from: 3, logged: false },
  ] as const) {
    test(`a poll while the board answers ${name}`, async () => {
      await backlog.adapter.setPriority("7", board);
      pollWhilePicking(when);
      assert.deepEqual(await change(pick), { outcome: "changed", from });
      assert.deepEqual(await events(), logged ? [{ from, to: pick }] : []);
      assert.equal(await own(), pick);
    });
  }

  /** A change whose time is up when the test calls `giveUp`. */
  const limited = (priority: number) => {
    const limit = new AbortController();
    const out = changePriority(db.pool, () => backlog.adapter, { itemId: id, priority, userId: "u" }, () => limit.signal);
    return { out, giveUp: () => limit.abort() };
  };
  const refusedLate = (out: Awaited<ReturnType<typeof change>>) => {
    assert.equal(out.outcome, "refused");
    assert.match(String((out as { error: unknown }).error), /the board didn't answer within 20 seconds/);
  };
  /** Runs `during` while another connection holds the lock `sql` takes on the item, once a change waits for it. */
  const whileLocked = async (sql: string, start: () => void, during: () => Promise<void> | void) => {
    const c = await db.pool.connect();
    try {
      await c.query("begin");
      await c.query(sql, [id]);
      start();
      while (!(await db.pool.query("select 1 from pg_locks where not granted")).rowCount) await new Promise((r) => setImmediate(r));
      await during();
    } finally {
      await c.query("rollback");
      c.release();
    }
  };

  test("a board that hangs is given up within the BFF's limit, and a late answer from it changes nothing", async () => {
    assert.ok(PRIORITY_CHANGE_MS <= API_TIMEOUT_MS - 5_000);
    let answer = () => {};
    let given: AbortSignal | undefined;
    const asked = new Promise<void>((resolve) => {
      backlog.adapter.setPriority = (_id, _priority, signal) => {
        given = signal;
        resolve();
        return new Promise((r) => (answer = r));
      };
    });
    const { out, giveUp } = limited(1);
    await asked;
    giveUp();
    refusedLate(await out);
    assert.ok(given?.aborted, "the adapter wasn't told to send nothing more");
    answer();
    // The next change of the item waits for the lock the first held, so the first is over once it's through.
    backlog.adapter.setPriority = async () => {};
    assert.deepEqual(await change(2), { outcome: "changed", from: 3 });
    assert.deepEqual(await events(), [{ from: 3, to: 2 }]);
  });

  test("a change given up while it waits for an earlier one of the item never reaches the board", async () => {
    const sent: number[] = [];
    backlog.adapter.setPriority = async (_id, priority) => void sent.push(priority);
    let first!: ReturnType<typeof limited>;
    await whileLocked("select pg_advisory_xact_lock(755, hashtext($1))", () => (first = limited(1)), async () => {
      first.giveUp();
      refusedLate(await first.out);
    });
    assert.equal((await change(2)).outcome, "changed");
    assert.deepEqual(sent, [2]);
    assert.equal(await own(), 2);
  });

  test("a change the board took in time is seen through, though the item's row is locked past the limit", async () => {
    let picked!: ReturnType<typeof limited>;
    await whileLocked("select 1 from item where id = $1 for update", () => (picked = limited(1)), () => picked.giveUp());
    assert.deepEqual(await picked.out, { outcome: "changed", from: 3 });
    assert.equal(await own(), 1);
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
