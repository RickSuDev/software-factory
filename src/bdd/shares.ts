// #1379: shares the suite's scenarios out over CI's machines by the time each was measured to take. Each machine, told
// its own number and how many there are, works out its own share from the same scenarios and the same times file, so
// every scenario goes to exactly one machine. `npm run bdd -- --shard <machine>/<machines>` shares the suite out this way
// (src/bdd/run.ts, src/bdd/share-plugin.ts), in place of cucumber-js's own --shard, which deals the scenarios out in turn.
//
// The scenarios go out from the longest to the shortest, each to the machine with the least time so far. The machine
// that gets a scenario had at most the even share before it, so no machine's total ends above the even share by more
// than the longest scenario. A scenario with no measured time counts as the mean of those that have one.
//
// The times file, TIMES_FILE under the directory the run starts in, is a JSON object. It maps a feature file's path to
// an object that maps a scenario's name to a list of seconds, one for each scenario of that name in the file that CI
// runs, in the order the file holds them. Rows of an outline that share a name are scenarios of one name:
// `{ "features/desk.feature": { "The desk opens": [12.5], "A row": [3, 4] } }`
// A scenario the file gives no number for has no measured time. A file that's missing or can't be read gives none,
// and the scenarios are then dealt out in turn. `node scripts/scenario-times.ts` writes the file from CI's reports.
import { readFileSync } from "node:fs";

/** The times file, relative to the directory the run starts in. */
export const TIMES_FILE = "features/scenario-times.json";

/** A scenario to share out, as a pickle names it. */
export type SharedScenario = { uri: string; name: string };

/** Which machine asks for its share, from 1 to `machines`, and the times file's path. */
export type Sharing = { machine: number; machines: number; timesFile: string };

/** The times file's object: feature file, then scenario name, then the seconds of each scenario of that name. */
export type Times = Record<string, Record<string, number[]>>;

/** What the times file at `path` holds, whatever that is, or undefined when it's missing or can't be read. */
function readTimes(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

/** `key`'s value in `from`, or undefined when `from` isn't an object or list that holds it. */
function held(from: unknown, key: string | number): unknown {
  return typeof from === "object" && from !== null && Object.hasOwn(from, key) ? (from as Record<string | number, unknown>)[key] : undefined;
}

/** Each scenario's measured seconds, in the order of `scenarios`, undefined for one with none. */
function secondsOf(scenarios: readonly SharedScenario[], times: unknown): (number | undefined)[] {
  const seen = new Map<string, number>();
  return scenarios.map(({ uri, name }) => {
    const key = JSON.stringify([uri, name]);
    const nth = seen.get(key) ?? 0;
    seen.set(key, nth + 1);
    const list = held(held(times, uri), name);
    const seconds = Array.isArray(list) ? held(list, nth) : undefined;
    return typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
  });
}

/** The scenarios of `scenarios`, the suite's in its own order, that the machine `sharing` names runs, in that order. */
export function shareOf<T extends SharedScenario>(scenarios: readonly T[], { machine, machines, timesFile }: Sharing): T[] {
  const measured = secondsOf(scenarios, readTimes(timesFile));
  const known = measured.filter((s) => s !== undefined);
  const mean = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1;
  const totals = Array.from({ length: machines }, () => ({ seconds: 0, scenarios: 0 }));
  const mine = new Set<number>();
  measured
    .map((s, i) => ({ i, seconds: s ?? mean }))
    .sort((a, b) => b.seconds - a.seconds || a.i - b.i)
    .forEach(({ i, seconds }) => {
      let to = 0;
      totals.forEach((t, m) => {
        const least = totals[to]!;
        if (t.seconds < least.seconds || (t.seconds === least.seconds && t.scenarios < least.scenarios)) to = m;
      });
      totals[to]!.seconds += seconds;
      totals[to]!.scenarios++;
      if (to === machine - 1) mine.add(i);
    });
  return scenarios.filter((_, i) => mine.has(i));
}

/** A Cucumber Messages time or duration in seconds. */
const inSeconds = (t: { seconds: number; nanos: number }) => t.seconds + t.nanos / 1e9;

type Message = {
  pickle?: { id: string; uri: string; name: string };
  testCase?: { id: string; pickleId: string };
  testCaseStarted?: { id: string; testCaseId: string; timestamp: { seconds: number; nanos: number } };
  testCaseFinished?: { testCaseStartedId: string; timestamp: { seconds: number; nanos: number } };
};

/**
 * The times file's object for one run of the suite, from the Cucumber Messages reports of all its machines. Every
 * report names all the suite's scenarios in the same order, and holds the runs of its own machine's. A scenario that ran
 * more than once, as a retried one does, counts all its attempts, and one that never ran is left out.
 */
export function timesFrom(reports: readonly string[]): Times {
  const found = new Map<string, { uri: string; name: string; seconds?: number }>();
  for (const report of reports) {
    // Ids are a report's own, so a scenario is known across reports by its file, its name and its place among those.
    const nth = new Map<string, number>();
    const pickles = new Map<string, string>();
    const cases = new Map<string, string>();
    const started = new Map<string, { key: string; at: number }>();
    for (const line of report.split("\n")) {
      if (!line.trim()) continue;
      const m = JSON.parse(line) as Message;
      if (m.pickle) {
        const { id, uri, name } = m.pickle;
        const same = JSON.stringify([uri, name]);
        const n = nth.get(same) ?? 0;
        nth.set(same, n + 1);
        const key = JSON.stringify([uri, name, n]);
        pickles.set(id, key);
        if (!found.has(key)) found.set(key, { uri, name });
      } else if (m.testCase) cases.set(m.testCase.id, pickles.get(m.testCase.pickleId)!);
      else if (m.testCaseStarted) started.set(m.testCaseStarted.id, { key: cases.get(m.testCaseStarted.testCaseId)!, at: inSeconds(m.testCaseStarted.timestamp) });
      else if (m.testCaseFinished) {
        const { key, at } = started.get(m.testCaseFinished.testCaseStartedId)!;
        const scenario = found.get(key)!;
        scenario.seconds = (scenario.seconds ?? 0) + inSeconds(m.testCaseFinished.timestamp) - at;
      }
    }
  }
  const times: Times = {};
  for (const { uri, name, seconds } of found.values()) {
    if (seconds !== undefined) ((times[uri] ??= {})[name] ??= []).push(Math.round(seconds * 100) / 100);
  }
  return times;
}
