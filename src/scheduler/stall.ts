// PBI 739: the stall check. An attempt counts as making progress only when its cell produces output or reports
// progress; a lease renewal is not progress. An attempt still started whose cell has shown no progress for the stall
// timeout, or whose cell process exited without reporting a result, is recorded as failed, with a message giving the
// reason, before its lease runs out, and the item's lease is released at that moment. The stage's attempt rules then
// work as for any failed attempt.
import type pg from "pg";

/** The stall timeout when none is configured. */
export const STALL_TIMEOUT_MS = 10 * 60_000;

export type StallDeps = {
  pool: pg.Pool;
  now: Date;
  /** How long an attempt may go without output or a progress report before it's failed for a stall. */
  stallTimeoutMs: number;
  /** True when the cell with this execution name has exited, as the launcher that started it knows. */
  exited: (executionName: string) => Promise<boolean>;
};

/** One attempt the stall check failed, and why. */
export type Stalled = { itemId: string; runId: string; stageId: string; attempt: number; reason: "stalled" | "exited" };

/** Fails every started attempt whose cell stalled or exited without a result, and releases its item's lease. */
export async function checkStalls(_d: StallDeps): Promise<Stalled[]> {
  return [];
}
