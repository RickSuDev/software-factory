// #1732: the daily backup of the factory's database and blob storage to the folder the owner sets on the Configuration
// page. The worker calls backUpIfDue on a loop of its own, apart from the scheduler's tick, so no claim waits for one.
//
// The database is read first, in one snapshot, and then every blob. A cell stores a transcript before a row points to it,
// and nothing deletes a blob, so each blob that a backed-up row points to is in the backup.
import { BlobServiceClient, RestError } from "@azure/storage-blob";
import { createWriteStream, existsSync } from "node:fs";
import { open, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { createGzip } from "node:zlib";
import type pg from "pg";
import { backupDue, backupFolder, RETRY_AFTER_MS } from "../store/backups.ts";
import { backupName, FORMAT, partialName, VERSION } from "./format.ts";

/** The name the worker's loop runs the check under, in its log and its `runs`. */
export const BACKUP_JOB = "checking whether a backup is due";
/** How many good backups the folder keeps. */
export const KEPT = 7;
/** The session-level advisory lock a backup is written under. Migrations lock 7400 and the worker 7401. */
const BACKUP_LOCK_KEY = 7402;
/** Tables whose rows a backup leaves out: sign-in sessions. */
const LEFT_OUT = ["session"];
/** A backup that writes nothing for this long fails, so one stuck on a dead disk or connection is tried again. */
const STALL_MS = 10 * 60_000;
const ROWS_AT_ONCE = 200;
const UNLOCK_WAIT_MS = 5_000;

export type BackupDeps = {
  pool: pg.Pool;
  /** FACTORY_BLOB: the connection string of the blob account that is backed up. */
  blob: string;
  /** The time now: what a backup is due by, and when a try started and finished. */
  now: () => Date;
  /** Opens every file the backup writes in the backup folder. `createWriteStream` by default. */
  createFile?: (path: string) => Writable;
  /** Ends the backup under way when the worker stops. */
  signal?: AbortSignal;
  /** Calls `end` in `ms`, unless the function it returns is called first: what ends a stuck backup. A timer by default. */
  startTimer?: (end: () => void, ms: number) => () => void;
  log?: Pick<Console, "log" | "error">;
};

const realTimer = (end: () => void, ms: number) => {
  const t = setTimeout(end, ms).unref();
  return () => clearTimeout(t);
};

type Left = { id: string; folder: string; file: string; outcome: string | null };

/**
 * Writes a backup when one is due, and returns once it's finished, has failed or isn't due. A failed backup is recorded
 * (src/store/backups.ts) and doesn't throw. Due or not, it deletes the good backups past the newest 7, since the factory
 * may have stopped after it recorded one as good and before it deleted the oldest.
 */
export async function backUpIfDue(d: BackupDeps): Promise<void> {
  const folder = await backupFolder(d.pool);
  if (!folder || !((await backupDue(d.pool, d.now())) || (await older(d)).length)) return;
  const c = await d.pool.connect();
  try {
    if (!(await c.query<{ got: boolean }>("select pg_try_advisory_lock($1) as got", [BACKUP_LOCK_KEY])).rows[0]!.got) return;
    await clearLeftovers(d);
    // A backup that was complete when the factory stopped may have just been recorded as good, so there may be one too many
    // now, and none due.
    await deleteOlder(d);
    if ((await backupDue(d.pool, d.now())) && (await writeOne(d, c, folder))) await deleteOlder(d);
    // Given back by name: Postgres frees a closed session's lock only a moment later, and the next check could come first.
    // A connection that stopped answering isn't waited for longer than that.
    await Promise.race([c.query("rollback; select pg_advisory_unlock_all()").catch(() => {}), sleep(UNLOCK_WAIT_MS, undefined, { ref: false })]);
  } finally {
    // Ends the session too, and with it the settings below, and the lock when it couldn't be given back.
    c.release(true);
  }
}

/**
 * Settles what earlier tries left behind, under the backup lock, so none of them still runs. A try with no outcome was
 * cut off when the factory stopped. If its file already had the finished name, it was complete, so it's recorded as good.
 * Otherwise it failed, and its partial file is deleted.
 */
async function clearLeftovers(d: BackupDeps): Promise<void> {
  const left = (await d.pool.query<Left>(
    "select id, folder, file, outcome from backup_try where outcome is distinct from 'good' and removed_at is null")).rows;
  for (const t of left) {
    const partial = join(t.folder, partialName(t.file));
    const done = join(t.folder, t.file);
    // Its name was free when it started, so a file there now is its own, once the partial one is gone.
    const whole = t.outcome === null && !existsSync(partial) ? await stat(done).catch(() => null) : null;
    if (whole?.isFile()) {
      await d.pool.query("update backup_try set outcome = 'good', finished_at = started_at, size = $2 where id = $1", [t.id, whole.size]);
      continue;
    }
    if (t.outcome === null) {
      await d.pool.query("update backup_try set outcome = 'failed', finished_at = $2, reason = 'The factory stopped before the backup was complete.' where id = $1", [t.id, d.now()]);
    }
    await removed(d, t.id, partial);
  }
}

/** When each file that couldn't be deleted was last tried, by its try's id. */
const notDeleted = new Map<string, number>();

/** Deletes a file the factory wrote and records that it's gone. One that can't be deleted now is tried again later. */
async function removed(d: BackupDeps, id: string, path: string): Promise<void> {
  try {
    await rm(path, { force: true, maxRetries: 5, retryDelay: 200 });
    await d.pool.query("update backup_try set removed_at = $2 where id = $1", [id, d.now()]);
    notDeleted.delete(id);
  } catch (e) {
    notDeleted.set(id, d.now().getTime());
    d.log?.error(`backup: ${path} couldn't be deleted:`, e);
  }
}

/**
 * Each good backup the factory wrote that isn't among the newest 7. One that couldn't be deleted in the last hour is left
 * out, so a file that stays locked isn't tried, and logged, at every check.
 */
async function older(d: BackupDeps): Promise<Left[]> {
  const old = (await d.pool.query<Left>(
    "select id, folder, file, outcome from backup_try where outcome = 'good' and removed_at is null order by finished_at desc, started_at desc offset $1", [KEPT])).rows;
  return old.filter((t) => Math.abs(d.now().getTime() - (notDeleted.get(t.id) ?? -Infinity)) >= RETRY_AFTER_MS);
}

async function deleteOlder(d: BackupDeps): Promise<void> {
  for (const t of await older(d)) await removed(d, t.id, join(t.folder, t.file));
}

/** A name for a try that starts at `at` that no file in the folder has: its own second's, or the next free one's. */
function freeName(folder: string, at: Date): string {
  for (let t = at.getTime(); ; t += 1000) {
    const name = backupName(new Date(t));
    if (!existsSync(join(folder, name)) && !existsSync(join(folder, partialName(name)))) return name;
  }
}

/** Writes one backup and records how it went. True when it's good. */
async function writeOne(d: BackupDeps, c: pg.PoolClient, folder: string): Promise<boolean> {
  const startedAt = d.now();
  const file = freeName(folder, startedAt);
  const partial = join(folder, partialName(file));
  const id = (await d.pool.query<{ id: string }>(
    "insert into backup_try (started_at, folder, file) values ($1, $2, $3) returning id", [startedAt, folder, file])).rows[0]!.id;
  const stalled = new AbortController();
  const signal = d.signal ? AbortSignal.any([d.signal, stalled.signal]) : stalled.signal;
  let stopTimer = () => {};
  const moving = () => {
    stopTimer();
    stopTimer = (d.startTimer ?? realTimer)(() => stalled.abort(new Error("Nothing could be read or written for 10 minutes.")), STALL_MS);
  };
  try {
    signal.throwIfAborted();
    if (!(await stat(folder).catch(() => null))?.isDirectory()) throw new Error(`The backup folder ${folder} isn't there.`);
    moving();
    const contents = async function* () {
      for await (const chunk of backupOf(d, c, id, signal)) {
        moving();
        yield chunk;
      }
    };
    await pipeline(contents, createGzip(), (d.createFile ?? createWriteStream)(partial), { signal });
    const h = await open(partial, "r+");
    try {
      await h.sync();
    } finally {
      await h.close();
    }
    const { size } = await stat(partial);
    const done = join(folder, file);
    if (existsSync(done)) throw new Error(`Another file took the backup's name, ${file}.`);
    await rename(partial, done);
    await d.pool.query("update backup_try set outcome = 'good', finished_at = $2, size = $3 where id = $1", [id, d.now(), size]);
    d.log?.log(`backup: wrote ${done}, ${size} bytes`);
    return true;
  } catch (e) {
    const reason = why(signal.aborted ? signal.reason : e);
    d.log?.error(`backup: failed: ${reason}`);
    try {
      // Only while it has no outcome: a backup that got its finished name stays for the next check to record as good.
      if (!existsSync(join(folder, file)) || existsSync(partial)) {
        await d.pool.query("update backup_try set outcome = 'failed', finished_at = $2, reason = $3 where id = $1", [id, d.now(), reason]);
        await removed(d, id, partial);
      }
    } catch (e2) {
      // With no outcome it reads as cut off, so the next try settles it.
      d.log?.error("backup: the failure couldn't be recorded:", e2);
    }
    return false;
  } finally {
    stopTimer();
  }
}

/** An error as the reason Floor shows. An error with no message of its own gives its code or its first cause. */
function why(e: unknown): string {
  const err = e as { message?: string; code?: string; errors?: unknown[]; name?: string };
  const text = err?.message?.trim() || (err?.errors?.[0] ? why(err.errors[0]) : "") || err?.code || err?.name || String(e);
  return text.replace(/\s+/g, " ").slice(0, 500);
}

const jsonLine = (v: unknown) => Buffer.from(`${JSON.stringify(v)}\n`);

async function* backupOf(d: BackupDeps, c: pg.PoolClient, id: string, signal: AbortSignal): AsyncGenerator<Buffer> {
  const takenAt = d.now().toISOString();
  const n = { rows: 0, blobs: 0 };
  yield* databaseOf(c, { takenAt, id }, n);
  yield* blobsOf(d.blob, n, signal);
  yield jsonLine({ end: true, at: d.now().toISOString(), rows: n.rows, blobs: n.blobs });
}

/** Every table's rows, as one snapshot holds them, which blocks no one's reads or writes. */
async function* databaseOf(c: pg.PoolClient, t: { takenAt: string; id: string }, n: { rows: number }): AsyncGenerator<Buffer> {
  await c.query(`set statement_timeout = ${STALL_MS}`);
  // So each value's text reads back as the same value, whatever the server's or the database's own settings.
  await c.query("set timezone = 'UTC'; set datestyle = 'ISO'; set intervalstyle = 'postgres'; set extra_float_digits = 1");
  await c.query("begin isolation level repeatable read read only");
  const migrations = (await c.query<{ name: string }>("select name from schema_migrations order by name")).rows.map((r) => r.name);
  yield jsonLine({ format: FORMAT, version: VERSION, takenAt: t.takenAt, try: t.id, migrations });
  const tables = (await c.query<{ name: string; columns: string[]; list: string }>(
    `select r.relname as name, array_agg(a.attname::text order by a.attnum) as columns, string_agg(format('%I::text', a.attname), ', ' order by a.attnum) as list
     from pg_class r join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
     where r.relnamespace = 'public'::regnamespace and r.relkind = 'r' and not r.relname = any($1) group by r.relname order by r.relname`, [LEFT_OUT])).rows;
  for (const { name, columns, list } of tables) {
    yield jsonLine({ table: name, columns });
    await c.query(`declare rows_of no scroll cursor for select to_json(array[${list}]::text[])::text as r from public."${name.replaceAll('"', '""')}"`);
    for (;;) {
      const rows = (await c.query<{ r: string }>(`fetch ${ROWS_AT_ONCE} from rows_of`)).rows;
      if (rows.length === 0) break;
      n.rows += rows.length;
      yield Buffer.from(rows.map((r) => `${r.r}\n`).join(""));
    }
    await c.query("close rows_of");
  }
  const sequences = (await c.query<{ name: string; value: string }>(
    "select sequencename as name, last_value::text as value from pg_sequences where schemaname = 'public' and last_value is not null order by 1")).rows;
  yield jsonLine({ sequences: Object.fromEntries(sequences.map((s) => [s.name, s.value])) });
  // The snapshot ends here, so the blobs, which take longer, hold no old rows back from vacuum.
  await c.query("commit");
}

async function* blobsOf(connection: string, n: { blobs: number }, abortSignal: AbortSignal): AsyncGenerator<Buffer> {
  const service = BlobServiceClient.fromConnectionString(connection, { retryOptions: { maxTries: 3, retryDelayInMs: 1000, maxRetryDelayInMs: 5000 } });
  for await (const { name: container } of service.listContainers({ abortSignal })) {
    const client = service.getContainerClient(container);
    for await (const { name } of client.listBlobsFlat({ abortSignal })) {
      // The size comes with the bytes, since a blob may have been written again after it was listed.
      const r = await client.getBlobClient(name).download(0, undefined, { abortSignal, maxRetryRequests: 3 }).catch((e: unknown) => {
        if (e instanceof RestError && e.statusCode === 404) return null;
        throw e;
      });
      if (!r) continue;
      const size = r.contentLength ?? 0;
      n.blobs++;
      yield jsonLine({ blob: `${container}/${name}`, size });
      let got = 0;
      for await (const chunk of r.readableStreamBody!) {
        got += chunk.length;
        yield chunk as Buffer;
      }
      if (got !== size) throw new Error(`The blob storage gave ${got} of the ${size} bytes of ${container}/${name}.`);
      yield Buffer.from("\n");
    }
  }
}
