// The restart script check (#1324): runs the self-test of `.claude/skills/watch-floor/watch-floor.mjs`, or of a copy
// of it, so `npm test` fails when the script is broken.
import { execFile } from "node:child_process";
import { join } from "node:path";

/** The restart script, which watches Floor and restarts the factory when Floor asks. */
export const RESTART_SCRIPT = join(import.meta.dirname, "..", ".claude", "skills", "watch-floor", "watch-floor.mjs");

/**
 * Runs `script` with `--selftest`. Rejects when the self-test ends with a failure, with an error whose message holds
 * everything the script printed, on standard output and on standard error.
 */
export function checkRestartScript(script: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [script, "--selftest"], { encoding: "utf8", maxBuffer: Infinity }, (error, stdout, stderr) => {
      if (!error) return resolve();
      // `code` is the exit code, or a name such as ENOENT when the script couldn't be started.
      const how = error.signal ? `was ended by ${error.signal}` : `ended with ${typeof error.code === "number" ? "exit code " : ""}${error.code}`;
      reject(new Error(`the self-test of ${script} ${how}. It printed:\n${stdout}${stderr}`, { cause: error }));
    });
  });
}
