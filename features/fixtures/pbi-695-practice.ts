// The practice suite's support code and steps for features/pbi-695-nested-run-coordinator-hang.feature. It sits outside
// features/support and features/steps, so `npm run bdd` never loads it. Only a nested run that names it with --import does,
// and in a nested run it's loaded in the coordinator and in each worker thread.
//
// Everything it does is set by the environment the nested run is started with:
// - PBI695_LOG: a file it appends one JSON line to for each thing it sees. In the coordinator: its pid as it loads,
//   each worker thread it starts and each one that exits, and its own exit when it ends of itself. In a worker: each
//   scenario it starts and finishes, and its being killed.
// - PBI695_AFTER_WORKERS: what the coordinator does once every worker it started has exited. Unset, it goes on as
//   cucumber-js does. "never": it keeps running for good, and writes nothing more, as the coordinator of a nested run
//   whose workers the kernel killed in a cell did. A number: it keeps running that many milliseconds, then goes on.
// - PBI695_KILL_DIR: a directory a worker watches. Once a file named for its CUCUMBER_WORKER_ID, or "all", is there,
//   the worker thread exits at once with code 137, in whatever step it's in, as a process the kernel kills does.
//
// cucumber-js runs each worker in a worker_thread of the coordinator's process, so a worker's exit is the thread's.
import { After, Before, Given } from "@cucumber/cucumber";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { isMainThread, threadId } from "node:worker_threads";

const LOG = process.env.PBI695_LOG;

function log(entry: Record<string, unknown>): void {
  if (LOG) appendFileSync(LOG, `${JSON.stringify({ ...entry, at: Date.now() })}\n`);
}

/** Blocks this thread for `ms` milliseconds, or for good with Infinity, running nothing else in the meantime. */
function block(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

if (isMainThread) {
  log({ coordinator: process.pid });
  const after = process.env.PBI695_AFTER_WORKERS;
  let started = 0;
  let exited = 0;
  // Node emits "worker" as each worker thread is made, before cucumber-js listens for its exit, so this file's
  // listener runs first, and the coordinator can be held before cucumber-js hears of the last worker's exit.
  process.on("worker", (worker) => {
    started++;
    const id = worker.threadId;
    log({ workerStarted: id });
    worker.on("exit", (code: number) => {
      exited++;
      log({ workerExited: id, code });
      if (exited < started || !after) return;
      log({ holding: after });
      block(after === "never" ? Infinity : Number(after));
    });
  });
  process.on("exit", (code) => log({ coordinatorExited: process.pid, code }));
} else {
  const dir = process.env.PBI695_KILL_DIR;
  const worker = process.env.CUCUMBER_WORKER_ID ?? String(threadId);
  if (dir) {
    setInterval(() => {
      if (existsSync(join(dir, worker)) || existsSync(join(dir, "all"))) {
        log({ killed: worker, thread: threadId });
        process.exit(137);
      }
    }, 50).unref();
  }
}

// The coordinator and each worker must define the same hooks and steps, so these are defined in both. Only workers run them.
const worker = process.env.CUCUMBER_WORKER_ID ?? String(threadId);
Before(function ({ pickle }) {
  log({ scenarioStarted: pickle.name, worker, thread: threadId });
});
After(function ({ pickle, result }) {
  log({ scenarioFinished: pickle.name, worker, thread: threadId, status: result?.status });
});

Given("the pbi-695 practice step passes", function () {});

Given("the pbi-695 practice step runs for {int} seconds, printing nothing", { timeout: -1 }, async function (s: number) {
  await new Promise((r) => setTimeout(r, s * 1_000));
});

Given("the pbi-695 practice step blocks forever, printing nothing", { timeout: -1 }, function () {
  // A timer that never fires keeps the thread's loop busy with nothing, as a step stuck on I/O does.
  return new Promise(() => setInterval(() => {}, 60_000));
});
