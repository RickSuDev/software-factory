// Preloaded with `node --import` into a nested run's coordinator by src/bdd/nested-run.ts's nestedRun (#695). cucumber-js
// runs its parallel workers as worker threads of the coordinator's process, so only code in that process sees them
// start and exit. This file writes one JSON line to the pipe on fd 3 as each worker thread starts and as each exits.
//
// It loads before cucumber-js and before any support code, so its "exit" listener on a worker runs before theirs. It
// writes synchronously, so the line is out even when a later listener blocks the coordinator for good.
import { writeSync } from "node:fs";
import { isMainThread } from "node:worker_threads";

/** The fd nestedRun reads this file's lines from. */
export const PROBE_FD = 3;

function say(line: Record<string, unknown>): void {
  try {
    writeSync(PROBE_FD, `${JSON.stringify(line)}\n`);
  } catch {
    // No pipe: the coordinator wasn't started by nestedRun.
  }
}

if (isMainThread) {
  process.on("worker", (worker) => {
    const id = worker.threadId;
    say({ workerStarted: id });
    worker.on("exit", (code: number) => say({ workerExited: id, code }));
  });
}
