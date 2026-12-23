// A nested cucumber run: cucumber-js started by one of the suite's own steps, over other scenarios, as PBI 396's steps
// start PBI 157's, PBI 158's and PBI 376's (#695). The process the step starts is the run's coordinator; with
// --parallel, its workers are threads of that process that the coordinator hands scenarios to.
//
// Once every worker of a nested run has exited, its coordinator has NESTED_RUN_LIMITS.coordinatorMs to end. A
// coordinator still running when that time passes is killed, with every process under it, and runNested fails with
// a NestedRunUnfinished that names the run by the feature files and tags it was started with. A run whose workers are
// still running isn't killed for it, and a coordinator that ends within the time limit isn't killed.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PROBE_FD } from "./nested-run-probe.ts";
import { running } from "./scenario-processes.ts";
import { descendants } from "./watchdog.ts";
import { REGISTRY_ENV, stopRegistered } from "../store/test-db-registry.ts";

const PROBE = fileURLToPath(new URL("./nested-run-probe.ts", import.meta.url));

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
  /** How the killed coordinator ended, and all it printed. */
  readonly result: NestedResult;
  constructor(message: string, result: NestedResult) {
    super(message);
    this.result = result;
  }
}

/** The nested run as its failure names it: its feature files, and the tags it was started with. */
export function describeRun(run: NestedRun): string {
  const at = run.args.lastIndexOf("--tags");
  const tags = at >= 0 && at + 1 < run.args.length ? ` with --tags "${run.args[at + 1]}"` : "";
  return `the nested cucumber run of ${run.files.join(" ")}${tags}`;
}

const seconds = (ms: number) => `${Number((ms / 1_000).toFixed(3))} seconds`;

/**
 * Runs cucumber-js's bin with `run.args`, and gives back how it ended and all it printed. Once every worker the
 * coordinator started has exited, it has NESTED_RUN_LIMITS.coordinatorMs to end; if it hasn't, it's killed with every
 * process under it, and this rejects with a NestedRunUnfinished naming the run. The test servers its scenarios left
 * running are stopped once it has ended.
 */
export async function runNested(bin: string, run: NestedRun): Promise<NestedResult> {
  const limitMs = NESTED_RUN_LIMITS.coordinatorMs;
  // The run's test servers go in a registry of its own, inside the outer run's when there is one, so the outer run's
  // guard still stops them should it be killed first. A server can outlive a coordinator that was killed, since a
  // daemon is no longer under it, so whatever is left there is stopped once the coordinator has ended.
  const outer = run.env[REGISTRY_ENV];
  const registry = mkdtempSync(join(outer && existsSync(outer) ? outer : tmpdir(), "nested-run-"));
  try {
    return await coordinate(bin, run, limitMs, registry);
  } finally {
    await stopRegistered(registry);
    rmSync(registry, { recursive: true, force: true });
  }
}

async function coordinate(bin: string, run: NestedRun, limitMs: number, registry: string): Promise<NestedResult> {
  const child = spawn(process.execPath, ["--import", PROBE, bin, ...run.args], {
    cwd: run.cwd,
    env: { ...run.env, [REGISTRY_ENV]: registry },
    stdio: ["ignore", "pipe", "pipe", ...Array.from({ length: PROBE_FD - 2 }, () => "pipe" as const)],
  });
  let out = "";
  for (const s of [child.stdout, child.stderr]) s?.on("data", (b: Buffer) => void (out += b.toString()));
  const workers = new Set<number>();
  let started = 0;
  let timer: NodeJS.Timeout | undefined;
  let killed = false;
  const kill = () => {
    killed = true;
    // Every process under the coordinator first, while they can still be found by their parent.
    for (const pid of [...descendants(child.pid!), child.pid!]) {
      try {
        if (running(pid)) process.kill(pid, "SIGKILL");
      } catch {
        // gone
      }
    }
  };
  let buffered = "";
  child.stdio[PROBE_FD]!.on("data", (b: Buffer) => {
    buffered += b.toString();
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    for (const line of lines) {
      let m: { workerStarted?: number; workerExited?: number };
      try {
        m = JSON.parse(line);
      } catch {
        continue;
      }
      if (m.workerStarted !== undefined) {
        started++;
        workers.add(m.workerStarted);
        clearTimeout(timer);
        timer = undefined;
      }
      if (m.workerExited !== undefined) workers.delete(m.workerExited);
      if (started > 0 && workers.size === 0 && timer === undefined && !killed) timer = setTimeout(kill, limitMs);
    }
  });
  const result = await new Promise<NestedResult>((resolve) => child.on("close", (code, signal) => resolve({ code, signal, out })));
  clearTimeout(timer);
  if (killed) {
    throw new NestedRunUnfinished(
      `${describeRun(run)} didn't finish: its workers had all exited and its coordinator was still running after ${seconds(limitMs)}, so it was killed. What it printed:\n${out.slice(-4_000)}`,
      result,
    );
  }
  return result;
}
