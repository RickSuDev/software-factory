// The restart script check (#1324): runs the self-test of `.claude/skills/watch-floor/watch-floor.mjs`, or of a copy
// of it, so `npm test` fails when the script is broken.
import { join } from "node:path";

/** The restart script, which watches Floor and restarts the factory when Floor asks. */
export const RESTART_SCRIPT = join(import.meta.dirname, "..", ".claude", "skills", "watch-floor", "watch-floor.mjs");

/**
 * Runs `script` with `--selftest`. Rejects when the self-test ends with a failure, with an error whose message holds
 * everything the script printed, on standard output and on standard error.
 */
export async function checkRestartScript(script: string): Promise<void> {
  // Stub (#1324): Green runs the self-test here.
  void script;
}
