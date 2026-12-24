// The BDD suite's parallel rule (PBI 390 AC-2). A scenario tagged @serial, or in a feature tagged @serial, can't share
// the machine with another, so it runs alone: it starts only when no other scenario runs, and no scenario starts while
// it runs. Every other scenario shares the machine with any but a @serial one. features/support/parallel.ts hands
// canAssign to cucumber-js's setParallelCanAssign.
//
// cucumber-js 13.3.0 hands a worker its next scenario only as that worker finishes one, and a worker that finishes
// while nothing may start beside a running @serial scenario stays idle for the rest of the run. So a @serial scenario
// in the middle of the queue would leave the rest of the run to one worker. serialLast, which src/bdd/serial-last.ts
// hands cucumber-js as a plugin, puts every @serial scenario at the end of the queue, so the others all run in parallel
// first, and each @serial one starts once they've stopped.
//
// #661: the same holds at the start of the queue. A scenario that runs for many minutes, such as #798's 20 runs of
// the takeover scenario back to back, left near the end of the queue by its file's name, ran on after the other
// workers had run out of scenarios, so the run waited on it with one worker busy. serialLast puts the scenarios
// LONGEST_FIRST names at the front of the queue, so they run beside the rest.

export const SERIAL_TAG = "@serial";

/**
 * The scenarios that run longest, by name, which start before every other scenario of their kind (#661). Only the few
 * that run for minutes: #798's and #829's 20 runs of one scenario each. Each holds a nested-run slot while it runs, so
 * no more of them start at once than there are slots, and the rest of the queue runs beside them.
 */
export const LONGEST_FIRST: readonly string[] = [
  "The standby takeover scenario passes on each of 20 runs back to back, as CI runs it",
  "The scenario passes on each of 20 runs in a row while another process takes each port a BFF frees",
  "The scenario passes on each of 20 runs in a row beside the rest of the suite, as CI runs it",
];

type Tagged = { name?: string; tags: readonly { name: string }[] };

export const isSerial = (pickle: Tagged) => pickle.tags.some((t) => t.name === SERIAL_TAG);

/** Whether `pickle` may start now, beside the scenarios `running`. */
export function canAssign(pickle: Tagged, running: readonly Tagged[]): boolean {
  if (isSerial(pickle)) return running.length === 0;
  return !running.some(isSerial);
}

const isLongest = (pickle: Tagged) => pickle.name !== undefined && LONGEST_FIRST.includes(pickle.name);

/**
 * `pickles` with the @serial ones moved to the end, and within each kind the ones LONGEST_FIRST names moved to the
 * front, every scenario otherwise keeping its order.
 */
export function serialLast<T extends { pickle: Tagged }>(pickles: readonly T[]): T[] {
  const longestFirst = (ps: T[]) => [...ps.filter((p) => isLongest(p.pickle)), ...ps.filter((p) => !isLongest(p.pickle))];
  return [...longestFirst(pickles.filter((p) => !isSerial(p.pickle))), ...longestFirst(pickles.filter((p) => isSerial(p.pickle)))];
}
