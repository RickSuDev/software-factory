// The deadlock behind a parallel `npm run bdd` that now and then stopped producing output and stayed blocked (#649).
//
// DEADLOCK names what the fix found and changed, for the item's scenarios to check:
// - resource: what the shared resource is, in a sentence;
// - resourceNames: the names in the source (functions, files, settings) through which code reaches that resource; the
//   regression test names at least one, and so does a file the fix changed;
// - regressionTest: the repo-relative path of the regression test, a `*.test.ts` file under src/ that `npm test` runs,
//   which drives the resource the way parallel workers did when they deadlocked;
// - fixFiles: the repo-relative paths of the source files the fix changed, each of which is on main. Put back as they
//   were on main, the regression test hangs or fails.
//
// contend(scenario) is what a practice scenario does to contend, across workers, for that resource.
//
// Not found yet: the names are empty and contend does nothing.

export type Deadlock = { resource: string; resourceNames: string[]; regressionTest: string; fixFiles: string[] };

export const DEADLOCK: Deadlock = { resource: "", resourceNames: [], regressionTest: "", fixFiles: [] };

/** Contends for the deadlock's shared resource, as the practice scenario `scenario`. */
export async function contend(_scenario: string): Promise<void> {}
