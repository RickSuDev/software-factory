// The BDD suite's memory budget (#661). Not written yet: the constants below are left unset, and nothing records the
// run's memory. features/steps/pbi-661.steps.ts states what `npm run bdd` is to record, and where.

/** The suite's memory budget: a run whose peak resident memory reaches it fails. Not set yet. */
export const MEMORY_BUDGET_BYTES: number | undefined = undefined;

/** The environment variable that sets the budget, in MiB, in place of MEMORY_BUDGET_BYTES, as a practice run does. */
export const MEMORY_BUDGET_ENV = "BDD_MEMORY_BUDGET_MIB";

/** How far a nested-run scenario may grow the test process's resident memory, in MiB. Not set yet. */
export const NESTED_GROWTH_THRESHOLD_MIB: number | undefined = undefined;

/** The names of the suite's scenarios that start a nested suite or factory run. Not listed yet. */
export const NESTED_RUN_SCENARIOS: readonly string[] = [];

/** Where `npm run bdd` writes the run's memory record, from the directory it runs in. */
export const MEMORY_RECORD = "reports/bdd-memory.json";

/** A nested run a scenario started, as the memory record holds it. */
export type NestedRunRecord = {
  pid: number;
  /** The heap cap the child process started with, from its --max-old-space-size, or null when it started with none. */
  heapCapBytes: number | null;
  startedAt: number;
  /** When the child process exited, or null when it never did on its own. */
  exitedAt: number | null;
};

/** A scenario of the run, as the memory record holds it. */
export type ScenarioMemory = {
  name: string;
  startedAt: number;
  finishedAt: number;
  /** The test process's resident memory just before the scenario and just after it. */
  rssBeforeBytes: number;
  rssAfterBytes: number;
  nestedRuns: NestedRunRecord[];
};

/** What `npm run bdd` records about the run's memory, in MEMORY_RECORD. */
export type MemoryRecord = {
  budgetBytes: number;
  /** The processes the peak counts: "test process" and "child processes" together. */
  counted: string[];
  testPid: number;
  /** The test process's own resident memory as the run started, and its highest during the run. */
  testProcessStartBytes: number;
  testProcessPeakBytes: number;
  /** The highest resident memory of the test process and its child processes together. */
  peakBytes: number;
  /** The scenarios running at that peak. */
  peakScenarios: string[];
  /** The processes of the run killed for running out of memory. */
  oomKills: { pid: number; scenario: string | null }[];
  scenarios: ScenarioMemory[];
};
