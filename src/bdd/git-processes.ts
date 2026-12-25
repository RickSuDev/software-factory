// #1136's check of how many git processes a scenario starts, shared by its step file and #1232's (#1232).
//
// A test puts a stand-in `git` first on PATH (features/steps/pbi-1136.steps.ts's gitStandIn). The stand-in writes one
// line to a log for each git process it starts, then runs the real git. parseGitLog reads that log back,
// countedGitProcesses picks out the processes counted for one scenario, and checkGitProcessLimit fails when there are
// more than its limit.
//
// A log line is fields split by the unit separator, \x1f: the time the process started, in milliseconds since the
// epoch, then the name of the practice scenario that left the process running that started it, empty for any other,
// then each of the process's arguments.

/** One git process the stand-in started. */
export type GitStart = {
  /** When it started, in milliseconds since the epoch. */
  at: number;
  /** Its arguments, without the leading `git`. */
  args: string[];
  /** The practice scenario whose left-running process started it, a test's marker; null for any other. */
  leftRunningBy: string | null;
};

/** The span of one scenario's setup and cell engine. */
export type GitWindow = {
  /** The scenario's name. */
  scenario: string;
  /** When its first step began, in milliseconds since the epoch. */
  start: number;
  /** When its setup and the cell engine were done. */
  end: number;
};

const SEP = "\x1f";

/** The git processes a stand-in's log holds, in the order they were written. */
export function parseGitLog(text: string): GitStart[] {
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [at, left, ...args] = line.split(SEP);
      return { at: Number(at), args, leftRunningBy: left ? left : null };
    });
}

/** The git processes counted for the scenario of `window`, in the order they started. */
export function countedGitProcesses(starts: GitStart[], window: GitWindow): GitStart[] {
  // Stub (#1232): still every git process that started within the window, whoever started it.
  return starts.filter((s) => s.at >= window.start && s.at <= window.end);
}

/** Fails when `counted`, the git processes counted for the scenario `name`, are more than `limit`. */
export function checkGitProcessLimit(name: string, counted: GitStart[], limit: number): void {
  // Stub (#1232): the message still gives only the number.
  if (counted.length > limit) {
    throw new Error(`"${name}"'s setup and the cell engine together started ${counted.length} git processes, more than ${limit}`);
  }
}
