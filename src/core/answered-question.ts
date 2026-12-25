// #1102: the answered question a claim's agent is briefed with. When a stage after Specify can't go on, the item
// moves to Needs input with a question, and the owner answers it on the item. The first agent that runs after the
// answer gets the question and the answer in its brief, through the context's `answered`. The answer counts as used
// once an attempt whose agent was briefed with it passes: that attempt's report names the answer's time as
// `answeredAt`. A briefed attempt that ended its claim while CI on its push was still running passes only in the claim
// that takes over that CI wait, in a later attempt of the same stage with no agent and no `answeredAt`; that pass uses
// the answer too. Until then each claim's context hands it on, so a claim that only waits on CI, a push that cancels CI
// on the commit the item waited on and a failed attempt's retry don't drop it. Of two unused answers, only the newer
// one is handed on.
import { fenced } from "./fence.ts";

/** The line the worker prints as it starts, the live evidence that this code runs (src/worker/start-lines/1102.ts). */
export const ANSWERED_BRIEF_LINE = "cell API: hands the owner's newest unused answer to the next agent's brief, until an attempt briefed with it passes";

/** One of the run's questions, as the item's event log holds it: its kind, its text and, once answered, the answer. */
export type RunQuestion = {
  kind: string;
  body: string;
  askedAt: string;
  answer: string | null;
  answeredAt: string | null;
};

/** One of the run's stage attempts that ended, as its report gave it: `answeredAt` when its brief carried an answer. */
export type RunAttempt = {
  stageId: string;
  attempt: number;
  status: string;
  answeredAt?: string | null;
  /** The attempt ended its claim while CI on the commit it pushed was still running (its ci_pending transition). */
  ciPending?: boolean;
};

/** The question and the owner's answer a claim's agent is briefed with, and when the owner answered. */
export type AnsweredQuestion = { question: string; answer: string; at: string };

/** An ISO time as milliseconds, so "…:00Z" and "…:00.000Z" name the same answer. NaN for none. */
const ms = (t: string | null | undefined) => (t ? Date.parse(t) : Number.NaN);

/**
 * The answered question the next claim's agents are briefed with: the run's newest answered Needs-input question,
 * unless an attempt briefed with its answer has passed, or stopped on pending CI before a later attempt of its stage
 * passed. Null when there is none. A sign-off question's answer is
 * Specify's decision, which reaches its brief another way.
 */
export function answerForBrief(questions: RunQuestion[], attempts: RunAttempt[]): AnsweredQuestion | null {
  const newest = questions
    .filter((q) => q.kind === "needs_input" && q.answer !== null && !Number.isNaN(ms(q.answeredAt)))
    .sort((a, b) => ms(b.answeredAt) - ms(a.answeredAt))[0];
  if (!newest) return null;
  const at = ms(newest.answeredAt);
  const briefed = attempts.filter((a) => ms(a.answeredAt) === at);
  if (briefed.some((a) => a.status === "passed")) return null;
  const passedAfter = (b: RunAttempt) => attempts.some((a) => a.status === "passed" && a.stageId === b.stageId && a.attempt > b.attempt);
  if (briefed.some((b) => b.status === "stopped" && b.ciPending && passedAfter(b))) return null;
  return { question: newest.body, answer: newest.answer!, at: newest.answeredAt! };
}

/**
 * The answer's time a CI wait at `stageId` names: that of the attempt whose push it waits on. The wait's last attempt
 * may be one that only took the wait up and stopped with CI still running, which briefed no agent, so this steps back
 * over such attempts to the first one with an answer. Undefined when the attempt that pushed carried none.
 */
export function waitAnsweredAt(attempts: RunAttempt[], stageId: string): string | undefined {
  const mine = attempts.filter((a) => a.stageId === stageId).sort((a, b) => b.attempt - a.attempt);
  for (const a of mine) {
    if (a.status !== "stopped" || !a.ciPending) return undefined;
    if (a.answeredAt) return new Date(a.answeredAt).toISOString();
  }
  return undefined;
}

/** The section of an agent's brief that carries the question and the owner's answer. */
export function answeredBrief(a: AnsweredQuestion): string {
  return [
    "## The Product Owner answered your question",
    `Earlier in this run the factory stopped at this question, and the owner answered it at ${a.at}. Take the answer into account in what you do now: it may change what you did before the question.`,
    "The question:",
    fenced(a.question),
    "The owner's answer:",
    fenced(a.answer),
  ].join("\n\n");
}

/** The line an attempt's recorded message gets when its agent's brief carried the owner's answer. */
export function answeredNote(at: string): string {
  return `This attempt's brief carried the owner's answer, given at ${at}.`;
}
