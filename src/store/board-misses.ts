// PBI 583: an item the factory holds that a board read passing the 90% guard left out, while its own issue is open and
// carries the opt-in label, has a first miss recorded by that poll. A read that holds the item again clears it. The
// next poll that leaves the item out again moves it to NeedsInput, asking the owner whether to withdraw it. While it
// waits there off the board, the scheduler doesn't claim it, whatever answer its question has.
import type pg from "pg";
import { BACK_ON_BOARD } from "../core/questions.ts";
import type { ItemState } from "../core/states.ts";
import { withTx } from "./db.ts";
import type { Actor } from "./events.ts";
import { transitionItem } from "./items.ts";

/** The states a miss is recorded in, and that a second miss in a row moves to NeedsInput. */
export const MISSABLE: readonly ItemState[] = ["Queued", "InProgress", "InReview"];

/** When a poll recorded the item's first miss, or null when the item has none recorded. */
export async function firstMiss(c: pg.Pool | pg.PoolClient, itemId: string): Promise<Date | null> {
  return (await c.query<{ at: Date | null }>("select board_missed_at as at from item where id = $1", [itemId])).rows[0]?.at ?? null;
}

/**
 * Records a board read that left the item out while its issue stayed open and labelled. Returns "recorded" for a first
 * miss, "again" when a miss was already recorded and the item is still in a state such a miss moves, and "none" when
 * nothing is to be done: the item is in another state, or already waits off the board. On "again" the caller asks the
 * question and then calls moveOffBoard.
 */
export async function recordMiss(pool: pg.Pool, itemId: string, now: Date): Promise<{ kind: "recorded" | "none" } | { kind: "again"; at: Date }> {
  return withTx(pool, async (c) => {
    const row = (await c.query<{ state: ItemState; board_missed_at: Date | null; off_board_from: string | null }>(
      "select state, board_missed_at, off_board_from from item where id = $1 for update", [itemId],
    )).rows[0];
    if (!row || row.off_board_from !== null || !MISSABLE.includes(row.state)) return { kind: "none" };
    if (row.board_missed_at) return { kind: "again", at: row.board_missed_at };
    await c.query("update item set board_missed_at = $2 where id = $1", [itemId, now]);
    return { kind: "recorded" };
  });
}

/**
 * Moves an item with a recorded miss to NeedsInput through `taken_off_board`, asking `question`, and marks it off the
 * board from the state it left. Leaving InProgress fences its cell, which frees its WIP slot. Its PR stays open. An item
 * another move got to first, or already off the board, is left as it is.
 */
export async function moveOffBoard(pool: pg.Pool, itemId: string, question: string, actor: Actor): Promise<boolean> {
  return withTx(pool, async (c) => {
    const row = (await c.query<{ state: ItemState; board_missed_at: Date | null; off_board_from: string | null }>(
      "select state, board_missed_at, off_board_from from item where id = $1 for update", [itemId],
    )).rows[0];
    if (!row || row.off_board_from !== null || !row.board_missed_at || !MISSABLE.includes(row.state)) return false;
    await transitionItem(c, itemId, "taken_off_board", actor);
    await c.query("insert into question (item_id, kind, body) values ($1, 'needs_input', $2)", [itemId, question]);
    await c.query("update item set off_board_from = $2 where id = $1", [itemId, row.state]);
    return true;
  });
}

/**
 * A board read held the item. Its recorded miss clears. An item waiting off the board has its open question answered by
 * the factory, `answered_by` left null, and goes back: to InReview when it came from there, and otherwise stays in
 * NeedsInput, answered, for the scheduler to claim at its run's next stage. Returns whether anything changed.
 */
export async function heldAgain(pool: pg.Pool, itemId: string, actor: Actor): Promise<boolean> {
  return withTx(pool, async (c) => {
    const row = (await c.query<{ state: ItemState; board_missed_at: Date | null; off_board_from: string | null }>(
      "select state, board_missed_at, off_board_from from item where id = $1 for update", [itemId],
    )).rows[0];
    if (!row || (row.board_missed_at === null && row.off_board_from === null)) return false;
    if (row.off_board_from !== null && row.state === "NeedsInput") {
      await c.query(
        `update question set answer = $2, decision = 'answer', answered_at = now()
         where item_id = $1 and kind = 'needs_input' and answer is null and closed_at is null`,
        [itemId, BACK_ON_BOARD],
      );
      if (row.off_board_from === "InReview") await transitionItem(c, itemId, "back_on_board", actor, { answer: BACK_ON_BOARD });
    }
    await c.query("update item set board_missed_at = null, off_board_from = null where id = $1", [itemId]);
    return true;
  });
}
