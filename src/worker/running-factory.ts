// PBI 960: the running factory as the worker sees itself, which the live evidence check reads. The commit it runs is
// its checkout's HEAD, which it has run since the process started. Its output is every line the process wrote to
// stdout or stderr since src/worker/process-output.ts loaded, kept in memory: its first OUTPUT_FIRST lines and its
// newest OUTPUT_MAX (PBI 1128). Its API answers come from `api`, which the worker builds as the API's own app in its
// process (src/api/main.ts's viewerApi), so they're the answers of the commit it runs.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { OutputLine, RunningFactory } from "../scheduler/live-evidence.ts";
import { processOutput, processStartedAt } from "./process-output.ts";
import { teeLines } from "./tee-lines.ts";

export { OUTPUT_FIRST, OUTPUT_MAX, teeLines } from "./tee-lines.ts";

const run = promisify(execFile);

export type ProcessFactoryDeps = {
  /** The checkout the worker runs from. */
  checkout: string;
  /** The repo the checkout is of, owner/name, or null when it isn't known. Only its items are held for live evidence. */
  repo: string | null;
  /** Answers a GET on a path as the API would. Absent, every route answers status 0. */
  api?: (path: string) => Promise<{ status: number; body: string }>;
  now?: () => Date;
  /**
   * Where its output is read from, kept from when this is built. By default, this process's stdout and stderr as
   * src/worker/process-output.ts has kept them since it loaded, and the process's start as when the worker started.
   */
  streams?: NodeJS.WriteStream[];
};

/** The running factory as this process: it starts keeping the process's output as it's made. */
export function processFactory(d: ProcessFactoryDeps): RunningFactory {
  const now = d.now ?? (() => new Date());
  let startedAt = processStartedAt;
  let output = processOutput;
  if (d.streams) {
    startedAt = now();
    const lines: OutputLine[] = [];
    for (const s of d.streams) teeLines(s, lines, now);
    output = () => [...lines];
  }
  // Read as the process starts: a pull into the checkout later doesn't change the code this process runs.
  const readHead = () => run("git", ["-C", d.checkout, "rev-parse", "HEAD"]).then((r) => r.stdout.trim(), () => null);
  let head: Promise<string | null> | null = readHead();
  return {
    repo: d.repo,
    async commit() {
      head ??= readHead();
      const sha = await head;
      if (!sha) head = null;
      return sha ? { sha, since: startedAt } : null;
    },
    async workerOutput() {
      return { startedAt, lines: output() };
    },
    async answer(route) {
      if (!d.api) return { status: 0, body: "The worker has no API to ask." };
      // The route comes from a PR body, so it may only name a path: the API in this process is all it reaches.
      if (!/^\/(?![/\\])/.test(route)) return { status: 0, body: `The route ${JSON.stringify(route)} isn't a path on the API, so the worker didn't ask it.` };
      try {
        return await d.api(route);
      } catch (e) {
        return { status: 0, body: `The request failed: ${(e as Error).message}` };
      }
    },
  };
}
