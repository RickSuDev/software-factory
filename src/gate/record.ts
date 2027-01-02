// #528: builds the readiness record of one check from what the gate decided and what the judge answered.
import type { FactoryItem } from "../adapters/types.ts";
import { answersCriterion, jsonLines, type Policy, type Verdict } from "../policy/policy.ts";
import type { CriteriaEntry, JudgedAcceptanceCriterion, ReadinessRecord } from "../store/readiness-records.ts";

export const NO_REASON = "The judge gave no reason.";
export const NOT_JUDGED = "It wasn't judged: the judge's answer left it out.";
export const UNREADABLE = "The judge's answer couldn't be read.";
export const NO_DOUBTS_ANSWER = "The judge's answer didn't say whether it had doubts.";

/**
 * How the check got its verdicts: from the judge's `reply`, or with no judge asked. `passedBecause` is why every line
 * then passes without one. Neither means an engine rule failed first, so nothing was judged.
 */
export type Basis = { reply: string; readable: boolean } | { passedBecause: string } | null;

const said = (reason: unknown) => (typeof reason === "string" && reason.trim() ? reason : NO_REASON);

/**
 * Each acceptance criterion from the judge's {"criterion":k,"scenario":true|false,"reason":"..."} lines. An answer with no
 * `criterion` number is numbered by its `index` (#1817). A no wins over a yes for the same k.
 */
function fromReply(criteria: string[], reply: string): JudgedAcceptanceCriterion[] {
  const answers = jsonLines(reply).filter(answersCriterion);
  const numberOf = (o: Record<string, unknown>) => (typeof o.criterion === "number" ? o.criterion : o.index);
  return criteria.map((text, i) => {
    const mine = answers.filter((a) => numberOf(a) === i + 1);
    const a = mine.find((x) => x.scenario === false) ?? mine[0];
    return a ? { text, canBeScenario: a.scenario === true, reason: said(a.reason) } : { text, canBeScenario: false, reason: NOT_JUDGED };
  });
}

/**
 * Each doubt on any line of the reply, once. One that isn't a string is kept as its JSON, and a lone string or object
 * counts as a list of one. A reply that gives no doubts at all, not even an empty list, never said it had none, so the
 * one entry is then `unanswered`.
 */
function doubts(reply: string, unanswered: string): string[] {
  const given = jsonLines(reply).map((o) => o.doubts).filter((d) => typeof d === "string" || (typeof d === "object" && d !== null));
  if (given.length === 0) return [unanswered];
  const entries = given.flat().filter((d) => d !== null).map((d) => (typeof d === "string" ? d : JSON.stringify(d)));
  return [...new Set(entries.filter((d) => d.trim() !== ""))];
}

/** The record of a check of `item` against `dor`, null when it couldn't be loaded, whose verdicts are `results`. */
export function readinessRecord(item: FactoryItem, dor: Policy | null, results: Verdict[], basis: Basis, checkedAt: Date): ReadinessRecord {
  const other = results.filter((r) => r.index === 0 && r.status !== "passed").map((r) => r.reason);
  const unasked = `It wasn't judged: ${other.join(" ") || "the judge wasn't asked."}`;
  const unreadable = basis !== null && "reply" in basis && !basis.readable;
  const criteria = (dor?.criteria ?? []).map((c): CriteriaEntry => {
    const r = results.find((x) => x.index === c.index);
    if (!r) return { line: c.text, result: "failed", reason: unasked };
    return {
      line: c.text, result: r.status === "passed" ? "passed" : "failed",
      reason: unreadable ? UNREADABLE : r.reason === "not judged" ? NOT_JUDGED : said(r.reason),
    };
  });
  const each = (canBeScenario: boolean, reason: string) => item.acceptanceCriteria.map((text) => ({ text, canBeScenario, reason }));
  return {
    checkedAt, criteria,
    verdict: results.every((r) => r.status === "passed") ? "passed" : "failed",
    acceptanceCriteria: basis === null ? each(false, unasked)
      : "passedBecause" in basis ? each(true, basis.passedBecause)
      : basis.readable ? fromReply(item.acceptanceCriteria, basis.reply) : each(false, UNREADABLE),
    openQuestions: basis !== null && "reply" in basis ? doubts(basis.reply, basis.readable ? NO_DOUBTS_ANSWER : UNREADABLE) : [],
    ...(other.length ? { otherFailures: other } : {}),
  };
}
