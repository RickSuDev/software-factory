// A nested cucumber run: cucumber-js started by one of the suite's own steps, over other scenarios, as PBI 396's steps
// start PBI 157's, PBI 158's and PBI 376's (#695). The process the step starts is the run's coordinator; with
// --parallel, its workers are threads of that process that the coordinator hands scenarios to.
//
// Once every worker of a nested run has exited, its coordinator has NESTED_RUN_LIMITS.coordinatorMs to end. A
// coordinator still running when that time passes is killed, with every process under it, and runNested fails with
// a NestedRunUnfinished that names the run by the feature files and tags it was started with. A run whose workers are
// still running isn't killed for it, and a coordinator that ends within the time limit isn't killed.
import { spawn } from "node:child_process";

/** How long a nested run's coordinator has to end once its workers have all exited, unless a test sets less. */
export const DEFAULT_COORDINATOR_MS = 60_000;

/** The coordinator time limit runNested applies. A test may set it, and puts it back once its scenario ends. */
export const NESTED_RUN_LIMITS = { coordinatorMs: DEFAULT_COORDINATOR_MS };

export type NestedRun = {
  /** The feature files the run was started with. */
  files: string[];
  /** cucumber-js's whole argument list, files included. */
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
};

export type NestedResult = { code: number | null; signal: NodeJS.Signals | null; out: string };

/** The failure of a nested run whose coordinator was still running past its time limit after its workers had all exited. */
export class NestedRunUnfinished extends Error {
  override name = "NestedRunUnfinished";
}

/** Runs cucumber-js's bin with `run.args`, and gives back how it ended and all it printed. */
export async function runNested(bin: string, run: NestedRun): Promise<NestedResult> {
  const child = spawn(process.execPath, [bin, ...run.args], { cwd: run.cwd, env: run.env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (b: Buffer) => void (out += b.toString()));
  return new Promise((resolve) => child.on("close", (code, signal) => resolve({ code, signal, out })));
}
