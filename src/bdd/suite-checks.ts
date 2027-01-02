// #1753: which of the scenarios SUITE_CHECKS lists (src/bdd/suite-checks-list.ts) a run of the suite leaves out.
// A stub so far: it leaves none out and says nothing, and no run asks it.
import type { GherkinDocument, Pickle } from "@cucumber/messages";

/** A scenario of the run, as cucumber-js gives it to a plugin's "pickles:filter". */
export type SuiteScenario = { pickle: Pickle; gherkinDocument: GherkinDocument };

/** The scenarios the run keeps, in their order, and, for a CI run, the line that says how many the list left out and why. */
export type Kept<T> = { kept: T[]; says?: string };

/** What of `scenarios`, those the run's own filters selected, the run started in `cwd` with the environment `env` keeps. */
export function withoutSuiteChecks<T extends SuiteScenario>(scenarios: readonly T[], _run: { cwd: string; env: NodeJS.ProcessEnv }): Kept<T> {
  return { kept: [...scenarios] };
}
