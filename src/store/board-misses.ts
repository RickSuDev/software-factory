// PBI 583: an item the factory holds that a board read passing the 90% guard left out, while its own issue is open and
// carries the opt-in label, has a first miss recorded by that poll. A read that holds the item again clears it. The
// next poll that leaves the item out again moves it to NeedsInput, asking the owner whether to withdraw it.
import type pg from "pg";

/** When a poll recorded the item's first miss, or null when the item has none recorded. */
export async function firstMiss(_c: pg.Pool | pg.PoolClient, _itemId: string): Promise<Date | null> {
  return null;
}
