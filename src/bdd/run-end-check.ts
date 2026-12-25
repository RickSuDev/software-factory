// The check a BDD run's end is held to (#468, #829): no BFF the run started is still running.
//
// It once asked whether each port a BFF of the run listened on was free. But a BFF that has exited hands its port back
// to the machine, and while the rest of the suite runs beside the check, another scenario can open a server on it.
// That's no leak of the run's, so the check now looks at the run's BFFs themselves, not at who holds their ports.

/** What the check needs to know of one BFF the run started. */
export type RunBff = { pid: number; port: number; scenario: string | null };

/** How the run ended and what it printed, for the check's message (#1180). */
export type RunEnd = { status: number | null; signal: string | null; output: string };

/**
 * Undefined when no BFF in `bffs` is still running by `running`, and otherwise a message naming each one that is: its
 * process id, the port it listened on and the scenario that started it.
 */
export function runEndCheck(bffs: readonly RunBff[], running: (pid: number) => boolean, _run?: RunEnd): string | undefined {
  const left = bffs.filter((b) => running(b.pid));
  if (left.length === 0) return undefined;
  const named = left.map((b) => `process ${b.pid} on port ${b.port}, started by ${b.scenario === null ? "no recorded scenario" : `"${b.scenario}"`}`);
  return `${left.length} of the run's BFFs still run after the run ended: ${named.join("; ")}`;
}
