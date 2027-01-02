// #1525: the usage so far a cell last reported for an attempt that still runs, held apart from the attempt's recorded
// tokens and cost.
import type pg from "pg";

export type Usage = { tokensIn: number; tokensOut: number; costUsd: number };

/** The usage so far last reported for an attempt, or null when none was. A stub: nothing is held yet. */
export async function usageSoFar(_c: pg.Pool | pg.PoolClient, _runId: string, _stageId: string, _attempt: number): Promise<Usage | null> {
  return null;
}
