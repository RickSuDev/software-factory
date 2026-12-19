// A nested suite or factory run in a child process of its own, with an explicit heap cap below 4 GiB (#661). Not
// written yet: both functions throw.
//
// The contract features/steps/pbi-661.steps.ts holds them to: a nested run that ends on a signal rejects, saying its
// nested run was killed, and one that runs out of heap rejects, saying its nested run ran out of heap. One that merely
// exits non-zero resolves with its code. One still running when its scenario finishes is stopped, and fails the
// scenario, saying it was still running when the scenario finished and naming its process id.

export type NestedRunSpec = {
  /** The program to run, such as process.execPath or npm, and its arguments. */
  command: string;
  args?: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** A heap cap of the step's own, in MiB, in place of the harness's. */
  heapCapMiB?: number;
};

export type NestedRunResult = { code: number | null; signal: NodeJS.Signals | null; out: string };

export type NestedRun = { pid: number; ended: Promise<NestedRunResult> };

/** Starts a nested run in a child process for the scenario running now. */
export function startNestedRun(_spec: NestedRunSpec): NestedRun {
  throw new Error("startNestedRun isn't written yet (#661)");
}

/** Runs a nested run in a child process for the scenario running now, and gives back how it ended. */
export async function runNested(spec: NestedRunSpec): Promise<NestedRunResult> {
  return startNestedRun(spec).ended;
}
