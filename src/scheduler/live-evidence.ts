// PBI 960: an item whose PR body names live evidence is Done only once the running factory shows it. The PR body's
// "Live evidence" section names a log line the worker prints, or an API route and what its answer holds. After CI
// passes on main such an item stays Accepted until the running factory runs a commit that contains its merge and shows
// the named evidence. The item then moves to Done, and its issue gets one comment quoting the evidence. Evidence that
// hasn't shown `live_evidence_hours` (24 by default) after the factory began running a commit with the merge puts the
// item under Floor's "Waiting on you", naming the check, what the factory found and the commit it runs.
import type pg from "pg";
import type { BacklogAdapter, RepoHost } from "../adapters/types.ts";

/** `live_evidence_hours` when the key is missing. */
export const DEFAULT_LIVE_EVIDENCE_HOURS = 24;

/** What a PR body's "Live evidence" section names. */
export type LiveEvidence = { kind: "log"; line: string } | { kind: "route"; route: string; holds: string };

/** A line of the worker's output, with when it was printed. */
export type OutputLine = { at: Date; text: string };

/** The factory as it runs now, which the check reads its evidence from. */
export type RunningFactory = {
  /** The commit the running factory runs and when it began running it, or null when that can't be told. */
  commit(): Promise<{ sha: string; since: Date } | null>;
  /**
   * When the current worker started, and the worker output its log holds. Lines an earlier worker printed, before the
   * current one started, may be among them.
   */
  workerOutput(): Promise<{ startedAt: Date; lines: OutputLine[] }>;
  /** The running factory's answer on `route`. */
  answer(route: string): Promise<{ status: number; body: string }>;
};

export type LiveEvidenceDeps = {
  pool: pg.Pool;
  repoHost: RepoHost;
  backlogFor: (sourceId: string) => BacklogAdapter;
  now: Date;
  factory: RunningFactory;
};

/** Checks the live evidence of each Accepted item whose merged PR names some. */
export async function checkLiveEvidence(_d: LiveEvidenceDeps): Promise<void> {
  // PBI 960: not built yet.
}
