// #713: the shared push step. Every push a stage or the cell makes goes through `pushBranch`, and nothing else in
// stage or cell code pushes (the push-path guard, src/cell/push-path.test.ts, holds that). When GitHub rejects a push as
// non-fast-forward, the step fetches the branch, takes the remote's new commits into the local branch once, and pushes
// once more. When the remote's commits clash with the local ones, it pushes nothing and fails with a PushFailure that
// names the branch, the local commit and the remote commit. It never pushes a third time.
import type { Git } from "./git.ts";
import type { RetryFence } from "./retry.ts";

/**
 * What the shared push step tells its observer, in order. `push` is each push it made, with the commit it pushed and
 * how GitHub answered. `integrate` is its one attempt to take in the remote's commits after a non-fast-forward
 * rejection, with the local and remote commits it started from and whether they merged cleanly.
 */
export type PushEvent =
  | { kind: "push"; branch: string; sha: string; outcome: "pushed" | "non-fast-forward" | "rejected" }
  | { kind: "integrate"; branch: string; local: string; remote: string; outcome: "clean" | "conflict" };

/** The shared push step's failure. Its message names the branch, the local commit and, when known, the remote commit. */
export class PushFailure extends Error {
  override name = "PushFailure";
  readonly branch: string;
  readonly local: string;
  readonly remote: string | null;
  constructor(branch: string, local: string, remote: string | null, detail: string) {
    super(`The push of ${branch} failed: the local commit ${local.slice(0, 7)}${remote ? `, the remote commit ${remote.slice(0, 7)}` : ""}. ${detail}`);
    this.branch = branch;
    this.local = local;
    this.remote = remote;
  }
}

export type PushStep = {
  git: Git;
  branch: string;
  /** Stops a push's network retries and kills a push in flight, as for Git.push (PBI 259). */
  fence?: RetryFence;
  /** False turns off the integration of a moved remote branch, so the step pushes once, as the cell did before #713. */
  integrate?: boolean;
  onEvent?: (e: PushEvent) => void;
};

/** Pushes HEAD to `step.branch` without force. Returns the commit the branch on GitHub points at afterwards. */
export async function pushBranch(_step: PushStep): Promise<string> {
  throw new Error("#713: the shared push step isn't built yet");
}
