// #820: Red passes only on the factory's own red verdict for every scenario it expects, read from the report the real
// run of bdd.run wrote during the attempt, and only when its agent neither asks the owner anything nor says it couldn't
// read the run's results, whatever the report holds. A Red attempt that reaches the real run keeps red evidence: the
// report path and each expected scenario's verdict.
// #1714: the agent says both in the fields of a structured answer, and its summary is never read for either.
import { z } from "zod";
import type { RedEvidence } from "./api-client.ts";
import type { Results } from "../bdd/messages.ts";
import { FEATURE_CHANGE, featureChangeAsks } from "../core/feature-change.ts";

/** #820's live evidence, printed once as the worker starts: the change acts only when a Red attempt ends. */
export const RED_END_LINE = "worker: Red passes only on its own red verdict for every expected scenario from a report written during the attempt, and an agent that couldn't read the run's results or asks how to go on moves the item to Needs input (#820)";

/** #1714: how Red's agent ends its session. `sop/prompts/red.md` says what goes in each field. */
export type RedAnswer = { summary: string; couldNotReadResults: string | null; question: string | null };

const textOrNull = { type: ["string", "null"] };
/** #1714: the JSON Schema the SDK holds Red's answer to. */
export const RED_ANSWER_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string", description: "What you did, as you'd write it in a last message" },
    couldNotReadResults: { ...textOrNull, description: "What you couldn't read of the run's results, or null, not a word such as None, when you read them" },
    question: { ...textOrNull, description: "The one question you need the Product Owner to answer before Red can go on, or null, not a word such as None, when you need nothing" },
  },
  required: ["summary", "couldNotReadResults", "question"],
  additionalProperties: false,
};

// A field that says nothing is read as null: one with no letter or digit in it, or whose whole text, its case, spacing
// and punctuation aside, is a word for an empty field. Any other word makes it text for the owner, so a field is never
// searched for these.
const EMPTY = new Set(["", "none", "nothing", "nil", "null", "no", "na", "notapplicable", "noquestion", "noquestions"]);
const field = z.string().nullable().transform((s) => s === null || EMPTY.has(s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")) ? null : s.trim());
const redAnswerShape = z.object({ summary: z.string(), couldNotReadResults: field, question: field });

/** #1714: the answer Red's session ended with, or null when it gave none the schema accepts. */
export function redAnswer(answer: unknown): RedAnswer | null {
  return redAnswerShape.safeParse(answer).data ?? null;
}

/**
 * #1714: the Needs input question for an answer that gives a question or names results its agent couldn't read, holding
 * the whole answer, or null for one that does neither. `earlierResults` are the summaries of the session's earlier turns:
 * a `FEATURE CHANGE` request in one joins the question, unless the last summary asks for the same file (#843).
 */
export function redAnswerQuestion({ summary, couldNotReadResults, question }: RedAnswer, earlierResults: string[] = []): string | null {
  if (question === null && couldNotReadResults === null) return null;
  const why = [question === null ? "" : "its agent asked a question", couldNotReadResults === null ? "" : "its agent couldn't read the run's results"].filter(Boolean).join(" and ");
  const inSummary = featureChangeAsks(summary);
  const earlier = [...featureChangeAsks(earlierResults.join("\n"))].filter(([path]) => !inSummary.has(path));
  return [`Red didn't pass: ${why}, so the factory needs your answer before Red runs again.`,
    ...(question === null ? [] : [`The agent's question:\n\n${question}`]),
    ...(couldNotReadResults === null ? [] : [`What the agent couldn't read of the run's results:\n\n${couldNotReadResults}`]),
    `The agent's summary:\n\n${summary}`,
    ...(earlier.length ? [`Earlier in the session, the agent asked to change a feature file:\n\n${earlier.map(([path, reason]) => `${FEATURE_CHANGE} ${path}: ${reason}`).join("\n")}`] : [])].join("\n\n");
}

/**
 * The red evidence a Red attempt keeps from the real run's report, `results` its classified scenarios, or null when the
 * run wrote none. Each expected scenario gets its own entry, so a Scenario Outline's rows that share a name each keep
 * their verdict. A name the report holds fewer of than Red expects gets `not run` for each one missing, as does one
 * outside `finished`, the pickle ids a run cut short did finish.
 */
export function redEvidence(report: string, results: Results | null, tag: string, expected: string[], finished?: Iterable<string>): RedEvidence {
  const done = finished ? new Set(finished) : null;
  const mine = results ? [...results].filter(([id, r]) => r.tags.includes(tag) && (!done || done.has(id))).map(([, r]) => r) : [];
  const scenarios = [...new Set(expected)].flatMap((name): RedEvidence["scenarios"] => {
    const ran = mine.filter((r) => r.name === name).map((r) => ({ name, verdict: r.verdict }));
    const missing = expected.filter((x) => x === name).length - ran.length;
    return [...ran, ...Array.from({ length: Math.max(0, missing) }, () => ({ name, verdict: "not run" as const }))];
  });
  return { report, scenarios };
}

/**
 * Why a Red attempt with this evidence can't be recorded as passed, or null when it can: it has none, or names a scenario
 * that didn't run or crashed. A `green` is a `@regression` scenario's, which `redGate` has judged by its tag.
 */
export function redPassRefusal(evidence: RedEvidence | undefined): string | null {
  if (!evidence?.scenarios.length) return "Red can't be recorded as passed: the attempt kept no red evidence";
  const unproved = evidence.scenarios.filter((s) => s.verdict === "not run" || s.verdict === "crash");
  return unproved.length ? `Red can't be recorded as passed: its red evidence gives ${unproved.map((s) => `"${s.name}" as ${s.verdict}`).join(", ")}` : null;
}
