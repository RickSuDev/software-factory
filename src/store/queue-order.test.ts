// PBI 265: Start now, Move up and Move down, read by the claim order that claimNext and Floor's "Production Line" share.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { withTx } from "./db.ts";
import { claimKeys, claimNext, keepMovesInPlace, moveInQueue, nextUp, openDependencies } from "./items.ts";
import { setOverride, type OverrideKind } from "./overrides.ts";
import { dbTest, startTestDb } from "./test-db.ts";
import { fakeRepoHost } from "../adapters/fake.ts";
import { itemStanding } from "../api/reads.ts";
import { dependencyNext, placeLine } from "../../web/src/lines.ts";

describe("queue order", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  let source: string;
  let operator: string;

  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db?.stop();
  });
  beforeEach(async () => {
    await db.pool.query(`truncate item, backlog_source, override, "user" cascade`);
    source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit') returning id")).rows[0].id;
    operator = (await db.pool.query<{ id: string }>(
      `insert into "user" (issuer, subject, github_login, role) values ('https://login.example.com', 'op', 'op', 'operator') returning id`,
    )).rows[0].id;
  });

  const names = new Map<string, string>();
  async function item(name: string, state: string, rank: number | null, set = "", from = source): Promise<string> {
    const id = (await db.pool.query<{ id: string }>(
      "insert into item (source_id, external_id, title, state, backlog_rank) values ($1, $2, $2, $3, $4) returning id",
      [from, name, state, rank],
    )).rows[0].id;
    if (set) await db.pool.query(`update item set ${set} where id = $1`, [id]);
    names.set(id, name);
    return id;
  }
  const order = async () => (await nextUp(db.pool, 10)).map((r) => r.external_id);
  const press = (itemId: string, kind: OverrideKind) =>
    setOverride(db.pool, { scope: "item", targetId: itemId, kind, reason: "unit", createdBy: operator, expiresAt: null });

  test("a Start now item comes before the items above it and before an answered item", async () => {
    const b = await item("B", "NeedsInput", 1);
    await db.pool.query("insert into question (item_id, kind, body, answer) values ($1, 'needs_input', 'q', 'a')", [b]);
    await item("C", "Queued", 2);
    const a = await item("A", "Queued", 3);
    assert.deepEqual(await order(), ["B", "C", "A"]);
    await press(a, "start_now");
    assert.deepEqual(await order(), ["A", "B", "C"]);
    assert.equal((await withTx(db.pool, (c) => claimNext(c, "scheduler", new Date())))?.itemId, a);
  });

  test("a Start now item that is held, blocked or not Queued yet isn't claimable", async () => {
    await item("B", "Queued", 1);
    const held = await item("H", "Queued", 2, "held = true");
    const blocked = await item("X", "Queued", 3, "blocked_by = '{9}'");
    const notReady = await item("N", "NotReady", 4);
    for (const id of [held, blocked, notReady]) await press(id, "start_now");
    assert.deepEqual(await order(), ["B"]);
  });

  test("startNowOnly claims only a Start now item (PBI 712)", async () => {
    await item("A", "Queued", 1);
    const b = await item("B", "Queued", 2);
    const claim = (o: { startNowOnly?: boolean }) => withTx(db.pool, (c) => claimNext(c, "scheduler", new Date(), o));
    assert.equal(await claim({ startNowOnly: true }), null);
    await press(b, "start_now");
    assert.equal((await claim({ startNowOnly: true }))?.itemId, b);
    assert.equal(await claim({ startNowOnly: true }), null);
  });

  test("PBI 1080: an item a Start now item depends on counts as Start now, through the chain, with no override of its own", async () => {
    await item("X", "Queued", 1);
    const a = await item("A", "Queued", 2, "blocked_by = '{B}'");
    const b = await item("B", "Queued", 3, "blocked_by = '{C}'");
    const c = await item("C", "Queued", 4);
    await item("Y", "Queued", 5);
    assert.deepEqual(await order(), ["X", "C", "Y"]);
    await press(a, "start_now");
    assert.deepEqual(await order(), ["C", "X", "Y"]);
    const keys = await claimKeys(db.pool, [b, c]);
    assert.deepEqual(keys.get(c)?.startNowFrom, [{ id: a, externalId: "A" }]);
    assert.deepEqual(keys.get(b)?.startNowFrom, [{ id: a, externalId: "A" }]);
    const claim = () => withTx(db.pool, (tx) => claimNext(tx, "scheduler", new Date(), { startNowOnly: true }));
    assert.equal((await claim())?.itemId, c);
    assert.equal(await claim(), null);
    assert.equal((await db.pool.query("select 1 from override where target_id = any($1)", [[b, c]])).rowCount, 0);
  });

  test("PBI 1080: the reach ends when the Start now is cleared or the marked item is Done, and passes a hold", async () => {
    await item("X", "Queued", 1);
    const a = await item("A", "Queued", 2, "blocked_by = '{B}'");
    const b = await item("B", "Queued", 3, "held = true, blocked_by = '{C}'");
    await item("C", "Queued", 4);
    await press(a, "start_now");
    assert.deepEqual(await order(), ["C", "X"]);
    await db.pool.query("update item set state = 'Done' where id = $1", [a]);
    assert.deepEqual(await order(), ["X", "C"]);
    await db.pool.query("update item set state = 'Queued' where id = $1", [a]);
    assert.deepEqual(await order(), ["C", "X"]);
    await db.pool.query("update override set cleared_at = now()");
    assert.deepEqual(await order(), ["X", "C"]);
    assert.deepEqual((await claimKeys(db.pool, [b])).get(b)?.startNowFrom, []);
  });

  test("PBI 1080: an item two Start now items depend on names both", async () => {
    const a1 = await item("A1", "Queued", 1, "blocked_by = '{B}'");
    const a2 = await item("A2", "Queued", 2, "blocked_by = '{B}'");
    const b = await item("B", "Queued", 3);
    await press(a1, "start_now");
    await press(a2, "start_now");
    assert.deepEqual((await claimKeys(db.pool, [b])).get(b)?.startNowFrom, [{ id: a1, externalId: "A1" }, { id: a2, externalId: "A2" }]);
  });

  test("PBI 1080: an item's open dependencies follow the chain, leave out Done ones, end at a cycle, and end with blockers the factory holds no item for", async () => {
    const a = await item("A", "Queued", 1, "blocked_by = '{B,E,D,Z}'");
    await item("B", "Queued", 2, "blocked_by = '{C}'");
    await item("C", "NeedsInput", 3, "blocked_by = '{A}'");
    await item("E", "Queued", 4, "held = true");
    await item("D", "Done", 5);
    const deps = await openDependencies(db.pool, a);
    assert.deepEqual(deps.map((d) => [d.external_id, d.state, d.held, d.answered, d.waitsOn]), [
      ["B", "Queued", false, false, ["C"]],
      ["E", "Queued", true, false, []],
      ["C", "NeedsInput", false, false, ["A"]],
      ["Z", null, false, false, []],
    ]);
  });

  test("PBI 1080: a blocker the factory holds no item for is named by its issue number", async () => {
    const a = await item("10", "Queued", 1, "blocked_by = '{12,99}'");
    await item("12", "Queued", 2);
    await press(a, "start_now");
    assert.deepEqual((await openDependencies(db.pool, a)).map((d) => [d.id === null, d.external_id, d.state]), [
      [false, "12", "Queued"],
      [true, "99", null],
    ]);
  });

  test("PBI 1080: Start now and the open dependencies pass through a Failed dependency", async () => {
    const a = await item("10", "Queued", 1, "blocked_by = '{12}'");
    await item("12", "Failed", 2, "blocked_by = '{13}'");
    const c = await item("13", "Queued", 3);
    await item("14", "Queued", 1, "board_priority = 1");
    assert.deepEqual(await order(), ["14", "13"]);
    await press(a, "start_now");
    assert.deepEqual((await openDependencies(db.pool, a)).map((d) => d.external_id), ["12", "13"]);
    const key = (await claimKeys(db.pool, [c])).get(c);
    assert.deepEqual(key?.startNowFrom, [{ id: a, externalId: "10" }]);
    assert.equal(key?.priority, 3, "priority still stops at a Failed item");
    assert.deepEqual(await order(), ["13", "14"]);
  });

  test("PBI 1080: a bug item's place passes through a Failed dependency", async () => {
    await item("10", "Queued", 1, "blocked_by = '{12}', bug_label = true");
    await item("12", "Failed", 2, "blocked_by = '{13}'");
    await item("13", "Queued", 3);
    await item("14", "Queued", 1, "board_priority = 1");
    assert.deepEqual(await order(), ["13", "14"]);
  });

  test("PBI 1080: a Failed bug item still hurries the item it depends on", async () => {
    await item("10", "Failed", 1, "blocked_by = '{13}', bug_label = true");
    await item("13", "Queued", 3);
    await item("14", "Queued", 1, "board_priority = 1");
    assert.deepEqual(await order(), ["13", "14"]);
  });

  test("PBI 1080: Run detail links each dependency to its own repo and says when one waits on CI", async () => {
    await db.pool.query("truncate repo cascade");
    const repo = (await db.pool.query<{ id: string }>(
      "insert into repo (host_adapter, url) values ('github', 'https://github.com/acme/api') returning id")).rows[0].id;
    const a = await item("10", "Queued", 1, "blocked_by = '{12,99}', repo = 'acme/web'");
    const b = await item("12", "Queued", 2, "repo = 'acme/api'");
    await press(a, "start_now");
    const standing = async (host?: ReturnType<typeof fakeRepoHost>) =>
      (await itemStanding(db.pool, a, "Queued", false, new Date(), host)).openDependencies;
    assert.deepEqual((await standing()).map((d) => [d.external_id, d.repo, dependencyNext(d)]), [
      ["12", "acme/api", "starts now"],
      ["99", null, "waits for its issue to close, the factory doesn't hold it"],
    ]);
    await db.pool.query("insert into run (item_id, next_stage, pr_number, repo_id, config_sha) values ($1, 'pr-review', 7, $2, 'x')", [b, repo]);
    const since = new Date(Date.now() - 60_000);
    await db.pool.query("insert into event (actor, actor_id, item_id, kind, at, payload) values ('agent', 'r', $1, 'transition', $2, $3)", [b, since,
      { event: "ci_pending", from: "InProgress", to: "Queued", stageId: "pr-review", attempt: 1, sha: "c0ffee1", since: since.toISOString() }]);
    const host = fakeRepoHost();
    host.checks.set("acme/api@c0ffee1", "pending");
    assert.deepEqual((await standing(host)).map((d) => dependencyNext(d)), [
      "waits for CI on its PR", "waits for its issue to close, the factory doesn't hold it",
    ]);
  });

  test("a cleared Start now gives the item back its board place", async () => {
    await item("A", "Queued", 1);
    const b = await item("B", "Queued", 2);
    await press(b, "start_now");
    assert.deepEqual(await order(), ["B", "A"]);
    await db.pool.query("update override set cleared_at = now()");
    assert.deepEqual(await order(), ["A", "B"]);
  });

  test("Move up and Move down step an item one place, and two moves step it two", async () => {
    await item("A", "Queued", 1);
    await item("B", "Queued", 2);
    const c = await item("C", "Queued", 3);
    await move(c, "up");
    assert.deepEqual(await order(), ["A", "C", "B"]);
    await move(c, "up");
    assert.deepEqual(await order(), ["C", "A", "B"]);
    await move(c, "down");
    assert.deepEqual(await order(), ["A", "C", "B"]);
    await move(c, "down");
    assert.deepEqual(await order(), ["A", "B", "C"]);
    const kinds = (await db.pool.query("select kind, reason, created_by from override where target_id = $1 order by created_at", [c])).rows;
    assert.deepEqual(kinds.map((k) => k.kind), ["move_up", "move_up", "move_down", "move_down"]);
    assert.ok(kinds.every((k) => k.created_by === operator && k.reason === "unit"));
  });

  test("a held item moves among the queue it would be in, and takes its place once released", async () => {
    await item("A", "Queued", 1);
    await item("B", "Queued", 2);
    const c = await item("C", "Queued", 3, "held = true");
    await withTx(db.pool, (cl) => moveInQueue(cl, c, "up", { reason: "unit", createdBy: operator }));
    assert.deepEqual(await order(), ["A", "B"]);
    await db.pool.query("update item set held = false where id = $1", [c]);
    assert.deepEqual(await order(), ["A", "C", "B"]);
  });

  test("a move ends with its override, and the item goes back to its board place", async () => {
    await item("A", "Queued", 1);
    const b = await item("B", "Queued", 2);
    await withTx(db.pool, (cl) => moveInQueue(cl, b, "up", { reason: "unit", createdBy: operator }));
    assert.deepEqual(await order(), ["B", "A"]);
    await db.pool.query("update override set cleared_at = now()");
    assert.deepEqual(await order(), ["A", "B"]);
  });

  test("moving an item that isn't in the queue throws", async () => {
    const n = await item("N", "NotReady", 1);
    await assert.rejects(withTx(db.pool, (cl) => moveInQueue(cl, n, "up", { reason: "unit", createdBy: operator })), /isn't in the factory queue/);
  });

  const move = (id: string, dir: "up" | "down") => withTx(db.pool, (cl) => moveInQueue(cl, id, dir, { reason: "unit", createdBy: operator }));

  test("a move steps one place when two backlog sources' ranks tie", async () => {
    const other = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit-2') returning id")).rows[0].id;
    // Fresh ids each round, since the tie between two rank-1 items falls to their ids.
    for (let round = 0; round < 12; round++) {
      await db.pool.query("truncate item, override cascade");
      await item("A", "Queued", 1);
      await item("X", "Queued", 1, "", other);
      const c = await item("C", "Queued", 2);
      const before = await order();
      await move(c, "up");
      assert.deepEqual(await order(), [before[0], "C", before[1]], `round ${round}`);
      await move(c, "up");
      assert.deepEqual(await order(), ["C", ...before.slice(0, 2)], `round ${round}`);
      await move(c, "down");
      await move(c, "down");
      assert.deepEqual(await order(), [...before.slice(0, 2), "C"], `round ${round}`);
      const a = before[0] === "A" ? (await db.pool.query("select id from item where external_id = 'A'")).rows[0].id : null;
      if (a) {
        await move(a, "down");
        assert.deepEqual(await order(), [before[1], "A", "C"], `round ${round}`);
      }
    }
  });

  test("an item with no board rank moves down past another one", async () => {
    await item("A", "Queued", 1);
    const n = await item("N", "Queued", null);
    await item("M", "Queued", null);
    const first = await order();
    const top = first[1] === "N" ? n : (await db.pool.query("select id from item where external_id = 'M'")).rows[0].id;
    await move(top, "down");
    assert.deepEqual(await order(), ["A", first[2], first[1]]);
    await move(top, "up");
    await move(top, "up");
    assert.deepEqual(await order(), [first[1], "A", first[2]]);
  });

  test("an item moves back and forth between the same two many times and still lands between them", async () => {
    await item("A", "Queued", 1);
    await item("B", "Queued", 2);
    const c = await item("C", "Queued", 3);
    const d = await item("D", "Queued", 4);
    // C and D swap places over and over inside the gap between A and B, halving it each time.
    await move(c, "up");
    await move(d, "up");
    await move(d, "up");
    assert.deepEqual(await order(), ["A", "D", "C", "B"]);
    for (let i = 0; i < 80; i++) {
      await move(i % 2 ? d : c, "up");
      assert.deepEqual(await order(), i % 2 ? ["A", "D", "C", "B"] : ["A", "C", "D", "B"], `move ${i}`);
    }
  });
  test("a moved item keeps its place when a board change shifts it and the items around it", async () => {
    const a = await item("A", "Queued", 3);
    const b = await item("B", "Queued", 4);
    const c = await item("C", "Queued", 5);
    await move(c, "up");
    assert.deepEqual(await order(), ["A", "C", "B"]);
    // A new issue goes to the top of the board, and every rank below it grows by one.
    for (const [id, rank] of [[a, 4], [b, 5], [c, 6]] as const) await db.pool.query("update item set backlog_rank = $2 where id = $1", [id, rank]);
    assert.deepEqual(await order(), ["A", "C", "B"]);
    // An issue above them leaves the board, and every rank shrinks by two.
    for (const [id, rank] of [[a, 2], [b, 3], [c, 4]] as const) await db.pool.query("update item set backlog_rank = $2 where id = $1", [id, rank]);
    assert.deepEqual(await order(), ["A", "C", "B"]);
  });

  // PBI 311: a move holds its item next to the item it passed, whatever else the board does (PBI 514).
  const ranks = async (r: [string, number][]) => {
    for (const [id, rank] of r) await db.pool.query("update item set backlog_rank = $2 where id = $1", [id, rank]);
    await withTx(db.pool, (cl) => keepMovesInPlace(cl));
  };
  const moveOf = async (id: string) => (await db.pool.query<{ cleared_at: Date | null; cleared_cause: string | null; passed: string | null }>(
    "select cleared_at, cleared_cause, value->>'passed' as passed from override where target_id = $1 order by created_at desc limit 1", [id],
  )).rows[0];

  test("a move records the item it passed", async () => {
    await item("A", "Queued", 1);
    const b = await item("B", "Queued", 2);
    const c = await item("C", "Queued", 3);
    await move(c, "up");
    assert.equal((await moveOf(c)).passed, b);
  });

  test("a moved-up item stays ahead of the item it passed when a new issue lands between them", async () => {
    const a = await item("A", "Queued", 1);
    const b = await item("B", "Queued", 2);
    const c = await item("C", "Queued", 3);
    await move(c, "up");
    await item("X", "Queued", 3);
    await ranks([[a, 1], [b, 2], [c, 4]]);
    assert.deepEqual(await order(), ["A", "C", "B", "X"]);
    // A second poll of the same board changes nothing.
    await ranks([]);
    assert.deepEqual(await order(), ["A", "C", "B", "X"]);
    assert.equal((await moveOf(c)).cleared_at, null);
  });

  test("a moved-down item stays behind the item it passed when new issues land between them", async () => {
    const a = await item("A", "Queued", 1);
    const b = await item("B", "Queued", 2);
    const c = await item("C", "Queued", 3);
    await move(a, "down");
    await item("X", "Queued", 2);
    await item("Y", "Queued", 3);
    await ranks([[a, 1], [b, 4], [c, 5]]);
    assert.deepEqual(await order(), ["X", "Y", "B", "A", "C"]);
  });

  test("an item not yet Queued that sits just ahead of the passed item doesn't come between them once Queued", async () => {
    await item("A", "Queued", 1);
    const y = await item("Y", "Eligible", 2);
    const b = await item("B", "Queued", 3);
    const c = await item("C", "Queued", 4);
    await move(c, "up");
    await ranks([[c, 6]]);
    await db.pool.query("update item set state = 'Queued' where id = $1", [y]);
    assert.deepEqual(await order(), ["A", "Y", "C", "B"]);
    assert.equal((await moveOf(c)).passed, b);
  });

  test("a move whose passed item left the queue keeps its place as before", async () => {
    const a = await item("A", "Queued", 1);
    const b = await item("B", "Queued", 2);
    const c = await item("C", "Queued", 3);
    await move(c, "up");
    await db.pool.query("update item set state = 'Abandoned' where id = $1", [b]);
    await ranks([]);
    assert.deepEqual(await order(), ["A", "C"]);
    assert.equal((await moveOf(c)).cleared_at, null);
  });

  test("a Move up pressed on an item already at the top keeps its hold on the item it passed", async () => {
    const a = await item("A", "Queued", 1);
    const b = await item("B", "Queued", 2);
    const c = await item("C", "Queued", 3);
    await move(c, "up");
    await move(c, "up");
    await move(c, "up");
    assert.deepEqual(await order(), ["C", "A", "B"]);
    assert.equal((await moveOf(c)).passed, a);
    await item("X", "Queued", 3);
    await item("Y", "Queued", 4);
    await ranks([[a, 1], [b, 2], [c, 5]]);
    assert.deepEqual(await order(), ["C", "A", "B", "X", "Y"]);
  });

  test("two moves that each passed the other settle once, and a poll of an unchanged board writes nothing", async () => {
    await item("A", "Queued", 1);
    const b = await item("B", "Queued", 2);
    const c = await item("C", "Queued", 3);
    await move(c, "up");
    await move(b, "up");
    assert.deepEqual(await order(), ["A", "B", "C"]);
    const values = async () => (await db.pool.query<{ v: string }>(
      "select value::text as v from override where kind in ('move_up', 'move_down') order by id",
    )).rows.map((r) => r.v);
    const before = await values();
    for (let i = 0; i < 3; i++) await ranks([]);
    assert.deepEqual(await values(), before);
    assert.deepEqual(await order(), ["A", "B", "C"]);
  });

  const activeMoves = async (id: string) => (await db.pool.query<{ kind: string }>(
    "select kind from override where target_id = $1 and kind in ('move_up', 'move_down') and cleared_at is null", [id],
  )).rows.map((r) => r.kind);

  test("moving an item back where the board has it keeps both moves active", async () => {
    const a = await item("A", "Queued", 1);
    const b = await item("B", "Queued", 2);
    await item("C", "Queued", 3);
    await move(a, "down");
    await move(a, "up");
    assert.deepEqual(await order(), ["A", "B", "C"]);
    await ranks([]);
    assert.deepEqual(await order(), ["A", "B", "C"]);
    const latest = await moveOf(a);
    assert.equal(latest.cleared_at, null);
    assert.equal(latest.passed, b);
    assert.deepEqual((await activeMoves(a)).sort(), ["move_down", "move_up"]);
  });

});

describe("claim keys (PBI 320)", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  let source: string;

  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db?.stop();
  });
  beforeEach(async () => {
    await db.pool.query(`truncate item, backlog_source, override, "user" cascade`);
    source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit') returning id")).rows[0].id;
  });

  async function item(name: string, state: string, rank: number, priority: number | null, deps: string[] = []): Promise<string> {
    return (await db.pool.query<{ id: string }>(
      "insert into item (source_id, external_id, title, state, backlog_rank, board_priority, blocked_by) values ($1, $2, $2, $3, $4, $5, $6) returning id",
      [source, name, state, rank, priority, deps],
    )).rows[0].id;
  }
  /** An open run at `stage`, with an open PR, and the stages before it passed. */
  async function inLoop(id: string, stage: string, passed: string[] = []): Promise<void> {
    const run = (await db.pool.query<{ id: string }>(
      "insert into run (item_id, run_number, next_stage, pr_number, pr_url) values ($1, 1, $2, 7, 'https://github.com/o/r/pull/7') returning id", [id, stage],
    )).rows[0].id;
    for (const [i, s] of passed.entries()) {
      const attempt = passed.slice(0, i).filter((p) => p === s).length + 1;
      await db.pool.query("insert into stage_run (run_id, stage_id, attempt, status) values ($1, $2, $3, 'passed')", [run, s, attempt]);
    }
  }
  const order = async () => (await nextUp(db.pool, 10)).map((r) => r.external_id);

  test("an item with no priority read yet counts as 3, and priority comes before the board order", async () => {
    await item("A", "Queued", 1, 4);
    await item("B", "Queued", 2, null);
    await item("C", "Queued", 3, 2);
    assert.deepEqual(await order(), ["C", "B", "A"]);
  });

  test("the final-stage group comes first, ordered by its own priority", async () => {
    await item("A", "Queued", 1, 1);
    await inLoop(await item("F", "Queued", 2, 5), "address", ["pr-review"]);
    await inLoop(await item("G", "Queued", 3, 2), "address", ["pr-review"]);
    assert.deepEqual(await order(), ["G", "F", "A"]);
    const keys = await claimKeys(db.pool);
    assert.equal([...keys.values()].filter((k) => k.finalStage).length, 2);
  });

  test("only the review loop with an open PR is final-stage", async () => {
    const first = await item("P", "InProgress", 1, 3);
    await inLoop(first, "pr-review");
    const second = await item("Q", "InProgress", 2, 3);
    // A passed address leaves next_stage at address (stageAfter), and the same claim runs the pr-review after it.
    await inLoop(second, "address", ["pr-review", "address"]);
    const green = await item("G", "InProgress", 3, 3);
    await inLoop(green, "green");
    const merged = await item("M", "Accepted", 4, 3);
    await inLoop(merged, "address");
    const keys = await claimKeys(db.pool);
    assert.equal(keys.get(first)?.finalStage, false);
    assert.equal(keys.get(second)?.finalStage, true);
    assert.equal(keys.get(green)?.finalStage, false);
    assert.equal(keys.get(merged)?.finalStage, false);
  });

  test("PBI 494: a Queued item whose address claim ended after green, self-review or open-pr passed is final-stage", async () => {
    const back = ["pr-review", "address", "green"];
    const afterGreen = await item("G", "Queued", 1, 5);
    await inLoop(afterGreen, "self-review", back);
    const afterReview = await item("S", "Queued", 2, 5);
    await inLoop(afterReview, "open-pr", [...back, "self-review"]);
    const afterOpenPr = await item("O", "Queued", 3, 5);
    await inLoop(afterOpenPr, "pr-review", [...back, "self-review", "open-pr"]);
    await item("B", "Queued", 4, 1);
    const keys = await claimKeys(db.pool);
    for (const id of [afterGreen, afterReview, afterOpenPr]) assert.equal(keys.get(id)?.finalStage, true);
    assert.deepEqual(await order(), ["G", "S", "O", "B"]);
  });

  test("PBI 515: an addressed item Queued at pr-review while CI on its fix runs keeps its final-stage place", async () => {
    const a = await item("A", "Queued", 2, 5);
    await inLoop(a, "pr-review", ["pr-review", "address", "pr-review"]);
    await item("B", "Queued", 1, 1);
    assert.equal((await claimKeys(db.pool)).get(a)?.finalStage, true);
    assert.deepEqual(await order(), ["A", "B"]);
  });

  test("PBI 494: a first claim's run with its PR open, back at green or past open-pr, isn't final-stage", async () => {
    const first = ["understand", "specify", "sign-off", "red", "green", "self-review", "open-pr"];
    const ended = await item("F", "Queued", 2, 5);
    await inLoop(ended, "pr-review", first);
    const reviewing = await item("P", "Queued", 5, 5);
    await inLoop(reviewing, "pr-review", [...first, "pr-review"]);
    const backQueued = await item("Q", "Queued", 3, 5);
    await inLoop(backQueued, "self-review", [...first, "green"]);
    const backRunning = await item("R", "InProgress", 4, 5);
    await inLoop(backRunning, "green", first);
    await item("B", "Queued", 1, 1);
    const keys = await claimKeys(db.pool);
    for (const id of [ended, backQueued, backRunning, reviewing]) assert.equal(keys.get(id)?.finalStage, false);
    assert.deepEqual(await order(), ["B", "F", "Q", "P"]);
  });

  test("PBI 494: an item InProgress at the green, self-review or open-pr that address runs again is final-stage", async () => {
    const back = ["pr-review", "address"];
    const atGreen = await item("G", "InProgress", 1, 5);
    await inLoop(atGreen, "green", back);
    const afterGreen = await item("S", "InProgress", 2, 5);
    await inLoop(afterGreen, "self-review", [...back, "green"]);
    const afterReview = await item("O", "InProgress", 3, 5);
    await inLoop(afterReview, "open-pr", [...back, "green", "self-review"]);
    const keys = await claimKeys(db.pool);
    for (const id of [atGreen, afterGreen, afterReview]) assert.equal(keys.get(id)?.finalStage, true);
  });

  test("PBI 494: a failed address attempt, CI failing on a commit it didn't change, still counts", async () => {
    const a = await item("A", "Queued", 2, 5);
    await inLoop(a, "self-review", ["pr-review", "green"]);
    const run = (await db.pool.query<{ id: string }>("select id from run where item_id = $1", [a])).rows[0].id;
    await db.pool.query("insert into stage_run (run_id, stage_id, attempt, status) values ($1, 'address', 1, 'failed')", [run]);
    await item("B", "Queued", 1, 1);
    assert.equal((await claimKeys(db.pool)).get(a)?.finalStage, true);
    assert.deepEqual(await order(), ["A", "B"]);
  });

  test("PBI 494: an item at red, green, self-review or open-pr before its PR first opened isn't final-stage", async () => {
    const ids: string[] = [];
    for (const stage of ["red", "green", "self-review", "open-pr"]) {
      for (const state of ["Queued", "InProgress"]) {
        const id = await item(`${stage}-${state}`, state, ids.length + 1, 1);
        await db.pool.query("insert into run (item_id, run_number, next_stage) values ($1, 1, $2)", [id, stage]);
        ids.push(id);
      }
    }
    const keys = await claimKeys(db.pool);
    for (const id of ids) assert.equal(keys.get(id)?.finalStage, false);
  });

  test("an item a final-stage item depends on, through another, joins the group with its priority", async () => {
    const a = await item("A", "InReview", 1, 2, ["E"]);
    await inLoop(a, "address");
    await item("E", "Queued", 2, 5, ["D"]);
    const d = await item("D", "Queued", 3, 5);
    await item("X", "Queued", 4, 1);
    assert.deepEqual(await order(), ["D", "X"]);
    assert.deepEqual(await claimKeys(db.pool, [d]), new Map([[d, {
      own: 5, priority: 2, finalStage: true, priorityFrom: { id: a, externalId: "A" }, finalStageFrom: { id: a, externalId: "A" }, bug: false, startNowFrom: [], startNow: false, place: 2,
    }]]));
  });

  test("PBI 407: an item in FeatureChangeRequest passes the group and priority on, as an item in SignOff does", async () => {
    const a = await item("A", "InReview", 1, 2, ["B", "S"]);
    await inLoop(a, "address");
    const b = await item("B", "FeatureChangeRequest", 2, 5, ["D"]);
    await item("S", "SignOff", 3, 5, ["T"]);
    const d = await item("D", "Queued", 4, 5);
    const t = await item("T", "Queued", 5, 5);
    await item("X", "Queued", 6, 1);
    assert.deepEqual(await order(), ["D", "T", "X"]);
    const lent = { own: 5, priority: 2, finalStage: true, priorityFrom: { id: a, externalId: "A" }, finalStageFrom: { id: a, externalId: "A" }, bug: false, startNowFrom: [], startNow: false, place: 2 };
    const keys = await claimKeys(db.pool, [b, d, t]);
    assert.deepEqual(keys.get(b), lent);
    assert.deepEqual(keys.get(d), lent);
    assert.deepEqual(keys.get(t), lent);
  });

  test("outside the group an item takes the highest priority of the items that depend on it, never a lower one", async () => {
    const h = await item("H", "Queued", 1, 1, ["D"]);
    await item("L", "Queued", 2, 5, ["D", "K"]);
    await item("X", "Queued", 3, 2);
    const d = await item("D", "Queued", 4, 4);
    const k = await item("K", "Queued", 5, 3);
    assert.deepEqual(await order(), ["D", "X", "K"]);
    const keys = await claimKeys(db.pool, [d, k]);
    assert.deepEqual(keys.get(d), { own: 4, priority: 1, finalStage: false, priorityFrom: { id: h, externalId: "H" }, finalStageFrom: null, bug: false, startNowFrom: [], startNow: false, place: 2 });
    assert.deepEqual(keys.get(k), { own: 3, priority: 3, finalStage: false, priorityFrom: null, finalStageFrom: null, bug: false, startNowFrom: [], startNow: false, place: 2 });
  });

  test("a Done dependent lends nothing, and a cycle of dependencies ends", async () => {
    const a = await item("A", "Done", 1, 1, ["D"]);
    await inLoop(a, "address");
    await item("B", "Queued", 2, 2, ["C"]);
    const c = await item("C", "Queued", 3, 4, ["B"]);
    const d = await item("D", "Queued", 4, 5);
    const keys = await claimKeys(db.pool);
    assert.deepEqual(keys.get(d), { own: 5, priority: 5, finalStage: false, priorityFrom: null, finalStageFrom: null, bug: false, startNowFrom: [], startNow: false, place: 2 });
    assert.equal(keys.get(c)?.priority, 2);
  });

  // PBI 378: the board's "bug" label, as the poller writes it to bug_label.
  const bug = (id: string) => db.pool.query("update item set bug_label = true where id = $1", [id]);
  /** An answered NeedsInput item. */
  async function answered(id: string): Promise<void> {
    await db.pool.query("insert into question (item_id, kind, body, answer) values ($1, 'needs_input', 'q', 'a')", [id]);
  }

  test("PBI 514: a final-stage bug item comes before every final-stage item without the label, whatever their priorities", async () => {
    await inLoop(await item("A", "Queued", 1, 1), "address", ["pr-review"]);
    await inLoop(await item("C", "Queued", 2, 2), "address", ["pr-review"]);
    const b = await item("B", "Queued", 3, 2);
    await inLoop(b, "address", ["pr-review"]);
    await bug(b);
    await item("X", "Queued", 4, 1);
    assert.deepEqual(await order(), ["B", "A", "C", "X"]);
    assert.equal((await claimKeys(db.pool, [b])).get(b)?.bug, true);
  });

  test("PBI 514: outside the group, bug items come before every other item, answered ones included", async () => {
    const n = await item("N", "NeedsInput", 1, 1);
    await answered(n);
    await item("A", "Queued", 2, 1);
    await bug(await item("B", "Queued", 3, 1));
    const m = await item("M", "NeedsInput", 4, 2);
    await answered(m);
    await item("P", "Queued", 5, 2);
    await bug(await item("Q", "Queued", 6, 2));
    assert.deepEqual(await order(), ["B", "Q", "N", "A", "M", "P"]);
  });

  /** Makes `id` the bug item of a break on main, cleared at `cleared` or standing when null (PBI 255). */
  async function bugOfBreak(id: string, cleared: Date | null): Promise<void> {
    const repo = (await db.pool.query<{ id: string }>(
      "insert into repo (host_adapter, url) values ('fake', $1) returning id", [`https://github.com/acme/w-${id}`])).rows[0].id;
    await db.pool.query(
      "insert into main_break (repo_id, branch, merge_sha, bug_item_id, cleared_at, cleared_sha) values ($1, 'main', $2, $3, $4, $5)",
      [repo, `m-${id}`, id, cleared, cleared ? "g" : null]);
  }

  test("#1058: a cleared break's bug item is ordered as a bug item: after a higher-priority bug item, before items without the label", async () => {
    await item("A", "Queued", 1, 3);
    await bug(await item("P1", "Queued", 2, 1));
    const b = await item("BUG", "Queued", 3, 3);
    await bugOfBreak(b, new Date());
    assert.deepEqual(await order(), ["P1", "BUG", "A"]);
    assert.equal((await claimKeys(db.pool, [b])).get(b)?.bug, true);
  });

  test("#1058: a standing break's bug item still comes before every bug item", async () => {
    await bug(await item("P1", "Queued", 1, 1));
    await bugOfBreak(await item("BUG", "Queued", 2, 3), null);
    assert.deepEqual(await order(), ["BUG", "P1"]);
  });

  test("PBI 514: bug items at priorities 3 to 5 come before every item without the label", async () => {
    for (const p of [3, 4, 5]) {
      await item(`A${p}`, "Queued", p * 10, p);
      await bug(await item(`B${p}`, "Queued", p * 10 + 1, p));
    }
    assert.deepEqual(await order(), ["B3", "B4", "B5", "A3", "A4", "A5"]);
  });

  test("PBI 491: Move up doesn't take an item past a bug item at priority 3", async () => {
    await bug(await item("B", "Queued", 1, 3));
    const a = await item("A", "Queued", 2, 3);
    const op = (await db.pool.query<{ id: string }>(
      `insert into "user" (issuer, subject, github_login, role) values ('https://login.example.com', 'op', 'op', 'operator') returning id`,
    )).rows[0].id;
    await withTx(db.pool, (tx) => moveInQueue(tx, a, "up", { reason: "unit", createdBy: op }));
    assert.deepEqual(await order(), ["B", "A"]);
  });

  test("PBI 1080: an item an unfinished bug item depends on is ordered among the bug items, without the label", async () => {
    const h = await item("H", "Queued", 1, 1, ["D"]);
    await bug(h);
    const d = await item("D", "Queued", 2, 4);
    await item("X", "Queued", 3, 1);
    await bug(await item("Y", "Queued", 4, 1));
    const e = await item("E", "Queued", 5, 4);
    await item("K", "Queued", 6, 1, ["E"]);
    assert.deepEqual(await order(), ["D", "Y", "X", "E"]);
    assert.equal((await claimKeys(db.pool, [d])).get(d)?.bug, false);
    await bug(e);
    assert.deepEqual(await order(), ["D", "Y", "E", "X"]);
    await db.pool.query("update item set state = 'Done' where id = $1", [h]);
    assert.deepEqual(await order(), ["Y", "E", "X", "D"]);
  });

  test("PBI 1080: a bug item's reach follows the chain through another item", async () => {
    await bug(await item("H", "Queued", 1, 5, ["E"]));
    await item("E", "Queued", 2, 5, ["D"]);
    await item("D", "Queued", 3, 5);
    await item("X", "Queued", 4, 1);
    assert.deepEqual(await order(), ["D", "X"]);
  });

  // #1734: the board's "data-collection" label, as the poller writes it to data_collection_label.
  const collects = (id: string) => db.pool.query("update item set data_collection_label = true where id = $1", [id]);

  test("#1734: data collection items come after the bug items and before every other item, a final-stage one included", async () => {
    await item("X", "Queued", 1, 1);
    await inLoop(await item("F", "Queued", 2, 1), "address", ["pr-review"]);
    await collects(await item("D5", "Queued", 3, 5));
    await collects(await item("D4", "Queued", 4, 4));
    const g = await item("G", "Queued", 5, 5);
    await inLoop(g, "address", ["pr-review"]);
    await collects(g);
    await bug(await item("B", "Queued", 6, 5));
    assert.deepEqual(await order(), ["B", "G", "D4", "D5", "F", "X"]);
  });

  test("#1734: an item with both labels is ordered among the bug items by priority", async () => {
    await bug(await item("B4", "Queued", 1, 4));
    const c = await item("C", "Queued", 2, 3);
    await bug(c);
    await collects(c);
    await bug(await item("B2", "Queued", 3, 2));
    await collects(await item("D", "Queued", 4, 1));
    assert.deepEqual(await order(), ["B2", "C", "B4", "D"]);
  });

  test("#1734: an item an unfinished data collection item depends on, down the chain, is ordered among the data collection items", async () => {
    await item("X", "Queued", 1, 1);
    const h = await item("H", "Failed", 2, 5, ["E"]);
    await collects(h);
    await item("E", "Queued", 3, 5, ["D"]);
    await item("D", "Queued", 4, 5);
    await collects(await item("Q", "Queued", 5, 3));
    assert.deepEqual(await order(), ["Q", "D", "X"]);
    await bug(await item("K", "Queued", 6, 5, ["D"]));
    assert.deepEqual(await order(), ["D", "Q", "X"]);
    await db.pool.query("update item set state = 'Done' where external_id in ('H', 'K')");
    assert.deepEqual(await order(), ["Q", "X", "D"]);
  });

  test("#1734: a data collection item's claim key says when it's claimed earlier than its label puts it", async () => {
    await bug(await item("B", "Queued", 1, 5));
    const d = await item("D", "Queued", 2, 2);
    await collects(d);
    const k = await item("K", "Queued", 3, 5, ["E"]);
    await bug(k);
    await item("E", "Queued", 4, 5, ["D"]);
    const s = await item("S", "Queued", 5, 5, ["D"]);
    const op = (await db.pool.query<{ id: string }>(
      `insert into "user" (issuer, subject, github_login, role) values ('https://login.example.com', 'op', 'op', 'operator') returning id`,
    )).rows[0].id;
    const startNow = (id: string) => setOverride(db.pool, { scope: "item", targetId: id, kind: "start_now", reason: "unit", createdBy: op, expiresAt: null });
    const claimed = async () => {
      const key = (await claimKeys(db.pool, [d])).get(d)!;
      return { order: await order(), place: key.place, startNow: key.startNow, floor: placeLine(key, true) };
    };
    // An unfinished bug item depends on it, down a chain.
    assert.deepEqual(await claimed(), { order: ["D", "B"], place: 0, startNow: false, floor: null });
    await db.pool.query("update item set state = 'Done' where id = $1", [k]);
    assert.deepEqual(await claimed(), { order: ["B", "D"], place: 1, startNow: false, floor: "right after the bugs" });
    // An item marked Start now depends on it.
    await startNow(s);
    assert.deepEqual(await claimed(), { order: ["D", "B"], place: 1, startNow: true, floor: null });
    await db.pool.query("update item set state = 'Done' where id = $1", [s]);
    assert.deepEqual(await claimed(), { order: ["B", "D"], place: 1, startNow: false, floor: "right after the bugs" });
    // It's marked Start now itself.
    await startNow(d);
    assert.deepEqual(await claimed(), { order: ["D", "B"], place: 1, startNow: true, floor: null });
  });

  test("#1734: Move up takes an item past one with the same place, both labels or the bug label alone, and never past a data collection item", async () => {
    const op = (await db.pool.query<{ id: string }>(
      `insert into "user" (issuer, subject, github_login, role) values ('https://login.example.com', 'op', 'op', 'operator') returning id`,
    )).rows[0].id;
    const up = (id: string) => withTx(db.pool, (tx) => moveInQueue(tx, id, "up", { reason: "unit", createdBy: op }));
    await bug(await item("B", "Queued", 1, 3));
    const c = await item("C", "Queued", 2, 3);
    await bug(c);
    await collects(c);
    await collects(await item("D", "Queued", 3, 3));
    const x = await item("X", "Queued", 4, 3);
    await up(c);
    await up(x);
    assert.deepEqual(await order(), ["C", "B", "D", "X"]);
  });

  test("Move up doesn't take an item past a bug item at claim priority 1", async () => {
    await bug(await item("B", "Queued", 1, 1));
    const c = await item("C", "Queued", 2, 1);
    const op = (await db.pool.query<{ id: string }>(
      `insert into "user" (issuer, subject, github_login, role) values ('https://login.example.com', 'op', 'op', 'operator') returning id`,
    )).rows[0].id;
    await withTx(db.pool, (tx) => moveInQueue(tx, c, "up", { reason: "unit", createdBy: op }));
    assert.deepEqual(await order(), ["B", "C"]);
  });
});

// PBI 514: bug items first, then the final-stage group, then priority, then answered items, then the oldest issue.
describe("claim order by issue age (PBI 514)", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  let source: string;
  let operator: string;

  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db?.stop();
  });
  beforeEach(async () => {
    await db.pool.query(`truncate item, backlog_source, override, "user" cascade`);
    source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit') returning id")).rows[0].id;
    operator = (await db.pool.query<{ id: string }>(
      `insert into "user" (issuer, subject, github_login, role) values ('https://login.example.com', 'op', 'op', 'operator') returning id`,
    )).rows[0].id;
  });

  const base = Date.parse("2026-09-01T09:00:00Z");
  /** An item whose issue was created `minute` minutes after the base time, at board rank `rank`. */
  async function item(name: string, opts: { minute: number; rank: number; p?: number; bug?: boolean; state?: string }): Promise<string> {
    return (await db.pool.query<{ id: string }>(
      `insert into item (source_id, external_id, title, state, backlog_rank, board_priority, bug_label, issue_created_at)
       values ($1, $2, $2, $3, $4, $5, $6, $7) returning id`,
      [source, name, opts.state ?? "Queued", opts.rank, opts.p ?? 3, opts.bug ?? false, new Date(base + opts.minute * 60_000)],
    )).rows[0].id;
  }
  async function inLoop(id: string): Promise<void> {
    const run = (await db.pool.query<{ id: string }>(
      "insert into run (item_id, run_number, next_stage, pr_number, pr_url) values ($1, 1, 'address', 7, 'https://github.com/o/r/pull/7') returning id", [id],
    )).rows[0].id;
    await db.pool.query("insert into stage_run (run_id, stage_id, attempt, status) values ($1, 'pr-review', 1, 'passed')", [run]);
  }
  const order = async () => (await nextUp(db.pool, 20)).map((r) => r.external_id);
  const move = (id: string, dir: "up" | "down") => withTx(db.pool, (c) => moveInQueue(c, id, dir, { reason: "unit", createdBy: operator }));
  const rank = async (r: [string, number][]) => {
    for (const [id, n] of r) await db.pool.query("update item set backlog_rank = $2 where id = $1", [id, n]);
    await withTx(db.pool, (c) => keepMovesInPlace(c));
  };

  test("a bug item comes before every item without the label, whatever its group or priority", async () => {
    await inLoop(await item("F", { minute: 0, rank: 1, p: 1 }));
    await item("A", { minute: 1, rank: 2, p: 1 });
    await item("B", { minute: 2, rank: 3, p: 5, bug: true });
    assert.deepEqual(await order(), ["B", "F", "A"]);
  });

  test("among bug items and among the rest, the final-stage group comes first, then priority", async () => {
    await item("N2", { minute: 0, rank: 1, p: 2 });
    await inLoop(await item("G3", { minute: 1, rank: 2, p: 3 }));
    await item("B1", { minute: 2, rank: 3, p: 1, bug: true });
    await inLoop(await item("F5", { minute: 3, rank: 4, p: 5, bug: true }));
    assert.deepEqual(await order(), ["F5", "B1", "G3", "N2"]);
  });

  test("within one bug label, group and priority, the older issue comes first, whatever the board's order", async () => {
    await item("A", { minute: 2, rank: 1 });
    await item("B", { minute: 0, rank: 2 });
    await item("C", { minute: 1, rank: 3 });
    assert.deepEqual(await order(), ["B", "C", "A"]);
  });

  test("an answered item still comes before a Queued one with an older issue", async () => {
    await item("Q", { minute: 0, rank: 1 });
    const n = await item("N", { minute: 1, rank: 2, state: "NeedsInput" });
    await db.pool.query("insert into question (item_id, kind, body, answer) values ($1, 'needs_input', 'q', 'a')", [n]);
    assert.deepEqual(await order(), ["N", "Q"]);
  });

  test("a move holds when the board is reordered, however the board puts the two items", async () => {
    const a = await item("A", { minute: 0, rank: 3 });
    const b = await item("B", { minute: 1, rank: 2 });
    const c = await item("C", { minute: 2, rank: 1 });
    await move(c, "up");
    assert.deepEqual(await order(), ["A", "C", "B"]);
    await rank([[b, 1], [a, 2], [c, 3]]);
    assert.deepEqual(await order(), ["A", "C", "B"]);
    const o = (await db.pool.query("select cleared_at from override where target_id = $1", [c])).rows[0];
    assert.equal(o.cleared_at, null);
  });

  test("a move down holds when the board puts the passed item behind it, and nothing ends it", async () => {
    const a = await item("A", { minute: 0, rank: 1 });
    const b = await item("B", { minute: 1, rank: 2 });
    await item("C", { minute: 2, rank: 3 });
    await move(a, "down");
    assert.deepEqual(await order(), ["B", "A", "C"]);
    await rank([[a, 3], [b, 1]]);
    await rank([[a, 1], [b, 3]]);
    assert.deepEqual(await order(), ["B", "A", "C"]);
    const o = (await db.pool.query("select cleared_at, cleared_cause from override where target_id = $1", [a])).rows[0];
    assert.equal(o.cleared_at, null);
    assert.equal(o.cleared_cause, null);
  });

  test("a move holds when a newer issue joins, and Move down stays among its group", async () => {
    await item("A", { minute: 0, rank: 3 });
    await item("B", { minute: 1, rank: 2 });
    const c = await item("C", { minute: 2, rank: 1 });
    await move(c, "up");
    await item("D", { minute: 9, rank: 0 });
    await rank([]);
    assert.deepEqual(await order(), ["A", "C", "B", "D"]);
    const x = await item("X", { minute: 10, rank: 9, bug: true });
    await move(x, "down");
    assert.deepEqual(await order(), ["X", "A", "C", "B", "D"]);
  });

  test("a move down past the last item of its group and a move up to the front each land at the group's end", async () => {
    const a = await item("A", { minute: 0, rank: 1 });
    await item("B", { minute: 1, rank: 2 });
    const c = await item("C", { minute: 2, rank: 3 });
    await move(a, "down");
    await move(a, "down");
    assert.deepEqual(await order(), ["B", "C", "A"]);
    await move(c, "up");
    assert.deepEqual(await order(), ["C", "B", "A"]);
  });
});
