// PBI 960: the running factory as the worker sees itself, which the live evidence check reads. The commit it runs is
// its checkout's HEAD, which it has run since the process started. Its output is every line the process wrote to
// stdout or stderr since then, kept in memory up to OUTPUT_MAX lines. Its API answers come from `api`, which the worker
// builds as the API's own app in its process (src/api/main.ts's viewerApi), so they're the answers of the commit it runs.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { OutputLine, RunningFactory } from "../scheduler/live-evidence.ts";

const run = promisify(execFile);

/** The most lines of output kept. The oldest go first. */
export const OUTPUT_MAX = 20_000;

/** Keeps each line written to `stream`, with when it was written, in `lines`, and still writes it as before. */
export function teeLines(stream: NodeJS.WriteStream, lines: OutputLine[], now: () => Date, max = OUTPUT_MAX): void {
  const write = stream.write.bind(stream) as (...a: unknown[]) => boolean;
  let partial = "";
  stream.write = ((chunk: unknown, ...rest: unknown[]) => {
    try {
      const text = partial + (typeof chunk === "string" ? chunk : Buffer.from(chunk as Uint8Array).toString("utf8"));
      const parts = text.split("\n");
      partial = parts.pop() ?? "";
      const at = now();
      for (const p of parts) lines.push({ at, text: p });
      if (lines.length > max) lines.splice(0, lines.length - max);
    } catch {
      // Keeping a line must never stop the process writing it.
    }
    return write(chunk, ...rest);
  }) as typeof stream.write;
}

export type ProcessFactoryDeps = {
  /** The checkout the worker runs from. */
  checkout: string;
  /** The repo the checkout is of, owner/name, or null when it isn't known. Only its items are held for live evidence. */
  repo: string | null;
  /** Answers a GET on a path as the API would. Absent, every route answers status 0. */
  api?: (path: string) => Promise<{ status: number; body: string }>;
  now?: () => Date;
  /** Where its output is read from. This process's stdout and stderr by default. */
  streams?: NodeJS.WriteStream[];
};

/** The running factory as this process: it starts keeping the process's output as it's made. */
export function processFactory(d: ProcessFactoryDeps): RunningFactory {
  const now = d.now ?? (() => new Date());
  const startedAt = now();
  const lines: OutputLine[] = [];
  for (const s of d.streams ?? [process.stdout, process.stderr]) teeLines(s, lines, now);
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
      return { startedAt, lines: [...lines] };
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
