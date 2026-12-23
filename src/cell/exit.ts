// PBI 503: how the cell's process ends once its claim does. Its outcome line is the last thing it prints, and then it
// exits at once, whatever its run left open in it: a timer, a server, a connection, the agent's Claude Code process,
// or a process a command started. The factory starts every cell with --rm, so Docker then removes its container.
import { inspect } from "node:util";
import { ClaimUnreported, stopLeftovers } from "./engine.ts";

export type ExitDeps = {
  /** Writes to stdout or stderr and calls back once the write has gone out. */
  write: (stream: "out" | "err", text: string, cb: () => void) => void;
  stopLeftovers: () => void;
  exit: (code: number) => void;
};

const real: ExitDeps = {
  write: (stream, text, cb) => {
    (stream === "out" ? process.stdout : process.stderr).write(text, () => cb());
  },
  stopLeftovers,
  exit: (code) => process.exit(code),
};

/** How long the cell waits for its last line to go out before it exits without it, so a stuck output can't hold it. */
export const FLUSH_MS = 2_000;

function leave(stream: "out" | "err", text: string, code: number, d: ExitDeps): void {
  let gone = false;
  const go = () => {
    if (gone) return;
    gone = true;
    d.stopLeftovers();
    d.exit(code);
  };
  setTimeout(go, FLUSH_MS).unref();
  d.write(stream, text, go);
}

/** Prints the claim's outcome, `done` or `waiting` or another, then stops what the run left running and exits 0. */
export function finish(outcome: string, d: ExitDeps = real): void {
  leave("out", `${outcome}\n`, 0, d);
}

/**
 * Prints why the cell failed, as console.error would, then stops what the run left running and exits 1, as a failed cell
 * always has. A claim whose end the cell API turned down (#806) isn't a crash: its refusals are logged already, so it
 * prints one line, without a stack trace.
 */
export function fail(e: unknown, d: ExitDeps = real): void {
  leave("err", e instanceof ClaimUnreported ? `${e.name}: ${e.message}\n` : `${inspect(e)}\n`, 1, d);
}
