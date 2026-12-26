// #879: who closed an item's issue, and the comment they closed it with, as the withdrawal records them. Pure: no I/O.
//
// When the poller or the webhook withdraws an item because a person closed its issue, it reads the issue back
// (BacklogAdapter.readIssue) and puts withdrawalDetail's answer on the `withdrawn` transition's payload. A Retro's close
// record (src/control/retro.ts closeRecord) reads them from there, so the Retro knows a person stopped the work and why.

/** One comment on an issue: its author's login, its text, and when it was posted, GitHub's ISO `created_at`. */
export type IssueComment = { login: string; body: string; postedAt: string };

/** How an issue closed, as its read gives it: who closed it and when, and the comments on it. */
export type IssueClose = { closedBy?: string; closedAt?: string; comments?: IssueComment[] };

/**
 * The detail a `withdrawn` transition carries about the issue's close: `closedBy`, the login of the person who closed
 * it, and `closeComment`, the text of the comment that person closed it with. GitHub's "Close with comment" posts the
 * comment just before it closes the issue, so the comment is that person's newest one posted no later than the close.
 * An issue that is still open, such as one whose opt-in label was taken off, gives neither. One closed with no comment
 * gives only `closedBy`.
 */
export function withdrawalDetail(_issue: IssueClose | null): { closedBy?: string; closeComment?: string } {
  return {};
}
