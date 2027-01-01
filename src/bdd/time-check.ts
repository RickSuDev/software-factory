// The time check (#1099): reads the scenario report a suite run leaves behind and warns when the suite, or one of its
// scenarios, ran past its time limit. `node scripts/time-check.ts <report>` runs it. Not built yet: Green builds it to
// the contract at the top of features/steps/pbi-1099.steps.ts.

/**
 * The most the suite's scenarios may take together: the sum of their own times, however many ran at once. The value is
 * a placeholder: Green sets it, in whole minutes, from what the suite takes on main.
 */
export const SUITE_LIMIT_MS = 120 * 60_000;

/** Runs the time check on the report `argv` names, and gives back its exit code. */
export async function main(_argv: string[], _env: NodeJS.ProcessEnv): Promise<number> {
  throw new Error("the time check isn't built yet");
}
