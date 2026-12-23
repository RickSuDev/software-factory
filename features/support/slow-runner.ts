// A slow runner (#976): a run that bdd:repeat starts is kept from running for `stopMs` out of every `everyMs`, for as
// long as the run lasts, as a CI runner whose CPUs other work keeps busy would hold it back. Only that run's process is
// slowed, so the rest of the suite beside it runs at its usual pace.
//
// A scenario sets it with PBI976_SLOW, "<stopMs>/<everyMs>", which bdd:repeat passes on to each run. The run slows its
// own process from the load of its first step file to its last hook, and then says, in a bdd:repeat note, how it was slowed: how many times it
// was kept from running and over how long, and how many times its own event loop was seen to stall for most of
// `stopMs`, so a run that only claims to be slowed is caught.

import { spawn } from "node:child_process";
import { Worker } from "node:worker_threads";

/** The environment that sets the slow runner on each run bdd:repeat starts: "<stopMs>/<everyMs>". */
export const SLOW_ENV = "PBI976_SLOW";

export type Slow = { stopMs: number; everyMs: number };

/** How a run was slowed, as it says in its note. */
export type Slowed = Slow & {
  /** How many times the process was kept from running. */
  pauses: number;
  /** How long the slowing lasted, from its start to its end. */
  ranMs: number;
  /** How many times the process's own event loop was seen to stand still for at least STALL_SEEN of `stopMs`. */
  stalls: number;
};

/** The share of `stopMs` a gap in the event loop must last to count as a stall the slowing made. */
export const STALL_SEEN = 0.8;

/** Reads PBI976_SLOW's value. */
export function parseSlow(value: string | undefined): Slow | undefined {
  const m = /^(\d+)\/(\d+)$/.exec(value ?? "");
  if (!m) return undefined;
  const stopMs = Number(m[1]);
  const everyMs = Number(m[2]);
  return stopMs > 0 && everyMs > stopMs ? { stopMs, everyMs } : undefined;
}

/** The slowing of a process, under way, until stop() ends it and says how it went. */
export type Slowing = { stop(): Promise<Slowed | undefined> };

/**
 * Keeps the process `pid` from running for `slow.stopMs` out of every `slow.everyMs`, from now until stop(), and watches
 * this process's event loop for the stalls that makes.
 */
export function slowDown(pid: number, slow: Slow): Slowing {
  // A process can't wake itself once stopped, so a helper process of its own stops and wakes it.
  const helper = spawn(process.execPath, ["-e", HELPER, String(pid), String(slow.stopMs), String(slow.everyMs)], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  let out = "";
  helper.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
  const ended = new Promise<void>((resolve) => helper.on("close", () => resolve()));
  helper.on("error", () => {});
  // Watches for the stalls from a thread of its own, which runs whatever the main thread is busy with, as a long
  // synchronous load would hide every pause in it from the main thread's timers. A gap in its 2 ms waits of at least
  // STALL_SEEN of stopMs is a stall: the whole process stood still.
  const shared = new Int32Array(new SharedArrayBuffer(8));
  const watch = new Worker(WATCH, { eval: true, workerData: { shared, stallMs: slow.stopMs * STALL_SEEN } });
  watch.unref();
  helper.unref();
  (helper.stdout as unknown as { unref?: () => void }).unref?.();
  return {
    async stop() {
      if (helper.exitCode === null && helper.signalCode === null) helper.kill("SIGTERM");
      await ended;
      Atomics.store(shared, 0, 1);
      Atomics.notify(shared, 0);
      await new Promise((resolve) => watch.once("exit", resolve));
      const m = /^(\d+) (\d+)$/m.exec(out);
      if (!m) return undefined;
      return { ...slow, pauses: Number(m[1]), ranMs: Number(m[2]), stalls: Atomics.load(shared, 1) };
    },
  };
}

/** The stall watch: shared[0] set to 1 ends it, and it counts its stalls in shared[1]. */
const WATCH = `
const { workerData } = require("node:worker_threads");
const { shared, stallMs } = workerData;
let last = performance.now();
while (Atomics.load(shared, 0) === 0) {
  Atomics.wait(shared, 0, 0, 2);
  const t = performance.now();
  if (t - last >= stallMs) Atomics.add(shared, 1, 1);
  last = t;
}
`;

/**
 * The helper: from its start until SIGTERM, stops the process at the start of each `everyMs` and wakes it `stopMs`
 * later, on a schedule kept against its own start, so no drift adds up. It always wakes the process as it ends, and
 * ends once the process is gone. Its last line says how many times it stopped the process, and over how long.
 */
const HELPER = `
const [pid, stopMs, everyMs] = process.argv.slice(1).map(Number);
const t0 = Date.now();
let pauses = 0, k = 0, timer, ended = false;
const wake = () => { try { process.kill(pid, "SIGCONT"); } catch {} };
const end = () => {
  if (ended) return;
  ended = true;
  clearTimeout(timer);
  wake();
  process.stdout.write(pauses + " " + (Date.now() - t0) + "\\n", () => process.exit(0));
};
process.on("exit", wake);
process.on("SIGTERM", end);
process.on("SIGINT", end);
const pause = () => {
  try { process.kill(pid, "SIGSTOP"); } catch { return end(); }
  pauses++;
  timer = setTimeout(() => { wake(); k++; timer = setTimeout(pause, Math.max(0, t0 + k * everyMs - Date.now())); }, stopMs);
};
pause();
`;

/** The note a run writes of how it was slowed. */
export function slowedNote(s: Slowed): string {
  return `this run was kept from running for ${s.stopMs} ms out of every ${s.everyMs} ms, ${s.pauses} times over ${s.ranMs} ms, and its event loop stalled ${s.stalls} times`;
}

const NOTE_LINE = /this run was kept from running for (\d+) ms out of every (\d+) ms, (\d+) times over (\d+) ms, and its event loop stalled (\d+) times/;

/** How a run was slowed, read from its note in a part of bdd:repeat's output, or undefined when it says nothing of it. */
export function readSlowed(text: string): Slowed | undefined {
  const m = NOTE_LINE.exec(text);
  if (!m) return undefined;
  const [stopMs, everyMs, pauses, ranMs, stalls] = m.slice(1).map(Number);
  return { stopMs, everyMs, pauses, ranMs, stalls };
}
