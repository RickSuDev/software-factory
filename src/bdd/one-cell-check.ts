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

/**
 * Resolves with the name of the one worker that launched a cell for the item. Rejects when no cell for it started by
 * the limit, or when more than one worker launched one.
 */
export async function exactlyOneCell(_check: OneCellCheck): Promise<{ by: string }> {
  throw new Error("exactlyOneCell isn't written yet");
}
