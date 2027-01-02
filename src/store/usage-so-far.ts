// #1525: the usage so far a cell last reported for an attempt that still runs, held apart from the attempt's recorded
// tokens and cost. closeStartedAttempts in items.ts records it when the factory closes the attempt as stopped.
import type pg from "pg";

export type Usage = { tokensIn: number; tokensOut: number; costUsd: number };

/** The usage so far last reported for an attempt, or null when none was. */
export async function usageSoFar(c: pg.Pool | pg.PoolClient, runId: string, stageId: string, attempt: number): Promise<Usage | null> {
  const r = await c.query<Usage>(
    `select tokens_in_so_far as "tokensIn", tokens_out_so_far as "tokensOut", cost_usd_so_far::float8 as "costUsd" from stage_run
     where run_id = $1 and stage_id = $2 and attempt = $3 and cost_usd_so_far is not null`,
    [runId, stageId, attempt],
  );
  return r.rows[0] ?? null;
}

/**
 * Keeps `u` as the attempt's usage so far, in place of any reported before. An attempt that has ended keeps what it
 * recorded, so a report that arrives after the end changes nothing. `costPartial` says the cost leaves some tokens out. False when the run never made the attempt.
 */
export async function keepUsageSoFar(c: pg.PoolClient, runId: string, stageId: string, attempt: number, u: Usage & { costPartial?: boolean }): Promise<boolean> {
  const r = await c.query(
    `update stage_run set
       tokens_in_so_far = case when status = 'started' then $4 else tokens_in_so_far end,
       tokens_out_so_far = case when status = 'started' then $5 else tokens_out_so_far end,
       cost_usd_so_far = case when status = 'started' then $6 else cost_usd_so_far end,
       cost_partial_so_far = case when status = 'started' then $7 else cost_partial_so_far end
     where run_id = $1 and stage_id = $2 and attempt = $3`,
    [runId, stageId, attempt, u.tokensIn, u.tokensOut, u.costUsd, u.costPartial ?? false],
  );
  return r.rowCount! > 0;
}
