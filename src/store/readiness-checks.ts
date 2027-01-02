// The readiness gate's AI spend, one row per judge or split call (PBI 132). Run detail and the Phase 0 report read it back.
import type pg from "pg";
import type { JudgeSpend } from "../agent/run.ts";
import { withoutNul } from "../adapters/types.ts";
import { assertNamed, type Effort } from "./effort.ts";

/** Which of the gate's AI calls a check was: the readiness judge, or the coding model's split proposal (PBI 143). */
export type ReadinessCheckKind = "judge" | "split";

/**
 * What a judge call decided (PBI 348): passed every dor.md line with no flag, failed with each failed line and the
 * judge's reason and each flag it raised, a reply the gate couldn't read, or an error before the judge replied.
 */
export type CheckVerdict =
  | { outcome: "passed" }
  | { outcome: "failed"; lines: { criterion: string; reason: string }[]; flags: string[] }
  | { outcome: "unreadable" }
  | { outcome: "error" };

/**
 * What came of a split check (#597): the title of each proposed child in the split's order, the reason the proposal was
 * rejected, that the coding model proposed no split, or that it gave no answer.
 */
export type SplitCheckOutcome =
  | { outcome: "proposed"; children: string[] }
  | { outcome: "rejected"; reason: string }
  | { outcome: "no split" }
  | { outcome: "no answer" };

/**
 * One readiness gate AI call: which call, what it spent and when it ran. A failed call records what it spent before
 * failing. `kind` defaults to judge. A judge call recorded since PBI 348 has its `verdict`, and `child` is the title of
 * the proposed split child it judged, when the call is recorded against that child's parent. A split call has neither,
 * and neither does a check recorded before PBI 348. `split` is a split check's outcome (#597). A judge call, a call that
 * rewrote a body and a split check recorded before #597 have none.
 */
export type ReadinessCheck = JudgeSpend & { kind?: ReadinessCheckKind; ranAt: Date; verdict?: CheckVerdict; child?: string; split?: SplitCheckOutcome };

/** A readiness check as read back: one recorded before PBI 319 has no effort, and ran at medium. */
export type StoredReadinessCheck = Omit<ReadinessCheck, "effort"> & { effort: Effort | null };

/** The outcome as jsonb takes it: Postgres refuses NUL and unpaired surrogates, so each in the model's titles becomes U+FFFD. */
function splitJson(split: SplitCheckOutcome): string {
  return JSON.stringify(split, (_key, v: unknown) => (typeof v === "string" ? withoutNul(v.toWellFormed()) : v));
}

/** Records one readiness check against the item's row, and gives the check's id. One missing its model or its effort is turned down (PBI 319). */
export async function recordReadinessCheck(c: pg.Pool | pg.PoolClient, itemId: string, check: ReadinessCheck): Promise<string> {
  try {
    assertNamed(check);
  } catch (e) {
    throw new Error(`A ${check.kind ?? "judge"} call's check isn't stored: ${e instanceof Error ? e.message : e}`);
  }
  const r = await c.query<{ id: string }>(
    "insert into readiness_check (item_id, kind, model, effort, tokens_in, tokens_out, cost_usd, ran_at, verdict, child, split) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id",
    [itemId, check.kind ?? "judge", check.model, check.effort, check.tokensIn, check.tokensOut, check.costUsd, check.ranAt,
      check.verdict ? JSON.stringify(check.verdict) : null, check.child ?? null,
      check.split ? splitJson(check.split) : null],
  );
  return r.rows[0].id;
}

/** What a passing check judged, as its fingerprint, and the judge's reply to it (#526). */
export type PassedCheck = { judgedSha: string; reply: string };

/** Keeps on the check `checkId`, which passed, what it judged and the judge's reply (#526). */
export async function keepPassedCheck(c: pg.Pool | pg.PoolClient, checkId: string, passed: PassedCheck): Promise<void> {
  await c.query("update readiness_check set judged_sha = $2, reply = $3 where id = $1", [checkId, passed.judgedSha, withoutNul(passed.reply)]);
}

/**
 * What the last check that asked the judge about the item judged, when that check passed (#526). Null when no check
 * asked it, when the last one that did failed or didn't finish, and when it passed before the factory kept what was
 * judged. A later check that an engine rule failed first asked no judge, so it changes nothing here. A split check, and
 * a check of a proposed split child, isn't the item's own.
 */
export async function lastPassedCheck(c: pg.Pool | pg.PoolClient, itemId: string): Promise<PassedCheck | null> {
  const last = (await c.query<{ judgedSha: string | null; reply: string | null }>(
    `select judged_sha as "judgedSha", reply from readiness_check
     where item_id = $1 and kind = 'judge' and child is null order by ran_at desc, id desc limit 1`, [itemId],
  )).rows[0];
  return last && last.judgedSha !== null && last.reply !== null ? { judgedSha: last.judgedSha, reply: last.reply } : null;
}

/** The item's readiness checks, oldest first. A check with no verdict, child or split outcome has no such key. */
export async function readinessChecks(c: pg.Pool | pg.PoolClient, itemId: string): Promise<StoredReadinessCheck[]> {
  const rows = (await c.query<StoredReadinessCheck & { verdict: CheckVerdict | null; child: string | null; split: SplitCheckOutcome | null }>(
    `select kind, model, effort, tokens_in as "tokensIn", tokens_out as "tokensOut", cost_usd::float8 as "costUsd", ran_at as "ranAt", verdict, child, split
     from readiness_check where item_id = $1 order by ran_at, id`, [itemId],
  )).rows;
  return rows.map(({ verdict, child, split, ...check }) => ({
    ...check, ...(verdict ? { verdict } : {}), ...(child !== null ? { child } : {}), ...(split ? { split } : {}),
  }));
}

/** What every readiness check has cost, across every item, the turned-away ones included. */
export async function readinessSpend(c: pg.Pool | pg.PoolClient): Promise<number> {
  return (await c.query<{ sum: number }>("select coalesce(sum(cost_usd), 0)::float8 as sum from readiness_check")).rows[0].sum;
}
