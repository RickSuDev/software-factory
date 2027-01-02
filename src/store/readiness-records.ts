// #528: the readiness record, what one readiness check judged and why. It makes sense on its own: a reader who has only
// the record sees each dor.md line and each acceptance criterion as they read when they were checked.
import type pg from "pg";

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
  /** Each doubt left when the check ended, an empty list when there were none. */
  openQuestions: string[];
};

/** Saves one readiness check's record for the item. A stub: it saves nothing and rejects nothing yet. */
export async function saveReadinessRecord(_c: pg.Pool | pg.PoolClient, _itemId: string, _record: ReadinessRecord): Promise<void> {}

/** The item's readiness records, oldest first. A stub: it finds none yet. */
export async function readinessRecords(_c: pg.Pool | pg.PoolClient, _itemId: string): Promise<ReadinessRecord[]> {
  return [];
}
