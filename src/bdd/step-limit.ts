// The suite's default step limit (#1190). Cucumber ends a step that runs longer than its limit, and a step that sets no
// limit of its own gets cucumber's default of 5 seconds. On a busy test machine a step that starts a worker or a nested
// run can take longer than that with nothing wrong, so features/support/step-limit.ts sets the default to this instead.
// A step that sets its own limit keeps it.
export const DEFAULT_STEP_LIMIT_MS = 60_000;
