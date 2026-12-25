// #783: the guard that stops scenarios from asserting elapsed time. A check of elapsed time fails on a busy test machine
// with nothing wrong, and each run of it waits on real timers. Fake timers, or a count of the work in flight, show the
// same thing without either.
//
// The guard reads every `.feature` file under `features/` and every step definition under `features/steps/` of a repo.
// - A feature file's step bounds elapsed time when it says something finishes, arrives or is done within a time:
//   "in under 1.5 seconds", "in under 500 ms", "in less than 2 seconds". A time that bounds nothing, such as "began
//   waiting 5 minutes ago" or "the step's time limit is 60 seconds", isn't one.
// - A step definition bounds elapsed time when it compares a difference of two clock readings, `Date.now()` or
//   `performance.now()` less an earlier reading, to a limit, inline or through a name it kept the difference in. A
//   difference it only logs, or a time it builds from `Date.now()`, isn't one.
// Each such check is a finding naming the file and its line, with the alternative: fake timers, or a count of the work
// in flight, in place of a time limit.
//
// The allowlist, ALLOWLIST_FILE in the repo, is a JSON object from a file's repo-relative path to the number of such
// checks it held before the guard: `{ "features/pbi-123-x.feature": 2 }`. A file on it may hold up to that many. One
// that holds more is a finding naming the file, saying how many it holds and how many its allowlist lets it hold. A
// file not on it may hold none. A repo without the file has an empty allowlist.

export const ALLOWLIST_FILE = "src/bdd/elapsed-guard-allowlist.json";

/** One elapsed-time check the guard turned down, or one file holding more than its allowlist lets it. */
export type ElapsedFinding = { file: string; line?: number; message: string };

/** What the guard says of a repo: whether it passes, each finding, and the report it prints. */
export type GuardResult = { ok: boolean; findings: ElapsedFinding[]; report: string };

/** The repo's allowlist, each file with the number of elapsed-time checks it may hold, or null for none read. */
export function readAllowlist(_root: string): Map<string, number> | null {
  return null;
}

/** Runs the guard over the repo at `root`. */
export function elapsedGuard(_root: string): GuardResult {
  return { ok: false, findings: [], report: "the elapsed-time guard isn't written yet" };
}
