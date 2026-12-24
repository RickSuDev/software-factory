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

/**
 * Files a flaky-test issue in `repo`, the item's repo, for each test `rerun` names, or comments on the open `flaky`
 * issue naming it. `item` is the item as `#<n>`. Answers what became of each test.
 */
export async function fileFlaky(_tracker: FlakyTracker, _repo: string, _item: string, _rerun: FlakyRerun): Promise<FlakyOutcome[]> {
  return [];
}
