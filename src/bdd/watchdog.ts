// The watchdog `npm run bdd` keeps over its cucumber-js run (#649). Before it, a run whose workers had all blocked
// produced no more output and stayed blocked until the cell's command timeout killed it, with nothing to say what it
// was waiting on.
//
// The run has an idle window, BDD_IDLE_SECONDS seconds, DEFAULT_IDLE_SECONDS when unset or empty. Each time cucumber-js
// writes to stdout or stderr, or a scenario finishes, the window starts again. Until the run's first scenario starts,
// the window is loadingWindow's instead, at least DEFAULT_IDLE_SECONDS, since loading the suite prints nothing and can
// take far longer than a short idle window. Once the window passes with neither, the runner
// (src/bdd/run.ts) says the run was stopped and why, names each worker that was running a scenario, with the scenario,
// the step it was in and its thread's JavaScript stack, then kills cucumber-js and every process under it, and exits
// non-zero. A run whose workers keep printing or finishing scenarios is never stopped, however long it takes.
//
// Where what it says comes from:
// - Which scenario and step each worker is in: src/bdd/watch-plugin.ts, a plugin the run loads into cucumber-js, writes
//   the Cucumber Messages that say so, as they happen, to a file of the run's own, and Progress reads them.
// - Each worker thread's stack: cucumber-js runs with Node's --report-on-signal, so on SIGUSR2 it writes a diagnostic
//   report. That report holds the JavaScript stack of every worker thread, even one blocked for good in Atomics.wait or
//   a lock, since Node interrupts each thread to take it. workerStacks reads them by thread id. A thread awaiting a
//   promise or timer that never settles is idle in its event loop and has no stack; for it the report's libuv handles,
//   such as its timers, are the dump.
// - Which thread is which worker: features/support/watch-threads.ts, which each worker loads, writes its cucumber worker
//   id beside its thread id to the same file. cucumber-js starts its workers in order, so worker n is thread n + 1 when
//   that line is missing.

import type { ChildProcess } from "node:child_process";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync } from "node:fs";
import { join } from "node:path";
import { running as alive } from "./scenario-processes.ts";

/** The idle window setting, in whole seconds. */
export const IDLE_SETTING = "BDD_IDLE_SECONDS";
/**
 * Ten minutes: far inside the 40 minutes a cell gives the command, and well past the longest the suite goes quiet when
 * nothing is wrong. Loading the suite prints nothing, and took nearly 2 minutes on a loaded machine, and a step that
 * runs a nested copy of the suite may wait several minutes on it, printing nothing, while the other worker is idle.
 */
export const DEFAULT_IDLE_SECONDS = 600;
/** The exit status of a run the watchdog stopped, as timeout(1) gives one it stopped. */
export const STOPPED_EXIT = 124;
/** What a stopped run's output says, before the seconds. Tests look for it to tell a stopped run. */
export const STOP_LINE = "stopped the run because no worker produced output and no scenario finished for";

/** The idle window `env` sets, or the refusal when it sets one that isn't a whole number of seconds above zero. */
export function idleWindow(env: NodeJS.ProcessEnv): { seconds: number } | { error: string } {
  const raw = env[IDLE_SETTING]?.trim();
  if (raw === undefined || raw === "") return { seconds: DEFAULT_IDLE_SECONDS };
  if (!/^\d+$/.test(raw) || Number(raw) < 1) {
    return { error: `${IDLE_SETTING} is ${JSON.stringify(env[IDLE_SETTING])}: the idle window must be a whole number of seconds above zero. Set it to one, such as 600, or leave it unset for ${DEFAULT_IDLE_SECONDS}.` };
  }
  return { seconds: Number(raw) };
}

/**
 * The window allowed before the run's first scenario starts, in seconds: the default idle window, or the idle window
 * when that is longer. Loading the suite prints nothing, and on a loaded machine takes far longer than a short idle
 * window, so a short one, such as a practice suite's few seconds, would stop a run that was only loading.
 */
export function loadingWindow(idleSeconds: number): number {
  return Math.max(idleSeconds, DEFAULT_IDLE_SECONDS);
}

/**
 * When the run last showed it was alive, and whether a whole window has passed since: the loading window until the
 * first scenario starts, and the idle window from then on.
 */
export class IdleClock {
  private last: number;
  private started = false;
  private readonly idleMs: number;
  private readonly loadingMs: number;
  private readonly now: () => number;
  constructor(idleMs: number, now: () => number = Date.now, loadingMs = idleMs) {
    this.idleMs = idleMs;
    this.loadingMs = Math.max(loadingMs, idleMs);
    this.now = now;
    this.last = now();
  }

  activity(): void {
    this.last = this.now();
  }

  /** A scenario started: the suite has loaded, so the idle window applies from now on. */
  scenarioStarted(): void {
    if (!this.started) this.activity();
    this.started = true;
  }

  /** Whether no scenario has started yet. */
  loading(): boolean {
    return !this.started;
  }

  /** The window that applies now, in milliseconds. */
  windowMs(): number {
    return this.started ? this.idleMs : this.loadingMs;
  }

  idle(): boolean {
    return this.now() - this.last >= this.windowMs();
  }
}

/** A worker running a scenario: its cucumber worker id, the scenario, and the step it's in, null while in a hook. */
export type Running = { workerId: string; scenario: string; uri: string; step: { index: number; of: number; text: string } | null };

type Pickle = { id: string; name: string; uri: string; steps: { id: string; text: string }[] };
type TestCase = { id: string; pickleId: string; testSteps: { id: string; pickleStepId?: string }[] };
/** The Cucumber Messages Progress reads; any other envelope is passed over. */
export type Envelope = {
  pickle?: Pickle;
  testCase?: TestCase;
  testCaseStarted?: { id: string; testCaseId: string; workerId?: string };
  testStepStarted?: { testCaseStartedId: string; testStepId: string };
  testCaseFinished?: { testCaseStartedId: string };
};

/** Which scenario, and which step of it, each worker is in, from the run's Cucumber Messages as they come. */
export class Progress {
  private readonly pickles = new Map<string, Pickle>();
  private readonly cases = new Map<string, TestCase>();
  /** The scenarios started and not yet finished, by testCaseStarted id. */
  private readonly started = new Map<string, { workerId: string; testCaseId: string; testStepId?: string }>();

  /** Reads one envelope, and gives whether it was a scenario finishing. */
  add(e: Envelope): boolean {
    if (e.pickle) this.pickles.set(e.pickle.id, e.pickle);
    if (e.testCase) this.cases.set(e.testCase.id, e.testCase);
    if (e.testCaseStarted) this.started.set(e.testCaseStarted.id, { workerId: e.testCaseStarted.workerId ?? "0", testCaseId: e.testCaseStarted.testCaseId });
    if (e.testStepStarted) {
      const s = this.started.get(e.testStepStarted.testCaseStartedId);
      if (s) s.testStepId = e.testStepStarted.testStepId;
    }
    if (e.testCaseFinished) {
      this.started.delete(e.testCaseFinished.testCaseStartedId);
      return true;
    }
    return false;
  }

  /** Each worker that is running a scenario now, in the order they started it. */
  running(): Running[] {
    return [...this.started.values()].map((s) => {
      const tc = this.cases.get(s.testCaseId);
      const pickle = tc ? this.pickles.get(tc.pickleId) : undefined;
      const pickleStepId = tc?.testSteps.find((t) => t.id === s.testStepId)?.pickleStepId;
      const index = pickle && pickleStepId ? pickle.steps.findIndex((p) => p.id === pickleStepId) : -1;
      return {
        workerId: s.workerId,
        scenario: pickle?.name ?? `(test case ${s.testCaseId})`,
        uri: pickle?.uri ?? "",
        step: index >= 0 ? { index: index + 1, of: pickle!.steps.length, text: pickle!.steps[index]!.text } : null,
      };
    });
  }
}

type Handle = { type?: string; is_active?: boolean; [k: string]: unknown };
type Report = { workers?: { header?: { threadId?: number }; javascriptStack?: { message?: string; stack?: string[] }; libuv?: Handle[] }[] };

/**
 * What a worker thread was doing when the report was taken: the JavaScript stack it was blocked in, or, for a thread
 * idle in its event loop (awaiting a promise or a timer, so it has no stack), the event loop's active handles, one line
 * each, which say what it may be waiting on.
 */
export type ThreadDump = { stack: string[] } | { idle: string[] };

/** libuv handles every event loop holds, which say nothing of what the thread is waiting on. */
const PLUMBING = new Set(["async", "check", "prepare", "idle"]);

/** One line for an active libuv handle that says what a thread may be waiting on, or null for plumbing. */
function handleLine(h: Handle): string | null {
  const type = h.type ?? "handle";
  if (PLUMBING.has(type) || h.is_active === false) return null;
  if (type === "loop") {
    return typeof h.loopIdleTimeSeconds === "number" ? `event loop, idle for ${h.loopIdleTimeSeconds.toFixed(1)} seconds in all` : null;
  }
  if (type === "timer") {
    const ms = h.firesInMsFromNow;
    return `timer${typeof ms === "number" ? `, fires in ${ms} ms` : ""}${h.repeat ? `, repeats every ${String(h.repeat)} ms` : ""}${h.is_referenced === false ? " (unreferenced)" : ""}`;
  }
  const detail = Object.entries(h)
    .filter(([k]) => !["type", "is_active", "is_referenced", "address"].includes(k))
    .map(([k, v]) => `${k} ${typeof v === "string" ? v : JSON.stringify(v)}`);
  return `${type}${detail.length ? `: ${detail.join(", ")}` : ""}${h.is_referenced === false ? " (unreferenced)" : ""}`;
}

/**
 * Each worker thread's state in a Node diagnostic report, by thread id. Node gives a thread idle in its event loop the
 * stack ["Unavailable."] under the message "No stack.", which is no stack at all, so such a thread gets its active
 * handles instead.
 */
export function workerStacks(report: unknown): Map<number, ThreadDump> {
  const out = new Map<number, ThreadDump>();
  for (const w of (report as Report)?.workers ?? []) {
    const id = w.header?.threadId;
    if (typeof id !== "number") continue;
    const js = w.javascriptStack;
    if (js?.message === "No stack.") {
      out.set(id, { idle: (w.libuv ?? []).map(handleLine).filter((l): l is string => l !== null) });
    } else {
      out.set(id, { stack: js?.stack ?? [] });
    }
  }
  return out;
}

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];

/**
 * What a stopped run says: why it was stopped, then, for each worker running a scenario, a section that starts
 * "blocked worker <id>" and names the scenario, the step it was in and its thread's stack, or, for a thread idle in
 * its event loop, its active handles. `threads` gives each
 * worker's thread id; a worker missing from it is taken to be thread id + 1.
 */
export function stopReport(o: { seconds: number; running: Running[]; stacks: Map<number, ThreadDump>; threads: Map<string, number>; why?: string; loading?: boolean }): string {
  const lines = [`npm run bdd: ${STOP_LINE} ${o.seconds} seconds.`];
  if (o.loading) {
    lines.push("npm run bdd: no scenario had started yet, so the run was blocked loading the suite.");
  } else if (o.running.length === 0) {
    lines.push("npm run bdd: no worker was running a scenario, so the run was blocked before, between or after its scenarios.");
  }
  for (const r of o.running) {
    lines.push("", `blocked worker ${r.workerId}: running "${r.scenario}"${r.uri ? ` (${r.uri})` : ""}`);
    lines.push(r.step ? `  in step ${r.step.index} of ${r.step.of} (its ${ORDINALS[r.step.index - 1] ?? `${r.step.index}th`} step): "${r.step.text}"` : "  in a hook, before or after its steps");
    const thread = o.threads.get(r.workerId) ?? Number(r.workerId) + 1;
    const dump = o.stacks.get(thread);
    if (dump && "idle" in dump) {
      lines.push(`  its thread (${thread}) had no JavaScript stack: it was idle in its event loop, awaiting a promise or a timer, so the step above is where it waits.`);
      if (dump.idle.length > 0) {
        lines.push("  its event loop's active handles:");
        for (const h of dump.idle) lines.push(`    ${h}`);
      } else {
        lines.push("  its event loop had no active handles: it awaits a promise that nothing is left to settle.");
      }
    } else if (dump && dump.stack.length > 0) {
      lines.push(`  its thread (${thread}) was waiting here:`);
      for (const f of dump.stack) lines.push(`    ${f}`);
    } else {
      lines.push(`  no stack could be taken from its thread (${thread})${o.why ? `: ${o.why}` : ""}`);
    }
  }
  return lines.join("\n") + "\n";
}

/** The lines appended to a file since the last call, each whole: a line not yet ended waits for its end. */
export class FileTail {
  private offset = 0;
  private rest = "";
  private readonly file: string;
  constructor(file: string) {
    this.file = file;
  }

  lines(): string[] {
    let fd: number;
    try {
      fd = openSync(this.file, "r");
    } catch {
      return [];
    }
    const chunks: Buffer[] = [];
    try {
      const buf = Buffer.alloc(1 << 16);
      for (let n = readSync(fd, buf, 0, buf.length, this.offset); n > 0; n = readSync(fd, buf, 0, buf.length, this.offset)) {
        chunks.push(Buffer.from(buf.subarray(0, n)));
        this.offset += n;
      }
    } finally {
      closeSync(fd);
    }
    const parts = (this.rest + Buffer.concat(chunks).toString("utf8")).split("\n");
    this.rest = parts.pop() ?? "";
    return parts.filter((l) => l.trim());
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Sends `child`, a node started with --report-on-signal --report-signal=SIGUSR2 --report-directory=`dir`, the signal,
 * and gives the diagnostic report it writes into `dir`, or why there is none within `waitMs`.
 */
export async function takeReport(child: ChildProcess, dir: string, waitMs = 10_000): Promise<{ report?: unknown; why?: string }> {
  rmSync(dir, { recursive: true, force: true });
  // Node writes its report into a directory that is there, and makes none.
  mkdirSync(dir, { recursive: true });
  if (!child.kill("SIGUSR2")) return { why: "cucumber-js couldn't be sent the signal that asks it for a diagnostic report" };
  const end = Date.now() + waitMs;
  while (Date.now() < end) {
    await sleep(100);
    for (const name of readdirSync(dir)) {
      try {
        return { report: JSON.parse(readFileSync(join(dir, name), "utf8")) };
      } catch {
        // still being written
      }
    }
  }
  return { why: `cucumber-js wrote no diagnostic report within ${waitMs / 1000} seconds` };
}

/** The running processes under `pid`, from /proc, each before its own children. */
export function descendants(pid: number): number[] {
  const children = new Map<number, number[]>();
  let names: string[];
  try {
    names = readdirSync("/proc").filter((n) => /^\d+$/.test(n));
  } catch {
    return [];
  }
  for (const n of names) {
    try {
      const stat = readFileSync(`/proc/${n}/stat`, "utf8");
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      children.set(ppid, [...(children.get(ppid) ?? []), Number(n)]);
    } catch {
      // gone
    }
  }
  const out: number[] = [];
  const queue = [pid];
  while (queue.length > 0) {
    for (const c of children.get(queue.shift()!) ?? []) {
      if (!alive(c)) continue;
      out.push(c);
      queue.push(c);
    }
  }
  return out;
}
