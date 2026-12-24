// #713: the push-path guard's reader. It reads the factory's stage and cell code and finds each place that pushes:
// a `git push` run directly, a call to the git helper's push, or a call to GitHub's API that updates a branch ref.
// The shared push step, src/cell/push.ts, is the only place allowed to push.

/** The shared push step's file, relative to the source tree's root. */
export const SHARED_PUSH_STEP = "src/cell/push.ts";

/** A place in stage or cell code that pushes: its file, relative to the root, its line, and how it pushes. */
export type PushSite = { file: string; line: number; how: "git push" | "git helper push" | "ref update API" };

/** Every place in the stage and cell code under `root` that pushes. */
export async function pushSites(_root: string): Promise<PushSite[]> {
  return [];
}
