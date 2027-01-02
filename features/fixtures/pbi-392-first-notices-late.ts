// #392's "first-notices-late" fault, set in the process the workers run in, #157's worker host
// (features/fixtures/pbi-157-worker-host.ts). features/steps/pbi-376.steps.ts tells the host to set it, and when the
// first worker may hear.
//
// From the lock loss until hear() is called, the first worker hears nothing of it. Its lock client's "error" and "end"
// are kept back, the lock check's `select 1` on that client is answered, and the worker's question to Postgres through
// its pool, whether its lock session still holds the lock (PBI 435), is answered that it does. hear() then hands over
// each notice kept back, in order, and later ones go straight through. So the fault is an order of events, with no
// number of seconds in it, unlike #435's late notice (features/fixtures/pbi-435-late-notice.ts).
// A claim on the dead lock client fails, as it does in a worker that hasn't heard yet, so the first worker polls its
// board meanwhile but claims nothing, unlike under #376's "first-keeps-working".
import pg from "pg";

type Patched = { query: pg.Client["query"]; emit: pg.Client["emit"] };

/** What the test process needs of the fault: the call that lets the first worker hear, and the undo. */
export type HeldNotice = {
  /** Lets the first worker hear of its lost lock. Throws when the fault kept nothing from it, as it never took hold. */
  hear(): void;
  undo(): void;
};

/** Sets the fault on every pg client of this process, for the worker whose app `firstApp` names. `lost` says whether the lock loss has come. */
export function holdNotice(firstApp: () => string | undefined, lost: () => boolean): HeldNotice {
  const proto = pg.Client.prototype as unknown as Patched;
  const original: Patched = { query: proto.query, emit: proto.emit };
  const lockClients = new WeakSet<object>();
  const lockPids = new Set<number>();
  const kept: (() => void)[] = [];
  let heard = false;
  const keeping = () => lost() && !heard;
  proto.query = function (this: pg.Client, ...args: unknown[]) {
    const text = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string } | undefined)?.text ?? "";
    const c = this as unknown as { connectionParameters?: { application_name?: string }; processID?: number | null };
    const app = c.connectionParameters?.application_name;
    const first = app !== undefined && app === firstApp();
    if (first && text.includes("pg_try_advisory_lock")) {
      lockClients.add(this);
      if (c.processID) lockPids.add(c.processID);
    }
    const answer = { rows: [{ "?column?": 1 }], rowCount: 1 };
    const cb = args.find((a) => typeof a === "function") as ((e: Error | null, r: unknown) => void) | undefined;
    if (keeping() && first && text.includes("pg_locks") && text.includes("pid = $1")) {
      const values = Array.isArray(args[1]) ? args[1] : (args[0] as { values?: unknown[] } | undefined)?.values;
      if (lockPids.has(Number(values?.[0]))) {
        if (cb) return void setImmediate(() => cb(null, answer));
        return Promise.resolve(answer);
      }
    }
    const out = (original.query as (...a: unknown[]) => unknown).apply(this, args);
    if (!lockClients.has(this) || text.trim() !== "select 1" || !(out instanceof Promise)) return out;
    return out.catch((e: unknown) => {
      if (keeping()) return answer;
      throw e;
    });
  } as pg.Client["query"];
  proto.emit = function (this: pg.Client, event: string | symbol, ...args: unknown[]) {
    const emit = () => (original.emit as (...a: unknown[]) => boolean).call(this, event, ...args);
    if (!keeping() || !lockClients.has(this) || (event !== "error" && event !== "end")) return emit();
    kept.push(emit);
    return true;
  } as pg.Client["emit"];
  const handOver = () => {
    heard = true;
    for (const emit of kept.splice(0)) emit();
  };
  return {
    hear() {
      if (!lockPids.size) throw new Error("the first-notices-late fault never found the first worker's lock client");
      handOver();
    },
    undo() {
      proto.query = original.query;
      proto.emit = original.emit;
      handOver();
    },
  };
}
