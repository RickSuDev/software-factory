import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { StoredReadinessCheck } from "./readiness-checks.ts";
import { judgedChecks, JUDGED_SHOWN, readinessEntries, readinessRecords, saveReadinessRecord, type ReadinessRecord } from "./readiness-records.ts";
import { dbTest, startTestDb } from "./test-db.ts";

const at = (h: number) => new Date(Date.UTC(2026, 11, 20, h));
const record = (h: number, over: Partial<ReadinessRecord> = {}): ReadinessRecord => ({
  checkedAt: at(h), verdict: "passed", criteria: [{ line: "Has a title", result: "passed", reason: "It has one." }],
  acceptanceCriteria: [{ text: "It lists", canBeScenario: true, reason: "A test can read it." }], openQuestions: [], ...over,
});

const call = (h: number, over: Partial<StoredReadinessCheck> = {}): StoredReadinessCheck =>
  ({ kind: "judge", model: "m", effort: "medium", tokensIn: 1, tokensOut: 1, costUsd: 0, ranAt: at(h), verdict: { outcome: "passed" }, ...over });

describe("readinessEntries (#528)", () => {
  test("a record joins the judge call of its check, and a check with only one of the two stands alone, in order", () => {
    const [old, split, judged, alone] = [call(1), call(3, { kind: "split" }), call(3), record(2)];
    const both = record(3);
    assert.deepEqual(readinessEntries([old, split, judged], [alone, both]), [
      { at: at(1), call: old }, { at: at(2), record: alone }, { at: at(3), call: split }, { at: at(3), call: judged, record: both },
    ]);
  });

  test("two checks at the same moment keep a record each", () => {
    const [a, b] = [record(1), record(1, { verdict: "failed" })];
    assert.deepEqual(readinessEntries([call(1), call(1)], [a, b]).map((e) => e.record), [a, b]);
  });
});

describe("readiness records (#528)", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  const item = async () => {
    const s = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', gen_random_uuid()::text) returning id")).rows[0].id;
    return (await db.pool.query<{ id: string }>("insert into item (source_id, external_id, title, state) values ($1, '528', 't', 'Eligible') returning id", [s])).rows[0].id;
  };
  before(async () => { db = await startTestDb(); });
  after(async () => { await db.stop(); });

  test("records read back whole, oldest first, for their own item", async () => {
    const id = await item();
    const [later, earlier] = [record(2, { openQuestions: ["How many?"] }), record(1, { verdict: "failed", otherFailures: ["No dod.md"] })];
    await saveReadinessRecord(db.pool, id, later);
    await saveReadinessRecord(db.pool, id, earlier);
    assert.deepEqual(await readinessRecords(db.pool, id), [earlier, later]);
    assert.deepEqual(await readinessRecords(db.pool, await item()), []);
  });

  test("a passed record with no criteria entries is rejected by the save and by the table, and a failed one is kept", async () => {
    const id = await item();
    await assert.rejects(saveReadinessRecord(db.pool, id, record(1, { criteria: [] })), /passed record needs its criteria entries/);
    await assert.rejects(db.pool.query(
      "insert into readiness_record (item_id, checked_at, verdict, criteria, acceptance_criteria, open_questions) values ($1, now(), 'passed', '[]', '[]', '[]')", [id],
    ), /readiness_record_passed_has_criteria/);
    await saveReadinessRecord(db.pool, id, record(1, { verdict: "failed", criteria: [] }));
    assert.equal((await readinessRecords(db.pool, id)).length, 1);
  });

  test("with skipRepeat, only a record that says the same as the item's newest one is left out", async () => {
    const id = await item();
    const failed = (h: number, over: Partial<ReadinessRecord> = {}) => record(h, { verdict: "failed", otherFailures: ["No dod.md\0"], ...over });
    const save = (r: ReadinessRecord, to = id) => saveReadinessRecord(db.pool, to, r, { skipRepeat: true });
    const hours = async (of = id) => (await readinessRecords(db.pool, of)).map((r) => r.checkedAt.getUTCHours());
    await save(failed(1));
    await save(failed(2));
    assert.deepEqual(await hours(), [1]);
    const other = await item();
    await save(failed(2), other);
    assert.deepEqual(await hours(other), [2], "another item's record is no repeat");
    // Each of these differs from the record before it in one field.
    await save(failed(3, { otherFailures: ["No config.yml"] }));
    await save(failed(4, { otherFailures: ["No config.yml"], criteria: [] }));
    await save(failed(5, { otherFailures: ["No config.yml"], criteria: [], acceptanceCriteria: [] }));
    await save(failed(6, { otherFailures: ["No config.yml"], criteria: [], acceptanceCriteria: [], openQuestions: ["How many?"] }));
    await save(failed(7));
    await save(failed(8, { verdict: "passed" }));
    await save(failed(9));
    assert.deepEqual(await hours(), [1, 3, 4, 5, 6, 7, 8, 9], "one that was true before, but not last, is saved again");
    await saveReadinessRecord(db.pool, id, failed(10));
    assert.deepEqual(await hours(), [1, 3, 4, 5, 6, 7, 8, 9, 10], "without skipRepeat a repeat is saved");
  });

  test("the item's own checks leave out splits and proposed children, and one with no record keeps its verdict", async () => {
    assert.deepEqual(await judgedChecks(db.pool, await item(), [call(1), call(2, { kind: "split" }), call(3, { child: "Export" })]),
      { judged: [{ at: at(1), record: null, verdict: { outcome: "passed" } }], judgedOlder: 0 });
  });

  test("a check with no judge call on record says so, and one the judge answered doesn't (#526)", async () => {
    const id = await item();
    for (const h of [1, 2]) await saveReadinessRecord(db.pool, id, record(h));
    assert.deepEqual((await judgedChecks(db.pool, id, [call(1)])).judged, [
      { at: at(1), record: record(1), verdict: { outcome: "passed" } }, { at: at(2), record: record(2), noJudgeCall: true },
    ]);
  });

  test("an item with more checks than the page shows gives the newest ones, oldest first, and counts the rest", async () => {
    const id = await item();
    for (let h = 1; h <= JUDGED_SHOWN; h++) await saveReadinessRecord(db.pool, id, record(h));
    const hours = (r: Awaited<ReturnType<typeof judgedChecks>>) => r.judged.map((j) => (j.at.getTime() - at(0).getTime()) / 3_600_000);
    const upTo = (last: number) => Array.from({ length: JUDGED_SHOWN }, (_, i) => last - JUDGED_SHOWN + 1 + i);
    const atLimit = await judgedChecks(db.pool, id, [call(1)]);
    assert.deepEqual([hours(atLimit), atLimit.judgedOlder], [upTo(JUDGED_SHOWN), 0]);
    assert.ok(atLimit.judged.every((j) => j.record), "each has its record");
    // Older calls with no record count too, a call and its record count once, and newer calls with none push records out.
    const calls = [call(-1), call(0), call(1), call(2), call(JUDGED_SHOWN), call(JUDGED_SHOWN + 1, { verdict: { outcome: "error" } })];
    const over = await judgedChecks(db.pool, id, calls);
    assert.deepEqual([hours(over), over.judgedOlder], [upTo(JUDGED_SHOWN + 1), 3]);
    assert.deepEqual(over.judged[0], { at: at(2), record: record(2), verdict: { outcome: "passed" } });
    assert.deepEqual(over.judged.at(-1), { at: at(JUDGED_SHOWN + 1), record: null, verdict: { outcome: "error" } });
  });

  test("text Postgres refuses in jsonb is stored with U+FFFD in its place", async () => {
    const id = await item();
    await saveReadinessRecord(db.pool, id, record(1, { openQuestions: ["a\0b\uD83D"] }));
    assert.deepEqual((await readinessRecords(db.pool, id))[0].openQuestions, ["a\uFFFDb\uFFFD"]);
  });
});
