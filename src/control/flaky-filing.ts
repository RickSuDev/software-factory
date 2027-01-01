// #1065: when a CI re-run passes, the test the first run failed is a flaky test, and the factory makes sure it gets
// looked into. For each test the first run's log named, the factory looks in the item's repo for an open issue
// labelled `flaky` that names the test. With none, it files one there, labelled `flaky`, naming the test, the check,
// the commit, the first run's URL, the re-run's URL and the item. With one, it comments there with the new occurrence
// instead, and files nothing. A closed issue, or an open one without the label, never counts.
//
// Each check run is filed or commented on once at most, however many times the same re-run result is handled, even
// after the issue it filed was closed. A re-run that fails again is a real failure, so nothing is filed for it, and a
// first run whose log named no failing test files nothing either.
//
// One flaky test can fail several checks on one commit, as when a CI job gathers the failed machines' tests into its own
// log, so the checks that passed on one commit are filed together, and a test several of them name is one occurrence:
// one issue or one comment, listing each of those checks.
//
// The cell asks for this through the cell API's `fileFlaky` (src/cell/api-client.ts). The control plane knows the
// run's item and its repo, so the cell sends only the commit and its re-runs: each check, both runs' URLs and the tests.
import { githubFailed } from "../adapters/github/errors.ts";
import { rateLimited } from "../adapters/github/rate-limit.ts";
import type { RepoLabel, RetroIssue, RetroTracker } from "./retro-filing.ts";

/**
 * #1065: a CI re-run that passes is rare, so the worker prints this line as main() starts, to show the factory it runs
 * files flaky-test issues for one. It's the item's live evidence (PBI 960).
 */
export const FLAKY_RERUN_LINE = "worker: a CI re-run that passes names the tests its first run failed, and files them as flaky-test issues in the item's repo, or comments on the open one (#1065)";

/** The label every flaky-test issue carries, and that makes an open issue count when the factory looks for one naming a test. */
export const FLAKY_LABEL = "flaky";

/** The `flaky` label as the factory creates it in a repo that has none, just before its first filing there. */
export const FLAKY_LABEL_DEF: RepoLabel = { name: FLAKY_LABEL, color: "fbca04", description: "A test that failed and then passed on a CI re-run, filed by the software factory" };

/** The most tests of one check run the factory files. Each test past it answers an error, so none is dropped unsaid. */
export const MAX_FLAKY_TESTS = 20;

/** A check that failed on one of the run's commits and passed when the factory re-ran it. */
export type FlakyRerun = {
  check: string;
  /** The commit the check failed and passed on. */
  sha: string;
  /** The URL of the run that failed. */
  firstRunUrl: string;
  /** The URL of the re-run that passed. */
  rerunUrl: string;
  /** The tests the first run's log named as failing. */
  tests: string[];
  /** The first run's log couldn't be read, so it named no test though one may have failed. */
  logUnread?: boolean;
};

/**
 * What became of one test: an issue filed for it, a comment on the open issue naming it, the same check run already
 * handled before, or filing that failed, with why.
 */
export type FlakyOutcome =
  | { test: string; issue: number; action: "filed" | "commented" | "already" }
  | { test: string; error: string };

/** The issue host the factory files flaky-test issues and comments through. */
export type FlakyTracker = Pick<RetroTracker, "issuesWithLabel" | "fileIssue" | "comment" | "label" | "createLabel"> & {
  /** The bodies of the comments on issue `number` in `repo`, oldest first. */
  comments(repo: string, number: number): Promise<string[]>;
};

export type FlakyIssue = RetroIssue;

const short = (sha: string) => sha.slice(0, 7);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether an issue names `test`: its title is `Flaky test: <test>`, or its text quotes the test's exact name, in double
 * quotes or backticks. A bare match isn't enough, since one test's name can be the start of another's ("totals" and
 * "totals include VAT"), and the issue for one must never count as naming the other.
 */
export function namesTest(text: string, test: string): boolean {
  const name = escapeRe(test);
  return new RegExp(`^\\s*Flaky test:\\s*${name}\\s*$|"${name}"|\`${name}\``, "m").test(text);
}

/**
 * The hidden line an issue or comment the factory makes carries for one test of one check run, so the same re-run
 * result handled again files nothing for that test, and an issue for another test of the run never counts as done. A
 * check run is its first run's URL, or the check on the commit when CI gave it no URL. The test is URI-encoded, so no
 * name can end the HTML comment or pass for another's.
 */
export function flakyMarker(rerun: Pick<FlakyRerun, "check" | "sha" | "firstRunUrl">, test: string): string {
  return `<!-- factory-flaky-run: ${rerun.firstRunUrl || `${rerun.check}@${rerun.sha}`} test: ${encodeURIComponent(test)} -->`;
}

/**
 * A test's name as GitHub shows it without acting on it: in a code span, so an `@name` in it mentions no one and a `#12`
 * links nothing. The span's fence is one backtick longer than any run of backticks in the name.
 */
export function codeSpan(test: string): string {
  const fence = "`".repeat(Math.max(0, ...[...test.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
  const pad = test.startsWith("`") || test.endsWith("`") ? " " : "";
  return `${fence}${pad}${test}${pad}${fence}`;
}

const quoteChecks = (runs: FlakyRerun[]) => {
  const xs = runs.map((r) => `"${r.check}"`);
  return xs.length === 1 ? `the check ${xs[0]}` : `the checks ${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;
};

const facts = (test: string, item: string, runs: FlakyRerun[]) => [
  ...runs.flatMap((r) => runs.length === 1
    ? [...(r.firstRunUrl ? [`- First run: ${r.firstRunUrl}`] : []), ...(r.rerunUrl ? [`- Re-run: ${r.rerunUrl}`] : [])]
    : [`- Check "${r.check}": first run ${r.firstRunUrl || "(no URL)"}, re-run ${r.rerunUrl || "(no URL)"}`]),
  `- Item: ${item}`,
  "",
  ...runs.map((r) => flakyMarker(r, test)),
];

/** The title and body of a new flaky-test issue for `test`, which failed on each of `runs`, all on one commit. */
export function flakyIssue(test: string, item: string, runs: FlakyRerun[]): { title: string; body: string } {
  const pass = runs.length === 1 ? "the check passed" : "each passed";
  return {
    title: `Flaky test: ${test}`,
    body: [
      `The test ${codeSpan(test)} failed on ${quoteChecks(runs)} on commit ${short(runs[0].sha)}, and ${pass} when the factory re-ran it, so the test is flaky and needs looking into.`,
      "",
      "Show the fix with 20 passing runs in a row of `npm run bdd:repeat -- --times 20 --load 4 --name \"<scenario name>\"`, as \"Proving a scenario steady\" in the design spec requires.",
      "",
      ...facts(test, item, runs),
    ].join("\n"),
  };
}

/** The comment on an open flaky issue naming `test` for a new occurrence: its failing on each of `runs`, all on one commit. */
export function flakyComment(test: string, item: string, runs: FlakyRerun[]): string {
  const pass = runs.length === 1 ? "the check passed" : "each passed";
  return [
    `The test ${codeSpan(test)} failed again, on ${quoteChecks(runs)} on commit ${short(runs[0].sha)}, and ${pass} when the factory re-ran it.`,
    "",
    ...facts(test, item, runs),
  ].join("\n");
}

const why = (e: unknown) => {
  const status = (e as { status?: unknown } | null)?.status;
  const text = (e instanceof Error ? e.message : String(e)).split("\n")[0].trim();
  return typeof status === "number" ? `${status}: ${text}` : text;
};

/**
 * Files a flaky-test issue in `repo`, the item's repo, for each test `reruns` name, or comments on the open `flaky`
 * issue naming it. `reruns` are the checks that passed on their re-run on one commit, and a test several of them name
 * is one occurrence, so it gets one issue or one comment listing each of those checks. `item` is the item as `#<n>`.
 * Answers what became of each test, once per test. A test whose filing GitHub refuses answers why, and the other tests
 * are still filed. GitHub failing or out of reach (`githubFailed`) throws, so the cell API answers 503 and the cell
 * tries again; the markers make that retry file nothing twice.
 */
export async function fileFlaky(tracker: FlakyTracker, repo: string, item: string, reruns: FlakyRerun[]): Promise<FlakyOutcome[]> {
  const byTest = new Map<string, FlakyRerun[]>();
  for (const r of reruns) {
    for (const t of new Set(r.tests.filter((x) => x.trim() !== ""))) byTest.set(t, [...(byTest.get(t) ?? []), r]);
  }
  const tests = [...byTest.keys()];
  if (!tests.length) return [];
  let issues: FlakyIssue[];
  try {
    issues = (await tracker.issuesWithLabel(repo, FLAKY_LABEL)).filter((i) => i.labels.includes(FLAKY_LABEL)).sort((a, b) => a.number - b.number);
  } catch (e) {
    // #826: a rate-limit refusal is thrown too, so the cell API answers 503 and the cell retries the filing.
    if (githubFailed(e) || rateLimited(e)) throw e;
    return tests.map((test) => ({ test, error: why(e) }));
  }
  let labelled = false;
  const out: FlakyOutcome[] = [];
  for (const test of tests) {
    const runs = byTest.get(test)!;
    try {
      const markers = runs.map((r) => flakyMarker(r, test));
      const has = (text: string) => markers.some((m) => text.includes(m));
      const naming = issues.filter((i) => namesTest(`${i.title}\n${i.body}`, test));
      // The same check run, handled before: an issue it filed, open or closed since, or a comment it made.
      let done = naming.find((i) => has(i.body));
      for (const i of done ? [] : naming) {
        if ((await tracker.comments(repo, i.number)).some(has)) {
          done = i;
          break;
        }
      }
      if (done) {
        out.push({ test, issue: done.number, action: "already" });
        continue;
      }
      const open = naming.find((i) => i.open);
      if (open) {
        await tracker.comment(repo, open.number, flakyComment(test, item, runs));
        out.push({ test, issue: open.number, action: "commented" });
        continue;
      }
      if (!labelled && !(await tracker.label(repo, FLAKY_LABEL))) await tracker.createLabel(repo, { ...FLAKY_LABEL_DEF });
      labelled = true;
      const { title, body } = flakyIssue(test, item, runs);
      const number = await tracker.fileIssue(repo, { title, body, labels: [FLAKY_LABEL] });
      // A later test, or a later call, sees the issue as open and naming its test.
      issues.push({ repo, number, title, body, open: true, labels: [FLAKY_LABEL] });
      out.push({ test, issue: number, action: "filed" });
    } catch (e) {
      if (githubFailed(e) || rateLimited(e)) throw e;
      out.push({ test, error: why(e) });
    }
  }
  return out;
}
