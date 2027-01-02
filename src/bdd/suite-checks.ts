// #1753: which of the scenarios SUITE_CHECKS lists (src/bdd/suite-checks-list.ts) a run of the suite leaves out. Their
// only subject is the test suite itself, so they break when the test tooling changes, which most branches don't.
//
// src/bdd/share-plugin.ts asks this on each of CI's machines, for the scenarios that machine runs. It leaves the listed
// scenarios out in GitHub Actions, on a branch other than main. It keeps them all when the branch changes the test
// tooling, and a feature file's when the branch changes that file or a step file of its own. What a branch changes is
// what differs between its newest commit and its merge base with origin/main. When that can't be read, it keeps them all.
// A cell's run and a person's aren't in GitHub Actions, so they keep them all and say nothing.
//
// Each machine decides this for itself, so two can keep different listed scenarios: a git command can fail on one of
// them, and each fetches origin/main as its own job starts, so the merge base can move in between. So the scenarios that
// aren't on the list are shared out first, in a round that is the same whatever the machine keeps, and the listed ones it
// keeps go out on top of them. Each scenario that isn't on the list then goes to exactly one machine, and machines that
// disagree can only run a listed one twice or not at all. main runs them all.
//
// One such case keeps even the listed ones whole. When the branch lands on main by a merge commit or a fast-forward
// before a later machine starts, or before a failed job is run again, that machine's diff is empty. An empty diff keeps
// every scenario, as the machines before it did if the branch changes the test tooling.
import type { GherkinDocument, Pickle } from "@cucumber/messages";
import { spawnSync } from "node:child_process";
import { posix } from "node:path";
import { shareOf, type Sharing } from "./shares.ts";
import { SUITE_CHECKS } from "./suite-checks-list.ts";

/** A scenario of the run, as cucumber-js gives it to a plugin's "pickles:filter". */
export type SuiteScenario = { pickle: Pickle; gherkinDocument: GherkinDocument };

/** The scenarios the run keeps, in their order, and, for a CI run, the line that says how many the list left out and why. */
export type Kept<T> = { kept: T[]; says?: string };

/** Where the run started and its environment, and the list in place of SUITE_CHECKS, for tests. */
export type SuiteRun = { cwd: string; env: NodeJS.ProcessEnv; list?: Readonly<Record<string, readonly string[]>> };

const TOOLING_DIRS = ["src/bdd/", "features/support/"];
/** The scripts that run the suite, the one that fetches its images first among them, and the files that set it up. */
const TOOLING_FILES = new Set([
  "scripts/bdd.ts", "scripts/bdd-repeat.ts", "scripts/coverage.ts", "scripts/fetch-test-images.ts",
  "package.json", "package-lock.json", ".github/workflows/ci.yml",
  // The names cucumber-js looks for its configuration under.
  "cucumber.js", "cucumber.cjs", "cucumber.mjs", "cucumber.json", "cucumber.yaml", "cucumber.yml",
]);

/** Whether `file`, relative to the repo, is part of the test tooling. */
export const isTestTooling = (file: string): boolean => TOOLING_FILES.has(file) || TOOLING_DIRS.some((d) => file.startsWith(d));

/** Whether `file` is a step file of `feature`'s own: one named after the same issue, as pbi-376.steps.ts and pbi-376-db.steps.ts are. */
export function isStepFileOf(file: string, feature: string): boolean {
  const item = /^pbi-\d+(?=[.-])/.exec(posix.basename(feature))?.[0];
  if (item === undefined || posix.dirname(file) !== "features/steps") return false;
  const name = posix.basename(file);
  return name.startsWith(`${item}.`) || name.startsWith(`${item}-`);
}

/** The names a feature file writes for its scenarios and outlines, by their ids. */
export function writtenNames(doc: GherkinDocument): Map<string, string> {
  const children = (doc.feature?.children ?? []).flatMap((c) => (c.rule ? c.rule.children : [c]));
  return new Map(children.flatMap((c) => (c.scenario ? [[c.scenario.id, c.scenario.name] as const] : [])));
}

/** What of `scenarios`, those the run's own filters selected, the run started in `cwd` with the environment `env` keeps. */
export function withoutSuiteChecks<T extends SuiteScenario>(scenarios: readonly T[], { cwd, env, list = SUITE_CHECKS }: SuiteRun): Kept<T> {
  if (env.GITHUB_ACTIONS !== "true") return { kept: [...scenarios] };
  const all = (why: string): Kept<T> => ({ kept: [...scenarios], says: `the list left out no scenario, because ${why}` });
  if (env.GITHUB_REF === "refs/heads/main") return all("this is a run on main");
  if (!env.GITHUB_REF?.startsWith("refs/heads/")) return all("this run is on no branch");
  const changes = changedFiles(cwd, env);
  if ("unread" in changes) return all(`what the branch changes couldn't be read: ${changes.unread}`);
  if (changes.files.length === 0) return all("nothing differs between the branch and its merge base with origin/main");
  if (changes.files.some(isTestTooling)) return all("the branch changes the test tooling");
  const listed = listedAmong(scenarios, list);
  if (listed.length === 0) return all("the run selects no listed scenario");
  const own = new Set(Object.keys(list).filter((feature) => changes.files.some((f) => f === feature || isStepFileOf(f, feature))));
  const out = new Set(listed.filter((s) => !own.has(s.pickle.uri)));
  if (out.size === 0) return all("the branch changes the listed scenarios' own files");
  return {
    kept: scenarios.filter((s) => !out.has(s)),
    says: `the list left out ${out.size} ${out.size === 1 ? "scenario" : "scenarios"} of the suite, because the branch doesn't change the test tooling`,
  };
}

/**
 * What of `scenarios` the machine `sharing` names runs, in their order, and what the run says of those it left out. The
 * scenarios that aren't on the list go out first, so which machine runs one doesn't depend on which listed ones are kept.
 */
export function shareWithoutSuiteChecks<T extends SuiteScenario>(scenarios: readonly T[], run: SuiteRun, sharing: Sharing): Kept<T> {
  const { kept, says } = withoutSuiteChecks(scenarios, run);
  const keeps = new Set(kept.map((s) => s.pickle));
  const listed = new Set(listedAmong(scenarios, run.list ?? SUITE_CHECKS).map((s) => s.pickle));
  const roundOf = (p: Pickle) => (!listed.has(p) ? 0 : keeps.has(p) ? 1 : undefined);
  const mine = new Set(shareOf(scenarios.map((s) => s.pickle), sharing, roundOf));
  return { kept: scenarios.filter((s) => mine.has(s.pickle)), says };
}

/** Those of `scenarios` that `list` names. An outline's row is known by the outline's name as its feature file writes it. */
function listedAmong<T extends SuiteScenario>(scenarios: readonly T[], list: NonNullable<SuiteRun["list"]>): T[] {
  const names = new Map<GherkinDocument, Map<string, string>>();
  return scenarios.filter(({ pickle, gherkinDocument }) => {
    const listed = Object.hasOwn(list, pickle.uri) ? list[pickle.uri]! : [];
    if (listed.length === 0) return false;
    if (!names.has(gherkinDocument)) names.set(gherkinDocument, writtenNames(gherkinDocument));
    const written = names.get(gherkinDocument)!;
    return pickle.astNodeIds.some((id) => written.has(id) && listed.includes(written.get(id)!));
  });
}

/** The files the checkout in `cwd` changes since its merge base with origin/main, or why they can't be read, on one line. */
function changedFiles(cwd: string, env: NodeJS.ProcessEnv): { files: string[] } | { unread: string } {
  const git = (...args: string[]) => {
    const r = spawnSync("git", args, { cwd, env: { ...env, LC_ALL: "C" }, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    const why = (r.error ? String(r.error) : r.stderr.trim() || `git ${args[0]} exited ${r.status ?? r.signal}`).replace(/\s+/g, " ");
    return { ok: !r.error && r.status === 0, status: r.status, out: r.stdout ?? "", why };
  };
  const repo = git("rev-parse", "--git-dir");
  if (!repo.ok) return { unread: repo.why };
  const main = "refs/remotes/origin/main";
  if (!git("rev-parse", "--verify", "--quiet", `${main}^{commit}`).ok) return { unread: "there is no origin/main in this checkout" };
  const base = git("merge-base", main, "HEAD");
  // It exits 1, with nothing on stderr, when the two share no commit in the history the checkout has.
  if (!base.ok) return { unread: base.status === 1 ? "the history holds no merge base of origin/main and HEAD" : base.why };
  // --no-renames lists a moved file's old path too, and -z gives each path as it is, unquoted.
  const diff = git("diff", "--no-renames", "--name-only", "-z", base.out.trim(), "HEAD");
  return diff.ok ? { files: diff.out.split("\0").filter(Boolean) } : { unread: diff.why };
}
