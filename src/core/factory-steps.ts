// #1575: the lines a cell writes to an attempt's transcript for each step it runs itself after the stage's agent
// finishes: one line when the step starts and one when it ends. React-free and SDK-free, as src/agent/brief.ts is, so
// the cell, the SPA's transcript reader and the Retro's digest can all import it.

/** The `type` of a transcript's factory step line, one the SDK's own messages never take. */
export const STEP_TYPE = "factory_step";

/**
 * What a step is: a command of the repo's, a commit, a push, or a request to the cell API. A push is `branch-push`, since
 * the push-path guard (src/cell/push-path.ts) reads the bare word in quotes as a push of its own.
 */
export type StepKind = "command" | "commit" | "branch-push" | "request";

/**
 * A step's start entry. `id` tells the attempt's steps apart, since a command may run twice. `name` is the command as
 * the repo's config gives it, or for a request its method and route, such as `GET /ci-checks`. Times are ISO strings.
 */
export type StepStart = { type: typeof STEP_TYPE; event: "start"; id: string; kind: StepKind; name: string; startedAt: string };

/** A step's end entry, with its start's `id`, `kind` and `name`. */
export type StepEnd = {
  type: typeof STEP_TYPE; event: "end"; id: string; kind: StepKind; name: string;
  endedAt: string; durationMs: number; result: "passed" | "failed";
};
export type StepLine = StepStart | StepEnd;
