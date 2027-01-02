// Step definitions for features/pbi-1732-daily-backup.feature, pbi-1732-backup-on-floor.feature and
// pbi-1732-restore-backup.feature. The Configuration page's scenarios reuse PBI 175's and PBI 176's steps on PBI 8's
// shared test database. Every other factory here has a database of its own on that server, copied from a migrated
// template, a blob account of its own (features/support/blob-account.ts) and a backup folder in the temp directory.
//
// The contract these steps read:
// - The setting is "backup folder", key and wip_policy column `backup_folder`, null while none is set. It takes a full
//   path, or nothing to clear it, through changeSetting() as every runtime setting does.
// - backUpIfDue() (src/backup/backup.ts) writes one backup if one is due at `now()`. It opens every file it writes in
//   the folder through `createFile`, reads the blobs through the account's connection string, and records each try,
//   which backupTries() (src/store/backups.ts) gives back. A failed backup doesn't make it throw. The worker runs it on a
//   loop of its own, counted in the worker's `runs` as BACKUP_JOB, when it's given `backup`.
// - A finished backup is one file named as FINISHED below reads it. No other file the factory writes has such a name.
//   It's gzipped, and the database's text is readable in it once it's unzipped, so a step can search it.
// - The restore command is `npm run restore -- <backup's file name> --folder <backup folder>`, with the database in
//   FACTORY_DB_URI and the blob account in FACTORY_BLOB. It exits 0 once all is restored. Otherwise it exits with
//   another code, says why, and has changed nothing. A database with no tables gets them from it.
// - The Floor says one of "Backups are off", "No backup has been made yet" and "Last good backup: <time>, <size>", the
//   time as localTime() writes it and the size in B, KB, MB or GB. Its warnings are banners (role="alert"): "The last
//   good backup is more than 2 days old", and "The last backup failed" with the reason. With backups off it has none.
// - The runbook is a file in docs/superpowers/runbooks with a heading that names both a backup and restoring it.
//
// A Given or When only sets up and records, so missing behaviour shows as a failed Then.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { fork, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import pg from "pg";
import { fakeBacklog, fakeRepoHost } from "../../src/adapters/fake.ts";
import { apiApp } from "../../src/api/main.ts";
import { backUpIfDue, BACKUP_JOB, type BackupDeps } from "../../src/backup/backup.ts";
import { createBff } from "../../src/bff/app.ts";
import { hashSessionId, newSessionId, pgSessions, SESSION_COOKIE } from "../../src/bff/session.ts";
import { changeSetting } from "../../src/http/configuration.ts";
import { tick } from "../../src/scheduler/scheduler.ts";
import { backupTries, type BackupTry } from "../../src/store/backups.ts";
import { createPool, migrate } from "../../src/store/db.ts";
import { waitFor } from "../../src/testing/wait.ts";
import { startWorker, type Worker } from "../../src/worker/main.ts";
import { heldFile, onFullDisk, type HeldFile } from "../support/backup-files.ts";
import { blobAccount, type BlobAccount } from "../support/blob-account.ts";
import { callApi, renderPage, TEST_AUDIENCE, TEST_ISSUER, testBearer } from "../support/split-services.ts";
import { ctx as p175, text } from "./pbi-175.steps.ts";
import { long, testDb } from "./pbi-8.steps.ts";

const REPO = process.cwd();
const FINISHED = /^factory-backup-\d{8}T\d{6}Z\.gz$/;
/** A finished backup's name from before any the factory writes here. */
const OLDEST_NAME = "factory-backup-20200101T030000Z.gz";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = new Date("2027-03-02T03:00:00Z");
/** "03:00 on 2 March 2027", in a step's pattern, as two groups that when() reads. */
const WHEN = String.raw`(\d\d:\d\d) on (\d+) March 2027`;
/** Cucumber hands the day over as a number. */
const march = (day: number) => `2027-03-${String(day).padStart(2, "0")}`;
const when = (time: string, day: number) => new Date(`${march(day)}T${time}:00Z`);
const re = (s: string) => new RegExp(`^${s}$`);

type Factory = { name: string; url: string; pool: pg.Pool; blob: BlobAccount };
type Rows = Record<string, unknown[]>;
type Held = { rows: Rows; blobs: Map<string, string> };
type Written = { name: string; hash: string };
type Seen = { text: string; alerts: string[] };

type Ctx = {
  factories: Factory[];
  dirs: string[];
  /** The factory that makes the backups, and the one a backup is restored into. */
  f?: Factory;
  target?: Factory;
  folder?: string;
  /** The factory's clock. */
  now: Date;
  /** Each good backup the factory wrote, oldest first. */
  written: Written[];
  /** The owner's own files in the folder: each path's bytes, or a folder's. */
  owned: Map<string, string>;
  /** What backUpIfDue threw, which it never should. */
  thrown: unknown[];
  /** How many backups each of the last checks wrote. */
  checks: number[];
  held?: HeldFile;
  running?: Promise<void>;
  worker?: Worker;
  item?: string;
  run?: string;
  cell?: { stopped: string[]; started: number; renewError?: unknown; duringBackup: boolean };
  claim?: { state: string; whileHeld: boolean };
  looked?: { whileHeld: boolean; names: string[] };
  triesAtClear?: number;
  /** What the factory held just before each backup. */
  taken: Held[];
  targetBefore?: Held;
  restored?: { code: number | null; out: string };
  tickError?: unknown;
  floors: Seen[];
  people: { subject: string; session: string; token: string }[];
  visits: { before?: number; after?: number; says?: string };
  section?: string;
};

function ctx(world: object): Ctx {
  const w = world as { pbi1732?: Ctx };
  w.pbi1732 ??= { factories: [], dirs: [], now: T0, written: [], owned: new Map(), thrown: [], checks: [], taken: [], floors: [], people: [], visits: {} };
  return w.pbi1732;
}

Before({ tags: "@pbi-1732 and @db", ...long }, async function () {
  const d = await testDb();
  assert.ok(d, "src/store/test-db.ts doesn't exist");
  await d.pool.query('truncate item, event, backlog_source, repo, "user", override cascade');
  ctx(this);
});

After({ tags: "@pbi-1732", ...long }, async function () {
  const c = ctx(this);
  c.held?.release();
  await c.running;
  await c.worker?.stop();
  await p175(this).close?.();
  const server = c.factories.length ? (await testDb())! : undefined;
  for (const f of c.factories) {
    await f.pool.end();
    await server!.pool.query(`drop database if exists ${f.name} with (force)`);
    await f.blob.close();
  }
  for (const d of c.dirs) rmSync(d, { recursive: true, force: true });
});

// ---- factories ----

let template: Promise<string> | undefined;

/** The shared test server's address for its database `name`. Its host can be a socket directory, which URL can't parse. */
function urlOf(server: string, name: string): string {
  const [path, query] = server.split("?");
  return `${path!.slice(0, path!.lastIndexOf("/"))}/${name}${query ? `?${query}` : ""}`;
}

async function serverDb(): Promise<{ pool: pg.Pool; url: string }> {
  return (await testDb()) as unknown as { pool: pg.Pool; url: string };
}

/** A database as a local migrate leaves it, before any board or owner is added, which each factory's is copied from. */
async function templateDb(): Promise<string> {
  const d = await serverDb();
  const name = `pbi1732_template_${randomUUID().slice(0, 8)}`;
  await d.pool.query(`create database ${name}`);
  const pool = createPool(urlOf(d.url, name));
  await migrate(pool);
  await pool.query("create table probe_runs (id serial primary key, at timestamptz not null default now())");
  await pool.end();
  return name;
}

async function factory(c: Ctx, tables = true): Promise<Factory> {
  const d = await serverDb();
  const name = `pbi1732_${randomUUID().slice(0, 8)}`;
  await d.pool.query(`create database ${name}${tables ? ` template ${await (template ??= templateDb())}` : ""}`);
  const url = urlOf(d.url, name);
  const f = { name, url, pool: createPool(url), blob: await blobAccount() };
  c.factories.push(f);
  return f;
}

const src = (c: Ctx): Factory => {
  assert.ok(c.f, "no factory was set up");
  return c.f;
};
const target = (c: Ctx): Factory => {
  assert.ok(c.target, "no factory to restore into was set up");
  return c.target;
};
const folderOf = (c: Ctx): string => {
  assert.ok(c.folder, "no backup folder was set up");
  return c.folder;
};

async function person(pool: pg.Pool, subject: string, role: string, addedBy: string | null = null): Promise<string> {
  return (await pool.query<{ id: string }>(
    `insert into "user" (issuer, subject, github_login, role, product_owner, added_by) values ($1, $2, $2, $3, $3 = 'owner', $4) returning id`,
    [TEST_ISSUER, subject, role, addedBy])).rows[0]!.id;
}

/** What migrate and the first start add to a new install: the board, the repo, the owner and a probe row. */
async function install(f: Factory): Promise<{ source: string; repo: string; owner: string }> {
  const repo = (await f.pool.query<{ id: string }>("insert into repo (host_adapter, url) values ('fake', 'https://github.com/factory-test/pbi-1732') returning id")).rows[0]!.id;
  const source = (await f.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'board:pbi-1732') returning id")).rows[0]!.id;
  await f.pool.query("insert into probe_runs default values");
  return { source, repo, owner: await person(f.pool, "pia", "owner") };
}

async function move(pool: pg.Pool, item: string, from: string, to: string, at?: Date): Promise<void> {
  await pool.query(
    "insert into event (actor, actor_id, item_id, kind, payload, at) values ('system', 'seed', $1, 'transition', $2, coalesce($3, clock_timestamp()))",
    [item, JSON.stringify({ from, to, event: "seeded" }), at ?? null]);
}

async function newItem(f: Factory, externalId: string, title: string, state: string): Promise<{ id: string; run: string }> {
  const id = (await f.pool.query<{ id: string }>(
    `insert into item (source_id, external_id, title, state, backlog_rank, repo, final_stage)
     select id, $1, $2, $3, 0, 'factory-test/pbi-1732', case when $3 = 'Done' then 'Done' end from backlog_source returning id`, [externalId, title, state])).rows[0]!.id;
  // Pinned to a commit already, so a claim asks neither a board nor a repo host about it.
  const run = (await f.pool.query<{ id: string }>(
    `insert into run (item_id, run_number, next_stage, repo_id, config_sha, sop_version, ended_at)
     select $1, 1, 'understand', id, 'feed1732', 'default@1', case when $2 = 'Done' then now() end from repo returning id`, [id, state])).rows[0]!.id;
  return { id, run };
}

/** A factory that holds something of every kind a backup must bring back. Its seeded events are all in the past. */
async function fullFactory(c: Ctx): Promise<Factory> {
  const f = c.f = await factory(c);
  const { owner } = await install(f);
  await person(f.pool, "otto", "operator", owner);
  await f.pool.query("update wip_policy set wip_max = 3, daily_budget = 12.5, effort = 'high'");
  await changeSetting(f.pool, owner, "review_capacity", "5", "More reviews at once.");
  for (const [n, title, state, steps] of [
    ["1", "An item that \"shipped\", with a \\ and a 猫", "Done", ["Eligible", "Queued", "InProgress", "InReview", "Accepted", "Done"]],
    ["2", "An item in review", "InReview", ["Eligible", "Queued", "InProgress", "InReview"]],
  ] as const) {
    const { id, run } = await newItem(f, n, title, state);
    for (let i = 1; i < steps.length; i++) await move(f.pool, id, steps[i - 1]!, steps[i]!, new Date(Date.UTC(2026, 10, 7, Number(n), i)));
    for (const [stage, attempt] of [["understand", 1], ["red", 1], ["red", 2]] as const) {
      const transcript = `transcripts/${run}/${stage}-${attempt}.jsonl`;
      const report = `reports/${run}/${stage}-${attempt}.ndjson`;
      await f.pool.query(
        `insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at, tokens_in, tokens_out, cost_usd, transcript_ref, report_ref)
         values ($1, $2, $3, 'passed', '2026-11-07T01:00:00Z', '2026-11-07T01:10:00.123456Z', 1200, 340, 1.234567, $4, $5)`, [run, stage, attempt, transcript, report]);
      f.blob.put(transcript, `{"type":"assistant","text":"${stage} ${attempt} of ${title}"}\r\n`);
      f.blob.put(report, randomBytes(20_000));
    }
    const question = (await f.pool.query<{ stage: string }>("select id as stage from stage_run where run_id = $1 limit 1", [run])).rows[0]!.stage;
    await f.pool.query(
      `insert into question (item_id, stage_run_id, kind, body, asked_at, answer, answered_by, answered_at, decision)
       values ($1, $2, 'needs_input', E'Which one?\\nA or B?', '2026-11-07T02:00:00Z', 'B, please.', $3, '2026-11-07T03:00:00Z', 'answer')`, [id, question, owner]);
    if (state !== "Done") continue;
    const retro = (await f.pool.query<{ id: string }>(
      `insert into retro (item_id, queued_at, due_at, tries, body, recorded_at, filed_at)
       values ($1, '2026-11-08T00:00:00Z', '2026-11-08T00:00:00Z', 1, $2, '2026-11-08T00:05:00Z', '2026-11-08T00:06:00Z') returning id`,
      [id, JSON.stringify({ summary: "It went well.", improvements: [{ what: "Less waiting" }] })])).rows[0]!.id;
    await f.pool.query(
      `insert into retro_call (retro_id, item_id, outcome, model, effort, tokens_in, tokens_out, cost_usd, ran_at)
       values ($1, $2, 'recorded', 'a-model', 'high', 10, 20, 0.5, '2026-11-08T00:05:00Z')`, [retro, id]);
    await f.pool.query(
      "insert into retro_filing (retro_id, improvement, repo, action, issue_number, done_at) values ($1, 0, 'factory-test/pbi-1732', 'filed', 9, '2026-11-08T00:06:00Z')", [retro]);
  }
  f.blob.put("transcripts/empty.jsonl", "");
  f.blob.put("transcripts/a name with spaces & signs.bin", randomBytes(300_000));
  return f;
}

/** A factory with a backup folder of its own. */
async function withFolder(c: Ctx, folder?: string): Promise<Factory> {
  const f = c.f ?? await fullFactory(c);
  if (!folder) {
    folder = mkdtempSync(join(tmpdir(), "pbi-1732-backups-"));
    c.dirs.push(folder);
  }
  c.folder = folder;
  await setFolder(f, folder);
  return f;
}

async function setFolder(f: Factory, folder: string): Promise<void> {
  const owner = (await f.pool.query<{ id: string }>(`select id from "user" where role = 'owner'`)).rows[0]!.id;
  await changeSetting(f.pool, owner, "backup_folder", folder, "A scenario's setting.");
}

/** Queues an item that a tick claims with no board or repo host to ask. */
async function queue(c: Ctx, f = src(c)): Promise<void> {
  const { id, run } = await newItem(f, "50", "A queued item", "Queued");
  await move(f.pool, id, "Eligible", "Queued");
  c.item = id;
  c.run = run;
}

const stateOf = async (f: Factory, id: string) => (await f.pool.query<{ state: string }>("select state from item where id = $1", [id])).rows[0]?.state;

/** One turn of the scheduler over `f`, at `now`. Returns the cells it started and stopped. */
async function turn(f: Factory, now: Date): Promise<{ started: number; stopped: string[] }> {
  const cells = { started: 0, stopped: [] as string[] };
  const board = fakeBacklog().adapter;
  await tick({
    pool: f.pool, now, killFlag: false, repoHost: fakeRepoHost(), backlogFor: () => board, secret: "pbi-1732", controlUrl: "http://control.test:7401", sopVersion: "default@1",
    launcher: { start: async () => `cell-${++cells.started}`, stop: async (name) => void cells.stopped.push(name) },
  });
  return cells;
}

/** Every row of every table, in an order that depends on the rows alone. */
async function rowsOf(pool: pg.Pool): Promise<Rows> {
  const tables = (await pool.query<{ name: string }>("select tablename as name from pg_tables where schemaname = 'public' order by 1")).rows;
  const out: Rows = {};
  for (const { name } of tables) out[name] = (await pool.query<{ r: unknown }>(`select to_jsonb(t) as r from "${name}" t order by to_jsonb(t)::text`)).rows.map((r) => r.r);
  return out;
}

const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const blobsOf = (f: Factory) => new Map([...f.blob.blobs].sort(([a], [b]) => (a < b ? -1 : 1)).map(([p, b]) => [p, `${b.length} bytes, ${hash(b)}`]));
const holds = async (f: Factory): Promise<Held> => ({ rows: await rowsOf(f.pool), blobs: blobsOf(f) });

// ---- the backup folder ----

const entries = (c: Ctx) => (c.folder && existsSync(c.folder) ? readdirSync(c.folder).sort() : []);
/** The finished backups in the folder that the factory wrote, not the owner. */
const finished = (c: Ctx) => entries(c).filter((n) => FINISHED.test(n) && !c.owned.has(n) && statSync(join(c.folder!, n)).isFile());
const fileHash = (c: Ctx, name: string) => hash(readFileSync(join(folderOf(c), name)));

/** A file's hash, or a folder's: each file in it with its own. */
function content(path: string): string {
  if (!existsSync(path)) return "gone";
  return lstatSync(path).isDirectory() ? JSON.stringify(readdirSync(path).sort().map((n) => [n, content(join(path, n))])) : hash(readFileSync(path));
}

/** Records the finished backups that weren't there `before`. */
function note(c: Ctx, before: string[]): void {
  const made = finished(c).filter((n) => !before.includes(n));
  c.checks.push(made.length);
  for (const name of made) c.written.push({ name, hash: fileHash(c, name) });
}

/** Has the factory check at `at` whether a backup is due, and records the backup it writes. */
async function check(c: Ctx, at: Date, o: Pick<BackupDeps, "createFile"> = {}): Promise<void> {
  c.now = at;
  const before = finished(c);
  const f = src(c);
  await backUpIfDue({ pool: f.pool, blob: f.blob.connection, now: () => c.now, ...o }).catch((e) => void c.thrown.push(e));
  note(c, before);
}

/** Writes `n` backups, one a day, each due once the one before is over 24 hours old. */
async function daily(c: Ctx, n: number): Promise<void> {
  for (let i = 0; i < n; i++) await check(c, new Date(c.now.getTime() + DAY + MINUTE));
}

/** The names of `ws` are all in the folder, each as it was written, and with `only`, no other finished backup of the factory's. */
function holdsBackups(c: Ctx, ws: Written[], only: boolean): void {
  const there = finished(c);
  const names = ws.map((w) => w.name).sort();
  if (only) assert.deepEqual(there, names, `the backup folder holds ${entries(c).join(", ") || "nothing"}`);
  for (const w of ws) {
    assert.ok(there.includes(w.name), `${w.name} is gone from the backup folder`);
    assert.equal(fileHash(c, w.name), w.hash, `${w.name} has changed`);
  }
}

function wrote(c: Ctx, n: number): Written[] {
  assert.deepEqual(c.thrown, [], "checking whether a backup is due threw");
  assert.equal(c.written.length, n, `the factory wrote ${c.written.length} good backups, not ${n}`);
  return c.written;
}

const lastBackup = (c: Ctx): Written => {
  const w = c.written.at(-1);
  assert.ok(w, `the factory wrote no finished backup; the folder holds ${entries(c).join(", ") || "nothing"}`);
  return w;
};

/** A backup's contents, unzipped. */
const unzipped = (c: Ctx, w: Written): Buffer => gunzipSync(readFileSync(join(folderOf(c), w.name)));

const failedTries = async (c: Ctx): Promise<BackupTry[]> => (await backupTries(src(c).pool)).filter((t) => t.outcome === "failed");

// ---- a factory process of its own ----

/** Starts the factory as a process that checks at `at`. Resolves once it's partway through a held backup, or has ended. */
async function factoryProcess(c: Ctx, at: Date, hold: boolean): Promise<() => Promise<void>> {
  const f = src(c);
  const app = `pbi1732-${randomUUID().slice(0, 8)}`;
  const url = `${f.url}${f.url.includes("?") ? "&" : "?"}application_name=${app}`;
  const child = fork(join(REPO, "features/fixtures/pbi-1732/factory-process.ts"), [JSON.stringify({ url, blob: f.blob.connection, now: at.toISOString(), hold })], { stdio: "inherit" });
  const ended = new Promise<void>((resolve) => void child.once("exit", () => resolve()));
  await Promise.race([ended, new Promise<void>((resolve) => void child.once("message", () => resolve()))]);
  return async () => {
    child.kill("SIGKILL");
    await ended;
    // Postgres ends a killed process's sessions, and frees what they hold, a moment after it's gone.
    await waitFor("Postgres ends the stopped factory's sessions", async () =>
      (await f.pool.query("select 1 from pg_stat_activity where application_name = $1", [app])).rowCount === 0);
  };
}

async function restartedCheck(c: Ctx, at: Date): Promise<void> {
  c.now = at;
  const before = finished(c);
  await (await factoryProcess(c, at, false))();
  note(c, before);
}

// ---- Givens: the factory and its folder ----

Given("a factory with no backup folder set, which has never made a backup", long, async function () {
  const c = ctx(this);
  c.taken.push(await holds(await fullFactory(c)));
});

Given("a factory that holds items, runs, events and stored transcripts, and has never made a backup", long, async function () {
  const c = ctx(this);
  c.taken.push(await holds(await fullFactory(c)));
});

Given("the factory's backup folder is set", long, async function () {
  const c = ctx(this);
  const f = await withFolder(c);
  // The change is logged as an event, which the backup holds too.
  c.taken = [await holds(f)];
});

Given("a factory with its backup folder set", long, async function () {
  await withFolder(ctx(this));
});

Given("a factory with its backup folder set, which has not tried a backup yet", long, async function () {
  await withFolder(ctx(this));
});

Given("a factory with its backup folder set, which has never made a good backup", long, async function () {
  await withFolder(ctx(this));
});

Given("a factory whose backup folder is set to a folder that doesn't exist", long, async function () {
  const c = ctx(this);
  const dir = mkdtempSync(join(tmpdir(), "pbi-1732-"));
  c.dirs.push(dir);
  await withFolder(c, join(dir, "not-there"));
});

Given("the factory's backup folder setting is then cleared", long, async function () {
  const c = ctx(this);
  await setFolder(src(c), "");
  c.triesAtClear = (await backupTries(src(c).pool)).length;
});

Given(re(`a factory with its backup folder set, whose one good backup finished at ${WHEN}`), long, async function (time: string, day: number) {
  const c = ctx(this);
  await withFolder(c);
  await check(c, when(time, day));
});

Given(re(`a factory with its backup folder set, whose good backups finished at ${WHEN} and at ${WHEN}`), long, async function (t1: string, d1: number, t2: string, d2: number) {
  const c = ctx(this);
  await withFolder(c);
  await check(c, when(t1, d1));
  await check(c, when(t2, d2));
});

Given("a factory with its backup folder set, whose last try at a backup failed", long, async function () {
  const c = ctx(this);
  await withFolder(c);
  await check(c, T0, { createFile: onFullDisk });
});

Given(re(`a factory with its backup folder set, whose backup failed at ${WHEN}`), long, async function (time: string, day: number) {
  const c = ctx(this);
  await withFolder(c);
  await check(c, when(time, day), { createFile: onFullDisk });
});

Given("what made it fail has been put right", long, async function () {
  const c = ctx(this);
  assert.equal((await backupTries(src(c).pool)).at(-1)?.outcome, "failed", "the last try at a backup didn't fail");
  // The next check writes to the real folder, whose disk has room.
  const probe = join(folderOf(c), "probe");
  writeFileSync(probe, "room");
  rmSync(probe);
});

Given("its first backup failed because the disk was full", long, async function () {
  await check(ctx(this), T0, { createFile: onFullDisk });
});

Given(re(`the next backup failed at ${WHEN} because the disk was full`), long, async function (time: string, day: number) {
  await check(ctx(this), when(time, day), { createFile: onFullDisk });
});

Given(re(`a later try wrote a good backup that finished at ${WHEN}`), long, async function (time: string, day: number) {
  await check(ctx(this), when(time, day));
});

Given("no backup has been tried since", long, async function () {
  assert.deepEqual((await backupTries(src(ctx(this)).pool)).map((t) => t.outcome), ["good"]);
});

Given("a factory with its backup folder set, which has written 1 good backup", long, async function () {
  const c = ctx(this);
  await withFolder(c);
  await daily(c, 1);
});

Given("a factory with its backup folder set, which has written 7 good backups, one a day", long, async function () {
  const c = ctx(this);
  await withFolder(c);
  await daily(c, 7);
});

Given("the owner has put a photo in the backup folder", function () {
  own(ctx(this), "holiday.jpg");
});

Given("the owner has put a file named like a backup older than every one the factory wrote in the backup folder", function () {
  own(ctx(this), OLDEST_NAME);
});

Given("the owner has put a folder with files of its own in the backup folder", function () {
  const c = ctx(this);
  const dir = join(folderOf(c), "Old papers");
  mkdirSync(dir);
  writeFileSync(join(dir, "a letter.txt"), "Dear Otto");
  writeFileSync(join(dir, OLDEST_NAME), "not a backup");
  c.owned.set("Old papers", content(dir));
});

/** Puts a file of the owner's own in the folder. */
function own(c: Ctx, name: string): void {
  const path = join(folderOf(c), name);
  writeFileSync(path, randomBytes(500));
  c.owned.set(name, content(path));
}

Given("the owner has copied that backup to another name in the backup folder", function () {
  const c = ctx(this);
  const from = c.written[0]?.name;
  const name = "my own copy.gz";
  // With no backup to copy, the Then on the folder's backups fails.
  if (from) copyFileSync(join(folderOf(c), from), join(folderOf(c), name));
  c.owned.set(name, content(join(folderOf(c), name)));
});

Given("a factory with its backup folder set, which is partway through writing a backup", long, async function () {
  const c = ctx(this);
  const f = await withFolder(c);
  c.held = heldFile();
  const quiet = () => {};
  // The worker itself, so its backup runs beside its scheduler's tick as it does in the factory.
  c.worker = await startWorker({
    pool: f.pool, sources: [], repoHost: fakeRepoHost(), launcher: { start: async () => "cell-1", stop: async () => {} }, egress: async () => {},
    image: "image", controlUrl: "http://control.test:7401", blob: f.blob.connection, judge: async () => "", killFlag: false, secret: "pbi-1732",
    sopVersion: "default@1", tickMs: 50, now: () => c.now, log: { log: quiet, warn: quiet, error: quiet },
    backup: { blob: f.blob.connection, createFile: c.held.createFile },
  });
  await waitFor("the worker is partway through a backup, or has checked for one", () => c.held!.held() || workerRuns(c, BACKUP_JOB) > 0);
});

const workerRuns = (c: Ctx, job: string) => c.worker?.runs.get(job) ?? 0;

/** Lets the worker's held backup go on, and waits until it has ended. */
async function finishHeld(c: Ctx): Promise<void> {
  const before = finished(c);
  c.held!.release();
  await waitFor("the worker's backup ends", () => workerRuns(c, BACKUP_JOB) > 0);
  note(c, before);
}

Given("an item is queued and a slot is free", long, async function () {
  await queue(ctx(this));
});

Given("a factory with its backup folder set, and an item queued with a slot free", long, async function () {
  const c = ctx(this);
  await withFolder(c);
  await queue(c);
});

Given("a factory with its backup folder set, and a cell running an item's green stage", long, async function () {
  const c = ctx(this);
  const f = await withFolder(c);
  const { id, run } = await newItem(f, "60", "An item in a cell", "InProgress");
  await f.pool.query("update item set lease_owner = 'cell-1', lease_generation = 1, lease_expires = $2 where id = $1", [id, new Date(c.now.getTime() + 5 * MINUTE)]);
  await f.pool.query("update run set next_stage = 'green', execution_name = 'cell-1' where id = $1", [run]);
  await f.pool.query("insert into stage_run (run_id, stage_id, attempt, status, started_at, progress_at) values ($1, 'green', 1, 'started', $2, $2)", [run, c.now]);
  c.item = id;
  c.run = run;
});

Given(re(`a factory with its backup folder set, which stopped at ${WHEN} partway through writing a backup`), long, async function (time: string, day: number) {
  const c = ctx(this);
  await withFolder(c);
  await (await factoryProcess(c, when(time, day), true))();
});

Given("a factory with its backup folder set, where two people are signed in to the dashboard", long, async function () {
  const c = ctx(this);
  const f = await withFolder(c);
  for (const [subject, role] of [["mia-1732", "operator"], ["noor-1732", "viewer"]] as const) {
    await person(f.pool, subject, role);
    await signIn(c, f, subject);
  }
});

/** Signs someone in as the BFF does, and records the session's cookie. */
async function signIn(c: Ctx, f: Factory, subject: string): Promise<string> {
  const session = newSessionId();
  const soon = new Date(Date.now() + DAY);
  // testBearer reads an access token as the subject it speaks for.
  await pgSessions(f.pool).create({
    cookieHash: hashSessionId(session), issuer: TEST_ISSUER, subject, accessToken: subject, accessTokenExpiresAt: soon, refreshTokenEncrypted: `sealed-${session}`, expiresAt: soon,
  });
  c.people.push({ subject, session, token: `sealed-${session}` });
  return session;
}

// ---- Whens: checks ----

When("the factory checks whether a backup is due", long, async function () {
  await check(ctx(this), T0);
});

When("the factory checks whether a backup is due, and someone then opens the Floor", long, async function () {
  const c = ctx(this);
  await check(c, T0);
  await openFloor(c, c.now);
});

When(re(`the factory checks whether a backup is due at ${WHEN}`), long, async function (time: string, day: number) {
  await check(ctx(this), when(time, day));
});

When(/^the factory checks whether a backup is due at (\d\d:\d\d) and at (\d\d:\d\d) on (\d+) March 2027, and the backup fails each time$/, long, async function (t1: string, t2: string, day: number) {
  for (const t of [t1, t2]) await check(ctx(this), when(t, day), { createFile: onFullDisk });
});

When(re(`the factory restarts and checks whether a backup is due at ${WHEN}`), long, async function (time: string, day: number) {
  await restartedCheck(ctx(this), when(time, day));
});

When(re(`the factory starts again and checks whether a backup is due at ${WHEN}`), long, async function (time: string, day: number) {
  await restartedCheck(ctx(this), when(time, day));
});

When("the scheduler takes a turn before that backup is complete", long, async function () {
  const c = ctx(this);
  // The tick under way may have looked for an item before this one was queued, so the turn is the one after it.
  const ticks = workerRuns(c, "scheduler tick");
  await waitFor("the worker's scheduler takes a turn", () => workerRuns(c, "scheduler tick") >= ticks + 2);
  c.claim = { state: (await stateOf(src(c), c.item!))!, whileHeld: c.held!.held() };
});

When("the factory writes a backup from start to finish", long, async function () {
  const c = ctx(this);
  const f = src(c);
  const start = c.now.getTime();
  const file = c.held = heldFile();
  const cell = c.cell = { stopped: [] as string[], started: 0, duringBackup: false } as NonNullable<Ctx["cell"]>;
  const turnAt = async (ms: number) => {
    c.now = new Date(start + ms);
    const t = await turn(f, c.now);
    cell.stopped.push(...t.stopped);
    cell.started += t.started;
  };
  c.running = check(c, c.now, { createFile: file.createFile });
  await Promise.race([file.partway, c.running]);
  cell.duringBackup = file.held();
  // The cell renews its claim while the backup is written. A backup that locks the row out makes the renewal fail.
  c.now = new Date(start + 4 * MINUTE);
  const renewing = await f.pool.connect();
  try {
    await renewing.query("set lock_timeout = '60s'");
    await renewing.query("update item set lease_expires = $2 where id = $1", [c.item, new Date(start + 9 * MINUTE)]);
  } catch (e) {
    cell.renewError = e;
  } finally {
    renewing.release(true);
  }
  await turnAt(4 * MINUTE);
  file.release();
  await c.running;
  await turnAt(6 * MINUTE);
});

When("the factory writes a backup", long, async function () {
  await check(ctx(this), T0);
});

When("the factory has written 7 good backups, one a day", long, async function () {
  await daily(ctx(this), 7);
});

When("the factory has written 8 good backups, one a day", long, async function () {
  await daily(ctx(this), 8);
});

When("the factory has written 7 more good backups, one a day", long, async function () {
  await daily(ctx(this), 7);
});

When("someone looks in the backup folder before that backup is complete", function () {
  const c = ctx(this);
  c.looked = { whileHeld: c.held!.held(), names: entries(c) };
});

When("a backup fails and the scheduler then takes a turn", long, async function () {
  const c = ctx(this);
  await check(c, T0, { createFile: onFullDisk });
  await turn(src(c), c.now);
});

const nextDue = (c: Ctx) => new Date(c.now.getTime() + DAY + MINUTE);

When("the next backup is due and fails because the disk fills up partway through", long, async function () {
  const c = ctx(this);
  await check(c, nextDue(c), { createFile: onFullDisk });
});

// Another session keeps stage_run to itself, so whatever reads the database for the backup has to wait for that table.
// Each session that waits is ended, so the backup never gets the whole database, however it reads it.
When("the next backup is due and fails because the database can't be read to the end", long, async function () {
  const c = ctx(this);
  const f = src(c);
  const blocker = new pg.Client({ connectionString: f.url });
  await blocker.connect();
  try {
    await blocker.query("begin; lock table stage_run in access exclusive mode");
    let ended = false;
    const running = check(c, nextDue(c)).finally(() => (ended = true));
    await waitFor("the backup ends", async () => {
      await blocker.query("select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
      return ended;
    }, { limitMs: 240_000 });
    await running;
  } finally {
    await blocker.query("rollback");
    await blocker.end();
  }
});

When("the next backup is due and fails because the blob storage stops answering partway through", long, async function () {
  const c = ctx(this);
  src(c).blob.stopAnsweringAfter(1);
  await check(c, nextDue(c));
});

// ---- Thens: what was written ----

Then("the factory has written no backup anywhere", async function () {
  const c = ctx(this);
  const f = src(c);
  assert.deepEqual(c.thrown, [], "checking whether a backup is due threw");
  assert.deepEqual(await backupTries(f.pool), [], "the factory recorded a try at a backup");
  assert.deepEqual(blobsOf(f), c.taken[0]!.blobs, "the blob storage changed");
  assert.deepEqual(readdirSync(REPO).filter((n) => FINISHED.test(n)), [], "a backup was written where the factory runs");
});

Then(/^the backup folder holds (\d+) finished backups?$/, function (n: number) {
  const c = ctx(this);
  holdsBackups(c, wrote(c, n), true);
});

Then("that backup holds both the factory's database and every file in its blob storage", long, async function () {
  const c = ctx(this);
  const w = lastBackup(c);
  c.target = await factory(c, false);
  await restore(c, w.name);
  succeeded(c);
  sameRows(c.taken[0]!, await holds(target(c)), ["item", "run", "stage_run", "event", "question", "user"]);
  assert.deepEqual(blobsOf(target(c)), c.taken[0]!.blobs, "the backup doesn't hold every file in the blob storage");
});

Then("the blob storage holds only the files it held before the backup", function () {
  const c = ctx(this);
  assert.deepEqual(blobsOf(src(c)), c.taken[0]!.blobs);
});

Then("the first of those checks wrote no backup", function () {
  assert.equal(ctx(this).checks.at(-2), 0);
});

Then("the second of those checks wrote a good backup", async function () {
  const c = ctx(this);
  assert.equal(c.checks.at(-1), 1, "the second check wrote no finished backup");
  assert.equal((await backupTries(src(c).pool)).at(-1)?.outcome, "good");
});

Then("the queued item is claimed while that backup is still incomplete", function () {
  const c = ctx(this);
  assert.ok(c.claim?.whileHeld, "no backup was being written when the scheduler took its turn");
  assert.equal(c.claim.state, "InProgress", "the queued item wasn't claimed");
});

Then("that backup goes on to finish as a good one", long, async function () {
  const c = ctx(this);
  await finishHeld(c);
  holdsBackups(c, wrote(c, 1), true);
  assert.equal((await backupTries(src(c).pool)).at(-1)?.outcome, "good");
});

Then("that cell is still running its green stage, and its claim never lapsed", async function () {
  const c = ctx(this);
  assert.ok(c.cell?.duringBackup, "the cell's claim wasn't renewed while a backup was being written");
  assert.equal(c.cell.renewError, undefined, `the cell couldn't renew its claim: ${String(c.cell.renewError)}`);
  assert.deepEqual({ stopped: c.cell.stopped, started: c.cell.started }, { stopped: [], started: 0 }, "the scheduler stopped or started a cell");
  const row = (await src(c).pool.query(
    `select i.state, i.lease_owner, i.lease_generation, s.stage_id, s.status, s.ended_at from item i join run r on r.item_id = i.id join stage_run s on s.run_id = r.id where i.id = $1`, [c.item])).rows;
  assert.deepEqual(row, [{ state: "InProgress", lease_owner: "cell-1", lease_generation: 1, stage_id: "green", status: "started", ended_at: null }]);
});

Then("the folder that was set still holds that 1 finished backup and nothing else", function () {
  const c = ctx(this);
  holdsBackups(c, wrote(c, 1), true);
  assert.deepEqual(entries(c), [c.written[0]!.name]);
});

Then("the factory recorded no try at a backup after the folder was cleared", async function () {
  const c = ctx(this);
  assert.equal((await backupTries(src(c).pool)).length, c.triesAtClear);
});

Then("the backup folder holds all 7 of those backups", function () {
  const c = ctx(this);
  holdsBackups(c, wrote(c, 7), true);
});

Then("the backup folder holds the newest 7 of those backups", function () {
  const c = ctx(this);
  holdsBackups(c, wrote(c, 8).slice(1), true);
});

Then("the backup folder holds the newest 7 of the factory's 8 backups", function () {
  const c = ctx(this);
  holdsBackups(c, wrote(c, 8).slice(1), true);
});

Then("the oldest of those backups is gone", function () {
  const c = ctx(this);
  assert.ok(!entries(c).includes(wrote(c, 8)[0]!.name), "the oldest backup is still in the folder");
});

function ownedUnchanged(c: Ctx): void {
  assert.ok(c.owned.size > 0, "the owner put nothing in the folder");
  for (const [name, was] of c.owned) {
    const is = content(join(folderOf(c), name));
    assert.notEqual(is, "gone", `the owner's "${name}" is gone`);
    assert.equal(is, was, `the owner's "${name}" has changed`);
  }
}

Then("the owner's file is still there, unchanged", function () {
  ownedUnchanged(ctx(this));
});

Then("the owner's copy is still there, unchanged", function () {
  ownedUnchanged(ctx(this));
});

Then("no file there has a finished backup's name", function () {
  const c = ctx(this);
  assert.ok(c.looked?.whileHeld, "no backup was being written when someone looked");
  assert.deepEqual(c.looked.names.filter((n) => FINISHED.test(n)), []);
});

Then("once that backup is complete, the folder holds 1 finished backup", long, async function () {
  const c = ctx(this);
  await finishHeld(c);
  holdsBackups(c, wrote(c, 1), true);
});

Then("the factory recorded that the backup failed", async function () {
  const c = ctx(this);
  assert.deepEqual(c.thrown, [], "checking whether a backup is due threw");
  const last = (await backupTries(src(c).pool)).at(-1);
  assert.equal(last?.outcome, "failed", "the last recorded try isn't a failed backup");
  assert.ok(last.reason?.trim(), "the failed backup has no reason");
});

Then("the factory recorded that the backup failed, with a reason that names the folder", async function () {
  const c = ctx(this);
  const last = (await backupTries(src(c).pool)).at(-1);
  assert.equal(last?.outcome, "failed", "the last recorded try isn't a failed backup");
  assert.ok(last.reason?.includes(folderOf(c)), `the reason doesn't name ${c.folder}: ${last.reason}`);
});

Then("the backup folder still holds all 7 of those backups, unchanged", function () {
  const c = ctx(this);
  holdsBackups(c, wrote(c, 7), false);
});

Then("no other file there has a finished backup's name", function () {
  const c = ctx(this);
  assert.deepEqual(finished(c).filter((n) => !c.written.some((w) => w.name === n)), []);
});

Then("the factory has recorded 3 failed backups", async function () {
  const all = await failedTries(ctx(this));
  assert.equal(all.length, 3, `the factory recorded ${all.length} failed backups`);
});

Then("the backup folder holds nothing left over from the one that was cut off", function () {
  const c = ctx(this);
  assert.deepEqual(entries(c), c.written.map((w) => w.name));
});

Then("the queued item is claimed", async function () {
  const c = ctx(this);
  assert.equal(await stateOf(src(c), c.item!), "InProgress");
});

Then("that backup holds the accounts of both people", function () {
  const c = ctx(this);
  const bytes = unzipped(c, lastBackup(c));
  for (const p of c.people) assert.ok(bytes.includes(p.subject), `the backup doesn't hold ${p.subject}'s account`);
});

Then("that backup holds no sign-in session", function () {
  const c = ctx(this);
  const bytes = unzipped(c, lastBackup(c));
  for (const p of c.people) {
    assert.ok(!bytes.includes(hashSessionId(p.session)), `the backup holds ${p.subject}'s session`);
    assert.ok(!bytes.includes(p.token), `the backup holds ${p.subject}'s refresh token`);
  }
});

Then("both people are still signed in to the dashboard", long, async function () {
  const c = ctx(this);
  assert.equal(c.people.length, 2);
  for (const p of c.people) assert.equal((await visit(src(c), p.session)).status, 200, `${p.subject} is signed out`);
});

// ---- the Floor ----

/** Opens the Floor at `at` and records what it says, and each of its banners. */
async function openFloor(c: Ctx, at: Date): Promise<void> {
  const f = src(c);
  const viewer = "floor-viewer-1732";
  await f.pool.query(`insert into "user" (issuer, subject, role) values ($1, $2, 'viewer') on conflict do nothing`, [TEST_ISSUER, viewer]);
  const api = apiApp({ pool: f.pool, issuer: TEST_ISSUER, audience: TEST_AUDIENCE, webhookSecret: "pbi-1732", readBlob: async () => null, env: {}, now: () => at, verify: testBearer });
  try {
    const r = await callApi(api.app, f.pool, viewer, "GET", "/v1/floor");
    const html = r.status === 200 ? (await renderPage("floor", r.json, { zone: "UTC", now: at })).replace(/<!-- -->/g, "") : r.text;
    c.floors.push({ text: text(html), alerts: [...html.matchAll(/<div\b[^>]*role="alert"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/g)].map((m) => text(m[1]!)) });
  } finally {
    await api.close();
  }
}

When("someone opens the Floor to see the backups", long, async function () {
  const c = ctx(this);
  await openFloor(c, new Date(c.now.getTime() + 5 * MINUTE));
});

When(re(`someone opens the Floor at ${WHEN} to see the backups`), long, async function (time: string, day: number) {
  await openFloor(ctx(this), when(time, day));
});

When(re(`someone opens the Floor at ${WHEN} and again at ${WHEN} to see the backups`), long, async function (t1: string, d1: number, t2: string, d2: number) {
  await openFloor(ctx(this), when(t1, d1));
  await openFloor(ctx(this), when(t2, d2));
});

const OFF = /backups are off/i;
const NONE_YET = /no backup has been made yet/i;
const OLD = /last good backup is more than 2 days old/i;
const FAILED = /last backup failed/i;
const LAST_GOOD = /last good backup: (\d{4}-\d\d-\d\d \d\d:\d\d), (\d+(?:\.(\d+))?) ?(B|KB|MB|GB)\b/i;

const floorAt = (c: Ctx, i = -1): Seen => {
  const f = c.floors.at(i);
  assert.ok(f, "no one opened the Floor");
  return f;
};
const says = (f: Seen, what: RegExp) => assert.match(f.text, what, `the Floor doesn't say so: ${f.text.slice(0, 600)}`);

function noWarning(f: Seen): void {
  assert.deepEqual(f.alerts.filter((a) => /backup/i.test(a)), [], "the Floor warns about the backups");
  assert.doesNotMatch(f.text, OLD);
  assert.doesNotMatch(f.text, FAILED);
}

function warns(f: Seen, what: RegExp): string {
  const found = f.alerts.find((a) => what.test(a));
  assert.ok(found, `no banner on the Floor says ${what}: ${JSON.stringify(f.alerts)}`);
  return found;
}

function lastGoodAt(f: Seen, time: string, day: number): void {
  says(f, LAST_GOOD);
  assert.equal(LAST_GOOD.exec(f.text)![1], `${march(day)} ${time}`);
}

Then("the Floor says that backups are off", function () {
  says(floorAt(ctx(this)), OFF);
});

Then("the Floor doesn't say that backups are off", function () {
  assert.doesNotMatch(floorAt(ctx(this)).text, OFF);
});

Then("the Floor says that no backup has been made yet", function () {
  const f = floorAt(ctx(this));
  says(f, NONE_YET);
  assert.doesNotMatch(f.text, LAST_GOOD);
});

Then("the Floor shows no backup warning", function () {
  noWarning(floorAt(ctx(this)));
});

Then(re(`the Floor shows that the last good backup finished at ${WHEN}`), function (time: string, day: number) {
  lastGoodAt(floorAt(ctx(this)), time, day);
});

Then("the Floor shows that backup's size, as large as its file in the backup folder", function () {
  const c = ctx(this);
  const f = floorAt(c);
  says(f, LAST_GOOD);
  const [, , shown, decimals = "", unit] = LAST_GOOD.exec(f.text)!;
  const bytes = statSync(join(folderOf(c), lastBackup(c).name)).size;
  const power = ["B", "KB", "MB", "GB"].indexOf(unit!.toUpperCase());
  // Rounded to the decimals shown, in units of 1,000 or of 1,024.
  const fits = [1000, 1024].some((k) => Number(shown) > 0 && Math.abs(Number(shown) - bytes / k ** power) <= 0.5 * 10 ** -decimals.length + 1e-9);
  assert.ok(fits, `the Floor shows ${shown} ${unit}, and the file has ${bytes} bytes`);
});

Then("the Floor showed no backup warning the first time", function () {
  noWarning(floorAt(ctx(this), 0));
});

Then("the Floor warned the second time that the last good backup is more than 2 days old", function () {
  warns(floorAt(ctx(this), 1), OLD);
});

Then(re(`the Floor showed both times that the last good backup finished at ${WHEN}`), function (time: string, day: number) {
  for (const i of [0, 1]) lastGoodAt(floorAt(ctx(this), i), time, day);
});

Then("the Floor warns that the last backup failed, and gives the full disk as the reason", function () {
  assert.match(warns(floorAt(ctx(this)), FAILED), /no space left on device|disk (is|was) full/i);
});

// ---- restoring ----

/** Runs the restore command for the backup `name` against the target factory. */
async function restore(c: Ctx, name: string): Promise<void> {
  const t = target(c);
  c.targetBefore = await holds(t);
  const child = spawn("npm", ["run", "--silent", "restore", "--", name, "--folder", folderOf(c)], {
    cwd: REPO, env: { ...process.env, FACTORY_DB_URI: t.url, FACTORY_BLOB: t.blob.connection }, stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  for (const s of [child.stdout, child.stderr]) s.setEncoding("utf8").on("data", (d: string) => void (out += d));
  const code = await new Promise<number | null>((resolve, reject) => void child.once("error", reject).once("close", resolve));
  c.restored = { code, out };
}

function succeeded(c: Ctx): void {
  assert.ok(c.restored, "the restore command wasn't run");
  assert.equal(c.restored.code, 0, `the restore command exited ${c.restored.code}: ${c.restored.out}`);
}

/** The rows of `tables`, less the events a backup itself may log, are the same. */
function sameRows(was: Held, is: Held, tables: string[]): void {
  const own = (h: Held, t: string) => (h.rows[t] ?? []).filter((r) => t !== "event" || !/^backup/.test((r as { kind: string }).kind));
  for (const t of tables) {
    assert.ok(own(was, t).length > 0, `the factory held nothing in "${t}", so the scenario shows nothing`);
    assert.deepEqual(own(is, t), own(was, t), `"${t}" isn't as it was when the backup was taken`);
  }
}

/** Takes a good backup of the factory as it is now, due whatever came before it. */
async function goodBackup(c: Ctx): Promise<void> {
  if (!c.folder) await withFolder(c);
  c.taken.push(await holds(src(c)));
  await check(c, c.written.length || c.taken.length > 1 ? nextDue(c) : T0);
}

/** The name of the nth backup, or one that isn't there when the factory wrote none, which a later Then fails on. */
const nameOf = (c: Ctx, i = -1) => c.written.at(i)?.name ?? OLDEST_NAME;

Given("a good backup of a factory that held items, runs, stage runs, events and stored transcripts", long, async function () {
  await fullFactory(ctx(this));
  await goodBackup(ctx(this));
});

Given("a good backup of a factory that held people with roles, changed settings, answered questions and Retro results", long, async function () {
  await fullFactory(ctx(this));
  await goodBackup(ctx(this));
});

Given("a good backup of a factory that held a queued item", long, async function () {
  const c = ctx(this);
  await fullFactory(c);
  await queue(c);
  await goodBackup(c);
});

Given("a good backup of a factory where {string}, an operator, was signed in to the dashboard", long, async function (subject: string) {
  const c = ctx(this);
  const f = await fullFactory(c);
  await person(f.pool, subject, "operator");
  c.visits.before = (await visit(f, await signIn(c, f, subject))).status;
  await goodBackup(c);
});

Given("a factory made a good backup, then finished one more item, then made a second good backup", long, async function () {
  const c = ctx(this);
  const f = await fullFactory(c);
  await goodBackup(c);
  c.item = (await f.pool.query<{ id: string }>("update item set state = 'Done', final_stage = 'Done' where state = 'InReview' returning id")).rows[0]!.id;
  await move(f.pool, c.item, "InReview", "Done");
  await goodBackup(c);
});

Given("a factory that was partway through writing a backup when an item was claimed and its first stage run stored a transcript", long, async function () {
  const c = ctx(this);
  const f = await withFolder(c);
  // Enough events that don't compress that the backup is still reading the database, or has yet to, when it's held.
  await f.pool.query("insert into event (actor, actor_id, kind, payload) select 'system', 'seed', 'bulk', jsonb_build_object('text', t) from unnest($1::text[]) t",
    [Array.from({ length: 64 }, () => randomBytes(12_000).toString("base64"))]);
  await queue(c);
  const file = c.held = heldFile(32_000);
  c.running = check(c, T0, { createFile: file.createFile });
  await Promise.race([file.partway, c.running]);
  await turn(f, c.now);
  const transcript = `transcripts/${c.run}/understand-1.jsonl`;
  f.blob.put(transcript, '{"type":"assistant","text":"Stored while a backup was written."}\n');
  await f.pool.query("insert into stage_run (run_id, stage_id, attempt, status, transcript_ref) values ($1, 'understand', 1, 'passed', $2)", [c.run, transcript]);
});

Given("that backup then finished as a good one", long, async function () {
  const c = ctx(this);
  c.held!.release();
  await c.running;
});

Given("a backup folder that holds 1 good backup", long, async function () {
  await fullFactory(ctx(this));
  await goodBackup(ctx(this));
});

Given("a database with no tables and empty blob storage", long, async function () {
  const c = ctx(this);
  c.target = await factory(c, false);
});

Given("a newly installed database that holds no item and empty blob storage", long, async function () {
  const c = ctx(this);
  c.target = await factory(c);
  await install(c.target);
});

Given("a second factory whose database holds 1 item of its own, with empty blob storage", long, async function () {
  const c = ctx(this);
  c.target = await factory(c);
  await install(c.target);
  await newItem(c.target, "70", "The second factory's own item", "Eligible");
});

Given("a second factory whose database holds no item, with 1 file in its blob storage", long, async function () {
  const c = ctx(this);
  c.target = await factory(c);
  await install(c.target);
  c.target.blob.put("transcripts/its-own.jsonl", "{}\n");
});

Given("that backup was restored into a database with no tables and empty blob storage", long, async function () {
  const c = ctx(this);
  c.target = await factory(c, false);
  await restore(c, nameOf(c));
});

When("the owner runs the restore command with that backup's name", long, async function () {
  await restore(ctx(this), nameOf(ctx(this)));
});

When("the owner runs the restore command with that backup's name against the second factory", long, async function () {
  await restore(ctx(this), nameOf(ctx(this)));
});

When("the owner runs the restore command with the first backup's name", long, async function () {
  await restore(ctx(this), nameOf(ctx(this), 0));
});

When("the owner runs the restore command with the name of a backup that isn't in the folder", long, async function () {
  await restore(ctx(this), OLDEST_NAME);
});

When("the owner runs the restore command with the name of a backup whose file was cut short", long, async function () {
  const c = ctx(this);
  const w = c.written[0];
  if (w) {
    const path = join(folderOf(c), w.name);
    truncateSync(path, Math.floor(statSync(path).size / 2));
  }
  await restore(c, nameOf(c, 0));
});

When("the factory starts on the restored data and the scheduler takes a turn", long, async function () {
  const c = ctx(this);
  try {
    await migrate(target(c).pool);
    await turn(target(c), T0);
  } catch (e) {
    c.tickError = e;
  }
});

Then("the restore command succeeds", function () {
  succeeded(ctx(this));
});

Then("the restored factory holds the same items, runs, stage runs and events as when the backup was taken", async function () {
  const c = ctx(this);
  succeeded(c);
  sameRows(c.taken[0]!, await holds(target(c)), ["item", "run", "stage_run", "event"]);
});

Then("the restored blob storage holds the same files, byte for byte, as when the backup was taken", function () {
  const c = ctx(this);
  assert.deepEqual(blobsOf(target(c)), c.taken[0]!.blobs);
});

Then("the restored factory holds the same people, settings, questions and Retro results as when the backup was taken", async function () {
  const c = ctx(this);
  succeeded(c);
  sameRows(c.taken[0]!, await holds(target(c)), ["user", "wip_policy", "question", "retro", "retro_call", "retro_filing"]);
});

Then("the restored factory holds what the factory held when the first backup was taken", async function () {
  const c = ctx(this);
  succeeded(c);
  wrote(c, 2);
  const is = await holds(target(c));
  sameRows(c.taken[0]!, is, ["item", "run", "stage_run", "event", "user", "question"]);
  assert.deepEqual(is.blobs, c.taken[0]!.blobs);
});

Then("the restored factory doesn't show that item as finished", async function () {
  const c = ctx(this);
  assert.equal(await stateOf(src(c), c.item!), "Done", "the factory itself never finished the item");
  assert.equal(await stateOf(target(c), c.item!), "InReview");
});

Then("every restored item is in the state that its newest restored event moved it to", async function () {
  const c = ctx(this);
  succeeded(c);
  assert.equal(await stateOf(src(c), c.item!), "InProgress", "the item wasn't claimed while the backup was written");
  const rows = (await target(c).pool.query<{ title: string; state: string; moved: string | null }>(
    `select i.title, i.state, (select e.payload->>'to' from event e where e.item_id = i.id and e.payload ? 'to' order by e.at desc, e.id desc limit 1) as moved from item i`)).rows;
  assert.equal(rows.length, 3, "the restored factory doesn't hold the factory's 3 items");
  for (const r of rows) assert.equal(r.state, r.moved, `"${r.title}" is ${r.state}, and its newest event moved it to ${r.moved}`);
});

Then("every transcript that a restored stage run points to is in the restored blob storage", async function () {
  const c = ctx(this);
  const refs = (await target(c).pool.query<{ ref: string }>("select transcript_ref as ref from stage_run where transcript_ref is not null")).rows.map((r) => r.ref);
  assert.ok(refs.length >= 6, `only ${refs.length} restored stage runs point to a transcript`);
  assert.deepEqual(refs.filter((r) => !target(c).blob.blobs.has(r)), [], "restored stage runs point to transcripts that aren't there");
});

Then("the queued item is claimed on the restored data", async function () {
  const c = ctx(this);
  succeeded(c);
  assert.equal(c.tickError, undefined, `the scheduler's turn failed: ${String(c.tickError)}`);
  assert.equal(await stateOf(target(c), c.item!), "InProgress");
});

Then("its claim is recorded as a new event after every restored one", async function () {
  const c = ctx(this);
  const restoredIds = new Set(c.taken[0]!.rows.event!.map((e) => (e as { id: string }).id));
  const events = (await target(c).pool.query<{ id: string; item_id: string | null; to: string | null; at: Date }>(
    "select id, item_id, payload->>'to' as to, at from event order by at, id")).rows;
  const claim = events.findIndex((e) => e.item_id === c.item && e.to === "InProgress" && !restoredIds.has(e.id));
  assert.ok(claim >= 0, "the claim logged no new event");
  const lastRestored = events.findLastIndex((e) => restoredIds.has(e.id));
  assert.ok(lastRestored >= 0, "no restored event is there");
  assert.ok(claim > lastRestored, "a restored event comes after the claim");
});

Then(/^the restore command stops with an error that says (the database already holds items|the blob storage already holds files|there is no such backup|the backup isn't whole)$/, function (what: string) {
  const c = ctx(this);
  assert.ok(c.restored, "the restore command wasn't run");
  assert.ok(c.restored.out.toLowerCase().includes(what.toLowerCase()), `the restore command doesn't say that ${what}: ${c.restored.out}`);
  assert.ok(c.restored.code, `the restore command exited ${c.restored.code}`);
  // So a command that refuses every backup, or a folder that never held one, can't pass.
  wrote(c, 1);
});

async function targetUnchanged(c: Ctx): Promise<void> {
  assert.ok(c.targetBefore, "the restore command wasn't run");
  const is = await holds(target(c));
  assert.deepEqual(is.rows, c.targetBefore.rows, "the database changed");
  assert.deepEqual(is.blobs, c.targetBefore.blobs, "the blob storage changed");
}

Then("the second factory's database and blob storage are unchanged", async function () {
  await targetUnchanged(ctx(this));
});

Then("the newly installed database and its blob storage are unchanged", async function () {
  await targetUnchanged(ctx(this));
});

// ---- signing in again ----

/** Opens the dashboard's Floor through the BFF with the session's cookie, as the browser does. */
async function visit(f: Factory, session: string): Promise<{ status: number; body: { error?: string; canOperate?: boolean } }> {
  const api = apiApp({ pool: f.pool, issuer: TEST_ISSUER, audience: TEST_AUDIENCE, webhookSecret: "pbi-1732", readBlob: async () => null, env: {}, verify: testBearer });
  try {
    const bff = createBff({
      issuer: TEST_ISSUER, clientId: "dashboard", scopes: "openid", origin: "http://localhost:7400", key: randomBytes(32), sessions: pgSessions(f.pool), apiUrl: "http://api.test",
      fetch: (async (url: string, init?: RequestInit) => api.app.request(new URL(url).pathname, init)) as typeof fetch,
    });
    const r = await bff.request("/bff/v1/floor", { headers: { cookie: `${SESSION_COOKIE}=${session}` } });
    return { status: r.status, body: (await r.json()) as { error?: string; canOperate?: boolean } };
  } finally {
    await api.close();
  }
}

When("{string} opens the restored factory's dashboard with the session she had", long, async function (subject: string) {
  const c = ctx(this);
  const p = c.people.find((x) => x.subject === subject)!;
  const r = await visit(target(c), p.session);
  c.visits.after = r.status;
  c.visits.says = r.body.error;
});

Then("she is asked to sign in", function () {
  const c = ctx(this);
  succeeded(c);
  assert.equal(c.visits.before, 200, "her session didn't open the dashboard before the backup");
  // The SPA shows its sign-in page on a 401.
  assert.equal(c.visits.after, 401, `the restored dashboard answered ${c.visits.after}: ${c.visits.says}`);
});

Then("once she has signed in, she is still an operator", long, async function () {
  const c = ctx(this);
  const r = await visit(target(c), await signIn(c, target(c), c.people[0]!.subject));
  assert.equal(r.status, 200, `the restored dashboard answered ${r.status}`);
  assert.equal(r.body.canOperate, true, "she can't operate the restored factory");
});

// ---- the runbook ----

const RUNBOOKS = join(REPO, "docs/superpowers/runbooks");

When("someone reads the runbook's section on restoring a backup", function () {
  for (const file of readdirSync(RUNBOOKS).filter((n) => n.endsWith(".md"))) {
    const lines = readFileSync(join(RUNBOOKS, file), "utf8").split(/\r?\n/);
    const start = lines.findIndex((l) => /^#+ /.test(l) && /backup|back up/i.test(l) && /restor/i.test(l));
    if (start < 0) continue;
    const depth = /^#+/.exec(lines[start]!)![0].length;
    const end = lines.findIndex((l, i) => i > start && (/^(#+) /.exec(l)?.[1]!.length ?? Infinity) <= depth);
    ctx(this).section = lines.slice(start, end < 0 ? undefined : end).join("\n");
    return;
  }
});

const sectionOf = (world: object): string => {
  const s = ctx(world).section;
  assert.ok(s, "no runbook has a section on restoring a backup");
  return s;
};
/** The section's sentences and list items, each on one line. */
const sentences = (s: string) => s.replace(/\n(?!\n|[-*] |\d+\. )/g, " ").split(/(?<=[.!?])\s+|\n+/);

Then("it gives the restore command", function () {
  assert.match(sectionOf(this), /npm run restore -- \S+ --folder \S+/);
});

Then("it says that Keycloak's own data and the secrets Aspire holds aren't in a backup", function () {
  const all = sentences(sectionOf(this)).filter((s) => /\b(aren't|isn't|not|no|neither|never)\b/i.test(s) && /backup/i.test(s));
  for (const what of [/Keycloak/, /secrets[^.]*Aspire|Aspire[^.]*secrets/]) assert.ok(all.some((s) => what.test(s)), `no sentence says ${what} isn't in a backup`);
});

Then("it lists every secret that the AppHost asks for as one to set again on a new machine", function () {
  const section = sectionOf(this);
  assert.match(section, /new machine/i);
  const names = new Set([...readFileSync(join(REPO, "aspire-apphost/apphost.mts"), "utf8").matchAll(/\bsecret\('([a-z0-9-]+)'\)/g)].map((m) => m[1]!));
  assert.ok(names.size >= 6, `only ${names.size} secrets were read from the AppHost`);
  const listed = section.split("\n").filter((l) => /^\s*([-*]|\d+\.|\|)/.test(l));
  assert.deepEqual([...names].filter((n) => !listed.some((l) => new RegExp(`(?<![\\w-])${n}(?![\\w-])`).test(l))), [], "the runbook doesn't list these secrets");
});

Then("it says that the factory can't tell whether OneDrive has uploaded a backup", function () {
  assert.ok(sentences(sectionOf(this)).some((s) => /OneDrive/.test(s) && /upload/i.test(s) && /can't|cannot|doesn't know/i.test(s)), "no sentence says so");
});
