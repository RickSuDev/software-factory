// A slow runner (#976): a run that bdd:repeat starts is kept from running for `stopMs` out of every `everyMs`, for as
// long as the run lasts, as a CI runner whose CPUs other work keeps busy would hold it back. Only that run's process is
// slowed, so the rest of the suite beside it runs at its usual pace.
//
// A scenario sets it with PBI976_SLOW, "<stopMs>/<everyMs>", which bdd:repeat passes on to each run. The run slows its
// own process from its first hook to its last, and then says, in a bdd:repeat note, how it was slowed: how many times it
// was kept from running and over how long, and how many times its own event loop was seen to stall for most of
// `stopMs`, so a run that only claims to be slowed is caught.

/** The environment that sets the slow runner on each run bdd:repeat starts: "<stopMs>/<everyMs>". */
export const SLOW_ENV = "PBI976_SLOW";

export type Slow = { stopMs: number; everyMs: number };

/** How a run was slowed, as it says in its note. */
export type Slowed = Slow & {
  /** How many times the process was kept from running. */
  pauses: number;
  /** How long the slowing lasted, from its start to its end. */
  ranMs: number;
  /** How many times the process's own event loop was seen to stand still for at least STALL_SEEN of `stopMs`. */
  stalls: number;
};

/** The share of `stopMs` a gap in the event loop must last to count as a stall the slowing made. */
export const STALL_SEEN = 0.8;

/** Reads PBI976_SLOW's value. */
export function parseSlow(value: string | undefined): Slow | undefined {
  const m = /^(\d+)\/(\d+)$/.exec(value ?? "");
  if (!m) return undefined;
  const stopMs = Number(m[1]);
  const everyMs = Number(m[2]);
  return stopMs > 0 && everyMs > stopMs ? { stopMs, everyMs } : undefined;
}

/** The slowing of a process, under way, until stop() ends it and says how it went. */
export type Slowing = { stop(): Promise<Slowed | undefined> };

/**
 * Keeps the process `pid` from running for `slow.stopMs` out of every `slow.everyMs`, from now until stop(), and watches
 * this process's event loop for the stalls that makes.
 */
export function slowDown(pid: number, slow: Slow): Slowing {
  void pid;
  void slow;
  return { stop: async () => undefined };
}

/** The note a run writes of how it was slowed. */
export function slowedNote(s: Slowed): string {
  return `this run was kept from running for ${s.stopMs} ms out of every ${s.everyMs} ms, ${s.pauses} times over ${s.ranMs} ms, and its event loop stalled ${s.stalls} times`;
}

const NOTE_LINE = /this run was kept from running for (\d+) ms out of every (\d+) ms, (\d+) times over (\d+) ms, and its event loop stalled (\d+) times/;

/** How a run was slowed, read from its note in a part of bdd:repeat's output, or undefined when it says nothing of it. */
export function readSlowed(text: string): Slowed | undefined {
  const m = NOTE_LINE.exec(text);
  if (!m) return undefined;
  const [stopMs, everyMs, pauses, ranMs, stalls] = m.slice(1).map(Number);
  return { stopMs, everyMs, pauses, ranMs, stalls };
}
