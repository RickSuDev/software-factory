// The processes a scenario starts and that must not outlive it (PBI 468), such as the BFF PBI 288's shared start step
// runs on a port of its own. Before this, a BFF stopped only when the After hook of the item whose scenario started it
// ran and finished, so a BFF outlived its scenario when the scenario carried another item's tag, when a step failed or
// timed out before that hook knew of it, when it ignored being asked to stop, or when the run itself was stopped. A BFF
// left running kept its port, and later runs in the same cell found that port taken.
//
// Two places end them:
// - The scenario. A step hands each process it starts to keepProcess, and features/support/scenario-processes.ts's
//   hooks run endScenarioProcesses after every scenario, and before every scenario for one handed over too late. It asks
//   each kept process to stop, kills it once the grace runs out, and waits until it has exited, so it has exited before
//   the next scenario in the cucumber worker begins, whether the scenario passed or failed.
// - The run. `npm run bdd` (src/bdd/run.ts) makes a directory and names it in RUN_PROCESSES. keepProcess lists each
//   process there by its process id, with its start time so a reused id isn't taken for it, and takes it off once it
//   exits. Once cucumber-js has ended, however it ended, a signal or a killed worker process included, the run kills
//   every process still listed, waits until each is gone, and removes the directory. A process the run didn't start is
//   never listed, so it's left running.
//
// The start time comes from /proc on Linux and from Windows' own record of the process on Windows (PBI 720). Before
// that, Windows gave none, so a blank listed time matched a blank read one and the sweep killed whatever held a listed
// id. Now a listed process whose start time can't be read, when it's listed or when the run ends, is left running, and
// the sweep names it.
//
// A start time that can't be read, or written to the list, is tried again, so a passing fault leaves nothing running
// (#1507). The cucumber worker that lists a process isn't the process that sweeps, so when every try fails the worker
// leaves a note of the error in the run's directory, and the sweep's line for the process gives it.
import { AssertionError } from "node:assert/strict";
import { type ChildProcess, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The setting that names the directory a run lists its scenarios' processes in. */
export const RUN_PROCESSES = "BDD_RUN_PROCESSES";

/** How long a kept process gets to exit once asked before it's killed. */
export const STOP_GRACE_MS = 2_000;
/** How long to wait for a killed process to exit before giving up on it. */
export const KILL_MS = 10_000;

/** How many times a start time is read or written before giving up on it (#1507). */
const TRIES = 3;
/** The same for a read on Windows, where each starts PowerShell and may take its whole time limit. */
const WINDOWS_READ_TRIES = 2;
/** How long to wait between two tries. */
const RETRY_MS = 50;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** An error, or a program's error output, as text that fits on one line. */
const oneLine = (e: unknown) => String(e).replace(/\s+/g, " ").trim();

/**
 * Waits `ms` between two tries, before it returns. Tests hand in one that returns at once, so none waits on the clock for
 * the tries (#1507).
 */
export type RetryWait = (ms: number) => void;

/** The real wait. It blocks the thread, as a process is listed before the step that started it goes on. */
const blockThread: RetryWait = (ms) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * What `attempt` gives, trying it up to `tries` times while it throws and `worthwhile` holds, or the last try's error. It
 * calls `wait` between tries.
 */
function retried<T>(attempt: () => T, tries: number, worthwhile: () => boolean, wait: RetryWait): { value: T } | { error: string } {
  for (let n = 1; ; n++) {
    try {
      return { value: attempt() };
    } catch (e) {
      if (n >= tries || !worthwhile()) return { error: oneLine(e) };
    }
    wait(RETRY_MS);
  }
}

/** The processes this cucumber worker's scenario has started and that haven't exited. */
const kept = new Set<ChildProcess>();

/**
 * How the run reads a process's details (PBI 720). On Linux they come from /proc. On Windows there's no /proc, and the
 * start time comes from Windows' own record of the process. Tests hand in a reader of their own to read them the way
 * either platform does. A read that goes wrong may throw, and its error says why (#1507).
 */
export interface ProcessReader {
  /** The platform whose way of reading process details this reader follows. */
  platform: "linux" | "win32";
  /** The text of /proc/<pid>/stat, or undefined where there's no /proc or no such process. */
  procStat(pid: number): string | undefined;
  /** The time Windows gives as `pid`'s start, as it reports it, or undefined where it can't be read. */
  windowsStartTime(pid: number): string | undefined;
  /** Whether `pid` is running. Unset, `running` works it out from procStat, so reading a start time isn't told apart. */
  running?(pid: number): boolean;
}

/** Writes `text` to `path` in the run's list, or throws. Tests hand in one of their own, to make a write fail (#1507). */
export type ListWriter = (path: string, text: string) => void;

function readProcStat(pid: number): string | undefined {
  try {
    return readFileSync(`/proc/${pid}/stat`, "utf8");
  } catch (e) {
    // ENOENT: there's no /proc or no such process. ESRCH: the process went while it was read.
    if (["ENOENT", "ESRCH"].includes((e as NodeJS.ErrnoException).code ?? "")) return undefined;
    throw e;
  }
}

/** The start time in Windows' answer to the query readWindowsStartTime makes: a FILETIME, or undefined where it gave none. */
export function parseWindowsStartTime(stdout: string): string | undefined {
  const time = stdout.trim();
  return /^\d+$/.test(time) ? time : undefined;
}

/**
 * Windows' start time for `pid`, as a FILETIME in UTC: the count of 100-nanosecond intervals since 1601. Throws
 * with what went wrong where there's no such process, or Windows won't say, as it won't for some processes another user
 * runs.
 */
function readWindowsStartTime(pid: number): string | undefined {
  if (!Number.isInteger(pid) || pid <= 0) return undefined;
  const query = `[System.Diagnostics.Process]::GetProcessById(${pid}).StartTime.ToFileTimeUtc()`;
  const r = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", query], {
    encoding: "utf8",
    timeout: 15_000,
    windowsHide: true,
  });
  if (r.error) throw r.error;
  const time = r.status === 0 ? parseWindowsStartTime(r.stdout) : undefined;
  if (time === undefined) throw new Error(`PowerShell exited with ${r.status ?? r.signal} and gave no start time: ${r.stderr || r.stdout}`);
  return time;
}

/** The reader for the machine this runs on. */
export const systemReader: ProcessReader = {
  platform: process.platform === "win32" ? "win32" : "linux",
  procStat: readProcStat,
  windowsStartTime: readWindowsStartTime,
};

/**
 * `pid`'s start time as `reader`'s platform gives it: on Linux, /proc's count of clock ticks since boot; on Windows, a
 * FILETIME. Throws where it can't be read.
 */
function readStartTime(pid: number, reader: ProcessReader): string {
  if (reader.platform === "win32") {
    const time = reader.windowsStartTime(pid);
    if (!time) throw new Error("Windows gave no start time");
    return time;
  }
  const stat = reader.procStat(pid);
  if (stat === undefined) throw new Error(`there was no /proc/${pid}/stat`);
  const time = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  if (!time) throw new Error(`/proc/${pid}/stat held no start time`);
  return time;
}

/** `pid`'s start time as readStartTime gives it, from one try. Undefined where it can't be read. */
export function startTime(pid: number, reader: ProcessReader = systemReader): string | undefined {
  try {
    return readStartTime(pid, reader);
  } catch {
    return undefined;
  }
}

/** `pid`'s start time, tried again while it can't be read and the process is running, or the last try's error (#1507). */
const startTimeRetried = (pid: number, reader: ProcessReader, wait: RetryWait) =>
  retried(() => readStartTime(pid, reader), reader.platform === "win32" ? WINDOWS_READ_TRIES : TRIES, () => running(pid, reader), wait);

/** Whether a process with `pid` is running: it exists and isn't a zombie waiting to be reaped. */
export function running(pid: number, reader: ProcessReader = systemReader): boolean {
  if (reader.running) return reader.running(pid);
  let stat: string | undefined;
  try {
    stat = reader.procStat(pid);
  } catch {
    // Its details can't be read, so a signal that does nothing tells whether it's there.
  }
  if (stat !== undefined) {
    const state = stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3);
    return state !== "Z" && state !== "X";
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

const exited = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

/** What kept a process's start time out of the run's list: reading it, or writing it there. */
type Lost = "read" | "write";
/** Why a process was listed without its start time. */
type Note = { lost: Lost; error: string };

/** How many bytes of an error a note holds, so its name stays under the 255 a file name may have. */
const NOTE_BYTES = 150;

/**
 * The name of the note that says `pid` was listed without its start time, and the error. The name holds it all and the
 * file is empty, since on a full disk a file can often still be made when nothing can be written in it.
 */
const noteName = (pid: number, lost: Lost, error: string) =>
  `${pid}.${lost}.${Buffer.from(error).subarray(0, NOTE_BYTES).toString("base64url")}`;

/** What the file `name` in a run's list says: a process listed, and the note's part of it where it's a note. */
function parseListed(name: string): { pid: number; note?: Note } | undefined {
  const m = /^(\d+)(?:\.(read|write)\.([\w-]*))?$/.exec(name);
  if (!m) return undefined;
  const pid = Number(m[1]);
  return m[2] ? { pid, note: { lost: m[2] as Lost, error: Buffer.from(m[3]!, "base64url").toString() } } : { pid };
}

/**
 * Lists `pid` in the run's directory `dir` with its start time, trying a failed read or write again, so the run ends it
 * should the scenario not. When every try fails, leaves a note of the error there for the run's end to give (#1507).
 * Gives what takes the process off the list, for once it has exited.
 */
export function listProcess(
  pid: number,
  dir: string,
  reader: ProcessReader = systemReader,
  write: ListWriter = writeFileSync,
  wait: RetryWait = blockThread,
): () => void {
  const entry = join(dir, String(pid));
  let note: string | undefined;
  const leaveNote = (lost: Lost, error: string) => {
    note = join(dir, noteName(pid, lost, error));
    const noted = retried(() => write(note!, ""), TRIES, () => existsSync(dir), wait);
    // With the directory gone, the run has ended. The scenario still ends the process.
    if ("error" in noted && existsSync(dir)) {
      console.error(`[scenario processes] couldn't list process ${pid}, so the run may leave it running: ${error}. Noting that failed too: ${noted.error}`);
    }
  };
  const started = startTimeRetried(pid, reader, wait);
  if ("error" in started) leaveNote("read", started.error);
  else {
    const written = retried(() => write(entry, started.value), TRIES, () => existsSync(dir), wait);
    if ("error" in written) leaveNote("write", written.error);
  }
  return () => {
    rmSync(entry, { force: true });
    if (note) rmSync(note, { force: true });
  };
}

/**
 * Keeps `child`, a process the running scenario started, so it's ended with the scenario, and lists it in the run's
 * directory when `env` names one, so the run ends it should the scenario not.
 */
export function keepProcess(
  child: ChildProcess,
  env: NodeJS.ProcessEnv = process.env,
  reader: ProcessReader = systemReader,
  write: ListWriter = writeFileSync,
  wait: RetryWait = blockThread,
): void {
  const pid = child.pid;
  if (pid === undefined || exited(child)) return;
  kept.add(child);
  const dir = env[RUN_PROCESSES];
  const unlist = dir ? listProcess(pid, dir, reader, write, wait) : undefined;
  child.once("exit", () => {
    kept.delete(child);
    unlist?.();
  });
}

/** How many kept processes haven't exited. */
export const keptCount = (): number => kept.size;

/** Settles once `child` has exited, or after `ms`, giving whether it has exited. */
function exitWithin(child: ChildProcess, ms: number): Promise<boolean> {
  if (exited(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.off("exit", done);
      resolve(exited(child));
    }, ms);
    function done() {
      clearTimeout(timer);
      resolve(true);
    }
    child.once("exit", done);
  });
}

/** Asks `child` to stop, kills it after `graceMs`, and gives whether it exited within `killMs` after that. */
async function end(child: ChildProcess, o: { graceMs: number; killMs: number }): Promise<boolean> {
  if (exited(child)) return true;
  child.kill("SIGTERM");
  if (await exitWithin(child, o.graceMs)) return true;
  child.kill("SIGKILL");
  return exitWithin(child, o.killMs);
}

/**
 * Ends every kept process, and forgets it. A cucumber worker runs one scenario at a time, so each is that scenario's.
 * Gives the process ids of any that hadn't exited when it gave up on them.
 */
export async function endScenarioProcesses(o = { graceMs: STOP_GRACE_MS, killMs: KILL_MS }): Promise<number[]> {
  const all = [...kept];
  kept.clear();
  const ended = await Promise.all(all.map((child) => end(child, o)));
  return all.filter((_, i) => !ended[i]).map((child) => child.pid!);
}

/** The start time the run's list in `dir` gives `pid`, or why it gives none, worded for the run's output (#1507). */
function listedStartTime(
  dir: string,
  pid: number,
  note: Note | undefined,
  reader: ProcessReader,
  wait: RetryWait,
): { value: string } | { error: string } {
  const missing = "its start time was missing when it was listed";
  // A note comes before the entry, since a failed write may have left part of the start time there.
  if (note) return { error: `${missing}, as it couldn't be ${note.lost === "read" ? "read" : "written to the run's list"}: ${note.error}` };
  const entry = retried(() => readFileSync(join(dir, String(pid)), "utf8"), TRIES, () => running(pid, reader), wait);
  if ("error" in entry) return { error: `its start time couldn't be read from the run's list as the run ended: ${entry.error}` };
  // As when the worker was killed while it wrote the entry.
  return entry.value === "" ? { error: `${missing}, and no error was noted` } : entry;
}

/** What the run-end sweep left running. */
export interface RunEnd {
  /** The processes it killed that were still running when it gave up on them. */
  left: number[];
  /** The listed processes still running that it didn't kill, because a start time couldn't be read to tell them. */
  unread: number[];
}

/**
 * Kills every process still listed in the run's directory `dir` that is still the process listed, waits up to `waitMs`
 * for each to be gone, and removes the directory. A listed process whose start time couldn't be read, when it was
 * listed or now, may not be the one listed, so it's left running and given in `unread`. Each listed process it doesn't
 * kill gets a line to `o.log` saying why, so a BFF left running shows in the run's output (#1180). For one in `unread`,
 * the line says at which point its start time was lost and gives the error (#1507).
 */
export async function endRunProcesses(
  dir: string,
  o: { waitMs?: number; reader?: ProcessReader; wait?: RetryWait; log?: (line: string) => void } = {},
): Promise<RunEnd> {
  const reader = o.reader ?? systemReader;
  const wait = o.wait ?? blockThread;
  const waitMs = o.waitMs ?? KILL_MS;
  const log = o.log ?? (() => undefined);
  /** Each listed process id, with its note if it has one. */
  const listed = new Map<number, Note | undefined>();
  try {
    for (const f of readdirSync(dir)) {
      const l = parseListed(f);
      if (l) listed.set(l.pid, l.note ?? listed.get(l.pid));
    }
  } catch {
    return { left: [], unread: [] };
  }
  const ours: number[] = [];
  const unread: number[] = [];
  for (const [pid, note] of listed) {
    if (!running(pid, reader)) {
      log(`skipping listed process ${pid}: it isn't running\n`);
      continue;
    }
    const started = listedStartTime(dir, pid, note, reader, wait);
    const now = startTimeRetried(pid, reader, wait);
    if ("error" in started || "error" in now) {
      // It may have exited while its start time was read, which takes a moment on Windows.
      if (running(pid, reader)) {
        unread.push(pid);
        const why = "error" in started ? started.error : "error" in now ? `its start time couldn't be read as the run ended: ${now.error}` : "";
        log(`left process ${pid} running, as ${why}\n`);
      } else log(`skipping listed process ${pid}: it isn't running\n`);
      continue;
    }
    if (now.value !== started.value) {
      log(`skipping listed process ${pid}: it started at ${JSON.stringify(now.value)}, not the listed ${JSON.stringify(started.value)}\n`);
      continue;
    }
    try {
      process.kill(pid, "SIGKILL");
      ours.push(pid);
    } catch (e) {
      log(`skipping listed process ${pid}: killing it failed: ${String(e)}\n`);
    }
  }
  const end = Date.now() + waitMs;
  let left = ours.filter((pid) => running(pid, reader));
  while (left.length > 0 && Date.now() < end) {
    await pause(50);
    left = left.filter((pid) => running(pid, reader));
  }
  rmSync(dir, { recursive: true, force: true });
  return { left, unread };
}

/**
 * The run-end sweep `npm run bdd` runs once cucumber-js has ended: endRunProcesses on `dir`, writing to `write` why it
 * skipped or left running each listed process it didn't kill. Fails naming the
 * processes it killed that were still running when it gave up on them, as a BFF left running fails the run (#1180).
 */
export async function sweepRunProcesses(
  dir: string,
  o: { waitMs?: number; reader?: ProcessReader; wait?: RetryWait; write?: (text: string) => void } = {},
): Promise<RunEnd> {
  const write = o.write ?? ((text: string) => void process.stderr.write(text));
  const end = await endRunProcesses(dir, { waitMs: o.waitMs, reader: o.reader, wait: o.wait, log: (line) => write(`npm run bdd: ${line}`) });
  if (end.left.length > 0) throw new Error(`processes ${end.left.join(", ")} were still running when it gave up on them`);
  return end;
}

/** How long waitUntilGone waits for a process to be gone before failing (#993). */
export const GONE_DEADLINE_MS = 5_000;
/** The longest waitUntilGone pauses between two asks whether the process is running (#1210). */
export const GONE_POLL_MS = 50;

/**
 * What waitUntilGone asks whether a process is running with, and pauses with, so a test can count its asks and its
 * pauses (#1210). Each is the real one when unset.
 */
export type GoneHooks = { running?: (pid: number) => boolean; sleep?: (ms: number) => Promise<void> };

/**
 * Waits until no process with `pid` is running, asking again and again, and settles as soon as it's gone. Fails with an
 * AssertionError naming `pid` as still running if it is still running once `deadlineMs` has passed (#993).
 */
export async function waitUntilGone(pid: number, deadlineMs = GONE_DEADLINE_MS, hooks: GoneHooks = {}): Promise<void> {
  const ask = hooks.running ?? running;
  const sleep = hooks.sleep ?? pause;
  const deadline = Date.now() + deadlineMs;
  while (ask(pid)) {
    if (Date.now() >= deadline) throw new AssertionError({ message: `the process ${pid} is still running ${deadlineMs} ms after the check began` });
    await sleep(Math.min(GONE_POLL_MS, Math.max(1, deadline - Date.now())));
  }
}
