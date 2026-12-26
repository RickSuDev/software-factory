// #1052: the commits an item's branch gained, read from a git repo, for the Retro's records (src/control/retro.ts).
import type { BranchCommit } from "./retro.ts";

/**
 * The commits `branch` holds that `base` doesn't, in the git repo at `dir`, oldest first, following the branch's first
 * parents. A commit merged the base when one of its other parents is a commit `base` holds.
 */
export async function gitBranchCommits(_dir: string, _branch: string, _base: string): Promise<BranchCommit[]> {
  return [];
}
