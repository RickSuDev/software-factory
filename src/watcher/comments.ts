// #371: the poll's reading of /approve, /changes and /answer comments. GitHub's webhook can't reach a factory on
// localhost, so each poll reads the comments on the items that wait on a person and writes each command it finds to the
// outbox, as a webhook delivery does (src/watcher/webhook.ts). The worker applies it from there by the same rules.
import type pg from "pg";
import type { BacklogAdapter } from "../adapters/types.ts";
import type { Clock } from "../clock.ts";
import { lastTimedOut, parseCommand } from "../control/decisions.ts";
import { withTx } from "../store/db.ts";
import { appendEvent } from "../store/events.ts";
import { claimComment, CONSUMER, writeOutboxRows } from "../store/outbox.ts";

/** The kind of the event that logs a comment command a poll read. Its payload's `event` is a webhook `comment` event's. */
export const COMMENT_READ = "comment_read";

type Waiting = { id: string; external_id: string; asked: Date };

/**
 * The board's items a comment could decide on, with when the question or request each waits on was asked. An Abandoned
 * item takes a late decision only when it timed out waiting for it, as `revivable` has it. A withdrawn one keeps its
 * question open for good, so the query leaves those out itself, and a poll costs one query however many there are.
 */
async function waitingItems(pool: pg.Pool, sourceId: string): Promise<Waiting[]> {
  return (await pool.query<Waiting>(
    `select * from (
       select i.id, i.external_id,
              case when i.state = 'FeatureChangeRequest'
                then (select max(at) from event where item_id = i.id and kind = 'transition' and payload->>'event' = 'feature_change_requested')
                else (select min(asked_at) from question where item_id = i.id and answer is null and closed_at is null) end as asked
       from item i where i.source_id = $1 and (i.state in ('SignOff', 'NeedsInput', 'FeatureChangeRequest') or (i.state = 'Abandoned' and ${lastTimedOut("i.id")}))) w
     where asked is not null order by external_id`,
    [sourceId],
  )).rows;
}

/**
 * Reads the comments posted on each waiting item since its question was asked, and writes one comment command row per
 * new command, in the order they were posted. A comment posted before the question is passed over, and so is one an
 * earlier poll or a webhook delivery already took in. Every poll reads from the question on, so a comment one poll
 * misses is found by the next. `repoOf` names the repo of an item's issue as the board read has it, or null for an item
 * off the board, whose comments wait until it's back.
 *
 * One item's failed read is logged and stops no other. Only when every read succeeded does the board's
 * `comments_read_at` move on, to when the reading began, so a comment posted before that time has been read, unless its
 * item is off the board. Such an item doesn't hold the time back, since it may stay off the board for days.
 */
export async function readComments(d: {
  pool: pg.Pool; adapter: BacklogAdapter; sourceId: string; clock: Clock; repoOf: (externalId: string) => Promise<string | null>;
}): Promise<void> {
  const began = d.clock.now();
  let failed = false;
  for (const w of await waitingItems(d.pool, d.sourceId)) {
    try {
      const repo = await d.repoOf(w.external_id);
      if (repo) await readItem(d, w, repo);
    } catch (e) {
      failed = true;
      console.error(`poller: reading the comments on item ${w.external_id} failed, retrying next poll:`, e);
    }
  }
  if (!failed) await d.pool.query("update backlog_source set comments_read_at = $2 where id = $1", [d.sourceId, began]);
}

async function readItem(d: { pool: pg.Pool; adapter: BacklogAdapter }, w: Waiting, repo: string): Promise<void> {
  const found = await d.adapter.issueComments(w.external_id, repo, w.asked.toISOString());
  const commands = found.filter((c) => Date.parse(c.postedAt) >= w.asked.getTime() && parseCommand(c.body) !== null);
  if (commands.length === 0) return;
  await withTx(d.pool, async (c) => {
    for (const { id, login, body, postedAt } of commands) {
      if ((await claimComment(c, id, [w.id])).length === 0) continue;
      const eventId = await appendEvent(c, {
        actor: "system", actorId: "poller", itemId: null, kind: COMMENT_READ,
        payload: { event: { kind: "comment", externalId: w.external_id, repo, login, body, commentId: id, postedAt } },
      });
      await writeOutboxRows(c, CONSUMER.commentCommands, eventId, [w.id]);
    }
  });
}
