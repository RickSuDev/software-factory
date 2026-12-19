// PBI 960: the running factory as the worker sees itself, which the live evidence check reads. The commit it runs is
// its checkout's HEAD, which it has run since the process started. Its output is every line the process wrote to
// stdout or stderr since then, kept in memory up to OUTPUT_MAX lines. Its API answers come from the control plane's
// API at `apiUrl`, when one is set.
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
  /** The control plane API's base URL, as the worker reaches it. Absent, every route answers status 0. */
  apiUrl?: string;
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
      if (!d.apiUrl) return { status: 0, body: "The worker knows no API address to ask." };
      // The route comes from a PR body, so it may only name a path on the API: `//host/x` or `/\host/x` would
      // otherwise send the worker to another host, and its answer would be quoted on the issue and on Floor.
      const base = new URL(d.apiUrl);
      const url = new URL(route, base);
      if (!route.startsWith("/") || url.origin !== base.origin) return { status: 0, body: `The route ${JSON.stringify(route)} isn't a path on the API, so the worker didn't ask it.` };
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: "manual" });
        return { status: r.status, body: await r.text() };
      } catch (e) {
        return { status: 0, body: `The request failed: ${(e as Error).message}` };
      }
    },
  };
}
