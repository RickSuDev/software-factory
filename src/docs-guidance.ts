// The docs guidance guard (#652): `CLAUDE.md` tells whoever writes code that the docs move with the behaviour, and the
// pull request template asks for it. src/docs-guidance.test.ts runs it over the repo, so neither is dropped silently.

/** What is missing from the guidance under `root`, one line for each file that lacks its part. Empty when both are there. */
export function docsGuidanceProblems(_root: string): string[] {
  throw new Error("the docs guidance guard isn't written yet");
}
