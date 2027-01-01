// #755: the owner sets an item's priority from its page. The orchestrator API (src/api/main.ts) does it through here.
import type pg from "pg";
import type { BacklogAdapter } from "../adapters/types.ts";
import { withTx } from "../store/db.ts";
import { appendEvent } from "../store/events.ts";

export type PriorityChanged =
  | { outcome: "changed"; from: number }
  | { outcome: "unknown" }
  /** The board didn't take the change, so the item keeps its priority. */
  | { outcome: "refused"; error: unknown };

/**
 * Sets the item's Priority field on its board, then the priority the claims are ordered by, and logs a `priority` event
 * with who changed it, from what and to what. A board that doesn't take the change leaves all of it as it was. Two
 * changes of one item go one after the other, so the board, the item and the log end on the same one. The item's row
 * isn't locked while the board answers, so a poll or a claim never waits on it. `priority_set_at` is taken after the
 * board has the change, so a poll that began before then doesn't put back the priority it read. Picking the priority
 * the item has still sets the board's field, which may have changed since the last poll, but logs nothing.
 */
export async function changePriority(
  pool: pg.Pool, backlogFor: (sourceId: string) => BacklogAdapter, a: { itemId: string; priority: number; userId: string },
): Promise<PriorityChanged> {
  return withTx(pool, async (c) => {
    await c.query("select pg_advisory_xact_lock(755, hashtext($1))", [a.itemId]);
    const item = (await c.query<{ source_id: string; external_id: string; own: number }>(
      "select source_id, external_id, coalesce(board_priority, 3)::int as own from item where id = $1", [a.itemId],
    )).rows[0];
    if (!item) return { outcome: "unknown" };
    try {
      await backlogFor(item.source_id).setPriority(item.external_id, a.priority);
    } catch (error) {
      return { outcome: "refused", error };
    }
    await c.query("update item set board_priority = $2, priority_set_at = clock_timestamp() where id = $1", [a.itemId, a.priority]);
    if (item.own !== a.priority) {
      await appendEvent(c, { actor: "human", actorId: a.userId, itemId: a.itemId, kind: "priority", payload: { from: item.own, to: a.priority } });
    }
    return { outcome: "changed", from: item.own };
  });
}

/**
 * The priority picker on the item's page: the item's own priority and the options its board's Priority field has. With
 * no options when the board couldn't be read within `timeoutMs`, as while GitHub's rate limit holds the read, so the rest
 * of the page still shows. Null for an unknown item.
 */
export async function priorityPicker(
  pool: pg.Pool, backlogFor: (sourceId: string) => BacklogAdapter, itemId: string, timeoutMs = 10_000,
): Promise<{ own: number; options: number[] } | null> {
  const item = (await pool.query<{ source_id: string; own: number }>(
    "select source_id, coalesce(board_priority, 3)::int as own from item where id = $1", [itemId],
  )).rows[0];
  if (!item) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the board didn't answer within ${timeoutMs / 1000} seconds`)), timeoutMs);
  });
  try {
    return { own: item.own, options: await Promise.race([backlogFor(item.source_id).priorityOptions(), late]) };
  } catch (e) {
    console.error(`reading the board's Priority options for item ${itemId} failed:`, e);
    return { own: item.own, options: [] };
  } finally {
    clearTimeout(timer);
  }
}
