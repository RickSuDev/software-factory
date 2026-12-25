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
// Given `between`, waitFor() runs it after each check that finds `holds` false, in place of its own short pause on the
// real clock, as a step that moves its workers' fake clocks on while it waits does.
//
// `clock` is the real clock, unless a test that runs the helper itself gives it one it controls. When it's not given,
// the helper sets its timers on the process's own, from this file, so features/support/real-timers.ts doesn't count
// them as the factory's own timers.
import type { Clock } from "../clock.ts";

/** The least limit of real time a wait may give up after, in milliseconds. */
export const LEAST_LIMIT_MS = 60_000;
/** How long the helper pauses on the real clock between two checks, in milliseconds. */
const POLL_MS = 25;

export type WaitOptions = {
  /** How long to wait in real time before giving up, in milliseconds; LEAST_LIMIT_MS when not given, and never less. */
  limitMs?: number;
  /** The real clock; the process's own when not given. */
  clock?: Clock;
  /** A limit in a worker's own fake time, which still holds, however little real time has passed. */
  fake?: { clock: Clock; limitMs: number };
  /** Runs after each check that finds `holds` false, in place of the helper's own pause. */
  between?: () => Promise<unknown>;
};

const processClock: Clock = {
  now: () => new Date(),
  setTimeout: (fn, ms) => setTimeout(() => void fn(), ms),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

/** The error waitFor() fails with once a limit passes, so tryWaitFor() tells its own time-out from an error in `holds`. */
export class WaitTimeout extends Error {
  override name = "WaitTimeout";
}

const seconds = (ms: number) => `${ms / 1000} second${ms === 1000 ? "" : "s"}`;

/** Waits until `holds` returns true, and fails, naming `what`, once its limit passes. */
export async function waitFor(what: string, holds: () => boolean | Promise<boolean>, options: WaitOptions = {}): Promise<void> {
  const limitMs = options.limitMs ?? LEAST_LIMIT_MS;
  if (!(limitMs >= LEAST_LIMIT_MS)) {
    throw new Error(`waiting until ${what}: the limit of ${seconds(limitMs)} is under the least limit of ${seconds(LEAST_LIMIT_MS)}`);
  }
  const clock = options.clock ?? processClock;
  const fake = options.fake;
  const start = clock.now().getTime();
  const fakeStart = fake?.clock.now().getTime() ?? 0;
  for (;;) {
    if (await holds()) return;
    const realLeft = start + limitMs - clock.now().getTime();
    if (realLeft <= 0) throw new WaitTimeout(`timed out after ${seconds(limitMs)} waiting until ${what}`);
    const fakeLeft = fake ? fakeStart + fake.limitMs - fake.clock.now().getTime() : Infinity;
    if (fakeLeft <= 0) throw new WaitTimeout(`timed out after ${seconds(fake!.limitMs)} of a worker's own fake time waiting until ${what}`);
    if (options.between) await options.between();
    else await pause(clock, Math.min(POLL_MS, realLeft), fake?.clock, fakeLeft);
  }
}

/**
 * waitFor(), but false once its limit passes, in place of failing. It still refuses a limit under the least limit, and
 * an error that `holds` or `between` throws still comes through: only the helper's own time-out answers false.
 */
export async function tryWaitFor(what: string, holds: () => boolean | Promise<boolean>, options: WaitOptions = {}): Promise<boolean> {
  const limitMs = options.limitMs ?? LEAST_LIMIT_MS;
  if (!(limitMs >= LEAST_LIMIT_MS)) await waitFor(what, holds, options);
  try {
    await waitFor(what, holds, options);
    return true;
  } catch (error) {
    if (error instanceof WaitTimeout) return false;
    throw error;
  }
}

/** Waits until `promise` settles, as waitFor() does, and fails, naming `what`, once the limit passes. */
export async function waitForSettled(what: string, promise: Promise<unknown> | undefined, options: WaitOptions = {}): Promise<void> {
  let settled = false;
  void Promise.resolve(promise).then(
    () => void (settled = true),
    () => void (settled = true),
  );
  await waitFor(what, () => settled, options);
}

/** Resolves once `ms` have passed on `clock`, or once `fakeMs` have passed on `fake`, whichever comes first. */
function pause(clock: Clock, ms: number, fake: Clock | undefined, fakeMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    let fakeHandle: unknown;
    const done = () => {
      clock.clearTimeout(handle);
      if (fake) fake.clearTimeout(fakeHandle);
      resolve();
    };
    const handle = clock.setTimeout(done, ms);
    if (fake) fakeHandle = fake.setTimeout(done, fakeMs);
  });
}
