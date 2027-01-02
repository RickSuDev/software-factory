// #1575: the lines a cell writes to an attempt's transcript for each step it runs itself after the stage's agent
// finishes: one line when the step starts and one when it ends. React-free and SDK-free, as src/agent/brief.ts is, so
// the cell, the SPA's transcript reader and the Retro's digest can all import it.

import { removeCredentials, REMOVED } from "./credentials.ts";

/** The `type` of a transcript's factory step line, one the SDK's own messages never take. */
export const STEP_TYPE = "factory_step";

/**
 * What a step is: a command of the repo's, a commit, a push, or a request to the cell API. A push is `branch-push`, since
 * the push-path guard (src/cell/push-path.ts) reads the bare word in quotes as a push of its own.
 */
export type StepKind = "command" | "commit" | "branch-push" | "request";

/**
 * A step's start entry. `id` tells the attempt's steps apart, since a command may run twice. `name` is the command as
 * the repo's config gives it, with any flag the cell adds, for a request its method and route, such as `GET /ci-checks`,
 * for a commit its message, and for a push where it goes. It holds no credential (stepName). Times are ISO strings.
 */
export type StepStart = { type: typeof STEP_TYPE; event: "start"; id: string; kind: StepKind; name: string; startedAt: string };

/** A step's end entry, with its start's `id`, `kind` and `name`. */
export type StepEnd = {
  type: typeof STEP_TYPE; event: "end"; id: string; kind: StepKind; name: string;
  endedAt: string; durationMs: number; result: "passed" | "failed";
};
export type StepLine = StepStart | StepEnd;

/**
 * A step's name as its entries hold it, with no credential in it: what removeCredentials finds, and an authorization
 * header's whole value, whatever its scheme, up to the quote or line break that ends it.
 */
export const stepName = (name: string): string =>
  removeCredentials(name.replace(/(\bauthorization:\s*)[^\s"'][^"'\n]*/gi, `$1${REMOVED}`));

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
