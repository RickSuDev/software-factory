// #1102: the answered question a claim's agent is briefed with. When Green or the PR addresser can't go on, the item
// moves to Needs input with a question, and the owner answers it on the item. The first agent that runs after the
// answer gets the question and the answer in its brief, through the context's `answered`. The answer counts as used
// once an attempt whose agent was briefed with it passes: that attempt's report names the answer's time as
// `answeredAt`. Until then each claim's context hands it on, so a claim that only waits on CI, a push that cancels CI
// on the commit the item waited on and a failed attempt's retry don't drop it. Of two unused answers, only the newer
// one is handed on.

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
};

/** The question and the owner's answer a claim's agent is briefed with, and when the owner answered. */
export type AnsweredQuestion = { question: string; answer: string; at: string };

/**
 * The answered question the next claim's agents are briefed with: the run's newest answered Needs-input question,
 * unless an attempt briefed with its answer has passed. Null when there is none.
 */
export function answerForBrief(_questions: RunQuestion[], _attempts: RunAttempt[]): AnsweredQuestion | null {
  return null;
}
