// #1139: Open PR reads the PR body's "Live evidence" section as the factory will read it after the PR merges, with
// parseLiveEvidence, and checks that the factory can find what it reads. A log line passes when it has at least three
// words and a file on the branch prints it, as written or from a template string. A route, or what its answer holds,
// fails when it holds a placeholder such as `<A's id>`.
import type { LiveEvidence } from "../scheduler/live-evidence.ts";

/** What the check found for a PR body's "Live evidence" section, on the branch checked out in `dir`. */
export type LiveEvidenceFindable = {
  /** What the factory would look for after merge, or null when the section names nothing it reads. */
  evidence: LiveEvidence | null;
  /** The files on the branch, relative to `dir`, that print the log line, as written or from a template string. */
  printedBy: string[];
  /** Why the factory couldn't find the evidence, naming what it would look for, or null when it could. */
  problem: string | null;
};

/** Red stub: no behaviour yet. */
export async function checkLiveEvidenceFindable(_d: { dir: string; body: string }): Promise<LiveEvidenceFindable> {
  return { evidence: null, printedBy: [], problem: null };
}
