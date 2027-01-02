// #603: why an item waits between stages. Each time an item that is ready for its next stage isn't claimed on a tick,
// its record keeps the reason, from the tick that found it until the tick that finds another one, or until the item is
// claimed or stops being ready. claimNext in items.ts ends the open wait of the item it claims, in the claim's own
// transaction.
import type pg from "pg";
import type { WaitReason } from "../core/wait-reasons.ts";
import { withTx } from "./db.ts";
import { ANSWERED } from "./items.ts";
import { WORKSPACE_CLAIMABLE } from "./workspaces.ts";

export type { WaitReason };

/**
 * One reason that held an item, over one unbroken stretch of ticks. `before` is the stage the item was ready for, which
 * is `understand` for an item that has never run. `to` is null while the reason still holds the item.
 */
export type ItemWait = { before: string; reason: WaitReason; from: Date; to: Date | null };

/** Every wait recorded before one stage: how many there are, and how long the ended ones lasted together. */
export type WaitTotal = { before: string; count: number; endedMs: number };

/** The most waits read before one stage. A claim of another item adds none while every slot is taken again (`stillFull`). */
export const WAITS_PER_STAGE = 50;

/**
 * The item's newest recorded waits before each stage, WAITS_PER_STAGE at most, oldest first. `totals` counts every wait
 * before each stage, those left out included, with the stages in the order the item first waited for them.
 */
export async function waitsWithTotals(c: pg.Pool | pg.PoolClient, itemId: string): Promise<{ waits: ItemWait[]; totals: WaitTotal[] }> {
  const rows = (await c.query<ItemWait & { count: number; ended_ms: number; first_at: Date }>(
    `select before, reason, "from", "to", count, ended_ms, first_at from (
       select id, stage_id as before, reason, from_at as "from", to_at as "to", count(*) over stage::int as count,
         coalesce(round(extract(epoch from sum(to_at - from_at) over stage) * 1000), 0)::float8 as ended_ms,
         min(from_at) over stage as first_at, row_number() over (partition by stage_id order by from_at desc, id desc) as newest
       from item_wait where item_id = $1 window stage as (partition by stage_id)) w
     where newest <= $2 order by "from", id`,
    [itemId, WAITS_PER_STAGE],
  )).rows;
  const stages = [...new Map(rows.map((r) => [r.before, r])).values()].sort((a, b) => a.first_at.getTime() - b.first_at.getTime());
  return {
    waits: rows.map(({ before, reason, from, to }) => ({ before, reason, from, to })),
    totals: stages.map((r) => ({ before: r.before, count: r.count, endedMs: r.ended_ms })),
  };
}

/** The item's newest recorded waits before each stage, WAITS_PER_STAGE at most, oldest first. */
export async function itemWaits(c: pg.Pool | pg.PoolClient, itemId: string): Promise<ItemWait[]> {
  return (await waitsWithTotals(c, itemId)).waits;
}

/**
 * An item a tick left unclaimed though it's ready for `before`: Queued, or SignOff or NeedsInput with an answer.
 * `unmatched` is set when it's from a Workspace's repo and no Workspace owns or matches it (#447), so none may claim it.
 * `stillFull` is set when its open wait before that stage is on the WIP limit and every slot is taken as the tick ends,
 * so the limit that held it holds it still, though a slot may have been free and filled in between.
 */
export type ReadyItem = { id: string; before: string; held: boolean; blocked: boolean; unmatched: boolean; stillFull: boolean };

/**
 * Records why each ready item is still unclaimed as the tick at `now` ends, with `why` giving each one's reason. A wait
 * that goes on with the same reason before the same stage is left as it is, so a tick that changes nothing writes
 * nothing. Any other open wait ends at `now`, that of an item no longer ready included. A wait that this tick's own
 * claim ended goes on when the claim's cell failed to start and the reason is the same, so an item whose cell fails to
 * start on every tick has one wait. `why` is told when an open wait on the WIP limit may go on (`stillFull`), so that a
 * slot freed and filled again adds no waits to the items left. An item whose row another session holds locked is left
 * for a later tick, since a new row's reference to it would wait for that lock.
 */
export async function recordWaits(pool: pg.Pool, now: Date, why: (i: ReadyItem) => WaitReason): Promise<void> {
  await withTx(pool, async (c) => {
    const ready = (await c.query<ReadyItem>(
      `select i.*, i.before is not distinct from w.stage_id
           and (select count(*) from item where state = 'InProgress') >= (select current_wip from wip_policy limit 1) as "stillFull"
       from (select i.id, i.held, cardinality(i.blocked_by) > 0 as blocked, not ${WORKSPACE_CLAIMABLE} as unmatched, coalesce(
           (select r.next_stage from run r where r.item_id = i.id and r.ended_at is null order by r.started_at desc limit 1), 'understand') as before
         from item i where i.state = 'Queued' or ${ANSWERED}) i
       left join item_wait w on w.item_id = i.id and w.to_at is null and w.reason = 'wip_limit'`,
    )).rows;
    const found = [ready.map((i) => i.id), ready.map((i) => i.before), ready.map(why)];
    // Only the items whose record changes are locked, so a claim seldom finds one locked and passes it over.
    const changed = (await c.query<{ id: string }>(
      `with f as (select * from unnest($1::uuid[], $2::text[], $3::text[]) as f (item_id, stage_id, reason)),
         o as (select item_id, stage_id, reason from item_wait where to_at is null)
       select i.id from item i where i.id in (select item_id from ((table f except table o) union all (table o except table f)) as d)
       order by i.id for key share of i skip locked`,
      found,
    )).rows.map((r) => r.id);
    if (changed.length === 0) return;
    await c.query("update item_wait set to_at = greatest($2, from_at) where to_at is null and item_id = any($1::uuid[])", [changed, now]);
    // The claim ended the wait at `now`, and its failed start sent the item back: the same wait goes on.
    await c.query(
      `update item_wait w set to_at = null from unnest($1::uuid[], $2::text[], $3::text[]) as f (item_id, stage_id, reason)
       where f.item_id = any($5::uuid[]) and w.item_id = f.item_id and w.stage_id = f.stage_id and w.reason = f.reason and w.to_at >= $4
         and w.id = (select l.id from item_wait l where l.item_id = f.item_id order by l.from_at desc, l.id desc limit 1)`,
      [...found, now, changed],
    );
    await c.query(
      `insert into item_wait (item_id, stage_id, reason, from_at)
       select f.item_id, f.stage_id, f.reason, $4 from unnest($1::uuid[], $2::text[], $3::text[]) as f (item_id, stage_id, reason)
       where f.item_id = any($5::uuid[])
       on conflict (item_id) where to_at is null do nothing`,
      [...found, now, changed],
    );
  });
}
