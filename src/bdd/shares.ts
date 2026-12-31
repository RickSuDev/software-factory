// #1379: shares the suite's scenarios out over CI's machines by the time each was measured to take. Each machine, told
// its own number and how many there are, works out its own share from the same scenarios and the same times file, so
// every scenario goes to exactly one machine.
//
// The times file, TIMES_FILE under the directory the run starts in, is a JSON object. It maps a feature file's path to
// an object that maps a scenario's name to a list of seconds, one for each scenario of that name in the file, in the
// order the file holds them. Rows of an outline that share a name are scenarios of one name:
// `{ "features/desk.feature": { "The desk opens": [12.5], "A row": [3, 4] } }`
// A scenario the file gives no number for has no measured time. A file that's missing or can't be read gives none.

/** The times file, relative to the directory the run starts in. */
export const TIMES_FILE = "features/scenario-times.json";

/** A scenario to share out, as a pickle names it. */
export type SharedScenario = { uri: string; name: string };

/** Which machine asks for its share, from 1 to `machines`, and the times file's path. */
export type Sharing = { machine: number; machines: number; timesFile: string };

/** The scenarios of `scenarios`, the suite's in its own order, that the machine `sharing` names runs. */
export function shareOf<T extends SharedScenario>(_scenarios: readonly T[], _sharing: Sharing): T[] {
  // Stub: gives no machine a scenario until #1379's Green.
  return [];
}
