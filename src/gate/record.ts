// #528: builds the readiness record of one check from what the gate decided and what the judge answered.
import type { FactoryItem } from "../adapters/types.ts";
import { jsonLines, type Policy, type Verdict } from "../policy/policy.ts";
import type { CriteriaEntry, JudgedAcceptanceCriterion, ReadinessRecord } from "../store/readiness-records.ts";

export const NO_REASON = "The judge gave no reason.";
export const NOT_JUDGED = "It wasn't judged: the judge's answer left it out.";
export const UNREADABLE = "The judge's answer couldn't be read.";

/**
 * How the check got its verdicts: from the judge's `reply`, or with no judge asked. `passedBecause` is why every line
 * then passes without one. Neither means an engine rule failed first, so nothing was judged.
 */
export type Basis = { reply: string; readable: boolean } | { passedBecause: string } | null;

const said = (reason: unknown) => (typeof reason === "string" && reason.trim() ? reason : NO_REASON);

/** Each acceptance criterion from the judge's {"criterion":k,"scenario":true|false,"reason":"..."} lines. A no wins over a yes for the same k. */
function fromReply(criteria: string[], reply: string): JudgedAcceptanceCriterion[] {
  const answers = jsonLines(reply).filter((o) => typeof o.criterion === "number" && typeof o.scenario === "boolean");
  return criteria.map((text, i) => {
    const mine = answers.filter((a) => a.criterion === i + 1);
    const a = mine.find((x) => x.scenario === false) ?? mine[0];
    return a ? { text, canBeScenario: a.scenario === true, reason: said(a.reason) } : { text, canBeScenario: false, reason: NOT_JUDGED };
  });
}

/** Each doubt on the reply's flags lines, once. */
function doubts(reply: string): string[] {
  const all = jsonLines(reply).filter((o) => Array.isArray(o.flags) && Array.isArray(o.doubts)).flatMap((o) => o.doubts as unknown[]);
  return [...new Set(all.filter((d): d is string => typeof d === "string" && d.trim() !== ""))];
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
    openQuestions: basis !== null && "reply" in basis && basis.readable ? doubts(basis.reply) : [],
    ...(other.length ? { otherFailures: other } : {}),
  };
}
