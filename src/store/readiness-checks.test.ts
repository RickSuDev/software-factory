import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { keepPassedCheck, lastPassedCheck, readinessChecks, readinessSpend, recordReadinessCheck } from "./readiness-checks.ts";
import { dbTest, startTestDb } from "./test-db.ts";

describe("readiness checks", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  const item = async (state: string) => {
    const s = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', gen_random_uuid()::text) returning id")).rows[0].id;
    return (await db.pool.query<{ id: string }>("insert into item (source_id, external_id, title, state) values ($1, '132', 't', $2) returning id", [s, state])).rows[0].id;
  };

  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db.stop();
  });

  test("an item's checks read back oldest first, with what each spent and when it ran", async () => {
    const id = await item("NotReady");
    const later = { model: "claude-haiku-4-5", effort: "medium" as const, tokensIn: 1200, tokensOut: 80, costUsd: 0.0031, ranAt: new Date("2026-11-09T10:15:00Z") };
    const earlier = { model: "claude-haiku-4-5", effort: "high" as const, tokensIn: 1100, tokensOut: 70, costUsd: 0.0025, ranAt: new Date("2026-11-08T09:00:00Z") };
    await recordReadinessCheck(db.pool, id, later);
    await recordReadinessCheck(db.pool, id, earlier);
    assert.deepEqual(await readinessChecks(db.pool, id), [{ kind: "judge", ...earlier }, { kind: "judge", ...later }]);
    assert.deepEqual(await readinessChecks(db.pool, await item("Eligible")), []);
  });

  test("a split proposal's check reads back as a split, and counts toward readiness spend", async () => {
    await db.pool.query("truncate readiness_check");
    const id = await item("NotReady");
    const split = { kind: "split" as const, model: "claude-opus-5-5", effort: "max" as const, tokensIn: 4000, tokensOut: 600, costUsd: 0.21, ranAt: new Date("2026-11-09T10:16:00Z") };
    await recordReadinessCheck(db.pool, id, split);
    assert.deepEqual(await readinessChecks(db.pool, id), [split]);
    assert.ok(Math.abs((await readinessSpend(db.pool)) - 0.21) < 1e-12);
  });

  test("a judge call's verdict and the child it judged read back as recorded; a check with neither has no such key (PBI 348)", async () => {
    await db.pool.query("truncate readiness_check");
    const id = await item("NotReady");
    const base = { kind: "judge" as const, model: "claude-haiku-4-5", effort: "low" as const, tokensIn: 1, tokensOut: 1, costUsd: 0.001 };
    const failed = { ...base, ranAt: new Date("2026-11-09T10:00:00Z"),
      verdict: { outcome: "failed" as const, lines: [{ criterion: "Names its spec section", reason: "None <b>named</b>." }], flags: ["changes CI"] } };
    const child = { ...base, ranAt: new Date("2026-11-09T10:01:00Z"), verdict: { outcome: "passed" as const }, child: "Export as CSV" };
    const legacy = { ...base, ranAt: new Date("2026-11-09T10:02:00Z") };
    for (const c of [failed, child, legacy]) await recordReadinessCheck(db.pool, id, c);
    assert.deepEqual(await readinessChecks(db.pool, id), [failed, child, legacy]);
  });

  test("a split check's outcome reads back as recorded; one with none has no such key (#597)", async () => {
    await db.pool.query("truncate readiness_check");
    const id = await item("NotReady");
    const base = { kind: "split" as const, model: "claude-opus-5-5", effort: "low" as const, tokensIn: 1, tokensOut: 1, costUsd: 0.001 };
    const at = (minute: number) => new Date(Date.UTC(2026, 10, 9, 10, minute));
    const checks = [
      { ...base, ranAt: at(0), split: { outcome: "proposed" as const, children: ["Card <b>payments</b>", "Bank transfers"] } },
      { ...base, ranAt: at(1), split: { outcome: "rejected" as const, reason: "criterion 4 goes to no child" } },
      { ...base, ranAt: at(2), split: { outcome: "no split" as const } },
      { ...base, ranAt: at(3), split: { outcome: "no answer" as const } },
      { ...base, ranAt: at(4) },
    ];
    for (const c of checks) await recordReadinessCheck(db.pool, id, c);
    assert.deepEqual(await readinessChecks(db.pool, id), checks);
  });

  test("a proposed title holding a NUL or an unpaired surrogate, which Postgres refuses in jsonb, is stored with U+FFFD in its place (#597)", async () => {
    await db.pool.query("truncate readiness_check");
    const id = await item("NotReady");
    const check = { kind: "split" as const, model: "claude-opus-5-5", effort: "low" as const, tokensIn: 1, tokensOut: 1, costUsd: 0.001, ranAt: new Date("2026-11-09T10:00:00Z") };
    await recordReadinessCheck(db.pool, id, { ...check, split: { outcome: "proposed", children: ["Card\0payments", "Bank \ud800transfers"] } });
    assert.deepEqual((await readinessChecks(db.pool, id)).map((c) => c.split), [{ outcome: "proposed", children: ["Card\uFFFDpayments", "Bank \uFFFDtransfers"] }]);
  });

  test("the last passed check is the item's newest own judge check, once what it judged is kept (#526)", async () => {
    const id = await item("NotReady");
    const base = { kind: "judge" as const, model: "claude-haiku-4-5", effort: "low" as const, tokensIn: 1, tokensOut: 1, costUsd: 0.001, verdict: { outcome: "passed" as const } };
    const at = (minute: number) => new Date(Date.UTC(2026, 10, 9, 10, minute));
    assert.equal(await lastPassedCheck(db.pool, id), null, "no check");
    const passed = await recordReadinessCheck(db.pool, id, { ...base, ranAt: at(0) });
    assert.equal(await lastPassedCheck(db.pool, id), null, "a pass that doesn't say what was judged");
    await keepPassedCheck(db.pool, passed, { judgedSha: "abc", reply: "all\0 good" });
    assert.deepEqual(await lastPassedCheck(db.pool, id), { judgedSha: "abc", reply: "all\uFFFD good" });
    await recordReadinessCheck(db.pool, id, { ...base, ranAt: at(1), child: "A" });
    await recordReadinessCheck(db.pool, id, { ...base, kind: "split", verdict: undefined, ranAt: at(2) });
    assert.equal((await lastPassedCheck(db.pool, id))?.judgedSha, "abc", "a child's check and a split check aren't the item's own");
    await recordReadinessCheck(db.pool, id, { ...base, ranAt: at(3), verdict: { outcome: "error" } });
    assert.equal(await lastPassedCheck(db.pool, id), null, "a newer check that didn't finish");
  });

  test("the app's role may update what a check judged and its reply, and nothing else of it (#526)", async () => {
    const may = async (column: string) => (await db.pool.query<{ ok: boolean }>("select has_column_privilege('factory_app', 'readiness_check', $1, 'update') as ok", [column])).rows[0].ok;
    assert.deepEqual([await may("judged_sha"), await may("reply"), await may("verdict"), await may("cost_usd")], [true, true, false, false]);
  });

  test("a check missing its model or its effort, or naming either blank, is turned down and nothing is stored (PBI 319)", async () => {
    await db.pool.query("truncate readiness_check");
    const id = await item("Eligible");
    const full = { kind: "split" as const, model: "claude-opus-5-5", effort: "max" as const, tokensIn: 1, tokensOut: 1, costUsd: 0.01, ranAt: new Date() };
    for (const [missing, check] of [
      ["model", { ...full, model: undefined }], ["model", { ...full, model: "" }],
      ["effort", { ...full, effort: undefined }], ["effort", { ...full, effort: "" }], ["effort", { ...full, effort: "lots" }],
    ] as const) {
      await assert.rejects(recordReadinessCheck(db.pool, id, check as never), new RegExp(missing), missing);
    }
    assert.deepEqual(await readinessChecks(db.pool, id), []);
  });

  test("a check from before PBI 319 reads back with no effort", async () => {
    await db.pool.query("truncate readiness_check");
    const id = await item("NotReady");
    await db.pool.query("insert into readiness_check (item_id, kind, model, tokens_in, tokens_out, cost_usd, ran_at) values ($1, 'judge', 'claude-haiku-4-5', 1, 1, 0.001, now())", [id]);
    assert.equal((await readinessChecks(db.pool, id))[0].effort, null);
  });

  test("readiness spend sums every item's checks, a turned-away item's included", async () => {
    await db.pool.query("truncate readiness_check");
    assert.equal(await readinessSpend(db.pool), 0);
    const check = { model: "m", effort: "medium" as const, tokensIn: 1, tokensOut: 0, ranAt: new Date() };
    await recordReadinessCheck(db.pool, await item("NotReady"), { ...check, costUsd: 0.002 });
    await recordReadinessCheck(db.pool, await item("Done"), { ...check, costUsd: 0.003 });
    assert.ok(Math.abs((await readinessSpend(db.pool)) - 0.005) < 1e-12);
  });

  test("factory_app can record a check", async () => {
    const id = await item("Eligible");
    const c = await db.pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role factory_app");
      await recordReadinessCheck(c, id, { model: "m", effort: "medium", tokensIn: 0, tokensOut: 0, costUsd: 0, ranAt: new Date() });
    } finally {
      await c.query("rollback");
      c.release();
    }
  });
});
