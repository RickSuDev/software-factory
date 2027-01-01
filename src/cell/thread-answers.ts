// #1637: what the PR addresser's reply file says of each thread, and the replies and the question the factory writes from
// it. A line is one of:
//
//   {"threadId":"<id>","fixed":true,"commit":"<sha>","body":"<what changed>"}   fixed, by that commit
//   {"threadId":"<id>","body":"<the evidence>"}                                 declined
//   {"threadId":"<id>","needsPerson":true,"body":"<what blocks it>"}            left for a person
import { factoryThread, type ReviewComment } from "../adapters/types.ts";
import { codeSpan } from "../core/fence.ts";
import { underBullet } from "./review-summary.ts";

/** `text` is what the line's `body` says, trimmed, or null when it's absent or blank. */
export type ThreadAnswer = { kind: "fixed"; text: string | null; commit: string | null } | { kind: "declined"; text: string } | { kind: "person"; text: string | null };

/**
 * Each asked thread's answer in the reply file. The last line for a thread stands, since a hand-back runs the addresser
 * again on the same file. A `fixed` line after another takes the commit or the account it lacks from the earlier one.
 */
export function answersIn(lines: Record<string, unknown>[], asked: Set<string>): Map<string, ThreadAnswer> {
  const out = new Map<string, ThreadAnswer>();
  for (const r of lines) {
    if (typeof r.threadId !== "string" || !asked.has(r.threadId)) continue;
    const text = typeof r.body === "string" && r.body.trim() ? r.body.trim() : null;
    if (r.needsPerson === true) out.set(r.threadId, { kind: "person", text });
    else if (r.fixed === true) {
      const before = out.get(r.threadId);
      const earlier = before?.kind === "fixed" ? before : null;
      out.set(r.threadId, { kind: "fixed", text: text ?? earlier?.text ?? null, commit: typeof r.commit === "string" ? r.commit : earlier?.commit ?? null });
    } else if (text !== null) out.set(r.threadId, { kind: "declined", text });
  }
  return out;
}

const DECLINED = "Not changing this.";
const NEEDS_HUMAN = "### 🟥 Needs a human.";

/** `text` under `opening`, which stands once when the addresser wrote it too. */
const opened = (opening: string, text: string) => {
  const rest = text.startsWith(opening) ? text.slice(opening.length).trim() : text.trim();
  return rest ? `${opening}\n\n${rest}` : opening;
};

export const commitLink = (repo: string, sha: string) => `[\`${sha.slice(0, 7)}\`](https://github.com/${repo}/commit/${sha})`;
const prUrl = (repo: string, prNumber: number) => `https://github.com/${repo}/pull/${prNumber}`;

/** A fixed thread's reply. With no commit, the fix is the PR's new description. */
export const fixedReply = (p: { repo: string; prNumber: number; commit: string | null; account: string }) =>
  `✅ Fixed in ${p.commit ? commitLink(p.repo, p.commit) : `[the PR's description](${prUrl(p.repo, p.prNumber)})`}.\n\n${p.account}`;
export const declinedReply = (evidence: string) => opened(DECLINED, evidence);
export const needsHumanReply = (reason: string) => opened(NEEDS_HUMAN, reason);

/** What a thread left for a person with no reason given says. */
export const NO_REASON = "The PR addresser left this for a person and gave no reason.";

/** How many of the factory's answers a thread gets before its next comment takes it to a person. */
const MAX_ANSWERS = 2;

/**
 * Why a person's thread, its comments oldest first, goes to a person without the addresser: the factory answered it
 * twice and a trusted person commented again. Answers before the factory's last "Needs a human" reply don't count, since
 * a person was asked then. Null when the thread is the addresser's to work.
 */
export function cameBack(thread: ReviewComment[], trustedBot: string | null | undefined): string | null {
  const ours = (c: ReviewComment) => factoryThread(c.author, trustedBot);
  const since = thread.slice(thread.findLastIndex((c) => ours(c) && c.body.startsWith(NEEDS_HUMAN)) + 1);
  const last = since.at(-1);
  if (!last || ours(last) || since.filter(ours).length < MAX_ANSWERS) return null;
  return `The factory has already answered this thread twice, and it came back with another comment: "${short(last.body)}"`;
}

/** What the factory's "Needs a human" reply says when it's the thread's last comment, or null when it isn't. */
export function waitsForPerson(thread: ReviewComment[], trustedBot: string | null | undefined): string | null {
  const last = thread.at(-1);
  if (!last || !factoryThread(last.author, trustedBot) || !last.body.startsWith(NEEDS_HUMAN)) return null;
  return last.body.slice(NEEDS_HUMAN.length).trim() || NO_REASON;
}

/** A comment on one line, cut to 300 characters. */
function short(text: string): string {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length > 300 ? `${chars.slice(0, 300).join("")}…` : chars.join("");
}

/** A thread as a hand-back or a question names it, by the comment that opened it. */
export type NamedThread = Pick<ReviewComment, "threadId" | "path" | "line" | "body" | "url">;

/** The question an item moves to Needs input with: each thread left for a person and its reason. */
export function personQuestion(p: { repo: string; prNumber: number; threads: (NamedThread & { reason: string })[]; ciFailed?: boolean }): string {
  const one = p.threads.length === 1;
  const where = (t: NamedThread) => {
    const at = t.path === null ? "A review's summary" : codeSpan(t.line ? `${t.path}:${t.line}` : t.path);
    return t.url ? `[${at}](${t.url})` : at;
  };
  return [
    `${one ? "A review comment needs" : `${p.threads.length} review comments need`} a person on [PR #${p.prNumber}](${prUrl(p.repo, p.prNumber)}):`,
    p.threads.map((t) => `- ${where(t)}, "${short(t.body)}": ${underBullet(t.reason)}`).join("\n"),
    p.ciFailed ? "CI also failed on the PR's head. The factory goes back to that once you've answered." : "",
    `What should the factory do about ${one ? "it" : "each"}? The PR addresser works ${one ? "the thread" : "the threads"} again with your answer.`,
  ].filter(Boolean).join("\n\n");
}

/** What a `fixed` line lacks. */
export type Missing = { thread: NamedThread; account: boolean; commit: boolean };

/** The brief section that hands threads marked fixed back to the addresser, naming each one and what is missing. */
export function missingNote(missing: Missing[]): string {
  const what = (m: Missing) => [m.account ? "its account of what changed is missing" : "", m.commit ? "no commit fixes it" : ""].filter(Boolean).join(", and ");
  return "## Threads you marked fixed that the factory can't answer yet\n\n"
    + "The factory posts each fix's reply from its line in the reply file, and the lines of these threads lack something. "
    + "For each one, write its whole line again, `{\"threadId\":\"<id>\",\"fixed\":true,\"commit\":\"<sha>\",\"body\":\"<what changed>\"}`, leaving `commit` out only when the fix is the PR's new description. "
    + "Commit first when no commit fixes it yet, or decline it when there is nothing to change.\n\n"
    + missing.map((m) => `- \`${m.thread.threadId}\`, "${short(m.thread.body)}": ${what(m)}.`).join("\n");
}

/** The finding an attempt fails with when the account of a thread marked fixed never came. */
export const missingFinding = (t: NamedThread) =>
  `The PR addresser marked the thread \`${t.threadId}\`, "${short(t.body)}", fixed, and gave no account of what changed.`;
