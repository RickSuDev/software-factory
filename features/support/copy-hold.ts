// Whether `rehome` (features/steps/pbi-156.steps.ts) puts a copy of an item on hold as it sets the copy aside. It does,
// unless #392's scenarios take the hold out of a run of bdd:repeat to show that the takeover scenario then fails:
// PBI392_NO_HOLD=1 takes it out, and PBI392_NO_HOLD_RUN=<i>, when set, limits that to run i. The runs count themselves
// in the file PBI392_RUN_COUNT names.
import { isCountedRun } from "../../src/bdd/counted-run.ts";

let onHold: boolean | undefined;

/** Whether the copies set aside in this run are put on hold. The run is counted once, on the first call. */
export function copyOnHold(): boolean {
  onHold ??= !(process.env.PBI392_NO_HOLD && isCountedRun(process.env.PBI392_NO_HOLD_RUN, process.env.PBI392_RUN_COUNT));
  return onHold;
}
