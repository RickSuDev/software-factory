// #1549: the review an earlier attempt posted and never finished, as when GitHub accepted it and then failed every
// lookup of its threads. The next attempt learns of it from GitHub alone, so it can go on from that review instead of
// posting a second one with the same findings.
import { factoryThread, type LineComment, type Review, type ReviewComment } from "../adapters/types.ts";
import { roundIn, summaryFindings } from "./review-summary.ts";

/** A review the factory posted at `head` and didn't finish: the round it names, and the findings only its summary holds. */
export type UnfinishedReview = { head: string; round: number; inSummary: LineComment[] };

/**
 * The factory's newest review on the PR when the attempt that posted it ended before it had the review's threads, or
 * null. `reviews` are the PR's, oldest first, and `comments` its open threads'. Such a review has an open thread of its
 * own, and nothing the factory does once it has the threads is on the PR: the review's list links none of them (#1533),
 * and the factory has replied in none. A review whose links GitHub refused reads the same, and its threads are as open.
 * A reply is a review with no first line of the factory's, so it's never taken for one.
 */
export function unfinishedReview(reviews: Review[], comments: ReviewComment[], trustedBot: string | null | undefined): UnfinishedReview | null {
  const posted = reviews.filter((r) => factoryThread(r.author, trustedBot) && roundIn(r.body) !== null);
  const last = posted.at(-1);
  if (!last?.commitSha) return null;
  const byThread = new Map<string, ReviewComment[]>();
  for (const c of comments) byThread.set(c.threadId, [...(byThread.get(c.threadId) ?? []), c]);
  const own = [...byThread.values()].filter(([first]) => first!.review === last.id && factoryThread(first!.author, trustedBot));
  // A thread with no page of its own can't show whether the list links it, so it counts as finished.
  const untouched = own.every(([first, ...replies]) =>
    first!.url !== undefined && !last.body.includes(`(${first!.url})`) && !replies.some((c) => factoryThread(c.author, trustedBot)));
  if (!own.length || !untouched) return null;
  return { head: last.commitSha, round: roundIn(last.body)!,
    inSummary: summaryFindings(last.body, own.map(([first]) => ({ path: first!.path ?? "", line: first!.line ?? 0, body: first!.body })), posted.slice(0, -1).map((r) => r.body)) };
}
