import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { withTx } from "../store/db.ts";
import { deadCellMessage, overrideItem, transitionItem } from "../store/items.ts";
import { dbTest, startTestDb } from "../store/test-db.ts";
import { stallMessage } from "../scheduler/stall.ts";
import { floor, itemStanding, tokenBanner, withOutOfScopeTests } from "./reads.ts";

describe("tokenBanner", () => {
  const day = 86_400_000;
  test("shows within 30 days of the token's 365-day life, and not before", () => {
    const now = Date.parse("2027-11-01T00:00:00Z");
    assert.match(tokenBanner({ CLAUDE_TOKEN_CREATED_AT: new Date(now - 340 * day).toISOString() }, now) ?? "", /expires in 25 days/);
    assert.equal(tokenBanner({ CLAUDE_TOKEN_CREATED_AT: new Date(now - 300 * day).toISOString() }, now), null);
    assert.equal(tokenBanner({}, now), null);
  });
});

describe("floor's last agent message (PBI 719)", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db?.stop();
  });

  test("skips the factory's note on an attempt whose dead cell's exit code and output it gives, as it skips the plain lease note", async () => {
    const source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit') returning id")).rows[0].id;
    const item = (await db.pool.query<{ id: string }>("insert into item (source_id, external_id, title, state) values ($1, '1', 't', 'InProgress') returning id", [source])).rows[0].id;
    const run = (await db.pool.query<{ id: string }>("insert into run (item_id, next_stage) values ($1, 'green') returning id", [item])).rows[0].id;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at, message) values
         ($1, 'red', 1, 'passed', '2026-11-06T08:00:00Z', '2026-11-06T08:05:00Z', 'Wrote the step definitions'),
         ($1, 'green', 1, 'stopped', '2026-11-06T08:10:00Z', '2026-11-06T08:30:00Z', $2)`,
      [run, deadCellMessage({ code: 1, output: "boom\n" })],
    );
    const shown = (await floor(db.pool)).productionLine.find((r) => r.id === item);
    assert.equal(shown?.message, "Wrote the step definitions");
  });

  test("marks the Production Line rows, in flight and queued, and the standing of the items that carry the data-collection label alone (#1733)", async () => {
    const source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit-1733') returning id")).rows[0].id;
    for (const state of ["InProgress", "Queued"]) {
      for (const carries of [true, false]) {
        const id = (await db.pool.query<{ id: string }>(
          "insert into item (source_id, external_id, title, state, data_collection_label) values ($1, $2, 't', $3, $4) returning id",
          [source, `${state}-${carries}`, state, carries])).rows[0].id;
        const row = (await floor(db.pool)).productionLine.find((r) => r.id === id);
        assert.equal(row?.data_collection, carries, `${state}, ${carries}`);
        assert.equal((await itemStanding(db.pool, id, state, false)).dataCollection, carries, `${state}, ${carries}`);
      }
    }
    await db.pool.query("delete from item where source_id = $1", [source]);
  });

  test("marks a Green attempt's test files that no Red attempt of the item, in any run, added or modified, and says when Red's aren't recorded (#536)", async () => {
    const source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit-536') returning id")).rows[0].id;
    const item = (await db.pool.query<{ id: string }>("insert into item (source_id, external_id, title, state) values ($1, '536', 't', 'InProgress') returning id", [source])).rows[0].id;
    const run = async (n: number) => (await db.pool.query<{ id: string }>("insert into run (item_id, next_stage, run_number, ended_at) values ($1, 'red', $2, now()) returning id", [item, n])).rows[0].id;
    const red = (runId: string, attempt: number, status: string, changes: unknown) =>
      db.pool.query("insert into stage_run (run_id, stage_id, attempt, status, test_changes) values ($1, 'red', $2, $3, $4)", [runId, attempt, status, changes === null ? null : JSON.stringify(changes)]);
    const [first, second] = [await run(1), await run(2)];
    await red(first, 1, "failed", [{ path: "a.test.ts", change: "added" }]);
    await red(second, 1, "passed", [{ path: "b.test.ts", change: "modified" }]);
    // A Red attempt still running has nothing to report yet.
    await red(second, 2, "started", null);
    const change = (path: string) => ({ path, change: "modified" as const, explained: false });
    const stages = [
      { stage_id: "red", attempt: 1, test_changes: [change("b.test.ts")], test_changes_unknown: false },
      { stage_id: "green", attempt: 1, test_changes: [change("a.test.ts"), change("b.test.ts")], test_changes_unknown: false },
      { stage_id: "green", attempt: 2, test_changes: [change("a.test.ts"), change("steps/pbi-7.ts")], test_changes_unknown: false },
      // One from before the changes were kept says nothing, and one that ended without reporting them says so.
      { stage_id: "green", attempt: 3, test_changes: null, test_changes_unknown: null },
      { stage_id: "green", attempt: 4, test_changes: null, test_changes_unknown: true },
      { stage_id: "red", attempt: 2, test_changes: null, test_changes_unknown: true },
    ];
    const plain = stages.map(({ stage_id, attempt }) => ({ stage_id, attempt }));
    const rest = [plain[3], { ...plain[4], test_changes_unknown: true }, plain[5]];
    assert.deepEqual(await withOutOfScopeTests(db.pool, item, "536", stages),
      [plain[0], plain[1], { ...plain[2], out_of_scope_tests: [{ ...change("steps/pbi-7.ts"), pbi: "7" }] }, ...rest]);
    // Red pushes before it reports, so one that ended with no record may have put the item's own files on the branch.
    for (const status of ["passed", "failed", "stopped"]) {
      await red(first, 2, status, null);
      assert.deepEqual(await withOutOfScopeTests(db.pool, item, "536", stages),
        [plain[0], plain[1], { ...plain[2], test_scope_unknown: true }, ...rest], status);
      await db.pool.query("delete from stage_run where run_id = $1 and attempt = 2", [first]);
    }
    await db.pool.query("delete from stage_run where run_id = any($1)", [[first, second]]);
    await db.pool.query("delete from run where item_id = $1", [item]);
    await db.pool.query("delete from item where id = $1", [item]);
  });

  test("cuts a passed Specify's message, which is stored whole, to 500 characters (#541)", async () => {
    const source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit-541') returning id")).rows[0].id;
    const item = (await db.pool.query<{ id: string }>("insert into item (source_id, external_id, title, state) values ($1, '541', 't', 'InProgress') returning id", [source])).rows[0].id;
    const run = (await db.pool.query<{ id: string }>("insert into run (item_id, next_stage) values ($1, 'red') returning id", [item])).rows[0].id;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at, message) values
         ($1, 'specify', 1, 'passed', '2026-11-06T08:00:00Z', '2026-11-06T08:05:00Z', $2)`, [run, "x".repeat(600)]);
    assert.equal((await floor(db.pool)).productionLine.find((r) => r.id === item)?.message, "x".repeat(500));
  });

  test("shows a stall-failed attempt's note without its dead cell's exit code and output, which stay on Run detail", async () => {
    const source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit2') returning id")).rows[0].id;
    const item = (await db.pool.query<{ id: string }>("insert into item (source_id, external_id, title, state) values ($1, '2', 't', 'InProgress') returning id", [source])).rows[0].id;
    const run = (await db.pool.query<{ id: string }>("insert into run (item_id, next_stage) values ($1, 'green') returning id", [item])).rows[0].id;
    const output = Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
    const lastProgress = new Date("2026-11-06T08:29:00Z");
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at, message) values
         ($1, 'red', 1, 'passed', '2026-11-06T08:00:00Z', '2026-11-06T08:05:00Z', 'Wrote the step definitions'),
         ($1, 'green', 1, 'failed', '2026-11-06T08:10:00Z', '2026-11-06T08:30:00Z', $2),
         ($1, 'green', 2, 'started', '2026-11-06T08:31:00Z', null, null)`,
      [run, stallMessage("exited", 600_000, lastProgress, { code: 1, output })],
    );
    const shown = (await floor(db.pool)).productionLine.find((r) => r.id === item);
    assert.equal(shown?.message, stallMessage("exited", 600_000, lastProgress));
  });

  test("skips the factory's note on an attempt a withdrawal stopped (PBI 574), as it skips the lease note", async () => {
    const system = { actor: "system", actorId: "test" } as const;
    const source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit3') returning id")).rows[0].id;
    const item = (await db.pool.query<{ id: string }>("insert into item (source_id, external_id, title, state) values ($1, '3', 't', 'InProgress') returning id", [source])).rows[0].id;
    const run = (await db.pool.query<{ id: string }>("insert into run (item_id, next_stage) values ($1, 'open-pr') returning id", [item])).rows[0].id;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at, message) values
         ($1, 'open-pr', 1, 'passed', now() - interval '20 minutes', now() - interval '15 minutes', 'Opened PR 57'),
         ($1, 'pr-review', 1, 'started', now() - interval '10 minutes', null, null)`,
      [run],
    );
    for (const event of ["withdrawn", "requeued", "claimed"] as const) await withTx(db.pool, (c) => transitionItem(c, item, event, system));
    const shown = (await floor(db.pool)).productionLine.find((r) => r.id === item);
    assert.equal(shown?.message, "Opened PR 57");
  });

  test("skips the factory's note on an attempt an operator's stop closed (#1103), once the item is claimed again", async () => {
    const system = { actor: "system", actorId: "test" } as const;
    const source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit1103') returning id")).rows[0].id;
    const item = (await db.pool.query<{ id: string }>("insert into item (source_id, external_id, title, state) values ($1, '1103', 't', 'InProgress') returning id", [source])).rows[0].id;
    const run = (await db.pool.query<{ id: string }>("insert into run (item_id, next_stage) values ($1, 'green') returning id", [item])).rows[0].id;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at, message) values
         ($1, 'red', 1, 'passed', now() - interval '20 minutes', now() - interval '15 minutes', 'Wrote the step definitions'),
         ($1, 'green', 1, 'started', now() - interval '10 minutes', null, null)`,
      [run],
    );
    await withTx(db.pool, (c) => overrideItem(c, item, "Failed", system, "wrong approach"));
    for (const event of ["requeued", "claimed"] as const) await withTx(db.pool, (c) => transitionItem(c, item, event, system));
    const shown = (await floor(db.pool)).productionLine.find((r) => r.id === item);
    assert.equal(shown?.message, "Wrote the step definitions");
  });

  test("skips the factory's note on an attempt a move off the board stopped (PBI 583), once the item is claimed again", async () => {
    const system = { actor: "system", actorId: "test" } as const;
    const source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit4') returning id")).rows[0].id;
    const item = (await db.pool.query<{ id: string }>("insert into item (source_id, external_id, title, state) values ($1, '4', 't', 'InProgress') returning id", [source])).rows[0].id;
    const run = (await db.pool.query<{ id: string }>("insert into run (item_id, next_stage) values ($1, 'green') returning id", [item])).rows[0].id;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at, message) values
         ($1, 'red', 1, 'passed', now() - interval '20 minutes', now() - interval '15 minutes', 'Wrote the step definitions'),
         ($1, 'green', 1, 'started', now() - interval '10 minutes', null, null)`,
      [run],
    );
    for (const event of ["taken_off_board", "claimed"] as const) await withTx(db.pool, (c) => transitionItem(c, item, event, system));
    const shown = (await floor(db.pool)).productionLine.find((r) => r.id === item);
    assert.equal(shown?.message, "Wrote the step definitions");
  });
});

describe("floor's Not ready items on hold (#1623)", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db?.stop();
  });

  test("lists a held Not ready item in notReadyOnHold alone, oldest first, and every other waiting item in waitingOnYou", async () => {
    const source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit-1623') returning id")).rows[0].id;
    const add = async (ext: string, state: string, held: boolean, movedAt: string | null = null) => {
      const id = (await db.pool.query<{ id: string }>("insert into item (source_id, external_id, title, state, held) values ($1, $2, $3, $4, $5) returning id", [source, ext, `Item ${ext}`, state, held])).rows[0].id;
      if (movedAt) await db.pool.query("insert into event (at, actor, actor_id, item_id, kind, payload) values ($1, 'system', 'unit', $2, 'transition', $3)", [movedAt, id, JSON.stringify({ to: state })]);
      return id;
    };
    await add("45", "NotReady", true, "2026-11-06T09:00:00Z");
    const older = await add("46", "NotReady", true, "2026-11-06T08:00:00Z");
    await add("47", "NotReady", false, "2026-11-06T10:00:00Z");
    await add("43", "InReview", true, "2026-11-06T11:00:00Z");

    const held = await floor(db.pool);
    assert.deepEqual(held.notReadyOnHold.map((r) => r.external_id), ["46", "45"]);
    assert.deepEqual(held.notReadyOnHold[0], { id: older, external_id: "46", title: "Item 46", repo: null });
    assert.deepEqual(held.waitingOnYou.map((r) => r.external_id), ["47", "43"]);

    await db.pool.query("update item set held = false where id = $1", [older]);
    const released = await floor(db.pool);
    assert.deepEqual(released.notReadyOnHold.map((r) => r.external_id), ["45"]);
    assert.deepEqual(released.waitingOnYou.map((r) => r.external_id), ["46", "47", "43"]);
  });
});

describe("floor's wait that holds every item back (#1620)", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db?.stop();
  });

  test("gives when the last wait of an open run ends, and null once it has", async () => {
    const source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'waits') returning id")).rows[0].id;
    const item = (await db.pool.query<{ id: string }>("insert into item (source_id, external_id, title, state) values ($1, '1', 't', 'Queued') returning id", [source])).rows[0].id;
    await db.pool.query(
      `insert into run (item_id, run_number, resume_at, ended_at) values
         ($1, 1, '2026-12-05T14:00:00Z', null), ($1, 2, '2026-12-08T09:00:00Z', null), ($1, 3, '2026-12-09T09:00:00Z', '2026-12-05T12:00:00Z'), ($1, 4, null, null)`, [item]);
    const at = async (now: string) => (await floor(db.pool, { now: new Date(now) })).runWaitsUntil;
    assert.deepEqual(await at("2026-12-05T13:20:00Z"), new Date("2026-12-08T09:00:00Z"));
    assert.deepEqual(await at("2026-12-08T08:59:00Z"), new Date("2026-12-08T09:00:00Z"));
    // The scheduler starts items again at the wait's end itself.
    assert.equal(await at("2026-12-08T09:00:00Z"), null);
  });
});
