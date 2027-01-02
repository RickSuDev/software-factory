// #603: why an item waits between stages. Each time an item that is ready for its next stage isn't claimed on a tick,
// its record keeps the reason, from the tick that found it until the tick that finds another one, or until the item is
// claimed or stops being ready. claimNext in items.ts ends the open wait of the item it claims, in the claim's own
// transaction.
import type pg from "pg";
import type { WaitReason } from "../core/wait-reasons.ts";
import { withTx } from "./db.ts";
import { ANSWERED } from "./items.ts";

export type { WaitReason };

/**
 * One reason that held an item, over one unbroken stretch of ticks. `before` is the stage the item was ready for, which
 * is `understand` for an item that has never run. `to` is null while the reason still holds the item.
 */
export type ItemWait = { before: string; reason: WaitReason; from: Date; to: Date | null };

/** The item's recorded waits, oldest first. */
export async function itemWaits(c: pg.Pool | pg.PoolClient, itemId: string): Promise<ItemWait[]> {
  return (await c.query<ItemWait>(
    `select stage_id as before, reason, from_at as "from", to_at as "to" from item_wait where item_id = $1 order by from_at, id`, [itemId],
  )).rows;
}

/** An item a tick left unclaimed though it's ready for `before`: Queued, or SignOff or NeedsInput with an answer. */
export type ReadyItem = { id: string; before: string; held: boolean; blocked: boolean };

/**
 * Records why each ready item is still unclaimed as the tick at `now` ends, with `why` giving each one's reason. A wait
 * that goes on with the same reason before the same stage is left as it is, so a tick that changes nothing writes
 * nothing. Any other open wait ends at `now`, that of an item no longer ready included. An item whose row another
 * session holds locked is left for a later tick, since a new row's reference to it would wait for that lock.
 */
export async function recordWaits(pool: pg.Pool, now: Date, why: (i: ReadyItem) => WaitReason): Promise<void> {
  await withTx(pool, async (c) => {
    const ready = (await c.query<ReadyItem>(
      `select i.id, i.held, cardinality(i.blocked_by) > 0 as blocked, coalesce(
         (select r.next_stage from run r where r.item_id = i.id and r.ended_at is null order by r.started_at desc limit 1), 'understand') as before
       from item i where i.state = 'Queued' or ${ANSWERED}`,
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
    await c.query(
      `insert into item_wait (item_id, stage_id, reason, from_at)
       select f.item_id, f.stage_id, f.reason, $4 from unnest($1::uuid[], $2::text[], $3::text[]) as f (item_id, stage_id, reason)
       where f.item_id = any($5::uuid[])
       on conflict (item_id) where to_at is null do nothing`,
      [...found, now, changed],
    );
  });
}
