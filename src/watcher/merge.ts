// What holds the factory's merge of a PR (PBI 181). The poller merges an InReview item's PR only when nothing here does.
import type pg from "pg";
import type { MergeView } from "../adapters/types.ts";
import { appendEvent, type Actor } from "../store/events.ts";

/** The note open-pr puts after each Definition of Done line left for the person who merges. */
const PERSON_NOTE = /\s*\*\(for the person who merges to check\)\*\s*$/;

/**
 * Each unticked line in the PR body's `## Definition of Done` section, which runs to the next heading. The factory
 * ticks the lines it checked itself, so an unticked one is left for the person who merges. A box elsewhere in the body
 * never counts.
 */
export function untickedDodLines(body: string): string[] {
  const out: string[] = [];
  let inDod = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(line)) {
      inDod = /^##\s+Definition of Done\s*$/i.test(line);
      continue;
    }
    const m = inDod ? /^\s*[-*]\s+\[ \]\s+(.*)$/.exec(line) : null;
    if (m) out.push(m[1].replace(PERSON_NOTE, ""));
  }
  return out;
}

/**
 * Why the factory leaves the PR alone, or null when it may merge: GitHub must read it `clean`, someone must have
 * approved it, and every Definition of Done line left for the person who merges must be ticked. A pending or failing
 * required check reads as `blocked` or `unstable`, so it holds the merge through the merge state.
 */
export function mergeBlocker(view: MergeView): string | null {
  if (view.mergeState !== "clean") return `GitHub reports the PR as ${view.mergeState}`;
  if (view.approvedBy.length === 0) return "nobody has approved the PR";
  const unticked = untickedDodLines(view.body);
  if (unticked.length) return `Definition of Done lines still unticked: ${unticked.join("; ")}`;
  return null;
}

/** The note on a question the factory's merge closed unanswered (PBI 262). */
export function mergedNote(prNumber: number, mergeSha: string | null): string {
  return mergeSha ? `The factory merged PR #${prNumber} as commit ${mergeSha}.` : `The factory merged PR #${prNumber}.`;
}

/**
 * Logs `factory_merged` for a merge the factory asked for but never saw answered (PBI 181). The poller records each
 * merge attempt as `factory_merge_attempt` in its own committed write before it calls GitHub, so a merge that went
 * through while the call failed (a 5xx or a timeout after the merge, or a commit that failed afterwards) is still
 * logged as the factory's when the poller or the webhook later sees the PR merged. Only the item's latest attempt on
 * this PR counts, and only while no `factory_merged` or `factory_merge_refused` for the PR came after it. Called in
 * the transaction that moves the item through `merged`. Returns whether it logged the merge.
 */
export async function logAttemptedMerge(c: pg.ClientBase, itemId: string, prNumber: number, mergeSha: string | null, actor: Actor): Promise<boolean> {
  const attempt = (await c.query<{ payload: { repo: string; prNumber: number; approvers: string[]; waitingIn?: string; question?: string | null; questionId?: string | null } }>(
    `select a.payload from event a
     where a.item_id = $1 and a.kind = 'factory_merge_attempt' and (a.payload->>'prNumber')::int = $2
       and not exists (
         select 1 from event e
         where e.item_id = $1 and e.kind in ('factory_merged', 'factory_merge_refused') and (e.payload->>'prNumber')::int = $2 and e.at >= a.at
       )
       and a.at = (select max(at) from event where item_id = $1 and kind = 'factory_merge_attempt' and (payload->>'prNumber')::int = $2)`,
    [itemId, prNumber],
  )).rows[0];
  if (!attempt) return false;
  const { repo, approvers, waitingIn, question, questionId } = attempt.payload;
  // An attempt made while the item waited in NeedsInput names its question. The move through `merged` has closed it
  // unanswered by now, so it gets the note the direct merge gives it, and the event names it (PBI 262).
  if (questionId) {
    await c.query("update question set closed_note = $2 where id = $1 and answer is null", [questionId, mergedNote(prNumber, mergeSha)]);
  }
  const waiting = waitingIn ? { waitingIn, question: question ?? null } : {};
  await appendEvent(c, { ...actor, itemId, kind: "factory_merged", payload: { repo, prNumber, mergeSha, approvers, ...waiting } });
  return true;
}

/** One Definition of Done verdict the cell recorded at a commit (PBI 985): a `policy_result` row with `file` 'dod'. */
export type DodVerdict = { line: number; text: string; status: string; reason: string | null; at: Date };

/** A line the cell's last check at the PR's head failed, which holds the factory's merge (PBI 985). */
export type FailedDodLine = { line: number; text: string; reason: string | null };

/**
 * What the poller records on the run while it passes a PR over for a failed Definition of Done line (PBI 985), which
 * Floor's "Waiting on you" row shows: the PR, its head, the commit the deciding check ran at (the head, or the last
 * commit checked when no check ran at the head) and each line that check failed.
 */
export type MergeWithheld = { prNumber: number; headSha: string; checkedSha: string; lines: FailedDodLine[] };

/**
 * The lines the cell's last Definition of Done check at a commit failed, in line order (PBI 985). A check's rows share
 * their `at`, so the last check is the rows with the latest `at`. A line left for the person who merges isn't a
 * failure: the PR body's unticked box holds the merge for it. No check at the commit fails no line.
 */
export function lastCheckFailures(verdicts: DodVerdict[]): FailedDodLine[] {
  if (verdicts.length === 0) return [];
  const last = Math.max(...verdicts.map((v) => v.at.getTime()));
  return verdicts
    .filter((v) => v.at.getTime() === last && v.status === "failed")
    .sort((a, b) => a.line - b.line)
    .map(({ line, text, reason }) => ({ line, text, reason }));
}

/** A Definition of Done verdict with the commit its check ran at (PBI 985). */
export type ShaDodVerdict = DodVerdict & { sha: string };

/**
 * The check that decides whether the poller may merge the PR at `head` (PBI 985), and the lines it failed. The cell's
 * last check at the head decides when there is one, so a line that failed at an older head doesn't hold it. A head no
 * check ran at, such as one a person's "Update branch" or push moved the PR to, doesn't lift a hold: the run's newest
 * check at any head decides, and the record names the commit it ran at, until a cell checks the new head. No check on
 * the run fails no line.
 */
export function decidingDodCheck(verdicts: ShaDodVerdict[], head: string): { sha: string; lines: FailedDodLine[] } {
  const atHead = verdicts.filter((v) => v.sha === head);
  if (atHead.length) return { sha: head, lines: lastCheckFailures(atHead) };
  if (verdicts.length === 0) return { sha: head, lines: [] };
  const newest = verdicts.reduce((a, b) => (b.at.getTime() > a.at.getTime() ? b : a));
  return { sha: newest.sha, lines: lastCheckFailures(verdicts.filter((v) => v.sha === newest.sha)) };
}

/** The commit whose Definition of Done check decides the merge at `head` on the run, and the lines it failed (PBI 985). */
export async function failedDodAtHead(c: pg.ClientBase | pg.Pool, runId: string, head: string): Promise<{ sha: string; lines: FailedDodLine[] }> {
  const rows = (await c.query<ShaDodVerdict>(
    `select criterion_index as line, criterion as text, status, reason, at, checked_sha as sha from policy_result
     where run_id = $1 and file = 'dod' and checked_sha is not null and criterion_index > 0`,
    [runId],
  )).rows;
  return decidingDodCheck(rows, head);
}
