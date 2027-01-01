// #1637: what the PR addresser's reply file says of each thread, and the replies and the question the factory writes from
// it. A line is one of:
//
//   {"threadId":"<id>","fixed":true,"commit":"<sha>","body":"<what changed>"}   fixed, by that commit
//   {"threadId":"<id>","body":"<the evidence>"}                                 declined
//   {"threadId":"<id>","needsPerson":true,"body":"<what blocks it>"}            left for a person
import { factoryThread, type ReviewComment } from "../adapters/types.ts";
import type { AnsweredQuestion } from "../core/answered-question.ts";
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

/** A fixed thread's reply, by where the fix is: a commit's SHA, the PR's new description, or a commit that isn't known. */
export const fixedReply = (p: { repo: string; prNumber: number; fix: { commit: string } | "description" | "unknown"; account: string }) => {
  const where = p.fix === "description" ? `[the PR's description](${prUrl(p.repo, p.prNumber)})`
    : p.fix === "unknown" ? `[this PR's commits](${prUrl(p.repo, p.prNumber)}/commits). The PR addresser didn't say which of them holds the fix`
    : commitLink(p.repo, p.fix.commit);
  return `✅ Fixed in ${where}.\n\n${p.account}`;
};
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

/** How a question's bullet names a thread: by its first comment's place, with its link, and its text. */
function bulletOf(t: NamedThread): string {
  const at = t.path === null ? "A review's summary" : codeSpan(t.line ? `${t.path}:${t.line}` : t.path);
  return `- ${t.url ? `[${at}](${t.url})` : at}, "${short(t.body)}": `;
}

/** True when one of `question`'s bullets names `t`: by its link when it has one, since its line and text may change. */
function names(question: string, t: NamedThread): boolean {
  return question.split("\n").some((l) => l.startsWith("- ") && (t.url ? l.includes(`](${t.url}), "`) : l.startsWith(bulletOf(t))));
}

/** A thread a person was asked about, with the question and the owner's answer. */
export type AnsweredThread = AnsweredQuestion & { threadId: string };

/**
 * Each thread whose last "Needs a human" reply the owner has answered since: the newest of `questions`, the item's
 * answered ones, that names the thread and was answered after the reply. It holds after the answer is used, so a later
 * claim neither asks again nor works the thread without it. A reply with no time counts as older than any answer.
 */
export function answeredThreads(comments: ReviewComment[], trustedBot: string | null | undefined, questions: AnsweredQuestion[]): AnsweredThread[] {
  const newestFirst = [...questions].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return [...new Set(comments.map((c) => c.threadId))].flatMap((threadId) => {
    const thread = comments.filter((c) => c.threadId === threadId);
    const reply = thread.findLast((c) => factoryThread(c.author, trustedBot) && c.body.startsWith(NEEDS_HUMAN));
    if (!reply) return [];
    const q = newestFirst.find((x) => names(x.question, thread[0]!) && !(reply.createdAt && Date.parse(x.at) <= Date.parse(reply.createdAt)));
    return q ? [{ threadId, ...q }] : [];
  });
}

/** The line a question about threads on a PR opens with, after its count. */
const needsPersonOn = (repo: string, prNumber: number) => ` a person on [PR #${prNumber}](${prUrl(repo, prNumber)}):`;

/** True when `question` is one personQuestion wrote about this PR's threads. */
export const asksAboutThreads = (question: string, repo: string, prNumber: number): boolean =>
  question.split("\n", 1)[0]!.endsWith(needsPersonOn(repo, prNumber));

/** True when one of `question`'s bullets has no link and is on `path`, as a finding only a review's summary held is. */
function namesUnlinkedOn(question: string, path: string): boolean {
  const withLine = codeSpan(`${path}:0`);
  const upToLine = withLine.slice(0, withLine.lastIndexOf(":") + 1);
  return question.split("\n").some((l) => l.startsWith(`- ${upToLine}`) || l.startsWith(`- ${codeSpan(path)}, "`));
}

/**
 * The owner's answers about the factory's own open threads, for PR review's addresser, whether or not another stage's
 * agent used them: for each thread, the newest of `questions` that names it. A finding only a review's summary held has
 * no thread a later claim knows it by, and the next review may word it anew, so a thread no question names gets the
 * newest answer about such a finding on its file.
 */
export function answersAbout(threads: NamedThread[], questions: AnsweredQuestion[]): AnsweredQuestion[] {
  const newestFirst = [...questions].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return [...new Set(threads.flatMap((t) => newestFirst.find((q) => names(q.question, t))
    ?? newestFirst.find((q) => t.path !== null && namesUnlinkedOn(q.question, t.path)) ?? []))];
}

/** The question an item moves to Needs input with: each thread left for a person and its reason. */
export function personQuestion(p: { repo: string; prNumber: number; threads: (NamedThread & { reason: string })[]; ciFailed?: boolean }): string {
  const one = p.threads.length === 1;
  return [
    `${one ? "A review comment needs" : `${p.threads.length} review comments need`}${needsPersonOn(p.repo, p.prNumber)}`,
    p.threads.map((t) => `${bulletOf(t)}${underBullet(t.reason)}`).join("\n"),
    p.ciFailed ? "CI also failed on the PR's head. The factory goes back to that once you've answered." : "",
    `What should the factory do about ${one ? "it" : "each"}? The PR addresser works ${one ? "the thread" : "the threads"} again with your answer.`,
  ].filter(Boolean).join("\n\n");
}

/** What a `fixed` line lacks. `commit` is "none" when no commit fixes the thread, and "unknown" when it can't be told which does. */
export type Missing = { thread: NamedThread; account: boolean; commit: "none" | "unknown" | null };

/** The brief section that hands threads marked fixed back to the addresser, naming each one and what is missing. */
export function missingNote(missing: Missing[]): string {
  const what = (m: Missing) => [m.account ? "its account of what changed is missing" : "", m.commit === "none" ? "no commit fixes it" : "",
    m.commit === "unknown" ? "its line doesn't name a commit on this branch that fixes it" : ""].filter(Boolean).join(", and ");
  return "## Threads you marked fixed that the factory can't answer yet\n\n"
    + "The factory posts each fix's reply from its line in the reply file, and the lines of these threads lack something. "
    + "For each one, write its whole line again, `{\"threadId\":\"<id>\",\"fixed\":true,\"commit\":\"<sha>\",\"body\":\"<what changed>\"}`, leaving `commit` out only when the fix is the PR's new description. "
    + "When the description already holds the fix, write its `prSummary` line again too, with the summary as it stands and the thread in `threadIds`. "
    + "`commit` is the full id `git log` shows for the commit that fixed that thread. "
    + "Commit first when no commit fixes it yet, or decline it when there is nothing to change.\n\n"
    + missing.map((m) => `- \`${m.thread.threadId}\`, "${short(m.thread.body)}": ${what(m)}.`).join("\n");
}

/** The finding an attempt fails with when the account of a thread marked fixed never came. */
export const missingFinding = (t: NamedThread) =>
  `The PR addresser marked the thread \`${t.threadId}\`, "${short(t.body)}", fixed, and gave no account of what changed.`;
