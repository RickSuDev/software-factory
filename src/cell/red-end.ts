// #820: Red passes only on the factory's own red verdict for every scenario it expects, read from the report the real
// run of bdd.run wrote during the attempt, and only when its agent's last message asks nothing. An agent whose last
// message says it couldn't read the run's results, or asks how to go on, moves the item to Needs input with its words,
// whatever the report holds. Each Red attempt keeps red evidence: the report path and each expected scenario's verdict.
import type { RedEvidence } from "./api-client.ts";
import type { Results } from "../bdd/messages.ts";

/** #820's live evidence, printed once as the worker starts: the change acts only when a Red attempt ends. */
export const RED_END_LINE = "worker: Red passes only on its own red verdict for every expected scenario from a report written during the attempt, and an agent that couldn't read the run's results or asks how to go on moves the item to Needs input (#820)";

// Code can hold a `?` that asks nothing, as a regex or a URL's query does, so code is read as blank.
const prose = (text: string) => text.replace(/```[\s\S]*?(```|$)/g, " ").replace(/`[^`\n]*`/g, " ");

/** Whether a message asks something: a `?` that ends a sentence, on any line of it, outside code. */
export const asks = (text: string): boolean => /\?(?=[\s*_)"'»”’]|$)/.test(prose(text));

/** Whether a message says its agent couldn't read the run's results, its output or its report. */
export const couldNotRead = (text: string): boolean =>
  /\b(?:couldn['’]t|could not|can['’]t|cannot|can not|unable to|wasn['’]t able to|was not able to|failed to)\s+(?:\w+\s+){0,2}?read\b[^.!?\n]*\b(?:results?|output|report)\b/i.test(prose(text));

/**
 * The Needs input question for how Red's agent ended, or null when its last message neither says it couldn't read the
 * run's results nor asks anything. The question gives the agent's words whole.
 */
export function redEndQuestion(lastMessage: string): string | null {
  const text = lastMessage.trim();
  const unread = couldNotRead(text);
  if (!unread && !asks(text)) return null;
  const why = unread ? "its agent said it couldn't read the run's results" : "its agent asked how to go on";
  return `Red didn't pass: ${why}, so the factory needs your answer before Red runs again. The agent's last message:\n\n${text}`;
}

/**
 * The red evidence a Red attempt keeps from the real run's report, `results` its classified scenarios, or null when the
 * run wrote none. Each name in `expected` gets one verdict: `not run` when the report holds fewer of the item's scenarios
 * by that name than Red expects, or one in `unfinished`, the pickle ids a run cut short never finished. Otherwise its
 * worst: green, then crash, then red.
 */
export function redEvidence(report: string, results: Results | null, tag: string, expected: string[], finished?: Iterable<string>): RedEvidence {
  const done = finished ? new Set(finished) : null;
  const mine = results ? [...results].filter(([id, r]) => r.tags.includes(tag) && (!done || done.has(id))).map(([, r]) => r) : [];
  const want = new Map<string, number>();
  for (const name of expected) want.set(name, (want.get(name) ?? 0) + 1);
  const scenarios = [...want].map(([name, n]) => {
    const ran = mine.filter((r) => r.name === name);
    const verdict: RedEvidence["scenarios"][number]["verdict"] = ran.length < n ? "not run"
      : ran.some((r) => r.verdict === "green") ? "green" : ran.some((r) => r.verdict === "crash") ? "crash" : "red";
    return { name, verdict };
  });
  return { report, scenarios };
}
