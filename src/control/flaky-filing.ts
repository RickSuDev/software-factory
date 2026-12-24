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
// The cell asks for this through the cell API's `fileFlaky` (src/cell/api-client.ts). The control plane knows the
// run's item and its repo, so the cell sends only the re-run: the check, the commit, both runs' URLs and the tests.
import type { RetroIssue, RetroTracker } from "./retro-filing.ts";

/**
 * #1065: a CI re-run that passes is rare, so the worker prints this line as main() starts, to show the factory it runs
 * files flaky-test issues for one. It's the item's live evidence (PBI 960).
 */
export const FLAKY_RERUN_LINE = "worker: a CI re-run that passes names the tests its first run failed, and files them as flaky-test issues in the item's repo, or comments on the open one (#1065)";

/** The label every flaky-test issue carries, and that makes an open issue count when the factory looks for one naming a test. */
export const FLAKY_LABEL = "flaky";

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
};

/**
 * What became of one test: an issue filed for it, a comment on the open issue naming it, the same check run already
 * handled before, or filing that failed, with why.
 */
export type FlakyOutcome =
  | { test: string; issue: number; action: "filed" | "commented" | "already" }
  | { test: string; error: string };

/** The issue host the factory files flaky-test issues and comments through. */
export type FlakyTracker = Pick<RetroTracker, "issuesWithLabel" | "fileIssue" | "comment"> & {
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

const facts = (test: string, item: string, rerun: FlakyRerun) => [
  ...(rerun.firstRunUrl ? [`- First run: ${rerun.firstRunUrl}`] : []),
  ...(rerun.rerunUrl ? [`- Re-run: ${rerun.rerunUrl}`] : []),
  `- Item: ${item}`,
  "",
  flakyMarker(rerun, test),
];

/** The title and body of a new flaky-test issue for `test`. */
export function flakyIssue(test: string, item: string, rerun: FlakyRerun): { title: string; body: string } {
  return {
    title: `Flaky test: ${test}`,
    body: [
      `The test "${test}" failed on the check "${rerun.check}" on commit ${short(rerun.sha)}, and the check passed when the factory re-ran it, so the test is flaky and needs looking into.`,
      "",
      ...facts(test, item, rerun),
    ].join("\n"),
  };
}

/** The comment on an open flaky issue naming `test` for a new occurrence. */
export function flakyComment(test: string, item: string, rerun: FlakyRerun): string {
  return [
    `The test "${test}" failed again, on the check "${rerun.check}" on commit ${short(rerun.sha)}, and the check passed when the factory re-ran it.`,
    "",
    ...facts(test, item, rerun),
  ].join("\n");
}

const why = (e: unknown) => {
  const status = (e as { status?: unknown } | null)?.status;
  const text = (e instanceof Error ? e.message : String(e)).split("\n")[0].trim();
  return typeof status === "number" ? `${status}: ${text}` : text;
};

/**
 * Files a flaky-test issue in `repo`, the item's repo, for each test `rerun` names, or comments on the open `flaky`
 * issue naming it. `item` is the item as `#<n>`. Answers what became of each test. A test whose filing fails answers
 * why, and the other tests are still filed.
 */
export async function fileFlaky(tracker: FlakyTracker, repo: string, item: string, rerun: FlakyRerun): Promise<FlakyOutcome[]> {
  const tests = [...new Set(rerun.tests.filter((t) => t.trim() !== ""))];
  if (!tests.length) return [];
  let issues: FlakyIssue[];
  try {
    issues = (await tracker.issuesWithLabel(repo, FLAKY_LABEL)).filter((i) => i.labels.includes(FLAKY_LABEL)).sort((a, b) => a.number - b.number);
  } catch (e) {
    return tests.map((test) => ({ test, error: why(e) }));
  }
  const out: FlakyOutcome[] = [];
  for (const test of tests) {
    try {
      const marker = flakyMarker(rerun, test);
      const naming = issues.filter((i) => namesTest(`${i.title}\n${i.body}`, test));
      // The same check run, handled before: an issue it filed, open or closed since, or a comment it made.
      let done = naming.find((i) => i.body.includes(marker));
      for (const i of done ? [] : naming) {
        if ((await tracker.comments(repo, i.number)).some((c) => c.includes(marker))) {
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
        await tracker.comment(repo, open.number, flakyComment(test, item, rerun));
        out.push({ test, issue: open.number, action: "commented" });
        continue;
      }
      const { title, body } = flakyIssue(test, item, rerun);
      const number = await tracker.fileIssue(repo, { title, body, labels: [FLAKY_LABEL] });
      // A later test of the same run, or a later call, sees the issue as open and naming its test.
      issues.push({ repo, number, title, body, open: true, labels: [FLAKY_LABEL] });
      out.push({ test, issue: number, action: "filed" });
    } catch (e) {
      out.push({ test, error: why(e) });
    }
  }
  return out;
}
