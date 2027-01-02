// #528: the readiness record, what one readiness check judged and why. It makes sense on its own: a reader who has only
// the record sees each dor.md line and each acceptance criterion as they read when they were checked.
import type pg from "pg";
import type { CheckVerdict, StoredReadinessCheck } from "./readiness-checks.ts";

/** One dor.md line as judged: its text, its result and the reason, which is never empty. */
export type CriteriaEntry = { line: string; result: "passed" | "failed"; reason: string };

/** One of the item's acceptance criteria as judged: whether it can become a Given/When/Then scenario, and why. */
export type JudgedAcceptanceCriterion = { text: string; canBeScenario: boolean; reason: string };

export type ReadinessRecord = {
  checkedAt: Date;
  verdict: "passed" | "failed";
  /** One entry per dor.md line, in the file's order. */
  criteria: CriteriaEntry[];
  /** Every acceptance criterion of the item, in the item's order. */
  acceptanceCriteria: JudgedAcceptanceCriterion[];
  /** Each doubt left when the check ended, an empty list when there were none, or one entry saying the judge didn't answer. */
  openQuestions: string[];
  /** Why the check failed besides its dor.md lines: each engine rule and flag. Left out when there is none. */
  otherFailures?: string[];
};

/** A value as jsonb. Postgres refuses NUL and unpaired surrogates in jsonb, so each becomes U+FFFD. */
const json = (value: unknown) =>
  JSON.stringify(value, (_k, v: unknown) => (typeof v === "string" ? v.toWellFormed().replaceAll("\0", "\uFFFD") : v));

/**
 * Saves one readiness check's record for the item. A passed one with no criteria entries is invalid, and is rejected.
 * With `skipRepeat`, a record that says the same as the item's newest one, whenever each was checked, isn't saved again.
 */
export async function saveReadinessRecord(c: pg.Pool | pg.PoolClient, itemId: string, r: ReadinessRecord, { skipRepeat = false } = {}): Promise<void> {
  if (r.verdict === "passed" && r.criteria.length === 0) {
    throw new Error("The readiness record isn't saved: a passed record needs its criteria entries, one for each dor.md line, and this one has none");
  }
  await c.query(
    `insert into readiness_record (item_id, checked_at, verdict, criteria, acceptance_criteria, open_questions, other_failures)
     select $1::uuid, $2::timestamptz, $3::text, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb
     where not ($8::boolean and exists (
       select 1 from (select * from readiness_record where item_id = $1 order by checked_at desc, id desc limit 1) newest
       where (verdict, criteria, acceptance_criteria, open_questions, other_failures) = ($3::text, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb)))`,
    [itemId, r.checkedAt, r.verdict, json(r.criteria), json(r.acceptanceCriteria), json(r.openQuestions), json(r.otherFailures ?? []), skipRepeat],
  );
}

/** The item's readiness records, oldest first. */
export async function readinessRecords(c: pg.Pool | pg.PoolClient, itemId: string): Promise<ReadinessRecord[]> {
  const rows = (await c.query<ReadinessRecord & { otherFailures: string[] }>(
    `select checked_at as "checkedAt", verdict, criteria, acceptance_criteria as "acceptanceCriteria", open_questions as "openQuestions",
       other_failures as "otherFailures"
     from readiness_record where item_id = $1 order by checked_at, id`, [itemId],
  )).rows;
  return rows.map(({ otherFailures, ...r }) => ({ ...r, ...(otherFailures.length ? { otherFailures } : {}) }));
}

/** A readiness check as a reader lists it: the AI call it made, when it made one, and its record, when it has one. */
export type ReadinessEntry = { at: Date; call?: StoredReadinessCheck; record?: ReadinessRecord };

/** Whether `call` judged the item itself, so it's a readiness check of the item, and not a split or a proposed child's. */
export const judgedItem = (call: StoredReadinessCheck) => call.kind !== "split" && call.child === undefined;

/**
 * The item's AI calls and its records, both oldest first, as one list, oldest first. A record's `checkedAt` is the time
 * its judge call ran, so the two make one entry. A record whose check asked no judge stands alone, and so does a call
 * with no record, as one from before the factory kept what a check judged.
 */
export function readinessEntries(calls: StoredReadinessCheck[], records: ReadinessRecord[]): ReadinessEntry[] {
  const left = [...records];
  const entries = calls.map((call): ReadinessEntry => {
    const i = judgedItem(call) ? left.findIndex((r) => r.checkedAt.getTime() === call.ranAt.getTime()) : -1;
    return { at: call.ranAt, call, ...(i >= 0 ? { record: left.splice(i, 1)[0] } : {}) };
  });
  return [...entries, ...left.map((record) => ({ at: record.checkedAt, record }))].sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** One readiness check of the item for its page: its record, or null and the verdict its judge call kept, if any. */
export type JudgedCheck = { at: Date; record: ReadinessRecord | null; verdict?: CheckVerdict };

/** The readiness checks of the item itself, each with its record when it has one, for the item page. */
export function judgedChecks(calls: StoredReadinessCheck[], records: ReadinessRecord[]): JudgedCheck[] {
  return readinessEntries(calls.filter(judgedItem), records)
    .map(({ at, call, record }) => ({ at, record: record ?? null, ...(call?.verdict ? { verdict: call.verdict } : {}) }));
}
