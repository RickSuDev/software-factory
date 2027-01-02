// #1575: the lines a cell writes to an attempt's transcript for each step it runs itself after the stage's agent
// finishes: one line when the step starts and one when it ends. React-free and SDK-free, as src/agent/brief.ts is, so
// the cell, the SPA's transcript reader and the Retro's digest can all import it.

import { removeCredentials, REMOVED } from "./credentials.ts";

/** The `type` of a transcript's factory step line, one the SDK's own messages never take. */
export const STEP_TYPE = "factory_step";

/**
 * What a step is: a command of the repo's, a commit or a merge, a push, a request to the cell API, or a call to GitHub,
 * which makes cell API requests of its own (src/cell/engine.ts's hostStep and FETCH_STEPS). A push is
 * `branch-push`, since the push-path guard (src/cell/push-path.ts) reads the bare word in quotes as a push of its own.
 */
export type StepKind = "command" | "commit" | "branch-push" | "request" | "github";

/**
 * A step's start entry. `id` tells the attempt's steps apart, since a command may run twice. `name` is the command as
 * the repo's config gives it, with any flag the cell adds, for a request its method and route, such as `GET /ci-checks`,
 * for a commit its message, for a push where it goes, and for a call to GitHub the call and the cell API requests it covers.
 * stepName takes the credentials it can tell by their shape out of it. Times are ISO strings.
 */
export type StepStart = { type: typeof STEP_TYPE; event: "start"; id: string; kind: StepKind; name: string; startedAt: string };

/** A step's end entry, with its start's `id`, `kind` and `name`. */
export type StepEnd = {
  type: typeof STEP_TYPE; event: "end"; id: string; kind: StepKind; name: string;
  endedAt: string; durationMs: number; result: "passed" | "failed";
};
export type StepLine = StepStart | StepEnd;

// One shell word, or one part of it: an escaped character, a $'…', '…' or "…" string, or a bare character. A string with
// no closing quote runs to the end of the text.
const PARTS = [String.raw`\\[\s\S]`, String.raw`\$'(?:\\[\s\S]|[^'\\])*(?:'|$)`, String.raw`'[^']*(?:'|$)`, String.raw`"(?:\\[\s\S]|[^"\\])*(?:"|$)`, String.raw`[^\s\\"';&|]`].join("|");

/** A shell word's characters once its quotes and escapes are read, each with its place in the text and the quote it's in. */
function wordChars(word: string, at: number): { char: string; at: number; quote: string }[] {
  return [...word.matchAll(new RegExp(PARTS, "g"))].flatMap((part) => {
    const text = part[0];
    const start = at + part.index;
    const open = /^\$?(['"])/.exec(text);
    if (!open) return text === "\\\n" ? [] : [{ char: text.at(-1)!, at: start + text.length - 1, quote: "" }];
    const quote = open[1]!;
    const end = text.length > open[0].length && text.endsWith(quote) ? text.length - 1 : text.length;
    const inner = text.slice(open[0].length, end);
    // A plain '…' string has no escapes.
    return [...inner.matchAll(text.startsWith("'") ? /[\s\S]/g : /\\?[\s\S]/g)].filter((c) => c[0] !== "\\\n")
      .map((c) => ({ char: c[0].at(-1)!, at: start + open[0].length + c.index + c[0].length - 1, quote }));
  });
}

/**
 * `text` with each authorization header's whole value replaced by REMOVED, whatever its scheme. The command is read as
 * shell words, since a shell takes a header's quotes before its name, after its colon or part way through its value. A
 * value whose first character is quoted ends with its word. Any other runs to the end of the line, as in
 * `Authorization: Basic abc`, and one that holds a command substitution, whose quotes nest, to the end of the text.
 */
function removeAuthorization(text: string): string {
  const words = [...text.matchAll(new RegExp(`(?:${PARTS})+`, "g"))].map((w) => ({ at: w.index, end: w.index + w[0].length, raw: w[0] }));
  let out = "";
  let done = 0;
  for (const [i, word] of words.entries()) {
    if (word.at < done) continue;
    const chars = wordChars(word.raw, word.at);
    const header = /authorization[\\"']*\s*:\s*/i.exec(chars.map((c) => c.char).join(""));
    if (!header) continue;
    const from = header.index + header[0].length;
    const value = chars[from];
    // The value is the next word's when this one ends at the header's colon.
    let last = value ? i : i + 1;
    if (!words[last]) continue;
    const start = value?.at ?? words[last]!.at;
    if (!value?.quote) {
      while (words[last + 1] && !text.slice(words[last]!.end, words[last + 1]!.at).includes("\n")) last++;
    }
    const end = /\$\(|`/.test(text.slice(start, words[last]!.end)) ? text.length : words[last]!.end;
    out += text.slice(done, start) + REMOVED + (value?.quote ?? "");
    done = end;
  }
  return out + text.slice(done);
}

/**
 * A step's name as its entries hold it, without the credentials that can be told by their shape: an authorization
 * header's whole value, and what removeCredentials finds, such as a GitHub token or a URL's password. A secret of any
 * other shape, such as the value in `--token abc` or `NPM_TOKEN=abc npm ci`, stays as the repo's config gives it.
 */
export const stepName = (name: string): string => removeCredentials(removeAuthorization(name));

/** A step as a reader of the transcript shows it. Its duration and result are null when its cell never wrote its end. */
export type Step = { name: string; startedAt: string; durationMs: number | null; result: "passed" | "failed" | null };

const isStart = (m: Partial<StepStart>) => typeof m.id === "string" && typeof m.name === "string" && !Number.isNaN(Date.parse(m.startedAt ?? ""));

/**
 * Reads one attempt's step lines, each already parsed, in order. A start line gives a new step, for its reader to list
 * where the line stands, and the step's end line fills that same object in. Any other line gives null.
 */
export function stepReader(): (line: unknown) => Step | null {
  const byId = new Map<string, Step>();
  return (line) => {
    const m = line as Partial<StepStart> | Partial<StepEnd> | null;
    if (m?.type !== STEP_TYPE) return null;
    if (m.event === "start") {
      if (!isStart(m)) return null;
      const step: Step = { name: m.name!, startedAt: m.startedAt!, durationMs: null, result: null };
      byId.set(m.id!, step);
      return step;
    }
    const step = m.event === "end" && typeof m.id === "string" ? byId.get(m.id) : undefined;
    if (step && m.event === "end" && typeof m.durationMs === "number" && (m.result === "passed" || m.result === "failed")) {
      step.durationMs = m.durationMs;
      step.result = m.result;
    }
    return null;
  };
}
