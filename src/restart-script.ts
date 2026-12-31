// The restart script check (#1324): runs the self-test of `.claude/skills/watch-floor/watch-floor.mjs`, or of a copy
// of it, so `npm test` fails when the script is broken.
import { execFile, type ChildProcess } from "node:child_process";
import { join } from "node:path";

/** The restart script, which watches Floor and restarts the factory when Floor asks. */
export const RESTART_SCRIPT = join(import.meta.dirname, "..", ".claude", "skills", "watch-floor", "watch-floor.mjs");

/** How long the self-test, which takes under a second, may run. A script that misses its flag watches Floor forever. */
export const SELFTEST_LIMIT_MS = 120_000;

/**
 * Runs `script` with `--selftest`. Rejects when the self-test ends with a failure, or is still going after
 * SELFTEST_LIMIT_MS, when it's stopped. The error's message holds everything the script printed, on standard output and
 * on standard error. `started` is given the script's process, so a test can follow it.
 */
export function checkRestartScript(script: string, started?: (child: ChildProcess) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    let stopped = false;
    const child = execFile(process.execPath, [script, "--selftest"], { encoding: "utf8", maxBuffer: Infinity }, (error, stdout, stderr) => {
      clearTimeout(limit);
      if (!error) return resolve();
      // `code` is the exit code, or a name such as ENOENT when the script couldn't be started.
      const how = stopped ? `didn't end within ${SELFTEST_LIMIT_MS / 1000} seconds, so it was stopped` : error.signal ? `was ended by ${error.signal}` : `ended with ${typeof error.code === "number" ? "exit code " : ""}${error.code}`;
      reject(new Error(`the self-test of ${script} ${how}. It printed:\n${stdout}${stderr}`, { cause: error }));
    });
    // A timer of its own, not execFile's `timeout`, so a test can move it on a fake clock.
    const limit = setTimeout(() => {
      stopped = child.kill("SIGKILL");
      // A process the script started may hold these open, and execFile calls back only once they're closed.
      child.stdout?.destroy();
      child.stderr?.destroy();
    }, SELFTEST_LIMIT_MS);
    started?.(child);
  });
}
