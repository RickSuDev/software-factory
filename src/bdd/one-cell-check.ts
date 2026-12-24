// The check that exactly one cell started for an item when several workers started together on one database (PBI 812).
// PBI 157's scenario "Three workers started together leave exactly one working" checked that at once, so on a slow CI
// runner the worker that took the worker lock could still be waiting on Postgres, and the check found no cell. This
// check waits for the winner's cell, letting the workers run on, up to a limit. It still fails when no worker starts a
// cell, when more than one does, and when its limit passes, and its message says enough to tell what went wrong.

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
};

/** How far the check lets the workers run on between its looks. */
export const STEP_MS = 1_000;
/**
 * How long the check keeps looking once it has found a cell, so a second worker's cell a scheduler tick later still
 * fails it. It outlasts the slowest of PBI 157's tick intervals, 3 seconds.
 */
export const SETTLE_MS = 5_000;

const NUMBERS = ["none", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const count = (n: number) => NUMBERS[n] ?? String(n);
const span = (ms: number) => (ms % 1_000 === 0 ? `${ms / 1_000} seconds` : `${ms} ms`);

/**
 * Resolves with the name of the one worker that launched a cell for the item. Rejects when no cell for it started by
 * the limit, or when more than one worker launched one.
 */
export async function exactlyOneCell(check: OneCellCheck): Promise<{ by: string }> {
  const { item, label, workers, limitMs } = check;
  const launchers = () => workers.filter((w) => w.launched().includes(item));
  let waited = 0;
  let foundAt: number | undefined;
  for (;;) {
    const by = launchers();
    if (by.length > 1) {
      throw new Error([
        `${count(by.length)} workers started a cell for item "${label}", not one:`,
        ...by.map((w) => `the ${w.name} worker launched a cell for item "${label}"`),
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

/** The failure when no cell started: how long the check waited, and which worker held the lock and whether it had ticked. */
async function noCell(check: OneCellCheck, waited: number): Promise<Error> {
  const { label, workers } = check;
  const lines = [`no cell for item "${label}" had started when the check's limit of ${span(check.limitMs)} passed (it waited ${span(waited)})`];
  const holders: CheckedWorker[] = [];
  for (const w of workers) if (await w.holdsLock()) holders.push(w);
  if (!holders.length) lines.push(`none of the ${count(workers.length)} workers held the worker lock`);
  for (const w of holders) {
    lines.push(`the ${w.name} worker held the worker lock`);
    lines.push(`the ${w.name} worker ${w.ticked() ? "had ticked" : "had not ticked"}`);
  }
  return new Error(lines.join("\n"));
}
