// The steps `npm run bdd` cleans up in as a run ends (#1180): stopping its test databases (PBI 486), then stopping
// every other process the run started, its BFFs among them (PBI 468), and so on. Each step runs whether or not the one
// before it failed, so a failure in one never leaves the rest undone. A step that fails is named in the run's output
// with why, and the run's exit code then says it didn't pass.

/** One cleanup step: what the output calls it, such as "stopping the test databases", and the work. */
export type CleanupStep = { name: string; run: () => unknown };

/** The line the run's output gives for a cleanup step that failed. */
export function cleanupFailure(name: string, error: unknown): string {
  const why = error instanceof Error ? error.message : String(error);
  return `npm run bdd: ${name} failed as the run ended: ${why.replace(/\s*\n\s*/g, " ")}\n`;
}

/** Runs every step in order, each whatever became of those before it, writes a line for each that fails, and gives back their names. */
export async function runCleanup(steps: readonly CleanupStep[], write: (line: string) => void): Promise<string[]> {
  const failed: string[] = [];
  for (const step of steps) {
    try {
      await step.run();
    } catch (e) {
      failed.push(step.name);
      write(cleanupFailure(step.name, e));
    }
  }
  return failed;
}

/** The run's exit code once its cleanup is done: the code it had, or 1 when it had passed but a cleanup step failed. */
export function exitAfterCleanup(code: number, failed: readonly string[]): number {
  return code === 0 && failed.length > 0 ? 1 : code;
}
