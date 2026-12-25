// The fake clocks of the workers a scenario starts in this process (PBI 396). PBI 157's and PBI 158's steps start each
// of their workers on one, made here and kept on the scenario's world, and move them all on together wherever they
// waited on the real clock before for a lock retry, a tick or a heartbeat. A scenario that made none waits on the real
// clock as before, so PBI 156's steps, which PBI 157 and PBI 158 share, behave as they did for every other feature.
//
// Moving on goes a chunk at a time, every clock by the same amount at once. Each chunk of pass() ends at the next time a timer of
// any of the scenario's clocks falls due, or at the end of the move, so a move of minutes costs real time for the
// timers that fall due in it, not for the minutes it covers (PBI 944). A chunk of pass() covers at least CHUNK_MS, so
// timers that fall due more often than that, as PBI 377's 100 ms tick does, cost no more pauses than before. After a
// chunk that fired a timer, and after the last, comes a short real pause. The pause lets the work a worker starts
// outside a timer reach the database, and lets a step's check see it before the clocks move further on. The work a
// worker starts at once, such as its first tick, holds its fake clock until it ends, so a move waits for it too.
// passWithin() and passUntil() wait through the shared wait helper (#1211), for at least 60 real seconds. They still
// move in chunks of CHUNK_MS with a pause after each, as before: what its check waits for, such as a
// worker the supervisor starts again taking the lock, may run on the real clock and hold no clock.
import { fakeClock, type FakeClock } from "../../src/clock.ts";
import { tryWaitFor, waitFor, type WaitOptions } from "../../src/testing/wait.ts";

/**
 * The least a chunk of pass() moves the clocks on, and how far each chunk of passWithin() moves them on, so its check
 * runs, and real time goes by, as the clocks move on.
 */
const CHUNK_MS = 250;
/** The real pause after a chunk that fired a timer, and after the last. */
const PAUSE_MS = 5;

const clocks = new WeakMap<object, FakeClock[]>();
/**
 * What the scenario's moves have cost and fired (PBI 944): the real pauses they made, the timers of the scenario's
 * clocks that fired, and each firing that fell out of order on its clock or fired at a time other than its own.
 */
export type ClockStats = { pauses: number; fired: number; misfired: string[] };
const stats = new WeakMap<object, ClockStats>();
/** The scenario's moves so far: what they cost and fired. */
export function clockStats(world: object): ClockStats {
  let s = stats.get(world);
  if (!s) stats.set(world, (s = { pauses: 0, fired: 0, misfired: [] }));
  return s;
}

/** Counts each firing of `c`'s timers into the scenario's stats, and notes one out of order or at a time not its own. */
function watchFirings(world: object, c: FakeClock): void {
  let last = -Infinity;
  c.onFire(({ due, at }) => {
    const s = clockStats(world);
    s.fired++;
    if (at !== due) s.misfired.push(`a timer due at ${new Date(due).toISOString()} fired at ${new Date(at).toISOString()}`);
    if (due < last) s.misfired.push(`a timer due at ${new Date(due).toISOString()} fired after one due at ${new Date(last).toISOString()}`);
    last = Math.max(last, due);
  });
}
/** How far the scenario's fake clocks have moved on in all, in milliseconds. */
const movedBy = new WeakMap<object, number>();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A new fake clock for one of the scenario's workers. It reads the real time it was made at, as a new worker would. */
export function workerClock(world: object): FakeClock {
  const c = fakeClock(new Date());
  clocks.set(world, [...(clocks.get(world) ?? []), c]);
  watchFirings(world, c);
  return c;
}

/** Moves `clock`, made elsewhere, on with the scenario's own, as PBI 435's second worker on a clock that reads a set time. */
export function addClock(world: object, clock: FakeClock): void {
  if (clocks.get(world)?.includes(clock)) return;
  clocks.set(world, [...(clocks.get(world) ?? []), clock]);
  watchFirings(world, clock);
}

/** The scenario's fake clocks, in the order they were made or added. */
export const clocksOf = (world: object): readonly FakeClock[] => clocks.get(world) ?? [];

/** Whether the scenario has started any worker on a fake clock. */
export const onFakeClocks = (world: object) => (clocks.get(world)?.length ?? 0) > 0;

/** How far the scenario's fake clocks have moved on since they were made, in milliseconds. */
export const moved = (world: object) => movedBy.get(world) ?? 0;

/** How far the scenario's clocks can move on before a timer of one of them falls due, or undefined when none waits. */
function untilNextDue(world: object): number | undefined {
  let soonest: number | undefined;
  for (const c of clocks.get(world) ?? []) {
    const due = c.nextDue();
    if (due === undefined) continue;
    const ms = Math.max(due - c.now().getTime(), 0);
    if (soonest === undefined || ms < soonest) soonest = ms;
  }
  return soonest;
}

/** Moves every clock `ms` on together, then pauses on the real clock if a timer fired in it or `last` says so. */
async function chunk(world: object, ms: number, last: boolean): Promise<void> {
  const s = clockStats(world);
  const fired = s.fired;
  await Promise.all((clocks.get(world) ?? []).map((c) => c.advance(ms)));
  movedBy.set(world, moved(world) + ms);
  if (!last && s.fired === fired) return;
  s.pauses++;
  await sleep(PAUSE_MS);
}

/** Moves every fake clock of the scenario `ms` on, firing each timer that falls due and waiting for its work. */
export async function pass(world: object, ms: number): Promise<void> {
  for (let left = ms; left > 0; ) {
    const step = Math.min(left, Math.max(untilNextDue(world) ?? left, CHUNK_MS));
    left -= step;
    await chunk(world, step, left <= 0);
  }
}

/** How long passWithin() waits: `limitMs` of real time, 60 seconds or more, and no more than `fakeMs` of the clocks' time. */
export type PassLimits = { limitMs?: number; fakeMs?: number };

/**
 * Whether `ok` holds within the limit, waiting through the shared wait helper (#1211) and moving the scenario's fake
 * clocks on while it doesn't. With no fake clock, it checks on the real clock as the helper does. Given `fakeMs`, the
 * clocks move no more than that on, so a check bounded in a worker's own time fails once that time is used up, however
 * fast it went by.
 */
export async function passWithin(world: object, ok: () => boolean | Promise<boolean>, limits: PassLimits = {}, what = "the check holds"): Promise<boolean> {
  return tryWaitFor(what, ok, passOptions(world, limits));
}

/** passWithin, failing with the helper's message, which names `what`. */
export async function passUntil(world: object, what: string, ok: () => boolean | Promise<boolean>, limits: PassLimits = {}): Promise<void> {
  await waitFor(what, ok, passOptions(world, limits));
}

/** The shared helper's options for a wait that moves the scenario's fake clocks on as it goes. */
function passOptions(world: object, { limitMs, fakeMs = Infinity }: PassLimits): WaitOptions {
  const first = clocks.get(world)?.[0];
  if (!first) return { limitMs };
  const start = moved(world);
  return {
    limitMs,
    ...(Number.isFinite(fakeMs) ? { fake: { clock: first, limitMs: fakeMs } } : {}),
    // Chunks of CHUNK_MS, not up to the next timer due: the work `ok` waits for may run on the real clock with no
    // timer of its own, as a worker the supervisor starts again takes the lock, so the check needs those pauses.
    between: () => chunk(world, Math.min(fakeMs - (moved(world) - start), CHUNK_MS), true),
  };
}

/**
 * Calls `fn` once the scenario's fake clocks have moved `ms` on, on the first of them, as a timer a worker set would
 * fire. Returns a function that clears it, or undefined when the scenario has no fake clock.
 */
export function clockTimeout(world: object, fn: () => unknown, ms: number): (() => void) | undefined {
  const c = clocks.get(world)?.[0];
  if (!c) return undefined;
  const handle = c.setTimeout(fn, ms);
  return () => c.clearTimeout(handle);
}
