// Which run of `npm run bdd:repeat` this process is, for a test fault set on one run only (#571, #392). Each run is a
// process of its own and isn't told its number, so the runs count themselves in a file, one line per run.
import { appendFileSync, readFileSync } from "node:fs";

/**
 * Whether this run is run number `only`, counting it in the file `counter`. Call it once per run. With no `only`, every
 * run is the one and none is counted.
 */
export function isCountedRun(only: string | undefined, counter: string | undefined): boolean {
  if (!only) return true;
  if (!counter) throw new Error(`a fault is set for run ${only} only, with no file to count the runs in`);
  appendFileSync(counter, "run\n");
  return String(readFileSync(counter, "utf8").split("\n").filter(Boolean).length) === only;
}
