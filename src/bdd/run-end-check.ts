// The check a BDD run's end is held to (#468, #829): no BFF the run started is still running.
//
// It once asked whether each port a BFF of the run listened on was free. But a BFF that has exited hands its port back
// to the machine, and while the rest of the suite runs beside the check, another scenario can open a server on it.
// That's no leak of the run's, so the check now looks at the run's BFFs themselves, not at who holds their ports.

/** What the check needs to know of one BFF the run started. */
export type RunBff = { pid: number; port: number; scenario: string | null };

/** How the run ended and what it printed, for the check's message (#1180). */
export type RunEnd = { status: number | null; signal: string | null; output: string };

/** How many of the run's last lines of output a failed check's message holds. */
export const TAIL_LINES = 20;

/** How the run ended, as the check's message says it: its exit code, or the signal that ended it. */
export function howItEnded(run: RunEnd): string {
  if (run.status !== null) return `The run ended with exit code ${run.status}.`;
  return `The run ended on signal ${run.signal ?? "unknown"}, with no exit code.`;
}

/** The last `n` lines of `output` that aren't blank. */
export function lastLines(output: string, n: number = TAIL_LINES): string[] {
  return output.split("\n").filter((l) => l.trim() !== "").slice(-n);
}

/**
 * Undefined when no BFF in `bffs` is still running by `running`, and otherwise a message naming each one that is: its
 * process id, the port it listened on and the scenario that started it. Given `run`, the message also says how the run
 * ended and holds the last lines of its output, so it tells why the BFFs were left (#1180).
 */
export function runEndCheck(bffs: readonly RunBff[], running: (pid: number) => boolean, run?: RunEnd): string | undefined {
  const left = bffs.filter((b) => running(b.pid));
  if (left.length === 0) return undefined;
  const named = left.map((b) => `process ${b.pid} on port ${b.port}, started by ${b.scenario === null ? "no recorded scenario" : `"${b.scenario}"`}`);
  const message = `${left.length} of the run's BFFs still run after the run ended: ${named.join("; ")}`;
  if (run === undefined) return message;
  const last = lastLines(run.output);
  const printed = last.length === 0 ? "It printed nothing." : `Its last ${last.length} lines of output:\n${last.join("\n")}`;
  return `${message}\n${howItEnded(run)} ${printed}`;
}
