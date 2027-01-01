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
 * How long a change may take until the board has it. It's under the 30 seconds the BFF waits for the API (API_TIMEOUT_MS
 * in src/bff/app.ts), so the page hears that the priority didn't change.
 */
export const PRIORITY_CHANGE_MS = 20_000;

/**
 * Sets the item's Priority field on its board, then the priority the claims are ordered by, and logs a `priority` event
 * with who changed it, from what and to what. A board that doesn't take the change leaves all of it as it was. Two
 * changes of one item go one after the other, so the board, the item and the log end on the same one. The item's row
 * isn't locked while the board answers, so a poll or a claim never waits on it. `priority_set_at` is taken after the
 * board has the change, so a poll that began before then doesn't put back the priority it read. Picking the priority
 * the item has still sets the board's field, which may have changed since the last poll, but logs nothing.
 * A poll may store another priority while the board answers, so the change is from the one the item has by then. When
 * that's the picked one already, the poll most likely read this very pick, so it's from the one the item had before.
 * A change the board hasn't taken within PRIORITY_CHANGE_MS, the wait for a connection and for an earlier change of the item
 * included, is refused, and nothing is sent to the board after that. A request already on its way then may still reach
 * the board, and the next poll reads what the board has. A change the board took in time is always seen through.
 * `timeout` makes the limit's signal, AbortSignal.timeout by default; a test passes one it aborts itself.
 */
export async function changePriority(
  pool: pg.Pool, backlogFor: (sourceId: string) => BacklogAdapter, a: { itemId: string; priority: number; userId: string },
  timeout: (ms: number) => AbortSignal = (ms) => AbortSignal.timeout(ms),
): Promise<PriorityChanged> {
  const signal = timeout(PRIORITY_CHANGE_MS);
  const tooLate = new Error(`the board didn't answer within ${PRIORITY_CHANGE_MS / 1000} seconds`);
  const late = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(tooLate), { once: true }));
  let taken = false;
  const change = withTx<PriorityChanged>(pool, async (c) => {
    await c.query("select pg_advisory_xact_lock(755, hashtext($1))", [a.itemId]);
    const item = (await c.query<{ source_id: string; external_id: string; repo: string | null; own: number }>(
      "select source_id, external_id, repo, coalesce(board_priority, 3)::int as own from item where id = $1", [a.itemId],
    )).rows[0];
    if (!item) return { outcome: "unknown" };
    try {
      signal.throwIfAborted();
      // Raced too, so a board that hangs doesn't keep the transaction and its connection open.
      await Promise.race([backlogFor(item.source_id).setPriority(item.external_id, a.priority, signal, item.repo), late]);
      taken = true;
    } catch (error) {
      return { outcome: "refused", error: signal.aborted ? tooLate : error };
    }
    const now = (await c.query<{ own: number }>("select coalesce(board_priority, 3)::int as own from item where id = $1 for update", [a.itemId])).rows[0]!.own;
    const from = now === a.priority ? item.own : now;
    await c.query("update item set board_priority = $2, priority_set_at = clock_timestamp() where id = $1", [a.itemId, a.priority]);
    if (from !== a.priority) {
      await appendEvent(c, { actor: "human", actorId: a.userId, itemId: a.itemId, kind: "priority", payload: { from, to: a.priority } });
    }
    return { outcome: "changed", from };
  });
  return Promise.race([change, late.catch((error: unknown) => (taken ? change : { outcome: "refused" as const, error }))]);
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
