// Step definitions for features/pbi-775-lock-takeover-scenarios-pass-every-time.feature.
//
// Every scenario runs one of PBI 582's takeover scenarios once through `npm run bdd:repeat`, with PBI 376's script
// steps, and reads the script's exit code and output. None is tagged @local or @serial, so CI runs them beside the suite.
//
// The faults. Each Given adds one fault to PBI775_FAULTS, a JSON list the script hands to its run. In that run the hooks
// below read it, for PBI 582's scenarios only, and do nothing when it isn't set. In the first four, the item is the one
// the Given names, and "just before the second worker takes the worker lock" is the moment the second worker's
// `pg_try_advisory_lock` goes out once the scenario has reached "the second worker takes the lock". The fault acts
// before that query is sent, and lets its holders go again if the query doesn't take the lock.
// - "moment": a session of the test's own, apart from both workers, takes the item's row lock (`select ... for update`
//   in an open transaction). It lets the lock go once the second worker's claim pick (PBI 582's PICK) has come back
//   on the second worker's connection, or once Postgres shows that connection waiting on a lock, and in any case 1
//   second on the real clock after it took the lock.
// - "through": the same, but its session holds the lock until the step "the second worker runs its first tick" has
//   ended, so until that tick has ended.
// - "from-before" and "after": the first session takes the row lock just before the second worker takes the worker
//   lock, and lets it go once the worker lock is taken. The second session has already asked for the row lock by
//   then, so Postgres hands it the lock as the first lets it go, and it holds it through the first tick.
// - "hold": the item is put on hold (item.held) just before the second worker takes the worker lock.
// - "claim-after-loss": the first worker's claim goes ahead as it did before PBI 582. Its claim transaction, which the
//   worker runs on its lock connection, is sent instead on a connection of its own with the same settings, its
//   application_name included, so Postgres ending the lock session ends neither the claim nor its row lock. PBI 582's
//   pause, which keys on that application_name, still holds the claim.
// A named session carries its name as its application_name. An unnamed one is "pbi775-row-lock-holder".
// Under any fault, the second worker's tries for the worker lock find it taken until the scenario reaches "the second
// worker takes the lock". Its standby retry runs on a clock of its own, which moves on while the first worker's tick is
// paused, so on a slow machine it could otherwise take the lock Postgres freed and claim before the first worker's tick
// has gone on: the first worker's claim then finds nothing, and a scenario under "claim-after-loss" passes.
//
// What the run says. Each run under a fault prints these bdd:repeat notes (src/bdd/repeat.ts's NOTE), which the
// script's report shows under the run, passed or failed:
// - "PBI775 row lock at takeover: <item> held|free", from the moment the second worker took the worker lock;
// - "PBI775 first tick launched: <JSON list of item names>", once "the second worker runs its first tick" has ended;
// - "PBI775 cells started: <item> <n>" and "PBI775 first worker launched: <JSON list of item names>", as the scenario
//   ends;
// - "PBI775 item <item> in the database: state <state>, lease generation <n>, lease expiry <ISO time|none>", as the
//   scenario ends, before the workers are stopped.
//
// "The failure message" of a failed run is the error its failed step reports, as cucumber-js's summary of failed
// scenarios prints it under the step. To name the item's state
// it holds "item <X>'s state is <state>"; its lease, "lease generation <n>" and "lease expiry <ISO time|none>", as the
// database held them as the scenario ended; each session that held the item's row lock by its application_name, on a
// line that says "row lock"; and with none, "no session held item <X>'s row lock".
//
// "Run i failed at one of the scenario's Then steps": run i's output in the script's report, from "run <i> of <n>
// failed" to "(end of run <i>'s output)", is read for the step or hook its summary names under each failed scenario,
// "<n>) <scenario> # <feature>:<line>". It must name at least one, and each must be a step of the named PBI 582
// scenario that comes under a Then, itself or an And or But after it. A failed hook, or a Given or a When, doesn't count.
import { After, AfterStep, Before, BeforeStep, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { NOTE } from "../../src/bdd/repeat.ts";
import { need } from "./pbi-8.steps.ts";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { ctx as p157, dbUrl } from "./pbi-157.steps.ts";
import { ctx as p376, failedRuns, repeat, REPEAT_TIMEOUT_MS } from "./pbi-376.steps.ts";

const FAULT_ENV = "PBI775_FAULTS";
const FEATURE_582 = join(process.cwd(), "features", "pbi-582-lost-lock-claims-nothing.feature");
const UNNAMED = "pbi775-row-lock-holder";
const MOMENT_MS = 1_000;
const TAKE_STEP = "the second worker takes the lock";
const FIRST_TICK_STEP = "the second worker runs its first tick";
const PICK = (text: string) => /\bfor update of i\b/i.test(text) && /\bskip locked\b/i.test(text);

type Fault =
  | { kind: "moment"; item: string }
  | { kind: "through"; item: string; name: string }
  | { kind: "from-before"; item: string; name: string }
  | { kind: "after"; item: string; name: string; after: string }
  | { kind: "hold"; item: string }
  | { kind: "claim-after-loss" };

// ---- Setting the faults, in the scenario that runs the script ----

function addFault(world: object, f: Fault): void {
  const c = p376(world);
  const faults = JSON.parse(c.env?.[FAULT_ENV] ?? "[]") as Fault[];
  faults.push(f);
  c.env = { ...c.env, [FAULT_ENV]: JSON.stringify(faults) };
}

Given("another session holds item {string}'s row lock for a moment just as the second worker takes the worker lock, in every run", function (item: string) {
  addFault(this, { kind: "moment", item });
});

Given("another session named {string} holds item {string}'s row lock through the second worker's first tick, in every run", function (name: string, item: string) {
  addFault(this, { kind: "through", item, name });
});

Given("another session named {string} holds item {string}'s row lock from just before the second worker takes the worker lock, in every run", function (name: string, item: string) {
  addFault(this, { kind: "from-before", item, name });
});

Given("another session named {string} takes item {string}'s row lock as {string} lets it go and holds it through the second worker's first tick, in every run", function (name: string, item: string, after: string) {
  addFault(this, { kind: "after", item, name, after });
});

Given("item {string} is put on hold just before the second worker takes the worker lock, in every run", function (item: string) {
  addFault(this, { kind: "hold", item });
});

Given("the first worker claims after it has lost the worker lock, in every run", function () {
  addFault(this, { kind: "claim-after-loss" });
});

// ---- When ----

When("the owner runs bdd:repeat {int} time on {string}", { timeout: REPEAT_TIMEOUT_MS }, async function (times: number, name: string) {
  await repeat(this, ["--times", String(times), "--name", name]);
});

// ---- The faults, in a run of the script ----

type Query = pg.Client["query"];
type Holder = { fault: Fault; name: string; client?: pg.Client; locked?: Promise<void>; granted: boolean; done: boolean; release: () => Promise<void> };
type Run = {
  faults: Fault[];
  armed: boolean;
  holders: Holder[];
  /** Whether a holder held each item's row lock when the second worker took the worker lock. */
  atTakeover: Map<string, boolean>;
  timers: NodeJS.Timeout[];
  /** Whether the second worker has taken the worker lock at the takeover. */
  took?: boolean;
};

let patched: { query: Query; ours: Query; emit: pg.Client["emit"]; ourEmit: pg.Client["emit"] } | undefined;
/** The first worker's lock clients, whose end and error the claim-after-loss fault keeps from the worker. */
const hidden = new WeakSet<object>();
let run: Run | undefined;
/** The connection each of the first worker's lock clients sends its open claim transaction on. */
const shadows = new WeakMap<object, Promise<pg.Client>>();
const opened: pg.Client[] = [];

const textOf = (args: unknown[]) => (typeof args[0] === "string" ? args[0] : (args[0] as { text?: string } | undefined)?.text ?? "").trim();
const appOf = (c: object) => (c as { connectionParameters?: { application_name?: string } }).connectionParameters?.application_name;
const note = (line: string) => process.stderr.write(`${NOTE}PBI775 ${line}\n`);

function faultsOfRun(): Fault[] {
  const raw = process.env[FAULT_ENV];
  return raw ? (JSON.parse(raw) as Fault[]) : [];
}

/**
 * The application_names of the sessions that this run's faults set to keep an item's row lock through the second worker's first
 * tick on purpose: the "through" and "after" holders. PBI 582's wait before that tick's claim doesn't wait for them.
 */
export function keptRowLockHolders(): string[] {
  return faultsOfRun().flatMap((f) => (f.kind === "through" || f.kind === "after" ? [f.name] : []));
}

function itemId(world: object, name: string): string {
  const id = p17(world).items[name];
  assert.ok(id, `item ${name} was never queued`);
  return id;
}

const workerOf = (world: object, name: string) => p157(world).workers.find((w) => w.name === name);
const nameOf = (world: object, id: string) => Object.entries(p17(world).items).find(([, x]) => x === id)?.[0] ?? id;

/** A session of the test's own, apart from both workers, that takes the item's row lock and keeps it until let go. */
async function holdRowLock(world: object, fault: Fault & { item: string }, name: string): Promise<Holder> {
  const client = new pg.Client({ connectionString: await dbUrl(), application_name: name });
  client.on("error", () => {});
  opened.push(client);
  await client.connect();
  const h: Holder = {
    fault, name, client, granted: false, done: false,
    release: async () => {
      if (h.done) return;
      h.done = true;
      await client.query("rollback").catch(() => {});
      await client.end().catch(() => {});
    },
  };
  await client.query("begin");
  h.locked = client.query("select id from item where id = $1 for update", [itemId(world, fault.item)]).then(() => void (h.granted = true));
  return h;
}

/** Just before the second worker's try for the worker lock goes out: the row locks and holds the faults set. */
async function beforeTake(world: object, r: Run): Promise<void> {
  for (const f of r.faults) {
    if (f.kind === "hold") await need().pool.query("update item set held = true where id = $1", [itemId(world, f.item)]);
  }
  for (const f of r.faults) {
    if (f.kind === "moment" || f.kind === "through" || f.kind === "from-before") {
      const h = await holdRowLock(world, f, f.kind === "moment" ? UNNAMED : f.name);
      await h.locked;
      r.holders.push(h);
    }
  }
  // A session that takes the lock as another lets it go asks for it now, and waits behind that one.
  for (const f of r.faults) if (f.kind === "after") r.holders.push(await holdRowLock(world, f, f.name));
}

/** Whether a holder of the test's own holds `item`'s row lock now: Postgres granted it, and it hasn't let it go. */
function heldNow(r: Run, item: string): boolean {
  return r.holders.some((h) => "item" in h.fault && h.fault.item === item && h.granted && !h.done);
}

/** Once the second worker holds the worker lock: notes who held each row lock, and sets each holder's let-go. */
async function afterTake(world: object, r: Run, secondApp: string): Promise<void> {
  const items = new Set(r.faults.flatMap((f) => ("item" in f && f.kind !== "hold" ? [f.item] : [])));
  for (const item of items) {
    const held = heldNow(r, item);
    r.atTakeover.set(item, held);
    note(`row lock at takeover: ${item} ${held ? "held" : "free"}`);
  }
  for (const h of r.holders) {
    if (h.fault.kind === "from-before") await h.release();
    if (h.fault.kind !== "moment") continue;
    r.timers.push(setTimeout(() => void h.release(), MOMENT_MS));
    // Let go once the second worker's claim pick waits on a lock, as a claim that waits for the row would. Its other
    // queries, as its board poll's update of the item, don't count.
    const poll = async () => {
      if (h.done) return;
      const waiting = await need().pool.query(
        "select query from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock'", [secondApp]).catch(() => ({ rowCount: 0, rows: [] }));
      if (waiting.rows.some((w: { query: string }) => PICK(w.query))) return h.release();
      r.timers.push(setTimeout(() => void poll(), 10));
    };
    void poll();
  }
  for (const h of r.holders) if (h.fault.kind === "after") await h.locked?.catch(() => {});
}

function patch(world: object, r: Run): void {
  const proto = pg.Client.prototype as unknown as { query: Query; emit: pg.Client["emit"] };
  const before = proto.query as (...a: unknown[]) => unknown;
  const lockClients = new WeakSet<object>();
  const claimAfterLoss = r.faults.some((f) => f.kind === "claim-after-loss");
  const ours = function (this: pg.Client, ...args: unknown[]) {
    if (typeof args.at(-1) === "function") return before.apply(this, args);
    const text = textOf(args);
    const lower = text.toLowerCase();
    const app = appOf(this);
    const second = workerOf(world, "second")?.app;
    // The second worker's try for the worker lock before the scenario has come to its takeover finds it taken. Its
    // standby retry runs on its own clock, which moves on while the first worker's tick is paused, so on a slow machine
    // it could take the freed lock and claim before the first worker's tick has gone on, and before the faults act.
    if (!r.armed && !r.took && app && app === second && lower.includes("pg_try_advisory_lock")) {
      return Promise.resolve({ command: "SELECT", rowCount: 1, rows: [{ locked: false }], fields: [] });
    }
    // The second worker's try for the worker lock, once the scenario has come to its takeover.
    if (r.armed && app && app === second && lower.includes("pg_try_advisory_lock")) {
      r.armed = false;
      return beforeTake(world, r).then(async () => {
        const res = (await before.apply(this, args)) as { rows: { locked: boolean }[] };
        if (res.rows[0]?.locked) {
          r.took = true;
          await afterTake(world, r, second);
        }
        else {
          await Promise.all(r.holders.splice(0).map((h) => h.release()));
          r.armed = true;
        }
        return res;
      });
    }
    // The second worker's claim pick: once a pick the item was among the candidates of has come back, a holder for a
    // moment lets that item's row go.
    if (app && app === second && PICK(text) && r.holders.some((h) => h.fault.kind === "moment" && !h.done)) {
      const res = before.apply(this, args);
      if (!(res instanceof Promise)) return res;
      return res.then(async (out: unknown) => {
        const ids = await candidates(text, args).catch(() => [] as string[]);
        for (const h of r.holders) {
          if (h.fault.kind === "moment" && ids.includes(itemId(world, h.fault.item))) await h.release();
        }
        return out;
      });
    }
    if (!claimAfterLoss) return before.apply(this, args);
    const first = workerOf(world, "first")?.app;
    if (app && app === first && lower.includes("pg_try_advisory_lock")) {
      lockClients.add(this);
      hidden.add(this);
    }
    if (!lockClients.has(this)) return before.apply(this, args);
    let shadow = shadows.get(this);
    if (!shadow && lower === "begin") {
      shadow = shadowOf(this);
      shadows.set(this, shadow);
    }
    if (!shadow) return before.apply(this, args);
    const ends = lower === "commit" || lower === "rollback";
    if (ends) shadows.delete(this);
    return shadow.then(async (s) => {
      try {
        return await before.apply(s, args);
      } finally {
        if (ends) await s.end().catch(() => {});
      }
    });
  } as unknown as Query;
  proto.query = ours;
  // The first worker isn't told by its lock connection that the connection ended, so its claim and its cell go ahead
  // as though it still held the lock. It hears of the loss at its next lock check, as it did before PBI 582.
  const emitBefore = proto.emit as (...a: unknown[]) => boolean;
  const emit = function (this: pg.Client, event: string | symbol, ...args: unknown[]) {
    if (claimAfterLoss && hidden.has(this) && (event === "error" || event === "end")) return true;
    return emitBefore.call(this, event, ...args);
  } as unknown as pg.Client["emit"];
  proto.emit = emit;
  patched = { query: before as unknown as Query, ours, emit: emitBefore as unknown as pg.Client["emit"], ourEmit: emit };
}

/** The items the claim pick `text` would have chosen from, had it locked none and taken more than one. */
async function candidates(text: string, args: unknown[]): Promise<string[]> {
  const values = Array.isArray(args[1]) ? args[1] : (args[0] as { values?: unknown[] } | undefined)?.values;
  const all = text.replace(/\blimit\s+1\s+for\s+update\s+of\s+i\s+skip\s+locked\b/i, "");
  assert.notEqual(all, text, `the claim pick no longer ends "limit 1 for update of i skip locked": ${text}`);
  return (await need().pool.query<{ id: string }>(all, values)).rows.map((r) => r.id);
}

/** A new connection with `client`'s settings, its application_name included. */
async function shadowOf(client: object): Promise<pg.Client> {
  const p = (client as { connectionParameters: pg.ClientConfig & { application_name?: string } }).connectionParameters;
  const c = new pg.Client({ user: p.user, password: p.password, host: p.host, port: p.port, database: p.database, application_name: p.application_name });
  c.on("error", () => {});
  opened.push(c);
  await c.connect();
  return c;
}

Before({ tags: "@pbi-582" }, function () {
  const faults = faultsOfRun();
  if (!faults.length || patched) return;
  process.stderr.write(`PBI775: this run's faults are ${JSON.stringify(faults)}\n`);
  run = { faults, armed: false, holders: [], atTakeover: new Map(), timers: [] };
  patch(this, run);
});

BeforeStep({ tags: "@pbi-582" }, function ({ pickleStep }) {
  if (run && pickleStep.text === TAKE_STEP) run.armed = true;
});

AfterStep({ tags: "@pbi-582" }, async function ({ pickleStep }) {
  if (!run || pickleStep.text !== FIRST_TICK_STEP) return;
  const launched = workerOf(this, "second")?.launched ?? [];
  note(`first tick launched: ${JSON.stringify(launched.map((id) => nameOf(this, id)))}`);
  await Promise.all(run.holders.filter((h) => h.fault.kind === "through" || h.fault.kind === "after").map((h) => h.release()));
});

After({ tags: "@pbi-582" }, async function () {
  if (!run) return;
  const r = run;
  run = undefined;
  for (const [name, id] of Object.entries(p17(this).items)) {
    note(`cells started: ${name} ${p17(this).started.filter((env) => env.ITEM_ID === id).length}`);
    const row = (await need().pool.query<{ state: string; g: number; e: Date | null }>(
      "select state, lease_generation as g, lease_expires as e from item where id = $1", [id]).catch(() => ({ rows: [] }))).rows[0];
    if (row) note(`item ${name} in the database: state ${row.state}, lease generation ${row.g}, lease expiry ${row.e ? row.e.toISOString() : "none"}`);
  }
  note(`first worker launched: ${JSON.stringify((workerOf(this, "first")?.launched ?? []).map((id) => nameOf(this, id)))}`);
  for (const t of r.timers) clearTimeout(t);
  await Promise.all(r.holders.map((h) => h.release()));
  if (patched) {
    const proto = pg.Client.prototype as unknown as { query: Query };
    if (proto.query === patched.ours) proto.query = patched.query;
    const withEmit = pg.Client.prototype as unknown as { emit: pg.Client["emit"] };
    if (withEmit.emit === patched.ourEmit) withEmit.emit = patched.emit;
    patched = undefined;
  }
  await Promise.all(opened.splice(0).map((c) => c.end().catch(() => {})));
});

// ---- Reading the script's report ----

function result(world: object) {
  const r = p376(world).result;
  assert.ok(r, "the script never ran");
  return r;
}

/** Run i's part of the script's report: from its "run <i> of <n>" line to the next run's, or to the count at the end. */
function runPart(out: string, i: number): string {
  const lines = out.split("\n");
  const start = lines.findIndex((l) => new RegExp(`^run ${i} of \\d+ (passed|failed)\\b`).test(l));
  assert.ok(start >= 0, `the script's report has no run ${i}:\n${out}`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^run \d+ of \d+ (passed|failed)\b/.test(l) || /^\d+ of \d+ runs passed\b/.test(l));
  return [lines[start], ...(end < 0 ? rest : rest.slice(0, end))].join("\n");
}

/** The PBI775 notes of run i, each without its prefix. */
function notesOf(world: object, i: number): string[] {
  const part = runPart(result(world).out, i);
  const tag = `${NOTE}PBI775 `;
  return part.split("\n").flatMap((l) => {
    if (l.includes(tag)) return [l.slice(l.indexOf(tag) + tag.length).trim()];
    // A passed run's notes are said without their prefix.
    if (l.startsWith("PBI775 ")) return [l.slice("PBI775 ".length).trim()];
    return [];
  });
}

function noteValue(world: object, i: number, prefix: string): string {
  const n = notesOf(world, i).filter((x) => x.startsWith(prefix)).at(-1);
  assert.ok(n !== undefined, `run ${i} says nothing of "${prefix}":\n${runPart(result(world).out, i)}`);
  return n.slice(prefix.length).trim();
}

function firstTick(world: object, i: number): string[] {
  return JSON.parse(noteValue(world, i, "first tick launched:")) as string[];
}

/**
 * The error each failed step of run i reports. cucumber-js's summary lists each failed scenario as "<n>) <name> #
 * <feature>:<line>", with the failed step or hook on the next line and its error on the lines under it, indented further.
 */
function failureMessage(world: object, i: number): string {
  const r = result(world);
  assert.ok(failedRuns(r.out).includes(i), `the script doesn't name run ${i} as failed:\n${r.out}`);
  const lines = runPart(r.out, i).split("\n");
  const indent = (l: string) => /^\s*/.exec(l)![0].length;
  const messages: string[] = [];
  for (let k = 0; k < lines.length - 1; k++) {
    if (!/^\s*\d+\) .*# \S+\.feature:\d+\s*$/.test(lines[k])) continue;
    const step = indent(lines[k + 1]);
    const msg: string[] = [];
    for (k += 2; k < lines.length && (!lines[k].trim() || indent(lines[k]) > step); k++) msg.push(lines[k].trim());
    k--;
    messages.push(msg.join("\n").trim());
  }
  assert.ok(messages.length, `run ${i}'s output names no failed scenario:\n${lines.join("\n")}`);
  return messages.join("\n");
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ---- Then ----

Then("in run {int} the second worker's first tick launched a cell for item {string}", function (i: number, item: string) {
  const got = firstTick(this, i);
  assert.ok(got.includes(item), `in run ${i} the second worker's first tick launched cells for ${JSON.stringify(got)}, none for item ${item}`);
});

Then("in run {int} the second worker's first tick launched cells for items {string} and {string}", function (i: number, a: string, b: string) {
  const got = firstTick(this, i);
  const missing = [a, b].filter((x) => !got.includes(x));
  assert.deepEqual(missing, [], `in run ${i} the second worker's first tick launched cells for ${JSON.stringify(got)}`);
});

Then("in run {int} another session held item {string}'s row lock when the second worker took the worker lock", function (i: number, item: string) {
  const states = notesOf(this, i).filter((n) => n.startsWith(`row lock at takeover: ${item} `));
  assert.ok(states.length, `run ${i} says nothing of item ${item}'s row lock when the second worker took the worker lock:\n${runPart(result(this).out, i)}`);
  assert.ok(states.at(-1)!.endsWith(" held"), `in run ${i} no other session held item ${item}'s row lock when the second worker took the worker lock`);
});

Then("in run {int} exactly one cell started for item {string}", function (i: number, item: string) {
  const n = Number(noteValue(this, i, `cells started: ${item}`));
  assert.equal(n, 1, `in run ${i} ${n} cells started for item ${item}`);
});

Then("in run {int} the first worker launched no cell for item {string}", function (i: number, item: string) {
  const got = JSON.parse(noteValue(this, i, "first worker launched:")) as string[];
  assert.ok(!got.includes(item), `in run ${i} the first worker launched a cell for item ${item}`);
});

Then("run {int}'s failure message says the second worker's first tick launched no cell for item {string}", function (i: number, item: string) {
  const m = failureMessage(this, i);
  assert.match(m, new RegExp(`the second worker's first tick launched no cell for item ${esc(item)}\\b`, "i"), `run ${i}'s failure message:\n${m}`);
});

Then("run {int}'s failure message names item {string}'s state, {string}", function (i: number, item: string, state: string) {
  const m = failureMessage(this, i);
  assert.match(m, new RegExp(`item ${esc(item)}'s state is ${esc(state)}\\b`, "i"), `run ${i}'s failure message doesn't name item ${item}'s state, ${state}:\n${m}`);
});

Then("run {int}'s failure message names item {string}'s lease generation and lease expiry, as the database held them when the run failed", function (i: number, item: string) {
  const db = /^state \S+, lease generation (\d+), lease expiry (\S+)$/.exec(noteValue(this, i, `item ${item} in the database:`));
  assert.ok(db, `run ${i} doesn't say how the database held item ${item}`);
  const m = failureMessage(this, i);
  assert.match(m, new RegExp(`lease generation ${db[1]}\\b`, "i"), `run ${i}'s failure message doesn't name item ${item}'s lease generation, ${db[1]}:\n${m}`);
  assert.ok(m.toLowerCase().includes(`lease expiry ${db[2].toLowerCase()}`), `run ${i}'s failure message doesn't name item ${item}'s lease expiry, ${db[2]}:\n${m}`);
});

Then("run {int}'s failure message names the session {string} as one that held item {string}'s row lock", function (i: number, session: string, item: string) {
  const m = failureMessage(this, i);
  const named = new RegExp(`(^|[^\\w-])${esc(session)}($|[^\\w-])`);
  const lines = m.split("\n").filter((l) => /row lock/i.test(l) && named.test(l));
  assert.ok(lines.length, `run ${i}'s failure message doesn't name the session "${session}" as one that held item ${item}'s row lock:\n${m}`);
});

Then("run {int}'s failure message says no session held item {string}'s row lock", function (i: number, item: string) {
  const m = failureMessage(this, i);
  assert.match(m, new RegExp(`no session held item ${esc(item)}'s row lock`, "i"), `run ${i}'s failure message:\n${m}`);
});

/** The steps of PBI 582's scenario `name` that come under a Then, as "<keyword> <text>". */
function thenSteps(name: string): Set<string> {
  const lines = readFileSync(FEATURE_582, "utf8").split("\n").map((l) => l.trim());
  const start = lines.findIndex((l) => l === `Scenario: ${name}`);
  assert.ok(start >= 0, `PBI 582's feature file has no scenario "${name}"`);
  const steps = new Set<string>();
  let section = "";
  for (const l of lines.slice(start + 1)) {
    if (/^(Scenario|Scenario Outline|Rule|Feature|Examples):/.test(l) || l.startsWith("@")) break;
    const m = /^(Given|When|Then|And|But)\s+(.*)$/.exec(l);
    if (!m) continue;
    if (m[1] !== "And" && m[1] !== "But") section = m[1];
    if (section === "Then") steps.add(`${m[1]} ${m[2]}`);
  }
  assert.ok(steps.size, `PBI 582's scenario "${name}" has no Then step`);
  return steps;
}

/**
 * The steps and hooks a run's output names as failed, without cucumber-js's "# location" after each. Its summary lists
 * each failed scenario as "<n>) <name> # <feature>:<line>", with the step or hook that failed on the next line.
 */
function failedSteps(output: string): string[] {
  return [...output.matchAll(/^[ \t]*\d+\) .*# \S+\.feature:\d+[ \t]*\r?\n[ \t]*(.*?)(?:[ \t]+#[ \t].*)?$/gm)].map((m) => m[1].replace(/^[✖✔?-]\s*/, "").trim());
}

Then("run {int} failed at one of the scenario's Then steps", function (i: number) {
  const r = result(this);
  const name = /^Running "(.*)" \d+ times?, one run after another\.$/m.exec(r.out)?.[1];
  assert.ok(name, `the script doesn't say which scenario it ran:\n${r.out}`);
  const thens = thenSteps(name);
  assert.ok(failedRuns(r.out).includes(i), `the script doesn't name run ${i} as failed:\n${r.out}`);
  const o = runPart(r.out, i);
  const at = failedSteps(o);
  assert.ok(at.length, `run ${i}'s output marks no step as failed:\n${o}`);
  const off = at.filter((s) => !thens.has(s));
  assert.deepEqual(off, [], `run ${i} failed at ${JSON.stringify(off)}, not at a Then step of "${name}":\n${o}`);
});
