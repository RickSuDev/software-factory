// The one clock the factory sets its timers and reads its times through. The worker's scheduler tick, outbox loop,
// board polls, standby lock retry and holder lock check all run on it, and each tick's time is its now() (PBI 396).
// The slow-work warnings of a tick, a poll or a request time themselves on it too (PBI 134). Code given no clock runs
// on realClock. A test hands it a fakeClock, which stands still until the test moves it on.

/** Sets timers and tells the time. */
export type Clock = {
  now(): Date;
  /** Calls `fn` once `ms` have passed. A fake clock waits for what `fn` returns before it fires the next timer. */
  setTimeout(fn: () => unknown, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /**
   * Tells the clock of work started now, outside a timer, such as a worker's first tick. A fake clock fires no timer,
   * and ends no move, until it has settled, as it waits for a timer's work (PBI 944). The real clock has no need of it.
   */
  hold?(work: Promise<unknown>): void;
};

/** A clock that stands still until advance() moves it on. */
export type FakeClock = Clock & {
  /**
   * Moves the clock `ms` on, firing each timer that falls due in that time, in order, each at its own time, and waits
   * for the work each one starts before it fires the next.
   */
  advance(ms: number): Promise<void>;
  /** How many timers are still waiting that were due by now. advance() leaves none. */
  overdue(): number;
  /** How many timers are still waiting, due or not. */
  pending(): number;
  /** The time, in milliseconds since the epoch, at which the next waiting timer falls due, or undefined when none waits (PBI 944). */
  nextDue(): number | undefined;
  /**
   * Calls `listener` as each timer fires, with the time it fell due and the time the clock read as it fired (PBI 944).
   * Returns a function that stops it.
   */
  onFire(listener: (t: { due: number; at: number }) => void): () => void;
  hold(work: Promise<unknown>): void;
};

/** The process's own clock and timers. */
export const realClock: Clock = {
  now: () => new Date(),
  setTimeout: (fn, ms) => setTimeout(() => void fn(), ms),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

type Timer = { at: number; seq: number; fn: () => unknown };

/**
 * A fake clock that reads `start` and sets no timer on the real clock. A timer falls due `ms` after the clock's time
 * when it was set. Timers due at the same time fire in the order they were set. Moves overlapping one another run one
 * after the other.
 */
export function fakeClock(start: Date = new Date(0)): FakeClock {
  let at = start.getTime();
  let seq = 0;
  const timers = new Set<Timer>();
  const listeners = new Set<(t: { due: number; at: number }) => void>();
  let moving = Promise.resolve();
  /** Work held outside a timer that hasn't settled yet. */
  const held = new Set<Promise<void>>();
  const heldSettled = async () => {
    while (held.size) await Promise.all(held);
  };
  const next = (until: number) => {
    let first: Timer | undefined;
    for (const t of timers) if (t.at <= until && (!first || t.at < first.at || (t.at === first.at && t.seq < first.seq))) first = t;
    return first;
  };
  // Lets the event loop run before each timer and after the last, so work a timer's due time finds settled has
  // settled, as it would have on the real clock.
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  const move = async (ms: number) => {
    const until = at + Math.max(ms, 0);
    for (await settle(); ; await settle()) {
      await heldSettled();
      const t = next(until);
      if (!t) break;
      timers.delete(t);
      at = Math.max(at, t.at);
      for (const l of listeners) l({ due: t.at, at });
      await t.fn();
    }
    at = until;
  };
  return {
    now: () => new Date(at),
    setTimeout(fn, ms) {
      const t: Timer = { at: at + Math.max(Number(ms) || 0, 0), seq: seq++, fn };
      timers.add(t);
      return t;
    },
    clearTimeout(handle) {
      timers.delete(handle as Timer);
    },
    pending: () => timers.size,
    nextDue: () => next(Infinity)?.at,
    overdue: () => [...timers].filter((t) => t.at <= at).length,
    hold(work) {
      const p = work.then(() => {}, () => {});
      held.add(p);
      void p.then(() => held.delete(p));
    },
    onFire(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    advance(ms) {
      const done = moving.then(() => move(ms));
      moving = done.catch(() => {});
      return done;
    },
  };
}
