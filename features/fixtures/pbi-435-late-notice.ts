// #435's late lock-loss notice, set in the process the first worker runs in. For #435's own scenarios and #581's
// @ac-1/@ac-3 that is the test process (features/steps/pbi-435.steps.ts sets it). Since #661 #157's workers run in
// #157's worker host (features/fixtures/pbi-157-worker-host.ts), so for #157's scenarios the host sets it, as it sets
// #376's first-keeps-working (features/fixtures/pbi-376-first-keeps-working.ts).
//
// The first worker's lock client, the one of its clients that tried for the worker lock, gets its "error" and "end"
// events, and the failure of any query it sent, only `lateMs()` real milliseconds after the lock loss, `lostAt()`.
// Before the loss, as when the worker stops cleanly, its notices go through at once and aren't recorded.
//
// The fault keeps a record, so a run can check that it took hold (#661): whether it found the first worker's lock
// client, and the times each notice reached that client. A notice that reached it sooner than `lateMs()` after the
// loss means the fault didn't hold: lateProblem() says so.
import pg from "pg";

type Patched = { query: pg.Client["query"]; emit: pg.Client["emit"] };

/** What the fault saw: whether it found the first worker's lock client, and each notice it let reach that client. */
export type LateRecord = { lateMs?: number; lostAt?: number; lockClient: boolean; heard: { what: string; at: number }[] };

/** What a run's check needs of a late notice: its record, and the undo that hands any notice still held over at once. */
export type LateNotice = { record: LateRecord; undo(): void };

/** How much sooner than set a notice may reach the client, for timer slack, before the check calls it early. */
const SLACK_MS = 50;

/** Sets the fault on every pg client of this process, for the worker whose app `firstApp` names. */
export function delayNotice(firstApp: () => string | undefined, lateMs: () => number | undefined, lostAt: () => number | undefined): LateNotice {
  const proto = pg.Client.prototype as unknown as Patched;
  const original: Patched = { query: proto.query, emit: proto.emit };
  const lockClients = new WeakSet<object>();
  const held: { timer: NodeJS.Timeout; fire: () => void }[] = [];
  const record: LateRecord = { lockClient: false, heard: [] };
  let undone = false;
  /** The real milliseconds left until the first worker may hear of the loss: 0 until the loss, or with no delay set. */
  const left = () => {
    const late = lateMs();
    const at = lostAt();
    if (!late || at === undefined) return 0;
    return Math.max(at + late - Date.now(), 0);
  };
  const heard = (what: string) => {
    if (undone || lostAt() === undefined) return;
    record.lateMs = lateMs();
    record.lostAt = lostAt();
    record.heard.push({ what, at: Date.now() });
  };
  proto.query = function (this: pg.Client, ...args: unknown[]) {
    const text = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string } | undefined)?.text ?? "";
    const app = (this as unknown as { connectionParameters?: { application_name?: string } }).connectionParameters?.application_name;
    if (app && app === firstApp() && text.includes("pg_try_advisory_lock")) {
      lockClients.add(this);
      record.lockClient = true;
    }
    const r = (original.query as (...a: unknown[]) => unknown).apply(this, args);
    if (!lockClients.has(this) || !(r instanceof Promise)) return r;
    return r.catch(async (e: unknown) => {
      const ms = left();
      if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
      heard("a failed query");
      throw e;
    });
  } as pg.Client["query"];
  proto.emit = function (this: pg.Client, event: string | symbol, ...args: unknown[]) {
    const mine = lockClients.has(this) && (event === "error" || event === "end");
    const ms = mine ? left() : 0;
    if (!ms) {
      if (mine) heard(String(event));
      return (original.emit as (...a: unknown[]) => boolean).call(this, event, ...args);
    }
    let done = false;
    const fire = () => {
      if (done) return;
      done = true;
      heard(String(event));
      (original.emit as (...a: unknown[]) => boolean).call(this, event, ...args);
    };
    held.push({ timer: setTimeout(fire, ms), fire });
    return true;
  } as pg.Client["emit"];
  return {
    record,
    undo() {
      if (undone) return;
      // A notice handed over here, once the scenario has ended, isn't one the run heard: it's left out of the record.
      undone = true;
      proto.query = original.query;
      proto.emit = original.emit;
      for (const h of held) {
        clearTimeout(h.timer);
        h.fire();
      }
      held.length = 0;
    },
  };
}

/**
 * Why the run's late notice didn't hold, or undefined when it did: the loss came and the fault never found the first
 * worker's lock client, or a notice reached that client sooner after the loss than the delay set.
 */
export function lateProblem(r: LateRecord | undefined, lateMs: number, lostAt: number | undefined): string | undefined {
  const s = lateMs / 1_000;
  if (!r) return `the first worker was to hear of its lost lock ${s} seconds late, and no late notice was set in the process it ran in`;
  if (lostAt === undefined) return undefined;
  if (!r.lockClient) return `the first worker was to hear of its lost lock ${s} seconds late, and the late notice never found its lock client`;
  const early = r.heard.find((h) => h.at < lostAt + lateMs - SLACK_MS);
  if (early) {
    return `the first worker heard of its lost lock by ${early.what} ${early.at - lostAt} ms after the loss, sooner than the ${s} seconds late it was set to`;
  }
  return undefined;
}
