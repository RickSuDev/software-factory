// #879: who closed an item's issue, and the comment they closed it with, as the withdrawal records them. Pure: no I/O.
//
// When the poller or the pr_closed webhook withdraws an item whose issue is closed, it reads the issue back
// (src/watcher/close-detail.ts) and puts withdrawalDetail's answer on the `withdrawn` transition's payload. When that
// names nobody, as when the issue is still open, the webhook's `closedBy` is the login that closed the PR. A Retro's close
// record (src/control/retro.ts closeRecord) reads them from there, so the Retro knows who stopped the work and why.
import { removeCredentialsFromJson } from "./credentials.ts";

/** One comment on an issue: its author's login, its text, and when it was posted, GitHub's ISO `created_at`. */
export type IssueComment = { login: string; body: string; postedAt: string };

/** How an issue closed, as its read gives it: who closed it and when, and the comments on it. */
export type IssueClose = { closedBy?: string; closedAt?: string; comments?: IssueComment[] };

/** How long before the close a comment may be posted and still be the one the person closed the issue with. */
export const CLOSE_COMMENT_MS = 60_000;

/**
 * The detail a `withdrawn` transition carries about the issue's close: `closedBy`, the login of the person who closed
 * it, and `closeComment`, the text of the comment that person closed it with. GitHub's "Close with comment" posts the
 * comment just before it closes the issue, so the comment is that person's newest one posted no later than the close and
 * at most CLOSE_COMMENT_MS before it: an older one was part of the talk on the issue, not of its close.
 * An issue that is still open, such as one whose opt-in label was taken off, gives neither. One closed with no comment
 * gives only `closedBy`.
 * The comment is free text, so it's made text Postgres takes, and its credentials are removed here, while it's whole: a
 * reader that clips it could cut a token in half, which no longer matches.
 */
export function withdrawalDetail(issue: IssueClose | null): { closedBy?: string; closeComment?: string } {
  if (!issue?.closedBy) return {};
  const by = issue.closedBy.toLowerCase();
  const closed = Date.parse(issue.closedAt ?? "");
  let last: { at: number; body: string } | undefined;
  for (const c of issue.comments ?? []) {
    const at = Date.parse(c.postedAt);
    if (c.login.toLowerCase() !== by || !c.body.trim() || !(at <= closed && at >= closed - CLOSE_COMMENT_MS)) continue;
    if (!last || at >= last.at) last = { at, body: c.body };
  }
  return { closedBy: issue.closedBy, ...(last ? { closeComment: removeCredentialsFromJson(last.body.toWellFormed().replaceAll("\0", "\uFFFD")) } : {}) };
}
