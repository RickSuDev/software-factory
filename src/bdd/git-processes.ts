// #1136's check of how many git processes a scenario starts, shared by its step file and #1232's (#1232).
//
// A test puts a stand-in `git` first on PATH (features/steps/pbi-1136.steps.ts's gitStandIn). The stand-in writes one
// line to a log for each git process it starts, then runs the real git. parseGitLog reads that log back,
// countedGitProcesses picks out the processes counted for one scenario, and checkGitProcessLimit fails when there are
// more than its limit.
//
// A log line is fields split by the unit separator, \x1f: the time the process started, in milliseconds since the
// epoch, then the name of the practice scenario that left the process running that started it, empty for any other,
// then the scenario the process came from ($PBI1136_SCENARIO), then "1" when another git process started it
// ($PBI1136_IN_GIT, which the stand-in sets for the real git it runs), empty otherwise, then the directory it ran in,
// its physical path, then each of the process's arguments.
//
// Each practice scenario sets $PBI1136_SCENARIO to its own name as it begins, so every process its setup and the cell
// engine start inherits it, and the git processes they start log it. A process a scenario leaves running keeps that
// scenario's name, so the git processes it starts while a later scenario runs log the earlier one's, and aren't
// counted for the later one (#1232). That makes a scenario's count the same however many git processes others start
// in its time window. A git process whose environment was cleaned, such as one that a command the engine runs through
// src/cell/engine.ts's commandEnv starts, logs no scenario, and is counted for whichever scenario's window it falls in.
//
// A git process that another git process started, such as the background maintenance a newer git starts after a
// commit or a fetch, isn't counted either: neither the scenario's setup nor the cell engine started it, and whether
// and when git starts one depends on the git version and the timing, so counting it would make the count differ from
// run to run and from machine to machine (#1232).
//
// A scenario's name can also land on a process that isn't its own: the name is read from the environment when a
// process starts, so work an earlier scenario left going in the same cucumber worker, which starts git after the next
// scenario's Before hook has set its name, carries the later scenario's. That work runs in the earlier scenario's own
// directories, so a window can name the other scenarios' directories, each one's recorded root, and a process that ran
// in one of them isn't counted, whatever name it carries. A process that ran anywhere else, such as the git the engine
// runs in a temporary worktree, or one whose directory the log doesn't give, is still counted (#1232). A window can
// instead name the scenario's own directories, for a scenario whose own git all runs in a directory it made, and then a
// process that ran anywhere else isn't counted.

/** One git process the stand-in started. */
export type GitStart = {
  /** When it started, in milliseconds since the epoch. */
  at: number;
  /** Its arguments, without the leading `git`. */
  args: string[];
  /** The practice scenario whose left-running process started it, a test's marker; null for any other. */
  leftRunningBy: string | null;
  /** The scenario the process came from, as its inherited $PBI1136_SCENARIO says; null when that wasn't passed on. */
  scenario: string | null;
  /** Whether another git process started it, rather than the scenario's setup, the cell engine or a test's process. */
  byGit: boolean;
  /** The directory it ran in, its physical path; null when the log doesn't say. */
  cwd: string | null;
};

/** The span of one scenario's setup and cell engine. */
export type GitWindow = {
  /** The scenario's name. */
  scenario: string;
  /** When its first step began, in milliseconds since the epoch. */
  start: number;
  /** When its setup and the cell engine were done. */
  end: number;
  /** The directories the scenario's own git processes run in, physical paths; when given, a process counts only if it ran
   * in one of them or below one. */
  dirs?: string[];
  /** The directories other scenarios' git processes run in, such as each one's recorded root, physical paths; a
   * process that ran in one of them or below one isn't counted. One whose directory isn't known is still counted. */
  othersDirs?: string[];
};

/** Whether `cwd` is one of `dirs` or below one. */
function under(cwd: string, dirs: string[]): boolean {
  return dirs.some((d) => cwd === d || cwd.startsWith(d.endsWith("/") ? d : `${d}/`));
}

const SEP = "\x1f";

/** The git processes a stand-in's log holds, in the order they were written. */
export function parseGitLog(text: string): GitStart[] {
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [at, left, scenario, byGit, cwd, ...args] = line.split(SEP);
      return { at: Number(at), args, leftRunningBy: left ? left : null, scenario: scenario ? scenario : null, byGit: byGit === "1", cwd: cwd ? cwd : null };
    });
}

/**
 * The git processes counted for the scenario of `window`, in the order they started: those that started within the
 * window and that came from that scenario, or from no scenario that's known, and, when the window names the scenario's
 * directories, that ran in one of them, and, when it names other scenarios' directories, that didn't run in one of them. One that another scenario's process started isn't counted, and nor is one that
 * another git process started.
 */
export function countedGitProcesses(starts: GitStart[], window: GitWindow): GitStart[] {
  return starts
    .filter((s) => !s.byGit && s.at >= window.start && s.at <= window.end && (s.scenario === null || s.scenario === window.scenario))
    .filter((s) => !window.dirs || (s.cwd !== null && under(s.cwd, window.dirs)))
    .filter((s) => !window.othersDirs || s.cwd === null || !under(s.cwd, window.othersDirs))
    .sort((a, b) => a.at - b.at);
}

/** A git process as a shell would run it: `git`, then its arguments, one with whitespace in it in double quotes. */
export function showGitProcess(s: GitStart): string {
  return ["git", ...s.args.map((a) => (/\s/.test(a) || a === "" ? `"${a}"` : a))].join(" ");
}

/**
 * Fails when `counted`, the git processes counted for the scenario `name`, are more than `limit`. The message gives
 * the count and the limit, then lists each counted process with its arguments, one to a line, in the order they started.
 */
export function checkGitProcessLimit(name: string, counted: GitStart[], limit: number): void {
  if (counted.length <= limit) return;
  const lines = counted.map((s) => `  ${showGitProcess(s)}`).join("\n");
  throw new Error(`"${name}" counted ${counted.length} git processes, more than its limit of ${limit}:\n${lines}`);
}
