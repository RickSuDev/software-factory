// The check that exactly one cell started for an item when several workers started together on one database (PBI 812).
// PBI 157's scenario "Three workers started together leave exactly one working" counted the cells at once. Until #1009
// the fake clock didn't wait for a worker's first scheduler tick, so on a slow CI runner the worker that took the
// worker lock could still be waiting on Postgres when the count ran, and it found no cell. #1009's `clock.hold` is what
// closed that race. This check guards it again for a first tick the clock doesn't hold: it waits in real time, up to
// `tickWaitMs`, for the lock holder's first tick to end before it counts down its own limit, because moving the fake
// clocks on doesn't hurry a tick waiting on Postgres. Then it lets the workers run on, up to a limit of their time, for
// the winner's cell. It counts cells, not workers, so one worker that launched two cells for the item fails it too. It
// still fails when no worker starts a cell, when more than one cell starts, and when its limit passes, and its message
// says enough to tell what went wrong.

/** One of the workers the check looks at. */
export type CheckedWorker = {
  /** Its name, as the scenario calls it: "first", "second" or "third". The message calls it "the <name> worker". */
  name: string;
  /** The ids of the items whose cells it launched so far, in order. */
  launched(): readonly string[];
  /** Whether it has run a scheduler tick by now. */
  ticked(): boolean;
  /** Whether its session holds the worker lock in Postgres now. */
  holdsLock(): Promise<boolean>;
};

export type OneCellCheck = {
  /** The item's id. */
  item: string;
  /** The item's name, as the scenario calls it, e.g. "A". */
  label: string;
  workers: readonly CheckedWorker[];
  /** How long the check waits for a cell before it gives up, in milliseconds of the workers' time. */
  limitMs: number;
  /** Lets the workers run `ms` milliseconds of their time on, and resolves once they have. */
  wait(ms: number): Promise<void>;
  /** Waits `ms` milliseconds of real time, leaving the workers' clocks where they are. Without it the check doesn't wait for a first tick. */
  pause?(ms: number): Promise<void>;
  /** How long, in real time, the check waits for the lock holder's first tick to end before it counts down its limit. */
  tickWaitMs?: number;
};

/** How far the check lets the workers run on between its looks. */
export const STEP_MS = 1_000;
/**
 * How long the check keeps looking once it has found a cell, so a second worker's cell a scheduler tick later still
 * fails it. It outlasts the slowest of PBI 157's tick intervals, 3 seconds.
 */
export const SETTLE_MS = 5_000;
/** How often the check looks again, in real time, while it waits for the lock holder's first tick. */
export const PAUSE_MS = 250;

const NUMBERS = ["none", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const count = (n: number) => NUMBERS[n] ?? String(n);
const span = (ms: number) => (ms % 1_000 === 0 ? `${ms / 1_000} seconds` : `${ms} ms`);

/**
 * Resolves with the name of the one worker that launched a cell for the item. Rejects when no cell for it started by
 * the limit, or when more than one did, by one worker or by several.
 */
export async function exactlyOneCell(check: OneCellCheck): Promise<{ by: string }> {
  const { item, label, workers, limitMs } = check;
  // One entry per cell launched for the item, so a worker that launched two counts twice.
  const launches = () => workers.flatMap((w) => w.launched().filter((id) => id === item).map(() => w));
  await firstTick(check, () => launches().length > 0);
  let waited = 0;
  let foundAt: number | undefined;
  for (;;) {
    const by = launches();
    if (by.length > 1) {
      const each = [...new Set(by)];
      throw new Error([
        `${count(by.length)} cells started for item "${label}", not one:`,
        ...each.map((w) => {
          const n = by.filter((x) => x === w).length;
          return `the ${w.name} worker launched ${n === 1 ? "a cell" : `${count(n)} cells`} for item "${label}"`;
        }),
      ].join("\n"));
    }
    if (by.length === 1) foundAt ??= waited;
    if (foundAt !== undefined && waited - foundAt >= Math.min(SETTLE_MS, limitMs)) return { by: by[0].name };
    if (foundAt === undefined && waited >= limitMs) throw await noCell(check, waited);
    const ms = foundAt === undefined ? Math.min(STEP_MS, limitMs - waited) : STEP_MS;
    await check.wait(ms);
    waited += ms;
  }
}

/**
 * Waits in real time, up to `tickWaitMs`, until a cell has started, no worker holds the lock, or a worker holding it
 * has ended a scheduler tick. A tick waiting on a slow Postgres ends in real time, however far the fake clocks move.
 */
async function firstTick(check: OneCellCheck, launched: () => boolean): Promise<void> {
  const { pause, tickWaitMs = 0 } = check;
  if (!pause) return;
  for (let paused = 0; paused < tickWaitMs; paused += PAUSE_MS) {
    if (launched()) return;
    const holders = await lockHolders(check.workers);
    if (!holders.length || holders.some((w) => w.ticked())) return;
    await pause(PAUSE_MS);
  }
}

async function lockHolders(workers: readonly CheckedWorker[]): Promise<CheckedWorker[]> {
  const holders: CheckedWorker[] = [];
  for (const w of workers) if (await w.holdsLock()) holders.push(w);
  return holders;
}

/** The failure when no cell started: how long the check waited, and which worker held the lock and whether it had ticked. */
async function noCell(check: OneCellCheck, waited: number): Promise<Error> {
  const { label, workers } = check;
  const lines = [`no cell for item "${label}" had started when the check's limit of ${span(check.limitMs)} passed (it waited ${span(waited)})`];
  const holders = await lockHolders(workers);
  if (!holders.length) lines.push(`none of the ${count(workers.length)} workers held the worker lock`);
  for (const w of holders) {
    lines.push(`the ${w.name} worker held the worker lock`);
    lines.push(`the ${w.name} worker ${w.ticked() ? "had ticked" : "had not ticked"}`);
  }
  return new Error(lines.join("\n"));
}
