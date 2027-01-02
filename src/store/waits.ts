// #603: why an item waits between stages. Each time an item that is ready for its next stage isn't claimed on a tick,
// its record keeps the reason, from the tick that found it until the tick that finds another one, or until the item is
// claimed or stops being ready.
import type pg from "pg";

/** What keeps a ready item from being claimed: `claim_order` is other items that come first in the claim order. */
export type WaitReason = "wip_limit" | "usage_pause" | "drain" | "restart" | "hold" | "blocker" | "claim_order";

/**
 * One reason that held an item, over one unbroken stretch of ticks. `before` is the stage the item was ready for, which
 * is `understand` for an item that has never run. `to` is null while the reason still holds the item.
 */
export type ItemWait = { before: string; reason: WaitReason; from: Date; to: Date | null };

/** The item's recorded waits, oldest first. A stub: nothing records a wait yet. */
export async function itemWaits(_c: pg.Pool | pg.PoolClient, _itemId: string): Promise<ItemWait[]> {
  return [];
}
