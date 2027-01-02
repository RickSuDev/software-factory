// #1732: restores a backup into an empty database and empty blob storage. The whole file is read once before anything is
// written, the database changes in one transaction that commits last, and a restore that stops deletes each blob and
// container it made. So a restore that stops changes nothing, unless the blob storage no longer answers those deletes, which
// it then says.
import { BlobServiceClient, type ContainerClient } from "@azure/storage-blob";
import { existsSync } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type pg from "pg";
import { applyMigrations, PROBE_RUNS_TABLE } from "../store/db.ts";
import { realTimer, STALL_MS, type StartTimer } from "./backup.ts";
import { BACKUP_FILE, NotWhole, partialName, readBackup, type Header } from "./format.ts";

export type RestoreDeps = {
  pool: pg.Pool;
  /** The connection string of the blob account that is restored into. */
  blob: string;
  /** The backup folder, as a full path, and the backup's file name in it. */
  folder: string;
  name: string;
  log: (line: string) => void;
  /** What ends a request the blob storage doesn't answer. A timer by default. */
  startTimer?: StartTimer;
};

export type Restored = { takenAt: string; rows: number; blobs: number };

/** A row batch's most bytes, unless one row alone is larger. */
const BATCH_BYTES = 1_000_000;
/** A blob up to this size is read whole. A larger one is sent in blocks of about this size. */
const BLOCK_BYTES = 8_000_000;

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

export async function restoreBackup(d: RestoreDeps): Promise<Restored> {
  const path = join(d.folder, d.name);
  const file = d.name && basename(d.name) === d.name ? await stat(path).catch(() => null) : null;
  if (!file?.isFile()) throw new Error(`There is no such backup: ${d.folder} holds no file named "${d.name}".`);
  const { end } = await readBackup(path).catch((e: unknown) => {
    throw e instanceof NotWhole ? new Error(`The backup isn't whole: ${e.message}. Nothing was restored.`) : e;
  });
  const blobs = blobWriter(d.blob, d.startTimer ?? realTimer);
  if (await blobs.holdsFiles()) throw new Error("The blob storage already holds files, so nothing was restored. A backup is restored only into empty blob storage.");
  const c = await d.pool.connect();
  let restored: Restored;
  let notes: string[];
  try {
    // A service that still runs holds its tables only for moments, so a longer wait means something else uses them.
    await c.query("set lock_timeout = '30s'");
    await c.query("set timezone = 'UTC'; set datestyle = 'ISO'; set intervalstyle = 'postgres'");
    await c.query("begin");
    await emptied(c);
    const db = databaseWriter(c, d.log);
    const { header } = await readBackup(path, { ...db.reader, blob: blobs.write }, db.begin);
    await db.finish();
    notes = [...(await recordRestored(c, d, header, end.at, file.size)), ...(await untracked(c, d.folder))];
    await c.query("commit");
    restored = { takenAt: header.takenAt, rows: end.rows, blobs: end.blobs };
  } catch (e) {
    await c.query("rollback").catch(() => {});
    await blobs.undo(d.log);
    throw e;
  } finally {
    c.release(true);
  }
  // Only once it's committed, since a restore that stopped took nothing over.
  for (const line of notes) d.log(line);
  return restored;
}

/** Clears a database that holds no item, such as a new install's, of its tables. One that holds items is refused. */
async function emptied(c: pg.PoolClient): Promise<void> {
  const tables = (await c.query<{ name: string }>("select tablename as name from pg_tables where schemaname = 'public'")).rows.map((r) => r.name);
  if (tables.length === 0) return;
  if (!tables.includes("schema_migrations") || !tables.includes("item")) throw new Error("The database holds tables that aren't a factory's, so nothing was restored.");
  // Locked before it's read, so no item can be added between the check and the restore.
  await c.query("lock table item in access exclusive mode");
  if ((await c.query("select 1 from item limit 1")).rowCount) throw new Error("The database already holds items, so nothing was restored. A backup is restored only into a database with no items.");
  await c.query(`drop table ${tables.map((t) => `public.${quoted(t)}`).join(", ")} cascade`);
}

/**
 * Puts the backup's rows into the tables its own migrations make, so a backup from an older version fits. The next
 * start's migrate brings the schema up to date, as it does for any older database.
 */
function databaseWriter(c: pg.PoolClient, log: (line: string) => void) {
  let foreignKeys: { on: string; name: string; def: string }[] = [];
  let insert: string | null = null;
  let batch: string[] = [];
  let bytes = 0;
  const flush = async () => {
    if (insert && batch.length) await c.query(insert, [`[${batch.join(",")}]`]);
    batch = [];
    bytes = 0;
  };
  return {
    begin: async (h: Header) => {
      await applyMigrations(c, h.migrations);
      // The tables come in name order, so a row may point to one not there yet. Each key is checked as it's added again.
      foreignKeys = (await c.query<{ on: string; name: string; def: string }>(
        `select conrelid::regclass::text as "on", quote_ident(conname) as name, pg_get_constraintdef(oid) as def
         from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace`)).rows;
      for (const k of foreignKeys) await c.query(`alter table ${k.on} drop constraint ${k.name}`);
      // The rows the migrations themselves added, such as the WIP policy's, come from the backup instead.
      const tables = (await c.query<{ name: string }>("select tablename as name from pg_tables where schemaname = 'public'")).rows;
      await c.query(`truncate ${tables.map((t) => `public.${quoted(t.name)}`).join(", ")}`);
    },
    reader: {
      async table(name: string, columns: string[]) {
        await flush();
        if (name === "probe_runs") await c.query(PROBE_RUNS_TABLE);
        const types = new Map((await c.query<{ name: string; type: string }>(
          `select attname as name, format_type(atttypid, atttypmod) as type from pg_attribute
           where attrelid = to_regclass($1) and attnum > 0 and not attisdropped`, [`public.${quoted(name)}`])).rows.map((r) => [r.name, r.type]));
        insert = null;
        if (types.size === 0) return log(`The backup's table "${name}" isn't one of the factory's, so it was left out.`);
        const strange = columns.find((x) => !types.has(x));
        if (strange) throw new Error(`The backup's table "${name}" has a column "${strange}" that this factory doesn't know.`);
        insert = `insert into public.${quoted(name)} (${columns.map(quoted).join(", ")})
          select ${columns.map((x, i) => `(r->>${i})::${types.get(x)}`).join(", ")} from json_array_elements($1::json) r`;
      },
      async row(json: string) {
        batch.push(json);
        bytes += json.length;
        if (bytes >= BATCH_BYTES) await flush();
      },
      async sequences(values: Record<string, string>) {
        await flush();
        for (const [name, value] of Object.entries(values)) {
          await c.query("select setval(to_regclass($1), $2::bigint) where to_regclass($1) is not null", [`public.${quoted(name)}`, value]);
        }
      },
    },
    async finish() {
      await flush();
      for (const k of foreignKeys) await c.query(`alter table ${k.on} add constraint ${k.name} ${k.def}`);
    },
  };
}

/**
 * The backup holds its own try as one still under way, since it was. Records it as the good backup it became, under the
 * name the factory gave it: the file restored from may be the owner's own copy, which the factory must never delete.
 *
 * When a good backup's recorded folder is gone, such as on a new machine, the backup is recorded as in this one if it's
 * here, whole, so the next backups still delete the older ones. A file of another size under its name isn't that backup,
 * so it's left alone. While the recorded folder is there, a file missing from it may be
 * one the factory deleted after this backup was taken, so the one here may be the owner's copy and isn't taken over.
 * Returns what to tell the owner of the files taken over.
 */
async function recordRestored(c: pg.PoolClient, d: RestoreDeps, h: Header, at: string, size: number): Promise<string[]> {
  await c.query("update backup_try set outcome = 'good', finished_at = $2, size = $3 where id = $1", [h.try, at, size]);
  const good = (await c.query<{ id: string; folder: string; file: string; size: string | null }>(
    "select id, folder, file, size from backup_try where outcome = 'good' and removed_at is null order by file")).rows;
  const taken: string[] = [];
  for (const t of good) {
    if (existsSync(t.folder)) continue;
    const here = await stat(join(d.folder, t.file)).catch(() => null);
    if (!here?.isFile() || here.size !== Number(t.size)) continue;
    await c.query("update backup_try set folder = $2 where id = $1", [t.id, d.folder]);
    taken.push(t.file);
  }
  if (!taken.length) return [];
  return [
    `The folder these backups were written to is gone, so the factory now counts the ones in ${d.folder} as its own, and deletes each once it's past the newest 7. Copy any you want to keep to another folder:`,
    ...taken.map((f) => `  ${f}`),
  ];
}

/**
 * What to tell the owner of the backup files that the restored database has no record of, such as those written after the
 * restored backup was taken. Their names alone don't show that the factory wrote them, so it never deletes them. Looks in
 * `folder` and in each folder the restored database says holds a backup.
 */
async function untracked(c: pg.PoolClient, folder: string): Promise<string[]> {
  const tracked = (await c.query<{ folder: string; file: string }>("select folder, file from backup_try where removed_at is null")).rows;
  // One folder may be written in two ways, such as with a slash at its end.
  const real = (path: string) => realpath(path).catch(() => resolve(path));
  const known = new Map<string, Set<string>>([[await real(folder), new Set()]]);
  for (const t of tracked) {
    const at = await real(t.folder);
    known.set(at, (known.get(at) ?? new Set()).add(t.file).add(partialName(t.file)));
  }
  const left: string[] = [];
  for (const [at, files] of known) {
    // A folder that can't be read has nothing to list, and is no reason to stop the restore.
    const names = await readdir(at).catch(() => []);
    left.push(...names.filter((n) => BACKUP_FILE.test(n) && !files.has(n)).sort().map((n) => `  ${join(at, n)}`));
  }
  return left.length ? ["The restored factory has no record of these backup files, so it never deletes them. Delete the ones you don't need by hand:", ...left] : [];
}

function blobWriter(connection: string, startTimer: StartTimer) {
  const service = BlobServiceClient.fromConnectionString(connection, { retryOptions: { maxTries: 3, retryDelayInMs: 1000, maxRetryDelayInMs: 5000 } });
  const containers = new Map<string, ContainerClient>();
  const made: ContainerClient[] = [];
  const written: { container: ContainerClient; name: string }[] = [];
  /**
   * Makes one call to the blob storage, its retries included, and ends it after STALL_MS. The SDK itself sets no limit on
   * the wait for an answer. Each call has a signal of its own, so `undo` still works after one was ended.
   */
  async function answered<T>(call: (abortSignal: AbortSignal) => Promise<T>): Promise<T> {
    const stalled = new AbortController();
    const stopTimer = startTimer(() => stalled.abort(new Error("The blob storage didn't answer for 10 minutes.")), STALL_MS);
    try {
      return await call(stalled.signal);
    } catch (e) {
      throw stalled.signal.aborted ? stalled.signal.reason : e;
    } finally {
      stopTimer();
    }
  }
  return {
    async holdsFiles(): Promise<boolean> {
      const names = await answered(async (abortSignal) => {
        const found: string[] = [];
        for await (const { name } of service.listContainers({ abortSignal })) found.push(name);
        return found;
      });
      for (const name of names) {
        if (!(await answered((abortSignal) => service.getContainerClient(name).listBlobsFlat({ abortSignal }).next())).done) return true;
      }
      return false;
    },
    async write(path: string, size: number, bytes: AsyncGenerator<Buffer>): Promise<void> {
      const cut = path.indexOf("/");
      const name = path.slice(cut + 1);
      let container = containers.get(path.slice(0, cut));
      if (!container) {
        const fresh = service.getContainerClient(path.slice(0, cut));
        if ((await answered((abortSignal) => fresh.createIfNotExists({ abortSignal }))).succeeded) made.push(fresh);
        container = fresh;
        containers.set(path.slice(0, cut), container);
      }
      const blob = container.getBlockBlobClient(name);
      // Noted first, since an upload that failed may still have stored it.
      written.push({ container, name });
      if (size <= BLOCK_BYTES) {
        const parts: Buffer[] = [];
        for await (const b of bytes) parts.push(b);
        const whole = Buffer.concat(parts);
        await answered((abortSignal) => blob.uploadData(whole, { abortSignal }));
        return;
      }
      // Block by block here, since the SDK's uploadStream gives its blocks' requests no abort signal.
      const ids: string[] = [];
      let parts: Buffer[] = [];
      let held = 0;
      const stage = async () => {
        const block = Buffer.concat(parts);
        parts = [];
        held = 0;
        const id = Buffer.from(String(ids.length).padStart(8, "0")).toString("base64");
        await answered((abortSignal) => blob.stageBlock(id, block, block.length, { abortSignal }));
        ids.push(id);
      };
      for await (const b of bytes) {
        parts.push(b);
        held += b.length;
        if (held >= BLOCK_BYTES) await stage();
      }
      if (held) await stage();
      await answered((abortSignal) => blob.commitBlockList(ids, { abortSignal }));
    },
    /** Deletes what this restore stored. It stops at the first delete that fails, so a dead storage holds it up once. */
    async undo(log: (line: string) => void): Promise<void> {
      try {
        for (const w of written) await answered((abortSignal) => w.container.getBlobClient(w.name).deleteIfExists({ abortSignal }));
        for (const m of made) await answered((abortSignal) => m.deleteIfExists({ abortSignal }));
      } catch (e) {
        log(`The blob storage may still hold files that this restore stored, since they couldn't be deleted: ${(e as Error).message}`);
      }
    },
  };
}
