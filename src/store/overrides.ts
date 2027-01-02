// Operator overrides (plan Task 13). A row stays active until it's cleared or expires. The scheduler applies the
// item ones on its next tick, and the cell API's /lease reads pause, kill, restart and stop_run directly.
import type pg from "pg";

// start_now, move_up and move_down are PBI 265's selection overrides (spec §8): Start now takes the next free slot ahead
// of every other item, and Move up and Move down change an item's place in the factory queue, never the board's.
// unlock_scenarios is PBI 358's: it clears the open run's lock and sends the item back to Specify and sign-off, applied
// as the API takes it (src/control/unlock.ts). Its row stays active, so Floor and Run detail badge the item, until the
// item ends.
export type OverrideKind =
  | "pause" | "resume" | "drain" | "hold" | "unhold" | "stop_run" | "requeue" | "kill" | "restart"
  | "start_now" | "move_up" | "move_down" | "wip" | "unlock_scenarios";
export type Override = {
  id: string; scope: "factory" | "backlog" | "item"; targetId: string | null; kind: OverrideKind;
  reason: string; createdBy: string | null; createdAt: Date; expiresAt: Date | null;
};

/**
 * Records an override. Every override needs a reason, so a blank one throws before anything is written. A WIP pin
 * (spec §8, kind `wip`) carries the pinned limit as its value and clears the pin before it, so one pin is active.
 */
export async function setOverride(
  c: pg.Pool | pg.PoolClient,
  o: {
    scope: "factory" | "item"; targetId: string | null; kind: OverrideKind; reason: string; createdBy: string; expiresAt: Date | null; value?: number;
    /** When it was set, the database's clock when left out. */
    createdAt?: Date;
  },
): Promise<void> {
  if (!o.reason.trim()) throw new Error("an override needs a reason");
  if ((o.scope === "item") !== (o.targetId !== null)) throw new Error("an item override names its item, and a factory override names none");
  if ((o.kind === "wip") !== (o.value !== undefined)) throw new Error("a WIP pin carries its limit, and no other override carries a value");
  if (o.kind === "wip") {
    if (o.scope !== "factory" || !Number.isInteger(o.value) || o.value! < 1) throw new Error("a WIP pin is factory-wide and pins a whole number of at least 1");
    await c.query("update override set cleared_at = now(), cleared_by = $1 where cleared_at is null and scope = 'factory' and kind = 'wip'", [o.createdBy]);
  }
  // resume clears the factory's pause, drain, kill and restart, recording who cleared them, and keeps its own row for the
  // audit trail (spec §8). That row is cleared from the start, so it's never active.
  const resume = o.kind === "resume";
  if (resume) {
    await c.query("update override set cleared_at = now(), cleared_by = $1 where cleared_at is null and scope = 'factory' and kind in ('pause', 'drain', 'kill', 'restart')", [o.createdBy]);
  }
  await c.query(
    `insert into override (scope, target_id, kind, reason, created_by, expires_at, cleared_at, cleared_by, value, created_at)
     values ($1, $2, $3, $4, $5, $6, case when $7 then now() end, case when $7 then $5::uuid end, $8::jsonb, coalesce($9, now()))`,
    [o.scope, o.targetId, o.kind, o.reason, o.createdBy, o.expiresAt, resume, o.value === undefined ? null : JSON.stringify(o.value), o.createdAt ?? null],
  );
}

/**
 * Clears the factory's one active Prepare restart that `by` posted with the reason `posted`, recording `cause` as why it
 * ended, and answers whether there was one. Every other override stays, a second Prepare restart and one set while this
 * runs included, which a `resume` would clear too. The watch-floor skill withdraws its own request this way (#1621).
 */
export async function withdrawRestart(c: pg.Pool | pg.PoolClient, o: { posted: string; by: string; cause: string }): Promise<boolean> {
  const r = await c.query(
    `update override set cleared_at = now(), cleared_by = $2, cleared_cause = $3
     where cleared_at is null and scope = 'factory' and kind = 'restart' and reason = $1 and created_by = $2`,
    [o.posted, o.by, o.cause],
  );
  return r.rowCount! > 0;
}

/** Every override not cleared and not past its expiry at `now`, oldest first. */
export async function activeOverrides(c: pg.Pool | pg.PoolClient, now: Date): Promise<Override[]> {
  const r = await c.query(
    `select id, scope, target_id, kind, reason, created_by, created_at, expires_at from override
     where cleared_at is null and (expires_at is null or expires_at > $1) order by created_at, id`,
    [now],
  );
  return r.rows.map((row) => ({
    id: row.id, scope: row.scope, targetId: row.target_id, kind: row.kind, reason: row.reason,
    createdBy: row.created_by, createdAt: row.created_at, expiresAt: row.expires_at,
  }));
}

/** Clears the item's active overrides of the given kinds, or all of them when `kinds` is omitted. `by` is the user who cleared them, if one did, and `cause` why they ended. */
export async function clearItemOverrides(c: pg.Pool | pg.PoolClient, itemId: string, kinds?: OverrideKind[], by?: string, cause?: string): Promise<void> {
  await c.query(
    "update override set cleared_at = now(), cleared_by = coalesce($3::uuid, cleared_by), cleared_cause = coalesce($4, cleared_cause) where cleared_at is null and scope = 'item' and target_id = $1 and ($2::text[] is null or kind = any($2))",
    [itemId, kinds ?? null, by ?? null, cause ?? null],
  );
}

/**
 * Applies the item's release `releaseId` (an `unhold`): it and every hold and release set before it are used up, and the
 * item is on hold only when an operator has held it again since (#1562). Run it in a transaction, as endUpTo says.
 */
export async function applyRelease(c: pg.PoolClient, itemId: string, releaseId: string, now: Date): Promise<void> {
  await endUpTo(c, itemId, releaseId, now, ["hold", "unhold"]);
}

/**
 * Applies the item's re-queue `requeueId` to its overrides: it and every override set before it, of any kind, are used
 * up, and the item is on hold only when an operator has held it again since (#1602). Moving the item is the scheduler's.
 * Run it in a transaction, as endUpTo says.
 */
export async function applyRequeue(c: pg.PoolClient, itemId: string, requeueId: string, now: Date): Promise<void> {
  await endUpTo(c, itemId, requeueId, now);
}

/**
 * Ends the item's override `lastId` and those set before it, of the given kinds or of all when `kinds` is omitted, and
 * sets `held` from the holds and releases left. The rows are read here rather than taken from the tick's own read, since
 * a hold may have been set after it. They're compared in the database, to the microsecond, in activeOverrides' order.
 * Run it in a transaction: the item's row is locked first, so a label's hold, which sets `held` and its override under
 * that lock, comes wholly before or wholly after.
 */
async function endUpTo(c: pg.PoolClient, itemId: string, lastId: string, now: Date, kinds?: OverrideKind[]): Promise<void> {
  await c.query("select 1 from item where id = $1 for update", [itemId]);
  await c.query(
    `update override o set cleared_at = now() from override last
     where last.id = $2 and o.cleared_at is null and o.scope = 'item' and o.target_id = $1 and ($3::text[] is null or o.kind = any($3))
       and (o.created_at, o.id) <= (last.created_at, last.id)`,
    [itemId, lastId, kinds ?? null],
  );
  await c.query(
    `update item set held = coalesce((
       select o.kind = 'hold' from override o
       where o.cleared_at is null and (o.expires_at is null or o.expires_at > $2)
         and o.scope = 'item' and o.target_id = $1 and o.kind in ('hold', 'unhold')
       order by o.created_at desc, o.id desc limit 1), false)
     where id = $1`,
    [itemId, now],
  );
}

/**
 * Ends every wait on the subscription's usage limit: the pause, and each run's resume time. The worker calls it as it
 * starts with no subscription token, since an API key has no such limit and a weekly one could hold the factory for days.
 * #1620: a wait an API key with no credit left set stays, since the worker still runs on that key.
 */
export async function clearSubscriptionWaits(c: pg.Pool | pg.PoolClient): Promise<void> {
  const pause = await c.query("update wip_policy set usage_paused_until = null where usage_paused_until > now()");
  const runs = await c.query("update run set resume_at = null where ended_at is null and resume_at > now() and not resume_no_credit");
  if (pause.rowCount || runs.rowCount) console.log("usage: no subscription token is set, so the factory stops waiting on the subscription's usage limit");
}

/**
 * #1620: ends each open run's wait that an API key with no credit left set, and no other. The worker calls it as it
 * starts with a subscription token and no API key, since the subscription can pay at once.
 */
export async function clearNoCreditWaits(c: pg.Pool | pg.PoolClient): Promise<void> {
  const runs = await c.query("update run set resume_at = null where ended_at is null and resume_at > now() and resume_no_credit");
  if (runs.rowCount) console.log("usage: no API key is set, so the factory stops waiting on the credit of the one that ran out");
}

/**
 * Clears a restart override left from before this process started, so the restarted factory runs (PBI 140). The
 * control plane and the worker each call it, since either can restart on its own. A pause, drain or kill stays: only
 * the restart was meant to end with the restart.
 */
export async function clearRestartOnStart(c: pg.Pool | pg.PoolClient): Promise<void> {
  const r = await c.query("update override set cleared_at = now() where cleared_at is null and scope = 'factory' and kind = 'restart'");
  if (r.rowCount) console.log("override: cleared the factory restart left from before this process started");
}
