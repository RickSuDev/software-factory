// #1379: shares the suite's scenarios out over CI's machines by the time each was measured to take. Each machine, told
// its own number and how many there are, works out its own share from the same scenarios and the same times file, so
// every scenario goes to exactly one machine. `npm run bdd -- --shard <machine>/<machines>` shares the suite out this way
// (src/bdd/run.ts, src/bdd/share-plugin.ts), in place of cucumber-js's own --shard, which deals the scenarios out in turn.
//
// The scenarios go out from the longest to the shortest, each to the machine with the least time so far. The machine
// that gets a scenario had at most the even share before it, so no machine's total ends above the even share by more
// than the longest scenario. A scenario with no measured time counts as the mean of those that have one.
//
// The scenarios can go out in rounds, each from the longest to the shortest on top of what the rounds before it gave, and
// the bound above holds after each. A round's shares don't depend on which scenarios a later round holds, or on which are
// in none, so machines that disagree about those still agree on that round's (#1753, src/bdd/suite-checks.ts).
//
// The times file, TIMES_FILE under the directory the run starts in, is a JSON object. It maps a feature file's path to
// an object that maps a scenario's name to a list of seconds, one for each scenario of that name in the file that CI
// runs, in the order the file holds them. Rows of an outline that share a name are scenarios of one name:
// `{ "features/desk.feature": { "The desk opens": [12.5], "A row": [3, 4] } }`
// Its key UNIT_TESTS holds a number instead: what `npm test` costs machine 1, which CI has run it before its scenarios,
// counted in the seconds of the scenarios that would have kept that machine busy as long. Machine 1 starts from it, so
// it gets that much less of the suite. That never puts another machine's scenarios above the even share by more than
// the longest one: a machine a scenario would take past that is passed over.
// A scenario the file gives no number for has no measured time. A file that's missing or can't be read gives none,
// and the scenarios are then dealt out in turn. Its key CI_RUN holds the URL of the CI run the times came from, which the
// sharing passes over. `node scripts/scenario-times.ts` writes the file from that run's reports.
import { readFileSync } from "node:fs";
import { classify } from "./messages.ts";

/** The times file, relative to the directory the run starts in. */
export const TIMES_FILE = "features/scenario-times.json";

/** The times file's key for the unit tests, which machine 1 runs as well (.github/workflows/ci.yml). */
export const UNIT_TESTS = "npm test";

/** The times file's key for the URL of the CI run its times came from (#1636). The sharing passes over it. */
export const CI_RUN = "CI run";

/** Whether `value` is the URL of a GitHub Actions run of this repo, or of one attempt at it. Only its form is looked at. */
export const isCiRun = (value: unknown): value is string =>
  typeof value === "string" && /^https:\/\/github\.com\/RickSuDev\/software-factory\/actions\/runs\/\d+(?:\/attempts\/\d+)?$/.test(value);

/** A scenario to share out, as a pickle names it. */
export type SharedScenario = { uri: string; name: string };

/** Which machine asks for its share, from 1 to `machines`, and the times file's path. */
export type Sharing = { machine: number; machines: number; timesFile: string };

/** The scenarios' times in the times file: feature file, then scenario name, then the seconds of each of that name. */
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

/** The URL of the CI run that the times file at `path` names, or undefined when it names none or can't be read. */
export function ciRunOf(path: string): string | undefined {
  const run = held(readTimes(path), CI_RUN);
  return isCiRun(run) ? run : undefined;
}

/** `value` when it's a number of seconds, or undefined. */
const asSeconds = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);

/** Each scenario's measured seconds, in the order of `scenarios`, undefined for one with none. */
function secondsOf(scenarios: readonly SharedScenario[], times: unknown): (number | undefined)[] {
  const seen = new Map<string, number>();
  return scenarios.map(({ uri, name }) => {
    const key = JSON.stringify([uri, name]);
    const nth = seen.get(key) ?? 0;
    seen.set(key, nth + 1);
    const list = held(held(times, uri), name);
    return Array.isArray(list) ? asSeconds(held(list, nth)) : undefined;
  });
}

/**
 * The scenarios of `scenarios`, the suite's in its own order, that the machine `sharing` names runs, in that order.
 * `roundOf` gives the round each goes out in, from 0, or undefined for one that no machine runs. The times are read for
 * all of `scenarios`, so one that no machine runs changes neither the mean nor the time of another with its name.
 */
export function shareOf<T extends SharedScenario>(
  scenarios: readonly T[], { machine, machines, timesFile }: Sharing, roundOf: (scenario: T) => number | undefined = () => 0,
): T[] {
  const times = readTimes(timesFile);
  const measured = secondsOf(scenarios, times);
  const known = measured.filter((s) => s !== undefined);
  const mean = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1;
  // `before` is what the machine runs besides its scenarios. With no scenario's time known, there's nothing to weigh the
  // unit tests against.
  const unitTests = known.length ? asSeconds(held(times, UNIT_TESTS)) ?? 0 : 0;
  const totals = Array.from({ length: machines }, (_, m) => ({ before: m === 0 ? unitTests : 0, seconds: 0, scenarios: 0 }));
  const rounds: { i: number; seconds: number }[][] = [];
  scenarios.forEach((s, i) => {
    const round = roundOf(s);
    if (round !== undefined) (rounds[round] ??= []).push({ i, seconds: measured[i] ?? mean });
  });
  const mine = new Set<number>();
  let sum = 0;
  let longest = 0;
  rounds.forEach((round) => {
    for (const { seconds } of round) {
      sum += seconds;
      longest = Math.max(longest, seconds);
    }
    const most = sum / machines + longest;
    round.sort((a, b) => b.seconds - a.seconds || a.i - b.i).forEach(({ i, seconds }) => {
      const least = (among: typeof totals, busy: (t: (typeof totals)[number]) => number) =>
        among.reduce((a, b) => (busy(b) < busy(a) || (busy(b) === busy(a) && b.scenarios < a.scenarios) ? b : a));
      // The machine with the least scenario time always has room, but for a rounding error in the sums.
      const room = totals.filter((t) => t.seconds + seconds <= most);
      const to = room.length ? least(room, (t) => t.before + t.seconds) : least(totals, (t) => t.seconds);
      to.seconds += seconds;
      to.scenarios++;
      if (to === totals[machine - 1]) mine.add(i);
    });
  });
  return scenarios.filter((_, i) => mine.has(i));
}

/** A Cucumber Messages time or duration in seconds. */
const inSeconds = (t: { seconds: number; nanos: number }) => t.seconds + t.nanos / 1e9;

type Message = {
  testRunStarted?: { timestamp: { seconds: number; nanos: number } };
  testRunFinished?: { timestamp: { seconds: number; nanos: number } };
  pickle?: { id: string; uri: string; name: string; tags?: { name: string }[] };
  testCase?: { id: string; pickleId: string };
  testCaseStarted?: { id: string; testCaseId: string; timestamp: { seconds: number; nanos: number } };
  testCaseFinished?: { testCaseStartedId: string; timestamp: { seconds: number; nanos: number } };
};

/** A scenario the reports name: whether it's tagged `@local`, and how long it ran, undefined when it never ran to its end. */
type Reported = SharedScenario & { local: boolean; seconds?: number };

/**
 * The scenarios of one run of the suite, from the Cucumber Messages reports of all its machines. Every report names all
 * the suite's scenarios in the same order, those the run left out included, and holds the runs of its own machine's.
 */
function scenariosIn(reports: readonly string[]): Reported[] {
  const found = new Map<string, Reported>();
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
        const { id, uri, name, tags = [] } = m.pickle;
        const same = JSON.stringify([uri, name]);
        const n = nth.get(same) ?? 0;
        nth.set(same, n + 1);
        const key = JSON.stringify([uri, name, n]);
        pickles.set(id, key);
        if (!found.has(key)) found.set(key, { uri, name, local: tags.some((t) => t.name === "@local") });
      } else if (m.testCase) cases.set(m.testCase.id, pickles.get(m.testCase.pickleId)!);
      else if (m.testCaseStarted) started.set(m.testCaseStarted.id, { key: cases.get(m.testCaseStarted.testCaseId)!, at: inSeconds(m.testCaseStarted.timestamp) });
      else if (m.testCaseFinished) {
        const { key, at } = started.get(m.testCaseFinished.testCaseStartedId)!;
        const scenario = found.get(key)!;
        scenario.seconds = (scenario.seconds ?? 0) + inSeconds(m.testCaseFinished.timestamp) - at;
      }
    }
  }
  return [...found.values()];
}

/**
 * The times file's object for one run of the suite, from the reports of all its machines. A scenario that ran more than
 * once, as a retried one does, counts all its attempts, and one that never ran is left out.
 */
export function timesFrom(reports: readonly string[]): Times {
  const times: Times = {};
  for (const { uri, name, seconds } of scenariosIn(reports)) {
    if (seconds !== undefined) ((times[uri] ??= {})[name] ??= []).push(Math.round(seconds * 100) / 100);
  }
  return times;
}

/** The scenarios CI runs, those not tagged `@local`, that `reports` name and that ran in none of them. */
export function notRunIn(reports: readonly string[]): SharedScenario[] {
  return scenariosIn(reports).filter((s) => !s.local && s.seconds === undefined).map(({ uri, name }) => ({ uri, name }));
}

/** The names of the scenarios that ran in `reports` and didn't pass, as Green judges them (`greenGate` in messages.ts). */
export function failedIn(reports: readonly string[]): string[] {
  return reports.flatMap((report) => [...classify(report).values()].filter((r) => r.verdict !== "green").map((r) => r.name));
}

/**
 * What `npm test` counts as in the times file, when it took `seconds` on a machine like those of `reports`. Several
 * scenarios run at once, so a machine gets through more than a second of scenarios each second: `seconds` times the
 * scenarios' seconds the reports hold for each second their runs lasted.
 */
export function unitTestsFrom(reports: readonly string[], seconds: number): number {
  let lasted = 0;
  for (const report of reports) {
    for (const line of report.split("\n")) {
      if (!line.trim()) continue;
      const m = JSON.parse(line) as Message;
      if (m.testRunStarted) lasted -= inSeconds(m.testRunStarted.timestamp);
      if (m.testRunFinished) lasted += inSeconds(m.testRunFinished.timestamp);
    }
  }
  const ran = Object.values(timesFrom(reports)).flatMap((names) => Object.values(names).flat()).reduce((a, b) => a + b, 0);
  return Math.round((seconds * ran) / lasted);
}
