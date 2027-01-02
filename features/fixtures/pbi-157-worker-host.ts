// The worker host for #157's scenarios (#661): a child process that runs a scenario's workers, so a standby takeover
// runs in a process other than the test process, and its memory is the host's, not the test process's.
// features/steps/pbi-157.steps.ts starts it through src/bdd/nested-runs.ts's startNestedRun, with an IPC channel, and
// drives it over that channel.
//
// Each worker runs src/worker/main.ts's startWorker on a pool of its own, through the test process's proxy, and on a
// fake clock of its own that moves only when the test process asks. What a worker reaches outside the database stays
// in the test process: its view of the board, its launcher, its readiness judge, the repo host and the egress set-up.
// The host hands each a stand-in with the same methods, and each call is a request to the test process, answered there.
// The host tells the test process each worker's log lines, its runs of each job, and how it stopped.
//
// Messages from the test process:
//   { t: "start", id, worker, app, url, tickMs, pollMs, clockAt, plain, methods, sourceId }
//   { t: "advance", id, worker, ms }, { t: "stop", id, worker }, { t: "exit" }, { t: "answer", id, ok, value | error }
//   { t: "fault", fault: { name: "first-keeps-working", firstWorker, through } }: #376's fault, set in this process
//   { t: "fault", fault: { name: "late-notice", firstWorker, lateMs } }: #435's late lock-loss notice, set in this process
//   { t: "fault", fault: { name: "first-notices-late", firstWorker } }: #392's fault, set in this process
//   { t: "hear", id }: the first worker may hear of its lost lock now, under #392's fault
//   { t: "lost", id, at }: the lock loss happened at `at` on the real clock, which the late notice counts from
//   { t: "late-record", id }: what the late notice saw, for the test process's check that it took hold, or null
// The host holds every fault it's sent at once, #571's runs in CI's conditions setting both, and undoes them last first.
// The replies to "start" and "advance" carry the worker's clock news: its time, when its next timer falls due, and the
// timers that fired, so the test process moves the scenario's clocks on in chunks that end where a timer falls due.
// Messages to it:
//   { t: "reply", id, ok, value | error }, { t: "call", id, worker, target, method, args }
//   { t: "runs", worker, runs }, { t: "log", worker, level, line }, { t: "done", worker, error }
// First, before anything from src/: #396's real-timer spy wraps this process's timers, so the timers #157's workers set
// here are recorded to PBI396_REAL_TIMERS, as they were when the workers ran in the test process.
import "../support/real-timers.ts";
import { format } from "node:util";
import type pg from "pg";
import { fakeClock, type FakeClock } from "../../src/clock.ts";
import { createPool } from "../../src/store/db.ts";
import { startWorker, type Worker } from "../../src/worker/main.ts";
import { keepFirstWorking } from "./pbi-376-first-keeps-working.ts";
import { holdNotice, type HeldNotice } from "./pbi-392-first-notices-late.ts";
import { delayNotice, type LateNotice } from "./pbi-435-late-notice.ts";

type Msg = Record<string, unknown> & { t: string };
type Firing = { due: number; at: number };
type Hosted = { clock: FakeClock; pool: pg.Pool; app: string; worker?: Worker; sent: string; fired: Firing[] };

const hosted = new Map<string, Hosted>();
const asked = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
let nextAsk = 0;
/** The undo of each fault set, in the order they were set. */
const undos: (() => Promise<void> | void)[] = [];
let late: LateNotice | undefined;
let heldNotice: HeldNotice | undefined;
/** When the lock loss happened, on the real clock, as the test process said. */
let lostAt: number | undefined;

const send = (m: Msg) => process.send?.(m);

function ask(worker: string, target: string, method: string, args: unknown[]): Promise<unknown> {
  const id = nextAsk++;
  return new Promise((resolve, reject) => {
    asked.set(id, { resolve, reject });
    send({ t: "call", id, worker, target, method, args });
  });
}

/** A stand-in that has `methods`, each a request to the test process for `target`'s method of that name. */
function standIn(worker: string, target: string, methods: string[]): Record<string, (...args: unknown[]) => Promise<unknown>> {
  return Object.fromEntries(methods.map((m) => [m, (...args: unknown[]) => ask(worker, target, m, args)]));
}

const errorOf = (e: unknown) => ({
  message: e instanceof Error ? e.message : String(e),
  stack: e instanceof Error ? e.stack : undefined,
  heardBy: (e as { heardBy?: unknown } | undefined)?.heardBy,
});

/** Tells the test process a worker's runs, when they've changed since it last heard. */
function tellRuns(name: string): void {
  const h = hosted.get(name);
  if (!h?.worker) return;
  const runs = [...h.worker.runs];
  const text = JSON.stringify(runs);
  if (text === h.sent) return;
  h.sent = text;
  send({ t: "runs", worker: name, runs });
}

setInterval(() => {
  for (const name of hosted.keys()) tellRuns(name);
}, 20);

/** What the test process's stand-in for a worker's clock needs to know of it: when its next timer falls due, and which fired. */
function clockNews(h: Hosted): { now: number; nextDue: number | null; fired: Firing[] } {
  const fired = h.fired.splice(0);
  return { now: h.clock.now().getTime(), nextDue: h.clock.nextDue() ?? null, fired };
}

async function start(m: Msg): Promise<ReturnType<typeof clockNews>> {
  const name = m.worker as string;
  const methods = m.methods as Record<string, string[]>;
  const clock = fakeClock(new Date(m.clockAt as number));
  const h: Hosted = { clock, pool: createPool(m.url as string), app: m.app as string, sent: "", fired: [] };
  hosted.set(name, h);
  clock.onFire((t) => void h.fired.push(t));
  const line = (level: "log" | "warn" | "error") => (...args: unknown[]) => send({ t: "log", worker: name, level, line: format(...args) });
  const deps = {
    ...(m.plain as Record<string, unknown>),
    pool: h.pool,
    sources: [{ id: m.sourceId as string, adapter: standIn(name, "board", methods.board) }],
    repoHost: standIn(name, "repoHost", methods.repoHost),
    launcher: standIn(name, "launcher", methods.launcher),
    egress: (cfg: unknown) => ask(name, "egress", "call", [cfg]),
    judge: (item: unknown, dor: unknown) => ask(name, "judge", "call", [item, dor]),
    tickMs: m.tickMs as number,
    pollMs: m.pollMs as number,
    log: { log: line("log"), warn: line("warn"), error: line("error") },
    clock,
  };
  h.worker = await startWorker(deps as unknown as Parameters<typeof startWorker>[0]);
  h.worker.done.then(
    () => send({ t: "done", worker: name }),
    (e: unknown) => send({ t: "done", worker: name, error: errorOf(e) }),
  );
  tellRuns(name);
  return clockNews(h);
}

async function handle(m: Msg): Promise<unknown> {
  const h = typeof m.worker === "string" ? hosted.get(m.worker) : undefined;
  switch (m.t) {
    case "start":
      return start(m);
    case "advance":
      if (!h) throw new Error(`no worker ${String(m.worker)} runs in the host`);
      await h.clock.advance(m.ms as number);
      tellRuns(m.worker as string);
      return clockNews(h);
    case "stop":
      await h?.worker?.stop();
      if (h) tellRuns(m.worker as string);
      return null;
    case "fault": {
      const f = m.fault as { name: string; firstWorker: string; through?: "error" | "end" | "pg_locks"; lateMs?: number };
      const firstApp = () => hosted.get(f.firstWorker)?.app;
      if (f.name === "first-keeps-working") undos.push(keepFirstWorking(firstApp, f.through));
      else if (f.name === "late-notice") {
        if (late) throw new Error("the worker host already holds a late notice");
        late = delayNotice(firstApp, () => f.lateMs, () => lostAt);
        undos.push(late.undo);
      } else if (f.name === "first-notices-late") {
        heldNotice = holdNotice(firstApp, () => lostAt !== undefined);
        undos.push(heldNotice.undo);
      } else throw new Error(`the worker host has no fault ${f.name}`);
      return null;
    }
    case "lost":
      lostAt = m.at as number;
      return null;
    case "hear":
      if (!heldNotice) throw new Error("the worker host holds no first-notices-late fault");
      heldNotice.hear();
      return null;
    case "late-record":
      return late?.record ?? null;
    default:
      throw new Error(`the worker host has no message ${m.t}`);
  }
}

async function exit(): Promise<void> {
  await Promise.all([...hosted.values()].map(async (h) => {
    await Promise.race([h.worker?.stop().catch(() => {}), new Promise((r) => setTimeout(r, 5_000))]);
    await Promise.race([h.pool.end().catch(() => {}), new Promise((r) => setTimeout(r, 2_000))]);
  }));
  for (const undo of undos.splice(0).reverse()) await undo();
  process.exit(0);
}

process.on("message", (m: Msg) => {
  if (m.t === "answer") {
    const a = asked.get(m.id as number);
    asked.delete(m.id as number);
    if (!a) return;
    if (m.ok) a.resolve(m.value);
    else a.reject(Object.assign(new Error((m.error as { message: string }).message), { stack: (m.error as { stack?: string }).stack }));
    return;
  }
  if (m.t === "exit") return void exit();
  handle(m).then(
    (value) => send({ t: "reply", id: m.id, ok: true, value }),
    (e: unknown) => send({ t: "reply", id: m.id, ok: false, error: errorOf(e) }),
  );
});

// The test process gone, the host has no one to answer it, so it ends too.
process.on("disconnect", () => process.exit(0));
send({ t: "ready" });
