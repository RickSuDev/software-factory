// The suite's one shared wait helper (#1211). A step or test that waits for something real to happen, such as a worker
// taking the lock or a row reaching the database, waits through waitFor() and keeps no wait helper of its own.
//
// waitFor() checks `holds` again and again until it returns true, and gives up only after its limit of real time has
// passed: LEAST_LIMIT_MS, 60 seconds, unless the caller asks for more. It refuses a limit under LEAST_LIMIT_MS at once,
// before it waits at all, and its message says the limit asked for is under the least limit. When it gives up, its
// message names `what`, what it was waiting for.
//
// A limit counted in a worker's own fake time stays in force: given `fake`, waitFor() also gives up once that clock
// has moved on by `fake.limitMs` since the wait started, however little real time has passed, and its message names
// `what`. It checks `holds` again on the timers of each clock it watches, so a check runs as either clock moves on.
//
// `clock` is the real clock, realClock unless a test that runs the helper itself gives it one it controls.
import type { Clock } from "../clock.ts";

/** The least limit of real time a wait may give up after, in milliseconds. */
export const LEAST_LIMIT_MS = 60_000;

export type WaitOptions = {
  /** How long to wait in real time before giving up, in milliseconds; LEAST_LIMIT_MS when not given, and never less. */
  limitMs?: number;
  /** The real clock; realClock when not given. */
  clock?: Clock;
  /** A limit in a worker's own fake time, which still holds, however little real time has passed. */
  fake?: { clock: Clock; limitMs: number };
};

/** Waits until `holds` returns true, and fails, naming `what`, once its limit passes. */
export async function waitFor(what: string, holds: () => boolean | Promise<boolean>, options: WaitOptions = {}): Promise<void> {
  void what;
  void holds;
  void options;
  throw new Error("waitFor is not implemented yet");
}
