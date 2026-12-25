// Step definitions for features/pbi-157-worker-lock.feature. The workers run from src/worker/main.ts, on PBI 4's shared
// test database, beside PBI 17's items and PBI 156's board.
//
// In #157's own scenarios the workers these steps start, the first, second and third, run in a worker host, a child
// process of their own (#661, features/fixtures/pbi-157-worker-host.ts), started through src/bdd/nested-runs.ts's
// startNestedRun with the harness's heap cap. So a standby takeover's memory is the host's, not the test process's, and
// the host has exited by the time the scenario finishes: this file's After hook ends it. Everything else stays in this
// process: each worker's proxy, its view of the board, its launcher, its readiness judge, the repo host and the egress
// set-up, which the host's workers call through its IPC channel. Each worker's fake clock is a stand-in here that moves
// the host's clock on and then its own timers, such as #376's. Other features' scenarios that run these steps reach
// into a worker's own objects, as PBI 158's clock deps do, so their workers still run in this process.
//
// Each worker has a pool of its own. The pool's connections reach Postgres through a TCP proxy this file runs, and
// each one carries an application_name that names its worker. That lets a step find the worker's sessions in
// pg_stat_activity, and its lock session as the one of them holding a granted advisory lock in pg_locks. The worker
// opens its lock connection with its pool's settings, so that session carries the same name. A step can then end a
// session as an administrator would, with pg_terminate_backend, or cut the worker's connections at the proxy, as a lost
// network would.
//
// Each worker gets its own launcher, judge and recording view of the board, so a step can tell which worker did the
// work. They all record into PBI 17's context too, so its item and cell steps still hold. The one worker of the @ac-2
// scenarios is PBI 156's, started by its steps, with this file's pool, log and poll interval put in its deps.
//
// startWorker returns while a worker stands by. Worker.done settles when the worker stops, and rejects when it loses
// the worker lock.
//
// PBI 158's steps run these hooks and workers too, so the hooks run for @pbi-158, and its steps reach this file's context.
// PBI 435's do as well, so they run for @pbi-435 too, and PBI 582's, for @pbi-582, and for PBI 581's scenarios that run
// PBI 435's workers in this process, its @ac-1 and @ac-3, and for PBI 798's @ac-3, which run this file's workers, and for
// PBI 377's scenarios but its @local ones, whose supervised worker runs on this file's single worker's pool, log and clock.
//
// Every worker these steps start in this process, PBI 156's single worker too, runs on a fake clock of its own
// (PBI 396), made by features/support/worker-clocks.ts. A step that waited on the real clock for a tick, a poll or a
// lock retry moves all of them on together instead. A Then that gives the workers some seconds moves the clocks on
// while it waits, so a standby that doesn't take over still fails it once they're up. The takeover Then counts its
// seconds on the clocks alone, as PBI 435's does, and keeps a real deadline of TAKEOVER_GUARD_MS only to end a run that
// hangs (PBI 798): a real deadline of the same seconds ran out first on a loaded machine, before the standby's retry.
// When it fails, its message says whether a session other than the standby's still held the worker lock in Postgres,
// and whether the standby asked Postgres for the lock again after standing by, which each worker's proxy counts.
// Each wait for something real goes through the shared wait helper, src/testing/wait.ts, which gives up only after at
// least 60 real seconds (#1211). A wait bounded in the workers' own fake time keeps that bound.
//
// Tick intervals differ by worker, and a step that starts a worker returns just after the worker already running has
// ticked. So until the lock keeps a second worker idle, the newest worker is the one that claims the next queued item,
// and a scenario that says it claims nothing fails on its Then.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import net from "node:net";
import { format } from "node:util";
import type pg from "pg";
import type { BacklogAdapter, FactoryItem } from "../../src/adapters/types.ts";
import type { Policy } from "../../src/policy/policy.ts";
import { createPool } from "../../src/store/db.ts";
import { load, long, need, testDb } from "./pbi-8.steps.ts";
import { LostLock, WORKER_LOCK_KEY, type LockNews } from "../../src/worker/main.ts";
import { fakeClock, type FakeClock } from "../../src/clock.ts";
import { startNestedRun, type NestedRun } from "../../src/bdd/nested-runs.ts";
import { startedWorker } from "../support/started-workers.ts";
import { LEAST_LIMIT_MS, tryWaitFor, waitFor, waitForSettled } from "../../src/testing/wait.ts";
import { addClock, moved, onFakeClocks, pass, passUntil, passWithin, workerClock } from "../support/worker-clocks.ts";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { exactlyOneCell, type OneCellCheck } from "../../src/bdd/one-cell-check.ts";
import { board, ctx as w156, fakes, learnItems, rehome, type Running, startWorker as startWorker156 } from "./pbi-156.steps.ts";

const REPO = "ricksu978/software-factory";
/** Each worker's tick interval, by the order it started in: each one ticks faster than the one before it. */
const TICK_MS = [3_000, 1_500, 300];
const SLOWEST_TICK_MS = Math.max(...TICK_MS);
const POLL_MS = 1_000;
/**
 * The real time the takeover Then may take from the lock loss before it gives up, however few of its seconds the fake
 * clocks have moved on: a guard against a hung run, not the scenario's limit. As PBI 435's own takeover step allows.
 */
const TAKEOVER_GUARD_MS = 120_000;

/**
 * stall() makes the database stop answering, as a hung server would: the connections stay open, but the bytes each way
 * are held, and so are those of each connection opened meanwhile, until answer() lets them all through (PBI 377).
 * accept() undoes refuse(), as a database that comes back up does. lag(ms) holds each answer the database sends back
 * `ms` before passing it on, in order, as a slow, loaded server would answer late (PBI 812).
 */
export type Proxy = {
  port: number; cut(): void; refuse(): void; accept(): void; stall(): void; answer(): void; lag(ms: number): void; close(): Promise<void>;
};
/** What a proxy is handed for each connection it accepts: the bytes each way, and the connection's close. */
export type Tap = () => { client(b: Buffer): void; server(b: Buffer): void; close(): void };
/** `at` holds, for each line, the time its worker's clock read as it was logged, when the logger was given that clock (PBI 435). */
export type Log = { lines: string[]; at: (Date | undefined)[]; sink: Pick<Console, "log" | "warn" | "error"> };
export type Exit = { error?: unknown };

export type Worker = {
  name: string;
  app: string;
  pool: pg.Pool;
  proxy: Proxy;
  log: Log;
  /** The ids of the items whose cells this worker's launcher started. */
  launched: string[];
  /** How many times this worker listed the board's eligible items, which is a poll. */
  polls: number;
  judged: string[];
  tickMs: number;
  /** The fake clock it runs on, when one of this file's workers. */
  clock?: FakeClock;
  running?: Running;
  startError?: unknown;
  exit?: Exit;
  /** What the "has launched no cell" and "has never polled the board" steps saw. */
  launchedBefore?: string[];
  polledBefore?: number;
  /** Stopped or dead, so no step waits for its ticks. */
  stopped?: boolean;
  /**
   * How many times it asked Postgres for the worker lock, counted at its proxy, so an ask answered short of Postgres
   * isn't one (PBI 798). Only this file's workers count them.
   */
  lockAsks?: { n: number };
};

type Ctx = {
  workers: Worker[];
  /** The one worker of the @ac-2 scenarios, which PBI 156's steps start. */
  single?: { app: string; pool: pg.Pool; proxy: Proxy; log: Log; exit?: Exit };
  /** When the first worker stopped or died, or when its lock connection ended. */
  stoppedAt?: number;
  /** How far the scenario's fake clocks had moved on then, so a check bounded in time since the stop bounds fake time too. */
  stoppedMoved?: number;
  /** The single worker's board polls when its lock connection ended. */
  pollsAtLoss?: number;
  /** A lock-ending step found no session holding the worker lock. */
  noLock?: string;
  proc?: { child: ChildProcess; stop(signal: NodeJS.Signals): void; output: string[]; code?: number | null; signal?: NodeJS.Signals | null; exited: Promise<void> };
  missing?: string;
  /** How many workers have been started, counting those still starting. */
  reserved?: number;
  /** Deps another feature's steps add to each worker's, by the worker's name, as PBI 158's steps add a clock. */
  deps?: (name: string) => Record<string, unknown>;
  /** The scenario is #157's own, so its workers run in the worker host. */
  hosted?: boolean;
  host?: Host;
  /** A tap another feature's steps put on each worker's proxy, by the worker's name, beside the one counting its lock asks (PBI 812). */
  tap?: (name: string) => Tap | undefined;
};

export function ctx(world: object): Ctx {
  const w = world as { pbi157?: Ctx };
  w.pbi157 ??= { workers: [] };
  return w.pbi157;
}

// ---- The worker host (#661) ----

type HostMsg = Record<string, unknown> & { t: string };
type Remote = { runs: Map<string, number>; log: Log; settle(error?: unknown): void };

/** The worker host of the scenario: its child process, and the requests and workers it's serving. */
type Host = {
  run: NestedRun;
  ready: Promise<void>;
  request(m: HostMsg): Promise<unknown>;
  remotes: Map<string, Remote>;
  /** What answers each worker's calls: its board view, launcher, judge, the repo host and the egress set-up. */
  targets: Map<string, Record<string, unknown>>;
  close(): Promise<void>;
};

const HOST = "features/fixtures/pbi-157-worker-host.ts";

/** The methods of `o`, its own and its prototypes', which the host's stand-in for it has. */
function methodsOf(o: object): string[] {
  const out = new Set<string>();
  for (let p: object | null = o; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
    for (const k of Object.getOwnPropertyNames(p)) {
      if (k !== "constructor" && typeof (o as Record<string, unknown>)[k] === "function") out.add(k);
    }
  }
  return [...out];
}

/** `value` without its own functions, which can't cross the IPC channel. The one there is, the board list's `since`
 * (types.ts), is optional, and only a poll after a short board read calls it. */
function sendable(value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  const own = Object.entries(value);
  return own.some(([, v]) => typeof v === "function") ? Object.fromEntries(own.filter(([, v]) => typeof v !== "function")) : value;
}

const errorOf = (e: unknown) => ({ message: e instanceof Error ? e.message : String(e), stack: e instanceof Error ? e.stack : undefined });

/** The scenario's worker host, started on first use. */
function host(world: object): Host {
  const c = ctx(world);
  if (c.host) return c.host;
  const run = startNestedRun({ command: process.execPath, args: [HOST], ipc: true });
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  let next = 0;
  let gone = false;
  const remotes = new Map<string, Remote>();
  const targets = new Map<string, Record<string, unknown>>();
  let markReady!: () => void;
  const ready = new Promise<void>((r) => (markReady = r));
  const send = (m: HostMsg) => {
    if (!gone && run.child.connected) run.child.send(m);
  };
  run.child.on("message", (m: HostMsg) => {
    switch (m.t) {
      case "ready":
        return markReady();
      case "reply": {
        const p = pending.get(m.id as number);
        pending.delete(m.id as number);
        if (!p) return;
        if (m.ok) p.resolve(m.value);
        else p.reject(Object.assign(new Error((m.error as { message: string }).message), { stack: (m.error as { stack?: string }).stack }));
        return;
      }
      case "call": {
        const t = targets.get(`${m.worker as string}:${m.target as string}`);
        const fn = t?.[m.method as string];
        Promise.resolve()
          .then(() => {
            if (typeof fn !== "function") throw new Error(`the ${m.worker as string} worker's ${m.target as string} has no ${m.method as string}`);
            return (fn as (...a: unknown[]) => unknown).apply(t, m.args as unknown[]);
          })
          .then(
            (value) => send({ t: "answer", id: m.id, ok: true, value: sendable(value) }),
            (e: unknown) => send({ t: "answer", id: m.id, ok: false, error: errorOf(e) }),
          );
        return;
      }
      case "runs": {
        const r = remotes.get(m.worker as string);
        if (!r) return;
        r.runs.clear();
        for (const [k, v] of m.runs as [string, number][]) r.runs.set(k, v);
        return;
      }
      case "log": {
        remotes.get(m.worker as string)?.log.sink[m.level as "log" | "warn" | "error"](m.line as string);
        return;
      }
      case "done": {
        const e = m.error as { message: string; stack?: string; heardBy?: LockNews } | undefined;
        const error = e ? Object.assign(e.heardBy ? new LostLock(e.message, e.heardBy) : new Error(e.message), { stack: e.stack }) : undefined;
        remotes.get(m.worker as string)?.settle(error);
        return;
      }
    }
  });
  const end = () => {
    gone = true;
    markReady();
    for (const p of pending.values()) p.reject(new Error(`the worker host ${run.pid} exited: ${run.output().slice(-2000)}`));
    pending.clear();
    for (const r of remotes.values()) r.settle(new Error(`the worker host ${run.pid} exited`));
  };
  run.child.on("exit", end);
  run.child.on("error", end);
  run.ended.catch(() => {});
  const h: Host = {
    run,
    ready,
    remotes,
    targets,
    async request(m) {
      await ready;
      if (gone) throw new Error(`the worker host ${run.pid} has exited: ${run.output().slice(-2000)}`);
      const id = next++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        send({ ...m, id });
      });
    },
    async close() {
      if (gone) return;
      send({ t: "exit" });
      let ended = false;
      void run.ended.then(
        () => void (ended = true),
        () => void (ended = true),
      );
      // The host gets the least limit to stop its workers and exit before it's killed.
      const exited = await tryWaitFor("the worker host exits after it's told to", () => ended);
      if (!exited) {
        run.kill("SIGKILL");
        await run.ended.catch(() => undefined);
      }
    },
  };
  c.host = h;
  // The faults other features' hooks set for the scenario, which the host sets in its own process: #376's
  // first-keeps-working first, then #435's late notice around it, as their hooks set them in the test process before.
  const faults = (world as { pbi157HostFaults?: HostMsg[] }).pbi157HostFaults ?? [];
  const rank = (f: HostMsg) => (f.name === "first-keeps-working" ? 0 : 1);
  for (const f of [...faults].sort((a, b) => rank(a) - rank(b))) void h.request({ t: "fault", fault: f }).catch(() => {});
  return h;
}

/** Asks the scenario's worker host, if it has one, and gives back its answer, or undefined with no host. */
export async function askHost(world: object, m: HostMsg): Promise<unknown> {
  return ctx(world).host?.request(m);
}

/**
 * Notes the first worker's loss, of its lock or of itself, now: for the checks bounded in time since it, and for the
 * worker host, whose late notice (#435) counts from it. The host hears before the step ends the lock session.
 */
async function lost(world: object): Promise<void> {
  const c = ctx(world);
  c.stoppedAt = Date.now();
  c.stoppedMoved = moved(world);
  await c.host?.request({ t: "lost", at: c.stoppedAt });
}

/** The host's news of a worker's clock, in its replies to "start" and "advance" (features/fixtures/pbi-157-worker-host.ts). */
type ClockNews = { nextDue: number | null; fired: { due: number; at: number }[] };

/** How far on the host worker's next timer is taken to fall due before the host has said, so a move goes in small chunks. */
const UNHEARD_DUE_MS = 250;

const heardOf = new WeakMap<FakeClock, (news: ClockNews | undefined) => void>();

/**
 * A fake clock here that moves the host worker's own clock on, then its timers here, as #376's late release. When the
 * next timer falls due, and which timers fired, it reads from the host's news of the worker's clock, so the scenario's
 * moves end each chunk where the host worker's next timer falls due (PBI 944).
 */
function remoteClock(world: object, h: Host, name: string): FakeClock {
  const local = fakeClock(new Date());
  let remoteDue: number | null | undefined;
  const listeners = new Set<(t: { due: number; at: number }) => void>();
  local.onFire((t) => {
    for (const l of listeners) l(t);
  });
  const heard = (news: ClockNews | undefined) => {
    if (!news) return;
    remoteDue = news.nextDue;
    for (const t of news.fired) for (const l of listeners) l(t);
  };
  const clock: FakeClock = {
    now: () => local.now(),
    setTimeout: (fn, ms) => local.setTimeout(fn, ms),
    clearTimeout: (handle) => local.clearTimeout(handle),
    pending: () => local.pending(),
    overdue: () => local.overdue(),
    nextDue() {
      const due = [local.nextDue(), remoteDue === undefined ? local.now().getTime() + UNHEARD_DUE_MS : remoteDue ?? undefined].filter((d): d is number => d !== undefined);
      return due.length ? Math.min(...due) : undefined;
    },
    onFire(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hold: (work) => local.hold(work),
    async advance(ms) {
      heard(await h.request({ t: "advance", worker: name, ms }).then((v) => v as ClockNews, () => undefined));
      await local.advance(ms);
    },
  };
  heardOf.set(clock, heard);
  addClock(world, clock);
  return clock;
}

/** A pool here for a worker whose own pool is in the host: ending it does nothing, since the host ends the real one. */
const hostedPool = { end: async () => {} } as unknown as pg.Pool;


// ---- The database: each worker's own pool, through a proxy ----

export async function dbUrl(): Promise<string> {
  const d = await testDb();
  assert.ok(d, "src/store/test-db.ts doesn't exist");
  return (d as unknown as { url: string }).url;
}

type Parts = { user: string; password: string; host: string; port: string; database: string; params: URLSearchParams };

/**
 * The parts of the test database's URL: postgresql://user@/db?host=<socket dir> from a local server, or
 * postgres://user:password@host:port/db from Testcontainers. WHATWG's URL rejects the first, so it's read here.
 */
function parts(url: string): Parts {
  const m = /^postgres(?:ql)?:\/\/(?:([^:@/]*)(?::([^@/]*))?@)?([^/?:]*)(?::(\d+))?\/([^?]*)(?:\?(.*))?$/.exec(url);
  assert.ok(m, "the test database's URL has a shape this file doesn't read");
  const [, user = "", password = "", host, port = "", database, query = ""] = m;
  return { user, password, host, port, database, params: new URLSearchParams(query) };
}

/** Where the test database listens: a Unix socket in a cell, a TCP port under Testcontainers. */
function upstream(url: string): net.NetConnectOpts {
  const u = parts(url);
  const socketDir = u.params.get("host");
  if (socketDir) return { path: `${socketDir}/.s.PGSQL.${u.port || 5432}` };
  return { host: u.host, port: Number(u.port || 5432) };
}

/**
 * A TCP proxy to the test database whose connections a step can cut, as a lost network would. A `tap` sees each
 * connection's bytes, as PBI 396's steps count a worker's queries.
 */
export async function startProxy(url: string, tap?: Tap): Promise<Proxy> {
  const pairs = new Set<[net.Socket, net.Socket]>();
  let refusing = false;
  let stalled = false;
  let lagMs = 0;
  /** The answers held back by lag(), in order: each passes on once the one before it has. */
  let lagged = Promise.resolve();
  /** The bytes held while stalled, each with the socket it's bound for, in the order they came. */
  const held: [net.Socket, Buffer][] = [];
  const forward = (to: net.Socket, answers = false) => (b: Buffer) => {
    if (stalled) held.push([to, b]);
    else if (answers && lagMs > 0) {
      const due = Date.now() + lagMs;
      lagged = lagged.then(() => new Promise((resolve) => setTimeout(resolve, due - Date.now()))).then(() => void (to.destroyed || to.write(b)));
    } else if (!to.destroyed) to.write(b);
  };
  const server = net.createServer((client) => {
    if (refusing) return void client.resetAndDestroy();
    const up = net.connect(upstream(url));
    const pair: [net.Socket, net.Socket] = [client, up];
    pairs.add(pair);
    const seen = tap?.();
    if (seen) {
      client.on("data", (b: Buffer) => seen.client(b));
      up.on("data", (b: Buffer) => seen.server(b));
    }
    let ended = false;
    const close = () => {
      if (!ended) seen?.close();
      ended = true;
      pairs.delete(pair);
      client.destroy();
      up.destroy();
    };
    for (const s of pair) {
      s.on("error", close);
      s.on("close", close);
    }
    client.on("data", forward(up));
    up.on("data", forward(client, true));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as net.AddressInfo).port;
  const cut = () => {
    for (const [client, up] of [...pairs]) {
      client.resetAndDestroy();
      up.destroy();
    }
  };
  return {
    port,
    cut,
    refuse() {
      refusing = true;
    },
    accept() {
      refusing = false;
    },
    stall() {
      stalled = true;
    },
    lag(ms: number) {
      lagMs = ms;
    },
    answer() {
      stalled = false;
      for (const [to, b] of held.splice(0)) if (!to.destroyed) to.write(b);
    },
    async close() {
      refusing = true;
      stalled = false;
      lagMs = 0;
      held.length = 0;
      cut();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** The test database's URL through `port`, with `app` as each connection's application_name. */
export function proxied(url: string, port: number, app: string): string {
  const u = parts(url);
  const auth = u.user ? `${u.user}${u.password ? `:${u.password}` : ""}@` : "";
  return `postgresql://${auth}127.0.0.1:${port}/${u.database}?application_name=${encodeURIComponent(app)}`;
}

/** The test database's URL, unchanged but for `app` as each connection's application_name. */
function named(url: string, app: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}application_name=${encodeURIComponent(app)}`;
}

export function logger(name: string, now?: () => Date): Log {
  const lines: string[] = [];
  const at: (Date | undefined)[] = [];
  const line = (k: "log" | "warn" | "error") => (...args: unknown[]) => {
    const l = format(...args);
    lines.push(l);
    at.push(now?.());
    console[k](`[${name}]`, l);
  };
  return { lines, at, sink: { log: line("log"), warn: line("warn"), error: line("error") } };
}

export async function ownPool(name: string, tap?: Tap): Promise<{ app: string; pool: pg.Pool; proxy: Proxy }> {
  const url = await dbUrl();
  const app = `pbi157-${name.replaceAll(" ", "-")}-${crypto.randomUUID().slice(0, 8)}`;
  // Read before the proxy listens, so a URL this file can't read leaves no proxy behind.
  parts(url);
  const proxy = await startProxy(url, tap);
  return { app, pool: createPool(proxied(url, proxy.port, app)), proxy };
}

const pool = () => need().pool;

const TRY_LOCK = "pg_try_advisory_lock";

/**
 * A tap that counts each ask for the worker lock a worker's connections send Postgres: each query that holds
 * pg_try_advisory_lock. A query split across two reads is counted once, from the end of the read before it.
 */
function countLockAsks(into: { n: number }): Tap {
  return () => {
    let carry = "";
    return {
      client(b: Buffer) {
        const text = carry + b.toString("latin1");
        into.n += text.split(TRY_LOCK).length - 1;
        carry = text.slice(-(TRY_LOCK.length - 1));
      },
      server() {},
      close() {},
    };
  };
}

/** Both taps on one proxy's connections, or just the first when there is no second. */
function both(a: Tap, b?: Tap): Tap {
  if (!b) return a;
  return () => {
    const x = a();
    const y = b();
    return {
      client: (buf: Buffer) => (x.client(buf), y.client(buf)),
      server: (buf: Buffer) => (x.server(buf), y.server(buf)),
      close: () => (x.close(), y.close()),
    };
  };
}

/** The pids of the sessions that hold the worker lock, read from pg_locks as src/worker/main.ts reads it. */
async function workerLockHolders(): Promise<number[]> {
  return (await pool().query<{ pid: number }>(
    `select pid from pg_locks where locktype = 'advisory' and database = (select oid from pg_database where datname = current_database())
       and classid = 0 and objid = $1 and objsubid = 1 and granted`, [WORKER_LOCK_KEY])).rows.map((r) => r.pid);
}

/** The pids of `app`'s sessions that hold a granted advisory lock: its lock session, once it holds the worker lock. */
export async function lockSessions(app: string): Promise<number[]> {
  return (await pool().query<{ pid: number }>(
    `select distinct l.pid from pg_locks l join pg_stat_activity a on a.pid = l.pid
     where l.locktype = 'advisory' and l.granted and a.application_name = $1`, [app])).rows.map((r) => r.pid);
}

export async function terminate(pids: number[]): Promise<void> {
  if (pids.length) await pool().query("select pg_terminate_backend(pid) from unnest($1::int[]) as pid", [pids]);
}

// ---- Workers ----

/**
 * Hands an in-process worker to features/support/started-workers.ts (PBI 419), so it has stopped ticking before the next
 * scenario starts. Halting it closes its proxy, which cuts every connection it has, and ends its pool, so a worker whose
 * stop hangs can't write to the database again. With `closeOnStop`, a worker that stops in time has its proxy and pool
 * closed too, for steps that have no hook of their own to close them, as PBI 156's.
 */
export function handOver(
  world: object, name: string, running: () => Running | undefined, own: { pool: pg.Pool; proxy: Proxy }, o: { closeOnStop?: boolean } = {},
): void {
  let closed: Promise<void> | undefined;
  const close = () => (closed ??= (async () => {
    await own.proxy.close();
    await own.pool.end().catch(() => {});
  })());
  startedWorker(world, {
    name,
    async stop() {
      try {
        await running()?.stop();
      } finally {
        if (o.closeOnStop) await close();
      }
    },
    halt: close,
  });
}

/** Records how the worker settles: an error once it lost the lock. Attached as early as a step can. */
const watched = new WeakSet<Running>();
export function watch(running: Running | undefined, into: { exit?: Exit }): void {
  if (!running?.done || watched.has(running)) return;
  watched.add(running);
  running.done.then(() => void (into.exit = {}), (error: unknown) => void (into.exit = { error }));
}

/** A recording view of the scenario's one board, so each worker's polls are its own. */
function view(adapter: BacklogAdapter, w: Worker): BacklogAdapter {
  return new Proxy(adapter, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);
      if (typeof v !== "function") return v;
      return (...args: unknown[]) => {
        if (prop === "listEligible") w.polls++;
        return v.apply(target, args);
      };
    },
  });
}

function judge(world: object, w: Worker) {
  return async (item: FactoryItem, dor: Policy): Promise<string> => {
    w.judged.push(item.externalId);
    const ready = w156(world).verdicts.get(item.externalId) ?? true;
    const lines = dor.criteria.map((cr, i) => JSON.stringify({ index: cr.index, status: ready || i > 0 ? "passed" : "failed", reason: ready ? "ok" : "not ready" }));
    return [...lines, '{"flags":[]}'].join("\n");
  };
}

const ordinal = ["first", "second", "third"];
const ticks = (w: Worker) => w.running?.runs.get("scheduler tick") ?? 0;
const worker = (world: object, name: string) => {
  const w = ctx(world).workers.find((x) => x.name === name);
  assert.ok(w, `no ${name} worker was started`);
  return w;
};

/** Starts the next worker with fakes of its own. It returns once startWorker does, which a standby's does at once. */
async function startOne(world: object): Promise<Worker> {
  const c = ctx(world);
  // Its place is taken before the first await, so workers started together each get their own.
  const i = c.reserved = (c.reserved ?? 0) + 1;
  const name = ordinal[i - 1];
  const lockAsks = { n: 0 };
  const own = await ownPool(name, both(countLockAsks(lockAsks), c.tap?.(name)));
  const h = c.hosted ? host(world) : undefined;
  if (h) await own.pool.end().catch(() => {});
  const w: Worker = {
    name, ...own, ...(h ? { pool: hostedPool } : {}), log: logger(`${name} worker`), launched: [], polls: 0, judged: [], tickMs: TICK_MS[i - 1],
    clock: h ? remoteClock(world, h, name) : workerClock(world), lockAsks,
  };
  c.workers.push(w);
  c.workers.sort((a, b) => ordinal.indexOf(a.name) - ordinal.indexOf(b.name));
  const mod = await load<{ startWorker(d: object): Promise<Running> }>("src/worker/main.ts");
  if (!mod) {
    c.missing = "src/worker/main.ts doesn't exist";
    return w;
  }
  p17(world).ticked = true;
  const base = await fakes(world);
  const theBoard = await board(world);
  const s = p17(world);
  const launcher = {
    async start(env: Record<string, string>) {
      s.started.push(env);
      w.launched.push(env.ITEM_ID);
      return `${name}-cell-${w.launched.length}`;
    },
    async stop(cell: string) {
      s.stopped.push(cell);
    },
  };
  try {
    if (h) w.running = await startHosted(h, w, base, theBoard.id, view(theBoard.fake.adapter, w), launcher, judge(world, w));
    else {
      w.running = await mod.startWorker({
        ...base,
        pool: w.pool,
        sources: [{ id: theBoard.id, adapter: view(theBoard.fake.adapter, w) }],
        launcher,
        judge: judge(world, w),
        tickMs: w.tickMs,
        pollMs: POLL_MS,
        log: w.log.sink,
        clock: w.clock,
        ...c.deps?.(name),
      });
    }
    watch(w.running, w);
    handOver(world, `the ${name} worker`, () => w.running, w);
  } catch (e) {
    w.startError = e;
  }
  return w;
}

/** The deps of PBI 156's fakes the worker reads as plain values, which the host is handed as they are. */
const PLAIN = ["killFlag", "secret", "controlUrl", "image", "blob", "sopVersion", "outboxMs"] as const;

/** Starts worker `w` in the host, with everything it reaches outside the database answered here. */
async function startHosted(
  h: Host, w: Worker, base: Awaited<ReturnType<typeof fakes>>, sourceId: string, adapter: BacklogAdapter,
  launcher: Record<string, unknown>, judged: ReturnType<typeof judge>,
): Promise<Running> {
  const answers: Record<string, Record<string, unknown>> = {
    board: adapter as unknown as Record<string, unknown>,
    repoHost: base.repoHost as unknown as Record<string, unknown>,
    launcher,
    egress: { call: base.egress },
    judge: { call: judged },
  };
  for (const [k, v] of Object.entries(answers)) h.targets.set(`${w.name}:${k}`, v);
  let settle!: (error?: unknown) => void;
  const done = new Promise<void>((resolve, reject) => {
    settle = (error) => (error === undefined ? resolve() : reject(error));
  });
  done.catch(() => {});
  const runs = new Map<string, number>();
  h.remotes.set(w.name, { runs, log: w.log, settle });
  const news = await h.request({
    t: "start",
    worker: w.name,
    app: w.app,
    url: proxied(await dbUrl(), w.proxy.port, w.app),
    tickMs: w.tickMs,
    pollMs: POLL_MS,
    clockAt: w.clock!.now().getTime(),
    plain: Object.fromEntries(PLAIN.map((k) => [k, base[k]])),
    methods: { board: methodsOf(adapter), repoHost: methodsOf(base.repoHost as object), launcher: methodsOf(launcher) },
    sourceId,
  });
  heardOf.get(w.clock!)?.(news as ClockNews);
  return {
    runs,
    done,
    async stop() {
      await h.request({ t: "stop", worker: w.name }).catch(() => undefined);
    },
  };
}

/** Waits for the worker to tick and poll the board. */
async function busy(world: object, w: Worker): Promise<void> {
  if (!w.running) return;
  await passUntil(world, `the ${w.name} worker ticks and polls the board`, () => ticks(w) >= 1 && w.polls >= 1);
}

/**
 * Waits for the next tick of the earliest-started worker that is working to end, so an item queued straight after
 * waits a whole tick interval for it. A worker that has never ticked isn't waited for.
 */
async function afterWorkingTick(world: object): Promise<void> {
  const w = ctx(world).workers.find((x) => x.running && !x.exit && ticks(x) > 0 && !x.stopped);
  if (!w) return;
  const n = ticks(w);
  await passUntil(world, `the ${w.name} worker ticks again`, () => ticks(w) > n, { limitMs: Math.max(w.tickMs * 3 + 5_000, LEAST_LIMIT_MS) });
}

/** Moves every worker's fake clock `ms` on. */
async function runFor(world: object, ms: number): Promise<void> {
  await rehome(world);
  await pass(world, ms);
  await rehome(world);
  await learnItems(world);
}

/** How long the check that exactly one cell started waits for it, in the workers' time (PBI 812). */
export const ONE_CELL_LIMIT_MS = 30_000;
/**
 * How long, in real time, the check waits for the lock holder's first tick to end before it counts down its limit, for
 * a first tick the fake clock doesn't hold (PBI 812). Since #1009 the clock holds it, so this wait ends at once. It's a
 * real wait, so it never gives up before the shared helper's least limit of 60 seconds (#1211).
 */
export const ONE_CELL_TICK_WAIT_MS = LEAST_LIMIT_MS;

/**
 * The check that exactly one cell started for item `label` among the workers started together: each worker's name, its
 * cells, whether its scheduler tick has run and whether its session holds the worker lock. It waits by moving every
 * fake clock of the scenario on, as runFor does (PBI 812).
 */
export async function oneCellCheck(world: object, label: string, limitMs = ONE_CELL_LIMIT_MS): Promise<OneCellCheck> {
  await learnItems(world);
  const item = p17(world).items[label];
  assert.ok(item, `item ${label} was never queued`);
  const workers = ctx(world).workers.map((w) => ({
    name: w.name,
    launched: () => [...w.launched],
    ticked: () => (w.running?.runs.get("scheduler tick") ?? 0) > 0,
    holdsLock: async () => (await lockSessions(w.app)).length > 0,
  }));
  const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  return { item, label, workers, limitMs, wait: (ms) => runFor(world, ms), pause, tickWaitMs: ONE_CELL_TICK_WAIT_MS };
}

/** Fails when the worker module is missing, or when any worker threw at start, so a crashed worker never passes for an idle standby. */
function started(c: Ctx): void {
  if (c.missing) assert.fail(c.missing);
  const crashed = c.workers.find((w) => w.startError !== undefined);
  if (crashed) {
    const e = crashed.startError;
    assert.fail(`the ${crashed.name} worker failed to start: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
  }
}

// ---- Hooks ----

/**
 * Gives PBI 156's single worker its own pool, proxy, log and fake clock. This file's Before hook runs it, and so does
 * PBI 944's for a scenario that runs PBI 377's steps.
 */
export async function setUpSingle(world: object): Promise<void> {
  const c = ctx(world);
  const own = await ownPool("the worker");
  c.single = { ...own, log: logger("the worker") };
  // PBI 156's steps start the @ac-2 scenarios' worker with these in its deps.
  // PBI 158's steps put a clock of their own in these deps too, so they're added to, not replaced.
  // It runs on a fake clock too (PBI 396).
  w156(world).deps = { ...w156(world).deps, pool: own.pool, pollMs: POLL_MS, log: c.single.log.sink, clock: workerClock(world) };
  // PBI 156's steps hand that worker over with this pool and proxy, which halting it closes (PBI 419).
  w156(world).db = own;
}

Before({ tags: "@pbi-157 or @pbi-158 or @pbi-435 or @pbi-582 or (@pbi-581 and (@ac-1 or @ac-3)) or (@pbi-798 and @ac-3) or (@pbi-377 and not @local)", ...long }, async function ({ pickle }) {
  // #157's own scenarios run their workers in a worker host process (#661). The other features' scenarios this hook
  // covers start their workers here in the test process: their faults patch this process's pg.Client (#435, #581, #798),
  // or hand a worker a synchronous `now` of this process (#158, #435, #582), or start a worker of their own (#377), and a
  // child process can't share any of those.
  ctx(this).hosted = pickle.tags.some((t) => t.name === "@pbi-157");
  await setUpSingle(this);
});

/** Waits for `p` to settle, through the shared wait helper, and goes on once its limit passes, as a stop that hangs mustn't hold up the rest. */
async function bounded(what: string, p: Promise<unknown> | undefined): Promise<void> {
  await waitForSettled(what, p).catch(() => undefined);
}

/** Stops every worker this file and PBI 156's steps started, and closes their pools. This file's After hook runs it, and so does PBI 944's. */
export async function endWorkers(world: object): Promise<void> {
  const c = ctx(world);
  const single = w156(world).worker;
  if (single && c.single) watch(single, c.single);
  for (const w of c.workers) await bounded(`the ${w.name} worker stops`, w.running?.stop());
  await bounded("the single worker stops", single?.stop());
  w156(world).worker = undefined;
  // The worker host has exited by the time the scenario finishes (#661).
  await c.host?.close();
  if (c.proc && c.proc.code === undefined) {
    c.proc.stop("SIGKILL");
    await bounded("the worker's process exits", c.proc.exited);
  }
  for (const p of [...c.workers, ...(c.single ? [c.single] : [])]) {
    await p.proxy.close();
    await bounded("a worker's pool ends", p.pool.end());
  }
}

After({ tags: "@pbi-157 or @pbi-158 or @pbi-435 or @pbi-582 or (@pbi-581 and (@ac-1 or @ac-3)) or (@pbi-798 and @ac-3) or (@pbi-377 and not @local)", ...long }, async function () {
  await endWorkers(this);
});

// ---- Given ----

Given("the first worker is running and has ticked once", long, async function () {
  await busy(this, await startOne(this));
});

Given("the first worker is running and has polled the board once", long, async function () {
  await busy(this, await startOne(this));
});

Given("the first worker is running", long, async function () {
  await busy(this, await startOne(this));
});

/** Starts the first worker, on a fake clock of the scenario's, and waits for it to tick and poll the board (PBI 944). */
export async function startFirst(world: object): Promise<Worker> {
  const w = await startOne(world);
  await busy(world, w);
  return w;
}

Given("a second worker has started beside it", long, async function () {
  await startOne(this);
  await afterWorkingTick(this);
});

// What the worker has done by now. The Then that follows checks it, so a worker that already worked fails there.
Given("the second worker has launched no cell", function () {
  const w = worker(this, "second");
  w.launchedBefore = [...w.launched];
});

Given("the second worker has never polled the board", function () {
  const w = worker(this, "second");
  w.polledBefore = w.polls;
});

Given("the first worker has stopped and the second worker has taken over", long, async function () {
  const first = worker(this, "first");
  const second = worker(this, "second");
  if (!first.running || !second.running) return;
  await first.running.stop();
  first.stopped = true;
  await lost(this);
  // A standby counts no tick until it takes the lock, so a tick after the stop means it has taken over.
  const n = ticks(second);
  await passUntil(this, "the second worker ticks after the first one stopped", () => ticks(second) > n);
});

Given("the worker is running and has polled the board once", long, async function () {
  await startWorker156(this, 1);
  const c = ctx(this);
  watch(w156(this).worker, c.single!);
});

Given("the worker is running as its own process", long, async function () {
  const c = ctx(this);
  const app = `pbi157-process-${crypto.randomUUID().slice(0, 8)}`;
  const theBoard = await board(this);
  // A factory run of its own, so it runs as a nested run, with the harness's heap cap (#661).
  const run = startNestedRun({
    command: process.execPath,
    args: ["features/fixtures/pbi-157-worker-process.ts"],
    env: { ...process.env, FACTORY_DB_URI: named(await dbUrl(), app), SOURCE_ID: theBoard.id },
  });
  const child = run.child;
  const output: string[] = [];
  const proc: NonNullable<Ctx["proc"]> = {
    child, output, stop: (sig) => run.kill(sig),
    exited: new Promise<void>((resolve) => child.on("exit", (code, signal) => {
      proc.code = code;
      proc.signal = signal;
      resolve();
    })),
  };
  c.proc = proc;
  const signal = (s: NodeJS.Signals) => async () => {
    if (proc.code === undefined) run.kill(s);
    await proc.exited;
  };
  startedWorker(this, { name: "the worker's process", stop: signal("SIGTERM"), halt: signal("SIGKILL") });
  // The lock-ending steps find the worker's sessions by this name.
  c.single!.app = app;
  for (const s of [child.stdout, child.stderr]) s?.on("data", (b: Buffer) => output.push(b.toString()));
  await waitFor("the worker's process runs its first scheduler tick", () => {
    assert.equal(proc.code, undefined, `the worker's process exited with code ${proc.code}: ${output.join("")}`);
    return /first scheduler tick/.test(output.join(""));
  });
});

// ---- When ----

When("a second worker starts", long, async function () {
  await startOne(this);
  await afterWorkingTick(this);
});

When("a third worker starts", long, async function () {
  await startOne(this);
  await afterWorkingTick(this);
});

When("three workers start at the same time", long, async function () {
  await rehome(this);
  // Each has its pool and proxy first, so the three startWorker calls go out together.
  const c = ctx(this);
  const mod = await load<object>("src/worker/main.ts");
  if (!mod) {
    c.missing = "src/worker/main.ts doesn't exist";
    return;
  }
  await Promise.all([startOne(this), startOne(this), startOne(this)]);
  // The check waits for the winner's first tick in real time and for its cell in the workers' time (PBI 812).
  w156(this).oneCell = async (name) => {
    started(c);
    await exactlyOneCell(await oneCellCheck(this, name));
  };
});

When("both workers have run for longer than one scheduler tick", long, async function () {
  await runFor(this, SLOWEST_TICK_MS + 1_000);
});

When("all three have run for longer than one scheduler tick", long, async function () {
  await runFor(this, SLOWEST_TICK_MS + 1_000);
});

When("the workers have run for longer than one scheduler tick", long, async function () {
  await runFor(this, SLOWEST_TICK_MS + 1_000);
});

When("both workers have run for longer than one board poll", long, async function () {
  await runFor(this, POLL_MS + 1_000);
});

When("both workers have run for {int} seconds", long, async function (s: number) {
  await runFor(this, s * 1_000);
});

When("the first worker stops", long, async function () {
  const first = worker(this, "first");
  await first.running?.stop();
  first.stopped = true;
  await lost(this);
});

When("the first worker dies without stopping cleanly, so Postgres ends its sessions", long, async function () {
  const first = worker(this, "first");
  // A dead process opens no connection, so the proxy refuses its pool from here on.
  first.proxy.refuse();
  first.stopped = true;
  const pids = (await pool().query<{ pid: number }>("select pid from pg_stat_activity where application_name = $1", [first.app])).rows.map((r) => r.pid);
  await terminate(pids);
  await lost(this);
});

/** Ends the worker's lock session as an administrator would. A worker that holds no lock is noted for the Then. */
async function endLock(world: object, app: string, who: string): Promise<void> {
  const c = ctx(world);
  const pids = await lockSessions(app);
  if (!pids.length) {
    c.noLock = `the ${who} held no advisory lock on a connection of its own`;
    return;
  }
  await terminate(pids);
  // pg_terminate_backend only signals the session, so it can still hold the worker lock for a moment after it returns.
  // A standby on a fake clock can make its next retry within that moment and then wait a whole retry interval more,
  // so the step ends only once Postgres no longer lists the session and the lock is free.
  await waitFor(`Postgres no longer lists the ${who}'s lock session after ending it`, async () =>
    !(await pool().query("select 1 from pg_stat_activity where pid = any($1::int[])", [pids])).rowCount);
}

async function singleLost(world: object): Promise<void> {
  const c = ctx(world);
  watch(w156(world).worker, c.single!);
  c.pollsAtLoss = (await board(world)).calls.filter((call) => call.method === "listEligible").length;
  c.stoppedAt = Date.now();
  c.stoppedMoved = moved(world);
}

When("the worker's lock connection is ended by Postgres on an administrator's order", long, async function () {
  await singleLost(this);
  await endLock(this, ctx(this).single!.app, "worker");
});

When("the worker's lock connection is ended by Postgres", long, async function () {
  // PBI 377's @local scenarios end the lock session of the worker their real `aspire run` started.
  const p377 = await import("./pbi-377.steps.ts");
  if (p377.isPbi377Local(this)) return p377.endLockLocal(this);
  await singleLost(this);
  await endLock(this, ctx(this).single!.app, "worker");
});

When("the worker's lock connection is closed by a lost network connection", long, async function () {
  const c = ctx(this);
  await singleLost(this);
  // Every connection of the worker goes down at once, its lock connection with them.
  if (!(await lockSessions(c.single!.app)).length) c.noLock = "the worker held no advisory lock on a connection of its own";
  c.single!.proxy.cut();
});

When("the first worker's lock connection is ended by Postgres", long, async function () {
  await lost(this);
  await endLock(this, worker(this, "first").app, "first worker");
});

When("Postgres ends one of the worker's other idle connections", long, async function () {
  const c = ctx(this);
  watch(w156(this).worker, c.single!);
  let pid: number | undefined;
  await waitFor("the worker has an idle connection besides its lock connection", async () => {
    pid = (await pool().query<{ pid: number }>(
      `select pid from pg_stat_activity where application_name = $1 and state = 'idle'
         and pid not in (select pid from pg_locks where locktype = 'advisory') limit 1`, [c.single!.app])).rows[0]?.pid;
    return pid !== undefined;
  });
  await terminate([pid!]);
});

When("longer than one scheduler tick passes", long, async function () {
  // The single worker ticks every 100ms (PBI 156's steps).
  await runFor(this, 1_000);
});

When("longer than one board poll passes", long, async function () {
  await pass(this, POLL_MS + 1_000);
});

When("the board gains a new item {string} with acceptance criteria", long, async function (ext: string) {
  await (await board(this)).fake.seed({ externalId: ext, title: `item ${ext}`, repo: REPO, acceptanceCriteria: ["Exports one month", "Totals add up"] });
});

// ---- Then ----

Then("the second worker launched no cell", function () {
  started(ctx(this));
  assert.deepEqual(worker(this, "second").launched, [], "the second worker launched a cell");
});

Then("the third worker launched no cell", function () {
  started(ctx(this));
  assert.deepEqual(worker(this, "third").launched, [], "the third worker launched a cell");
});

Then("the first worker launched it", function () {
  started(ctx(this));
  const ids = [...new Set(p17(this).started.map((env) => env.ITEM_ID))];
  assert.deepEqual(worker(this, "first").launched, ids);
});

Then("the second worker launched the cell for item {string}", function (name: string) {
  started(ctx(this));
  assert.ok(worker(this, "second").launched.includes(p17(this).items[name]), `the second worker didn't launch item ${name}'s cell`);
});

Then("the second worker never polled the board", function () {
  started(ctx(this));
  assert.equal(worker(this, "second").polls, 0, "the second worker polled the board");
});

Then("the second worker's readiness judge was never asked about item {string}", function (ext: string) {
  started(ctx(this));
  assert.ok(!worker(this, "second").judged.includes(ext), `the second worker's judge was asked about item ${ext}`);
});

Then("the second worker's log records that another worker holds the lock and it is standing by", long, async function () {
  started(ctx(this));
  const w = worker(this, "second");
  const ok = await tryWaitFor("the second worker's log says it is standing by", () => w.log.lines.some((l) => /another worker holds the (worker )?lock/i.test(l) && /stand(s|ing)? by/i.test(l)));
  assert.ok(ok, `the second worker's log says nothing of standing by: ${JSON.stringify(w.log.lines)}`);
});

Then("the second worker's log records that it took the lock", function () {
  started(ctx(this));
  const w = worker(this, "second");
  assert.ok(w.log.lines.some((l) => /took the (worker )?lock/i.test(l)), `the second worker's log doesn't say it took the lock: ${JSON.stringify(w.log.lines)}`);
});

Then("the first worker is still running", long, async function () {
  started(ctx(this));
  const w = worker(this, "first");
  assert.equal(w.exit, undefined, `the first worker exited: ${String(w.exit?.error)}`);
  const n = ticks(w);
  await passUntil(this, "the first worker ticks again", () => ticks(w) > n, { limitMs: Math.max(w.tickMs * 2 + 5_000, LEAST_LIMIT_MS) });
});

Then("the worker is still running", long, async function () {
  const c = ctx(this);
  const w = w156(this).worker;
  assert.ok(w, "the worker never started");
  assert.equal(c.single!.exit, undefined, `the worker exited: ${String(c.single!.exit?.error)}`);
  const n = w.runs.get("scheduler tick") ?? 0;
  await passUntil(this, "the worker ticks again", () => (w.runs.get("scheduler tick") ?? 0) > n);
});

Then("exactly one of the three workers launched a cell or polled the board", function () {
  const c = ctx(this);
  started(c);
  const working = c.workers.filter((w) => w.launched.length || w.polls).map((w) => w.name);
  assert.equal(working.length, 1, `workers that worked: ${JSON.stringify(working)}`);
});

/** The fake time left of `s` seconds since the first worker stopped: what the scenario's fake clocks may still move on. */
export function sinceStop(world: object, s: number): number {
  const c = ctx(world);
  return Math.max(s * 1_000 - (moved(world) - (c.stoppedMoved ?? moved(world))), 0);
}

/**
 * Why the second worker has launched no cell yet, read as the takeover check gives up (PBI 798): whether a session
 * other than the standby's still held the worker lock in Postgres, and whether the standby asked Postgres for the lock
 * again after the ask that found it held, and took it.
 */
async function whyNoTakeover(w: Worker): Promise<string> {
  const holders = await workerLockHolders();
  const own = await lockSessions(w.app);
  const others = holders.filter((pid) => !own.includes(pid));
  const lock = others.length
    ? `The worker lock was still held in Postgres when the check gave up, by session ${others.join(", ")}.`
    : "The worker lock was free in Postgres when the check gave up.";
  if (!w.lockAsks) return `${lock} The standby's asks for the worker lock weren't counted.`;
  const retries = Math.max(w.lockAsks.n - 1, 0);
  const times = `${retries} time${retries === 1 ? "" : "s"}`;
  const standby = retries === 0
    ? "The standby made no retry of the worker lock: it never asked Postgres for it again once standing by."
    : own.length
      ? `The standby retried the worker lock and took it, after asking Postgres ${times} more, but launched no cell for the item.`
      : `The standby retried the worker lock, asking Postgres ${times} more, and never took it.`;
  return `${lock} ${standby}`;
}

/**
 * That the second worker launched item `name`'s cell within `s` seconds of the first stopping, holding the worker lock.
 * The seconds are the workers' own, on their fake clocks (PBI 396); real time bounds the wait only past TAKEOVER_GUARD_MS.
 */
export async function takesOver(world: object, s: number, name: string): Promise<void> {
  const c = ctx(world);
  started(c);
  const w = worker(world, "second");
  assert.deepEqual(w.launchedBefore ?? [], [], "the second worker launched a cell before the first one stopped");
  // With no fake clock, real seconds are the workers' own, so they stay the limit.
  const guard = c.stoppedAt! + (onFakeClocks(world) ? Math.max(TAKEOVER_GUARD_MS, s * 1_000) : s * 1_000);
  const launched = await passWithin(world, async () => {
    await rehome(world);
    return w.launched.includes(p17(world).items[name]);
  }, { limitMs: Math.max(guard - Date.now(), LEAST_LIMIT_MS), fakeMs: sinceStop(world, s) }, `the second worker launches item ${name}'s cell`);
  if (!launched) assert.fail(`timed out waiting until the second worker launches item ${name}'s cell. ${await whyNoTakeover(w)}`);
  await learnItems(world);
  assert.ok((await lockSessions(w.app)).length, "the second worker launched a cell without holding the worker lock");
}

Then("within {int} seconds of the first worker stopping, the second worker launches a cell for item {string}", long, async function (s: number, name: string) {
  await takesOver(this, s, name);
});

Then("within {int} seconds the second worker launches a cell for item {string}", long, async function (s: number, name: string) {
  await takesOver(this, s, name);
});

Then("within {int} seconds of the first worker stopping, the second worker has polled the board", long, async function (s: number) {
  const c = ctx(this);
  started(c);
  const w = worker(this, "second");
  assert.equal(w.polledBefore ?? 0, 0, "the second worker polled the board before the first one stopped");
  await passUntil(this, "the second worker polls the board", () => w.polls > 0, { limitMs: Math.max(c.stoppedAt! + s * 1_000 - Date.now(), LEAST_LIMIT_MS), fakeMs: sinceStop(this, s) });
});

Then("the worker exits with an error saying it lost the worker lock", long, async function () {
  const c = ctx(this);
  assert.ok(w156(this).worker, "the worker never started");
  if (c.noLock) assert.fail(c.noLock);
  const s = c.single!;
  assert.ok(await tryWaitFor("the worker exits", () => s.exit !== undefined), "the worker kept running after its lock connection closed");
  assert.match(String((s.exit!.error as Error | undefined)?.message), /lost the worker lock/);
});

Then("the first worker exits with an error saying it lost the worker lock", long, async function () {
  const c = ctx(this);
  started(c);
  if (c.noLock) assert.fail(c.noLock);
  const w = worker(this, "first");
  assert.ok(await tryWaitFor("the first worker exits", () => w.exit !== undefined), "the first worker kept running after its lock connection closed");
  assert.match(String((w.exit!.error as Error | undefined)?.message), /lost the worker lock/);
});

Then("no cell starts for item {string}", function (name: string) {
  const id = p17(this).items[name];
  assert.ok(id, `item ${name} was never queued`);
  assert.deepEqual(p17(this).started.filter((env) => env.ITEM_ID === id), [], `a cell started for item ${name}`);
});

Then("the board was polled no more times after the lock connection ended", async function () {
  const c = ctx(this);
  const polls = (await board(this)).calls.filter((call) => call.method === "listEligible").length;
  assert.equal(polls, c.pollsAtLoss, `the board was polled ${polls - c.pollsAtLoss!} more time(s)`);
});

Then("the worker's process exits with a non-zero code", long, async function () {
  const c = ctx(this);
  if (c.noLock) assert.fail(c.noLock);
  const proc = c.proc!;
  assert.ok(await tryWaitFor("the worker's process exits", () => proc.code !== undefined), "the worker's process kept running after its lock connection closed");
  assert.ok(proc.code !== null && proc.code !== 0, `the worker's process exited with code ${proc.code}, signal ${proc.signal}`);
});

Then("the worker's log records that it lost the worker lock", function () {
  const out = ctx(this).proc!.output.join("");
  assert.match(out, /lost the worker lock/);
});
