// #376's "first-keeps-working" fault, set in the process the workers run in. Since #661 that is #157's worker host
// (features/fixtures/pbi-157-worker-host.ts), so the fault lives here, where the host can set it, and
// features/steps/pbi-376.steps.ts tells the host to.
//
// The first worker's lock client swallows its own error and end, and answers queries once dead. The worker also asks
// Postgres through its pool whether its lock session still holds the lock (PBI 435), so the first worker's pool clients
// answer that question for the lock session as Postgres would were the session still alive: it holds the lock. Without
// that, the worker hears of its lost lock from the pool and stops, and the fault is gone. PBI 571's "lets the news
// through" fault undoes one of those three for the run: `through`.
// The lock session is known by its pid from its first lock query, not from its error or end: those reach the client
// late (PBI 435), and a pool check in between would hear the truth. Any lock-client query that fails is swallowed the
// same way and marks the client dead, as when the timed check's `select 1` is under way when Postgres ends the session.
// Claims run on the lock client (PBI 582), so a dead lock client sends every query but its lock queries and the
// check's `select 1` to a stand-in client on the same database, opened once. The first worker then still claims and
// commits under the fault, as it did through the pool before, and the takeover still fails as the fault means it to.
import pg from "pg";

export type NewsWay = "error" | "end" | "pg_locks";
type Patched = { query: pg.Client["query"]; emit: pg.Client["emit"] };

/** Whether the fault answers `text` on a dead lock client itself rather than through its stand-in. */
function deadLockQuery(text: string): boolean {
  return text.includes("advisory") || text.trim() === "select 1";
}

/** Sets the fault on every pg client of this process for the worker whose app `firstApp` names, and gives back its undo. */
export function keepFirstWorking(firstApp: () => string | undefined, through?: NewsWay): () => Promise<void> {
  const proto = pg.Client.prototype as unknown as Patched;
  const original: Patched = { query: proto.query, emit: proto.emit };
  const standIns: Promise<pg.Client>[] = [];
  const lockClients = new WeakSet<object>();
  const dead = new WeakSet<object>();
  const lockPids = new Set<number>();
  const deadAnswer = { rows: [{ locked: false }], rowCount: 1 };
  const standInOf = new WeakMap<object, Promise<pg.Client>>();
  const standIn = (c: pg.Client): Promise<pg.Client> => {
    let s = standInOf.get(c);
    if (!s) {
      const params = (c as unknown as { connectionParameters: pg.ClientConfig }).connectionParameters;
      // pg keeps `password` non-enumerable on both the client and its parameters, so a spread drops it; pass it on.
      const password = (c as unknown as { password?: pg.ClientConfig["password"] }).password ?? params.password;
      const sub = new pg.Client({ ...params, password });
      sub.on("error", () => {});
      s = sub.connect().then(() => sub);
      standInOf.set(c, s);
      standIns.push(s);
    }
    return s;
  };
  proto.query = function (this: pg.Client, ...args: unknown[]) {
    const text = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string } | undefined)?.text ?? "";
    const app = (this as unknown as { connectionParameters?: { application_name?: string } }).connectionParameters?.application_name;
    if (app && app === firstApp() && text.includes("pg_try_advisory_lock")) {
      lockClients.add(this);
      const own = (this as unknown as { processID?: number | null }).processID;
      if (own) lockPids.add(own);
    }
    if (dead.has(this)) {
      const cb = args.find((a) => typeof a === "function");
      if (deadLockQuery(text) || cb) return Promise.resolve(deadAnswer);
      return standIn(this).then((s) => (original.query as (...a: unknown[]) => Promise<unknown>).apply(s, args));
    }
    const values = Array.isArray(args[1]) ? args[1] : (args[0] as { values?: unknown[] } | undefined)?.values;
    const pid = Number(values?.[0]);
    if (through !== "pg_locks" && app && app === firstApp() && text.includes("pg_locks") && text.includes("pid = $1") && lockPids.has(pid)) {
      const held = { rows: [{ "?column?": 1 }], rowCount: 1 };
      const cb = args.find((a) => typeof a === "function") as ((e: Error | null, r: unknown) => void) | undefined;
      if (cb) return void setImmediate(() => cb(null, held));
      return Promise.resolve(held);
    }
    const out = (original.query as (...a: unknown[]) => unknown).apply(this, args);
    if (!lockClients.has(this) || !(out instanceof Promise)) return out;
    return out.catch((e: unknown) => {
      dead.add(this);
      // Let through, a failed query is an error on the lock connection the worker hears of.
      if (through === "error") throw e;
      return deadAnswer;
    });
  } as pg.Client["query"];
  proto.emit = function (this: pg.Client, event: string | symbol, ...args: unknown[]) {
    if (lockClients.has(this) && (event === "error" || event === "end")) {
      dead.add(this);
      if (through !== event) return true;
    }
    return (original.emit as (...a: unknown[]) => boolean).call(this, event, ...args);
  } as pg.Client["emit"];
  return async () => {
    proto.query = original.query;
    proto.emit = original.emit;
    await Promise.all(standIns.map((s) => s.then((c) => c.end()).catch(() => {})));
  };
}
