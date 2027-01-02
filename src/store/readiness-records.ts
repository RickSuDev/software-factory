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

const COLUMNS = `id, checked_at as "checkedAt", verdict, criteria, acceptance_criteria as "acceptanceCriteria", open_questions as "openQuestions",
  other_failures as "otherFailures"`;
type RecordRow = ReadinessRecord & { id: string; otherFailures: string[] };
const fromRow = ({ id: _id, otherFailures, ...r }: RecordRow): ReadinessRecord => ({ ...r, ...(otherFailures.length ? { otherFailures } : {}) });

/** All the item's readiness records, oldest first. An item can have any number, so a reader takes `recordHeads` and the few it shows. */
export async function readinessRecords(c: pg.Pool | pg.PoolClient, itemId: string): Promise<ReadinessRecord[]> {
  return (await c.query<RecordRow>(`select ${COLUMNS} from readiness_record where item_id = $1 order by checked_at, id`, [itemId])).rows.map(fromRow);
}

/** A readiness record without what it judged: enough to list, count and number the checks of an item that has very many. */
export type RecordHead = Pick<ReadinessRecord, "checkedAt" | "verdict"> & { id: string };

/** The head of each of the item's readiness records, oldest first. */
export async function recordHeads(c: pg.Pool | pg.PoolClient, itemId: string): Promise<RecordHead[]> {
  return (await c.query<RecordHead>(
    `select id, checked_at as "checkedAt", verdict from readiness_record where item_id = $1 order by checked_at, id`, [itemId])).rows;
}

/** The whole record of each head, by its id. */
export async function recordsOf(c: pg.Pool | pg.PoolClient, heads: RecordHead[]): Promise<Map<string, ReadinessRecord>> {
  const rows = (await c.query<RecordRow>(`select ${COLUMNS} from readiness_record where id = any($1::uuid[])`, [heads.map((h) => h.id)])).rows;
  return new Map(rows.map((r) => [r.id, fromRow(r)]));
}

/** A readiness check as a reader lists it: the AI call it made, when it made one, and its record or its head, when it has one. */
export type ReadinessEntry<R = RecordHead> = { at: Date; call?: StoredReadinessCheck; record?: R };

/** Whether `call` judged the item itself, so it's a readiness check of the item, and not a split or a proposed child's. */
export const judgedItem = (call: StoredReadinessCheck) => call.kind !== "split" && call.child === undefined;

/**
 * The item's AI calls and its records, both oldest first, as one list, oldest first. A record's `checkedAt` is the time
 * its judge call ran, so the two make one entry. A record whose check asked no judge stands alone, and so does a call
 * with no record, as one from before the factory kept what a check judged.
 */
export function readinessEntries<R extends { checkedAt: Date }>(calls: StoredReadinessCheck[], records: R[]): ReadinessEntry<R>[] {
  const left = [...records];
  const entries = calls.map((call): ReadinessEntry<R> => {
    const i = judgedItem(call) ? left.findIndex((r) => r.checkedAt.getTime() === call.ranAt.getTime()) : -1;
    return { at: call.ranAt, call, ...(i >= 0 ? { record: left.splice(i, 1)[0] } : {}) };
  });
  return [...entries, ...left.map((record) => ({ at: record.checkedAt, record }))].sort((a, b) => a.at.getTime() - b.at.getTime());
}

/**
 * One readiness check of the item for its page: its record, or null and the verdict its judge call kept, if any.
 * `noJudgeCall` marks one with no judge call on record, such as a check skipped because nothing had changed (#526).
 */
export type JudgedCheck = { at: Date; record: ReadinessRecord | null; verdict?: CheckVerdict; noJudgeCall?: true };

/** The most readiness checks the item page shows. An item can be checked on every poll, so it can have far more. */
export const JUDGED_SHOWN = 50;

/**
 * The newest JUDGED_SHOWN readiness checks of the item itself, oldest first, each with its record when it has one, and
 * how many older ones were left out. `calls` are the item's AI calls, and only the records shown are read whole.
 */
export async function judgedChecks(c: pg.Pool | pg.PoolClient, itemId: string, calls: StoredReadinessCheck[]): Promise<{ judged: JudgedCheck[]; judgedOlder: number }> {
  const all = readinessEntries(calls.filter(judgedItem), await recordHeads(c, itemId));
  const shown = all.slice(-JUDGED_SHOWN);
  const records = await recordsOf(c, shown.flatMap((e) => e.record ?? []));
  return {
    judged: shown.map(({ at, call, record }) => ({
      at, record: (record && records.get(record.id)) ?? null, ...(call?.verdict ? { verdict: call.verdict } : {}), ...(call ? {} : { noJudgeCall: true as const }),
    })),
    judgedOlder: all.length - shown.length,
  };
}
