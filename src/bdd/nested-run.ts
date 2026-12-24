// The shared helper that starts a nested run (#681): a cucumber-js run a step starts inside a scenario, to check how
// other scenarios behave. It runs the given feature files or scenarios from `cwd` with every file under
// features/support, as every run loads, and from features/steps only the step files that define the steps of the
// scenarios it runs, and gives back the run's exit code, its output and its Cucumber Messages report.
//
// Every place in the suite's step files that starts cucumber-js, through its bin, `npx cucumber-js`, `npm run bdd` or
// `npm run bdd:repeat`, goes through nestedRun, apart from the places WITHOUT_HELPER lists by name, each with its
// reason, such as a step that checks `npm run bdd` itself.
//
// Not built yet: nestedRun starts nothing, and WITHOUT_HELPER lists no place.

/** What to run, and where. */
export type NestedRunOptions = {
  /** The directory the run starts in, the repo or a scratch copy of it. */
  cwd: string;
  /** The feature files, or `file:line` scenarios, to run, relative to `cwd`. */
  paths: string[];
  /** Further cucumber-js arguments, such as `--tags` or `--name`. */
  args?: string[];
  /** The run's environment; the helper's caller's process environment when unset. */
  env?: NodeJS.ProcessEnv;
  /** How long the run may take before it's killed, with everything it started. */
  timeoutMs?: number;
};

/** A finished nested run. */
export type NestedRun = {
  /** cucumber-js's exit code, null when it was killed. */
  status: number | null;
  /** Whether the run was killed at its time limit. */
  stopped: boolean;
  /** Its stdout and stderr together. */
  out: string;
  /** Its Cucumber Messages report, as ndjson. */
  report: string;
};

/** A place in a step file that starts a nested run without the helper, and why. */
export type WithoutHelper = { file: string; reason: string };

/** The places that start a nested run without the helper, each a step file under features/steps, with its reason. */
export const WITHOUT_HELPER: WithoutHelper[] = [];

/** Starts a nested run of `options.paths` that loads features/support and only the step files that define its steps. */
export async function nestedRun(options: NestedRunOptions): Promise<NestedRun> {
  void options;
  throw new Error("there is no shared helper that starts a nested run yet (#681)");
}
