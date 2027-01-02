// #1732: the daily backup of the factory's database and blob storage to the folder the owner sets on the Configuration
// page. The worker calls backUpIfDue on a loop of its own, apart from the scheduler's tick, so no claim waits for one.
//
// The database is read first, in one snapshot, and then every blob. A cell stores a transcript before a row points to it,
// and nothing deletes a blob, so each blob that a backed-up row points to is in the backup.
import { BlobServiceClient, RestError } from "@azure/storage-blob";
import { existsSync } from "node:fs";
import { type FileHandle, open, rename, rm, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { createGzip } from "node:zlib";
import type pg from "pg";
import { backupDue, backupFolder, RETRY_AFTER_MS, shortReason, withoutFolder } from "../store/backups.ts";
import { backupName, FORMAT, partialName, VERSION } from "./format.ts";

/** The name the worker's loop runs the check under, in its log and its `runs`. */
export const BACKUP_JOB = "checking whether a backup is due";
/** How many good backups the folder keeps. */
export const KEPT = 7;
/** The session-level advisory lock a backup is written under. Migrations lock 7400 and the worker 7401. */
const BACKUP_LOCK_KEY = 7402;
/** Tables whose rows a backup leaves out: sign-in sessions. */
const LEFT_OUT = ["session"];
/**
 * A backup that writes nothing for this long fails, so one stuck on a dead connection or a write that never ends is tried
 * again. Each answer of the database outside the backup's own reads, and each of the blob storage's to a restore, is waited
 * for as long.
 */
export const STALL_MS = 10 * 60_000;
const ROWS_AT_ONCE = 200;
/** How long what is being ended is waited for, before the backup goes on without it. */
const END_WAIT_MS = 5_000;
/** How often, and how far apart, a partial file that another program holds is tried again. */
const LOCKED_TRIES = 60;
const LOCKED_WAIT_MS = 1_000;
/** What Windows answers while another program, such as a sync client or a virus scanner, has the file open. */
const LOCKED = new Set(["EBUSY", "EPERM", "EACCES"]);

/** Calls `end` in `ms`, unless the function it returns is called first. */
export type StartTimer = (end: () => void, ms: number) => () => void;

export type BackupDeps = {
  pool: pg.Pool;
  /** FACTORY_BLOB: the connection string of the blob account that is backed up. */
  blob: string;
  /** The time now: what a backup is due by, and when a try started and finished. */
  now: () => Date;
  /** Opens the partial file, which is there and empty, to write the backup to. By default it's written as it was made. */
  createFile?: (path: string) => Writable;
  /** Ends the backup under way when the worker stops. */
  signal?: AbortSignal;
  /** What ends a stuck backup. A timer by default. */
  startTimer?: StartTimer;
  /** Waits `ms`, or rejects once `signal` is aborted: between tries at a file another program holds. A timer by default. */
  wait?: (ms: number, signal: AbortSignal) => Promise<unknown>;
  /** What it logs never holds the folder's path, since live evidence can quote the worker's log on a public issue. */
  log?: Pick<Console, "log" | "error">;
};

export const realTimer: StartTimer = (end, ms) => {
  const t = setTimeout(end, ms).unref();
  return () => clearTimeout(t);
};

type Left = { id: string; folder: string; file: string; outcome: string | null; size: string | null };

const isFolder = async (path: string) => !!(await stat(path).catch(() => null))?.isDirectory();
/** Waits for `work` to end, however it does, but no longer than END_WAIT_MS. */
const briefly = (work: Promise<unknown>) => Promise.race([work.catch(() => {}), sleep(END_WAIT_MS, undefined, { ref: false })]);
const codeOf = (e: unknown) => (e as { code?: string } | null)?.code ?? "";

/** What `work` gives, or a rejection as soon as `signal` is aborted, since not all work can be ended, such as a query. */
function unlessAborted<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const end = () => reject(signal.reason);
    if (signal.aborted) end();
    else signal.addEventListener("abort", end, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", end));
  });
}

/** What the database answers to `asked`, or a rejection after STALL_MS. */
function answered<T>(d: BackupDeps, asked: Promise<T>): Promise<T> {
  const stalled = new AbortController();
  const stopTimer = (d.startTimer ?? realTimer)(() => stalled.abort(new Error("The database didn't answer for 10 minutes.")), STALL_MS);
  return unlessAborted(stalled.signal, asked).finally(stopTimer);
}

async function connected(d: BackupDeps): Promise<pg.PoolClient> {
  const connecting = d.pool.connect();
  try {
    return await answered(d, connecting);
  } catch (e) {
    // One that comes after all goes back.
    connecting.then((c) => c.release(), () => {});
    throw e;
  }
}

/**
 * `d` with a pool whose queries end after STALL_MS. Without that, one dead connection would hold up this check, and with it
 * every later one. The connection of a query that failed is closed, so the next query gets another.
 */
function withAnswers(d: BackupDeps): BackupDeps {
  const query = async (text: string, values?: unknown[]) => {
    const c = await connected(d);
    let failed = true;
    try {
      const r = await answered(d, c.query(text, values));
      failed = false;
      return r;
    } finally {
      c.release(failed);
    }
  };
  return { ...d, pool: { query, connect: () => connected(d) } as unknown as pg.Pool };
}

/**
 * Writes a backup when one is due, and returns once it's finished, has failed or isn't due. A failed backup is recorded
 * (src/store/backups.ts) and doesn't throw. Due or not, it deletes the good backups past the newest 7, since the factory
 * may have stopped after it recorded one as good and before it deleted the oldest.
 */
export async function backUpIfDue(given: BackupDeps): Promise<void> {
  const d = withAnswers(given);
  const folder = await backupFolder(d.pool);
  if (!folder || !((await backupDue(d.pool, d.now())) || (await pastNewest(d)).length)) return;
  const c = await d.pool.connect();
  try {
    if (!(await answered(d, c.query<{ got: boolean }>("select pg_try_advisory_lock($1) as got", [BACKUP_LOCK_KEY]))).rows[0]!.got) return;
    await clearLeftovers(d);
    // A backup that was complete when the factory stopped may have just been recorded as good, so there may be one too many
    // now, and none due.
    await deleteOlder(d);
    if ((await backupDue(d.pool, d.now())) && (await writeOne(d, c, folder))) await deleteOlder(d);
    // Given back by name: Postgres frees a closed session's lock only a moment later, and the next check could come first.
    // A connection that stopped answering isn't waited for longer than that.
    await briefly(c.query("rollback; select pg_advisory_unlock_all()"));
  } finally {
    // Ends the session too, and with it the settings below, and the lock when it couldn't be given back.
    c.release(true);
  }
}

/**
 * Settles what earlier tries left behind, under the backup lock, so none of them still runs. A try with no outcome was
 * cut off when the factory stopped. If its file already had the finished name, it was complete, so it's recorded as good.
 * Otherwise it failed, and its partial file is deleted. While a try's folder can't be reached nothing can be told of its
 * files, so it's left for a later check.
 */
async function clearLeftovers(d: BackupDeps): Promise<void> {
  const left = (await d.pool.query<Left>(
    "select id, folder, file, outcome, size from backup_try where outcome is distinct from 'good' and removed_at is null")).rows;
  for (const t of left) {
    if (!(await isFolder(t.folder))) continue;
    const partial = join(t.folder, partialName(t.file));
    const done = join(t.folder, t.file);
    // The try made its partial file itself (claimName), and the finished name was free then, so a finished file with no
    // partial one beside it is its own.
    const whole = t.outcome === null && !existsSync(partial) ? await stat(done).catch(() => null) : null;
    if (whole?.isFile()) {
      await d.pool.query("update backup_try set outcome = 'good', finished_at = started_at, size = $2 where id = $1", [t.id, whole.size]);
      continue;
    }
    if (t.outcome === null) {
      await d.pool.query("update backup_try set outcome = 'failed', finished_at = $2, reason = 'The factory stopped before the backup was complete.' where id = $1", [t.id, d.now()]);
    }
    await removed(d, t, partial);
  }
}

/** When each file that couldn't be deleted was last tried, by its try's id. */
const notDeleted = new Map<string, number>();

/**
 * Deletes a file the factory wrote and records that it's gone. One that can't be deleted now is tried again later, and so
 * is one whose folder can't be reached, since deleting a path that isn't there succeeds.
 */
async function removed(d: BackupDeps, { id, folder }: Pick<Left, "id" | "folder">, path: string): Promise<void> {
  try {
    await rm(path, { force: true, maxRetries: 5, retryDelay: 200 });
    if (!(await isFolder(folder))) return;
    await d.pool.query("update backup_try set removed_at = $2 where id = $1", [id, d.now()]);
    notDeleted.delete(id);
  } catch (e) {
    notDeleted.set(id, d.now().getTime());
    d.log?.error(`backup: ${basename(path)} couldn't be deleted: ${shortReason(withoutFolder(why(e), folder))}`);
  }
}

/**
 * What is at a good backup's path: the `whole` backup, a regular file of the size recorded; something `else`, such as a
 * backup cut short or a file of the owner's; nothing, as the file is `gone`; or nothing that can be told, as its folder is
 * `away`, such as on an unplugged drive.
 */
async function lookAt(t: Left): Promise<"whole" | "else" | "gone" | "away"> {
  try {
    const s = await stat(join(t.folder, t.file));
    return s.isFile() && s.size === Number(t.size) ? "whole" : "else";
  } catch (e) {
    return codeOf(e) === "ENOENT" && (await isFolder(t.folder)) ? "gone" : "away";
  }
}

/**
 * The good backups to settle: each whole one past the newest 7 whole ones, to delete, and each that's gone, to record as
 * such. Only whole ones count, so a backup that was lost or cut short costs no older one, and nothing else is deleted. One
 * that couldn't be deleted in the last hour is left out, so a file that stays locked isn't tried, and logged, at every check.
 */
async function pastNewest(d: BackupDeps): Promise<(Left & { at: "whole" | "gone" })[]> {
  const good = (await d.pool.query<Left>(
    "select id, folder, file, outcome, size from backup_try where outcome = 'good' and removed_at is null order by seq desc")).rows;
  if (good.length <= KEPT) return [];
  const settle: (Left & { at: "whole" | "gone" })[] = [];
  let whole = 0;
  for (const t of good) {
    const at = await lookAt(t);
    if (at === "gone") settle.push({ ...t, at });
    else if (at === "whole" && ++whole > KEPT && Math.abs(d.now().getTime() - (notDeleted.get(t.id) ?? -Infinity)) >= RETRY_AFTER_MS) settle.push({ ...t, at });
  }
  return settle;
}

async function deleteOlder(d: BackupDeps): Promise<void> {
  for (const t of await pastNewest(d)) {
    if (t.at === "whole") await removed(d, t, join(t.folder, t.file));
    else await d.pool.query("update backup_try set removed_at = $2 where id = $1", [t.id, d.now()]);
  }
}

type Claim = { file: string; partial: string; handle: FileHandle };

/**
 * Makes the partial file of a try that starts at `at`, under its own second's name or the next free one's. It makes the
 * file only if none is there, so two factories that share a folder never write into one file, and a partial file that a
 * row names is always the factory's own.
 */
async function claimName(folder: string, at: Date): Promise<Claim> {
  for (let t = at.getTime(); ; t += 1000) {
    const file = backupName(new Date(t));
    const partial = join(folder, partialName(file));
    if (existsSync(join(folder, file)) || existsSync(partial)) continue;
    let handle: FileHandle;
    try {
      handle = await open(partial, "wx");
    } catch (e) {
      if (codeOf(e) === "EEXIST") continue;
      throw e;
    }
    if (!existsSync(join(folder, file))) return { file, partial, handle };
    // Another factory finished its backup of this name between the two looks.
    await handle.close();
    await rm(partial, { force: true });
  }
}

/** Runs `use` on the partial file, and again each second for a minute while another program holds the file. */
async function onceFree<T>(d: BackupDeps, signal: AbortSignal, use: () => Promise<T>): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await use();
    } catch (e) {
      if (n >= LOCKED_TRIES || !LOCKED.has(codeOf(e))) throw e;
      await (d.wait ?? ((ms, s) => sleep(ms, undefined, { signal: s })))(LOCKED_WAIT_MS, signal);
    }
  }
}

/** Has the disk hold all of the partial file, and gives its size. */
async function synced(d: BackupDeps, signal: AbortSignal, partial: string): Promise<number> {
  const h = await onceFree(d, signal, () => open(partial, "r+"));
  try {
    await h.sync();
    return (await h.stat()).size;
  } finally {
    await h.close();
  }
}

/** Writes one backup and records how it went. True when it's good. */
async function writeOne(d: BackupDeps, c: pg.PoolClient, folder: string): Promise<boolean> {
  const startedAt = d.now();
  let claim: Claim;
  try {
    d.signal?.throwIfAborted();
    if (!(await isFolder(folder))) throw new Error(`The backup folder ${folder} isn't there.`);
    claim = await claimName(folder, startedAt);
  } catch (e) {
    const reason = why(d.signal?.aborted ? d.signal.reason : e);
    // It made no file, so there's nothing of it to delete, now or later.
    await d.pool.query(
      "insert into backup_try (started_at, folder, file, outcome, finished_at, reason, removed_at) values ($1, $2, $3, 'failed', $4, $5, $4)",
      [startedAt, folder, backupName(startedAt), d.now(), reason]);
    d.log?.error(`backup: failed: ${shortReason(withoutFolder(reason, folder))}`);
    return false;
  }
  const { file, partial, handle } = claim;
  let id: string;
  try {
    id = (await d.pool.query<{ id: string }>(
      "insert into backup_try (started_at, folder, file) values ($1, $2, $3) returning id", [startedAt, folder, file])).rows[0]!.id;
  } catch (e) {
    // Their own errors would name the folder in the worker's log.
    await handle.close().catch(() => {});
    await rm(partial, { force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    throw e;
  }
  const stalled = new AbortController();
  const signal = d.signal ? AbortSignal.any([d.signal, stalled.signal]) : stalled.signal;
  let stopTimer = () => {};
  const moving = () => {
    stopTimer();
    stopTimer = (d.startTimer ?? realTimer)(() => stalled.abort(new Error("Nothing could be read or written for 10 minutes.")), STALL_MS);
  };
  try {
    signal.throwIfAborted();
    moving();
    const contents = async function* () {
      for await (const chunk of backupOf(d, c, id, signal)) {
        // What comes after the backup was ended starts no timer again.
        signal.throwIfAborted();
        moving();
        yield chunk;
      }
    };
    if (d.createFile) await handle.close();
    const writing = pipeline(contents, createGzip(), d.createFile ? d.createFile(partial) : handle.createWriteStream(), { signal });
    try {
      await unlessAborted(signal, writing);
    } catch (e) {
      // The pipeline closes the file as it ends, but it waits for a write under way, which may never end.
      await briefly(writing);
      throw e;
    }
    const size = await unlessAborted(signal, synced(d, signal, partial));
    const done = join(folder, file);
    await onceFree(d, signal, async () => {
      if (existsSync(done)) throw new Error(`Another file took the backup's name, ${file}.`);
      await rename(partial, done);
    });
    await d.pool.query("update backup_try set outcome = 'good', finished_at = $2, size = $3 where id = $1", [id, d.now(), size]);
    d.log?.log(`backup: wrote ${file}, ${size} bytes`);
    return true;
  } catch (e) {
    const reason = why(signal.aborted ? signal.reason : e);
    d.log?.error(`backup: failed: ${shortReason(withoutFolder(reason, folder))}`);
    // Windows deletes no file that is still open here.
    await briefly(handle.close());
    try {
      // Only while it has no outcome: a backup that got its finished name stays for the next check to record as good.
      if (!existsSync(join(folder, file)) || existsSync(partial)) {
        await d.pool.query("update backup_try set outcome = 'failed', finished_at = $2, reason = $3 where id = $1", [id, d.now(), reason]);
        await removed(d, { id, folder }, partial);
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

/**
 * An error as the reason that is recorded, whole, since the folder is taken out of it before it's cut (shortReason). An
 * error with no message of its own gives its code or its first cause.
 */
function why(e: unknown): string {
  const err = e as { message?: string; code?: string; errors?: unknown[]; name?: string };
  const text = err?.message?.trim() || (err?.errors?.[0] ? why(err.errors[0]) : "") || err?.code || err?.name || String(e);
  return text;
}

const jsonLine = (v: unknown) => Buffer.from(`${JSON.stringify(v)}\n`);

async function* backupOf(d: BackupDeps, c: pg.PoolClient, id: string, signal: AbortSignal): AsyncGenerator<Buffer> {
  const takenAt = d.now().toISOString();
  const n = { rows: 0, blobs: 0 };
  yield* databaseOf(c, { takenAt, id }, n, signal);
  yield* blobsOf(d.blob, n, signal);
  yield jsonLine({ end: true, at: d.now().toISOString(), rows: n.rows, blobs: n.blobs });
}

/**
 * Every table's rows, as one snapshot holds them, which blocks no one's reads or writes. Each query is given up once
 * `signal` is aborted, since the pipeline ends only once this generator does, and a dead connection never answers.
 */
async function* databaseOf(c: pg.PoolClient, t: { takenAt: string; id: string }, n: { rows: number }, signal: AbortSignal): AsyncGenerator<Buffer> {
  const ask = <R extends pg.QueryResultRow>(text: string, values?: unknown[]) => unlessAborted(signal, c.query<R>(text, values));
  await ask(`set statement_timeout = ${STALL_MS}`);
  // So each value's text reads back as the same value, whatever the server's or the database's own settings.
  await ask("set timezone = 'UTC'; set datestyle = 'ISO'; set intervalstyle = 'postgres'; set extra_float_digits = 1");
  await ask("begin isolation level repeatable read read only");
  const migrations = (await ask<{ name: string }>("select name from schema_migrations order by name")).rows.map((r) => r.name);
  yield jsonLine({ format: FORMAT, version: VERSION, takenAt: t.takenAt, try: t.id, migrations });
  const tables = (await ask<{ name: string; columns: string[]; list: string }>(
    `select r.relname as name, array_agg(a.attname::text order by a.attnum) as columns, string_agg(format('%I::text', a.attname), ', ' order by a.attnum) as list
     from pg_class r join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
     where r.relnamespace = 'public'::regnamespace and r.relkind = 'r' and not r.relname = any($1) group by r.relname order by r.relname`, [LEFT_OUT])).rows;
  for (const { name, columns, list } of tables) {
    yield jsonLine({ table: name, columns });
    await ask(`declare rows_of no scroll cursor for select to_json(array[${list}]::text[])::text as r from public."${name.replaceAll('"', '""')}"`);
    for (;;) {
      const rows = (await ask<{ r: string }>(`fetch ${ROWS_AT_ONCE} from rows_of`)).rows;
      if (rows.length === 0) break;
      n.rows += rows.length;
      yield Buffer.from(rows.map((r) => `${r.r}\n`).join(""));
    }
    await ask("close rows_of");
  }
  const sequences = (await ask<{ name: string; value: string }>(
    "select sequencename as name, last_value::text as value from pg_sequences where schemaname = 'public' and last_value is not null order by 1")).rows;
  yield jsonLine({ sequences: Object.fromEntries(sequences.map((s) => [s.name, s.value])) });
  // The snapshot ends here, so the blobs, which take longer, hold no old rows back from vacuum.
  await ask("commit");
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
