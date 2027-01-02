// #1732: what the scenarios don't show of the daily backup and the restore: odd values, leftovers, and the order of events.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createWriteStream, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import type pg from "pg";
import { blobAccount, type BlobAccount } from "../../features/support/blob-account.ts";
import { backupDue, backupsShown, backupTries } from "../store/backups.ts";
import { createPool, migrate } from "../store/db.ts";
import { dbTest, startTestDb } from "../store/test-db.ts";
import { backUpIfDue } from "./backup.ts";
import { backupName, NotWhole, partialName, readBackup } from "./format.ts";
import { restoreBackup } from "./restore.ts";

const T0 = new Date("2027-03-02T03:00:00.123Z");
const later = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);
const NAME = "factory-backup-20270302T030000Z.gz";

test("a backup's name is the second its try started, in UTC", () => {
  assert.equal(backupName(T0), NAME);
  assert.equal(partialName(NAME), `${NAME}.partial`);
});

describe("readBackup", () => {
  const dir = mkdtempSync(join(tmpdir(), "backup-format-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const head = '{"format":"software-factory-backup","version":1,"takenAt":"t","try":"x","migrations":[]}\n';
  const whole = `${head}{"table":"item","columns":["id"]}\n["1"]\n{"blob":"a/b","size":3}\nx\ny\n{"end":true,"at":"t","rows":1,"blobs":1}\n`;
  const file = (bytes: Buffer) => {
    const path = join(dir, "b.gz");
    writeFileSync(path, bytes);
    return path;
  };

  test("gives each part in order, and skips what a reader leaves of a blob", async () => {
    const got: unknown[] = [];
    await readBackup(file(gzipSync(whole)), {
      table: async (...a) => void got.push(a), row: async (r) => void got.push(r),
      blob: async (path, size, bytes) => void got.push([path, size, (await bytes.next()).value?.toString()]),
    });
    assert.deepEqual(got, [["item", ["id"]], '["1"]', ["a/b", 3, "x\ny"]]);
    assert.equal((await readBackup(file(gzipSync(whole)))).end.blobs, 1, "a reader that takes no blob");
  });

  test("turns down a file that's cut short, changed, or no backup", async () => {
    const zipped = gzipSync(whole);
    const changed = Buffer.from(zipped);
    changed[zipped.length - 6]! ^= 1;
    for (const [what, bytes] of [
      ["cut short", zipped.subarray(0, zipped.length - 9)], ["a wrong checksum", changed], ["not gzipped", Buffer.from(whole)], ["empty", Buffer.alloc(0)],
      ["another file", gzipSync("{}\n")], ["no end", gzipSync(head)], ["a row missing", gzipSync(whole.replace('["1"]\n', ""))],
      ["a blob cut short", gzipSync(whole.replace("x\ny", "x"))], ["more after its end", gzipSync(`${whole}["2"]\n`)],
    ] as const) await assert.rejects(readBackup(file(bytes)), NotWhole, what);
  });

  test("says so when a backup is of a later version", async () => {
    await assert.rejects(readBackup(file(gzipSync(whole.replace('"version":1', '"version":2')))), /this one is version 2/);
  });
});

describe("backing up and restoring", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  let blob: BlobAccount;
  let dir: string;
  let n = 0;
  const extra: (() => Promise<void>)[] = [];

  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    for (const end of extra) await end();
    await blob?.close();
    await db?.stop();
  });
  beforeEach(async (t) => {
    await blob?.close();
    blob = await blobAccount();
    dir = mkdtempSync(join(tmpdir(), "backup-test-"));
    const mine = dir;
    extra.push(async () => rmSync(mine, { recursive: true, force: true }));
    await db.pool.query("truncate backup_try, item, backlog_source, event cascade");
    await db.pool.query("update wip_policy set backup_folder = $1", [dir]);
    void t;
  });

  const backUp = (at: Date, o: Partial<Parameters<typeof backUpIfDue>[0]> = {}) => backUpIfDue({ pool: db.pool, blob: blob.connection, now: () => at, ...o });

  async function emptyDb(): Promise<pg.Pool> {
    const name = `restored_${++n}`;
    await db.pool.query(`create database ${name}`);
    const [path, query] = db.url.split("?");
    const pool = createPool(`${path!.slice(0, path!.lastIndexOf("/"))}/${name}${query ? `?${query}` : ""}`);
    extra.unshift(() => pool.end());
    return pool;
  }

  const restore = (pool: pg.Pool, to: BlobAccount, log: string[] = []) => restoreBackup({ pool, blob: to.connection, folder: dir, name: NAME, log: (l) => void log.push(l) });

  test("values that read alike come back apart: a null, a JSON null, the text null, an empty array, microseconds and large numbers", async () => {
    await db.pool.query(`insert into event (actor, actor_id, kind, payload, at) values
      ('system', 'null', 'a', 'null', '2027-01-01T00:00:00.123456Z'), ('system', '', 'b', '{"n": 12345678901234567890.10, "s": "a\\nb\u2028"}', '2027-01-01T00:00:01Z')`);
    await db.pool.query("insert into backlog_source (adapter, url) values ('fake', 'board:backup')");
    await db.pool.query("insert into outbox (consumer, event_id) select 'mirror', id from event");
    blob.put("transcripts/large.bin", randomBytes(17_000_000));
    blob.put("transcripts/empty", "");
    await backUp(T0);
    const pool = await emptyDb();
    const to = await blobAccount();
    extra.push(() => to.close());
    await restore(pool, to);
    for (const q of ["select e::text as r, payload is null as n from event e order by kind", "select b::text as r from backlog_source b", "select o::text as r from outbox o order by seq", "select name as r from schema_migrations order by 1"]) {
      assert.deepEqual((await pool.query(q)).rows, (await db.pool.query(q)).rows, q);
    }
    assert.ok(to.blobs.get("transcripts/large.bin")!.equals(blob.blobs.get("transcripts/large.bin")!));
    assert.equal(to.blobs.get("transcripts/empty")!.length, 0);
    const seq = async (p: pg.Pool) => Number((await p.query("select nextval('outbox_seq_seq') as v")).rows[0].v);
    assert.equal(await seq(pool), await seq(db.pool), "the outbox goes on from the same number");
    const keys = "select conrelid::regclass::text as t, conname, pg_get_constraintdef(oid) as d from pg_constraint where connamespace = 'public'::regnamespace order by 1, 2";
    assert.deepEqual((await pool.query(keys)).rows, (await db.pool.query(keys)).rows, "every key and check is back");
    await migrate(pool);
    const tries = await backupTries(pool);
    assert.deepEqual(tries.map((t) => [t.outcome, t.name]), [["good", NAME]], "the restored factory knows the backup as its own");
  });

  test("a table that isn't the factory's is left out of the restore, which says so", async () => {
    await db.pool.query("create table my_notes (a int)");
    try {
      await backUp(T0);
    } finally {
      await db.pool.query("drop table my_notes");
    }
    const to = await blobAccount();
    extra.push(() => to.close());
    const log: string[] = [];
    await restore(await emptyDb(), to, log);
    assert.match(log.join("\n"), /"my_notes" isn't one of the factory's/);
  });

  test("a restore whose blob storage fails partway leaves both as they were", async () => {
    blob.put("transcripts/a", "a");
    blob.put("transcripts/b", "b");
    await backUp(T0);
    const pool = await emptyDb();
    const to = await blobAccount();
    extra.push(() => to.close());
    // The second file can't be stored: the account refuses it.
    const set = to.blobs.set.bind(to.blobs);
    to.blobs.set = (k, v) => {
      if (k === "transcripts/b") throw new Error("refused");
      return set(k, v);
    };
    await assert.rejects(restore(pool, to));
    assert.deepEqual([...to.blobs.keys()], []);
    assert.equal((await pool.query("select 1 from pg_tables where schemaname = 'public'")).rowCount, 0);
  });

  test("a database that isn't a factory's is refused and keeps its tables", async () => {
    await backUp(T0);
    const pool = await emptyDb();
    await pool.query("create table theirs (a int)");
    await assert.rejects(restore(pool, blob), /aren't a factory's/);
    assert.equal((await pool.query("select 1 from theirs")).rowCount, 0);
  });

  test("a name that leads out of the folder is no backup", async () => {
    await assert.rejects(restoreBackup({ pool: db.pool, blob: blob.connection, folder: dir, name: "../x.gz", log: () => {} }), /no such backup/);
  });

  test("a backup whose finished name is taken by the owner's file takes the next second's, and leaves that file", async () => {
    writeFileSync(join(dir, NAME), "mine");
    await backUp(T0);
    assert.equal(readFileSync(join(dir, NAME), "utf8"), "mine");
    assert.deepEqual(readdirSync(dir).sort(), [NAME, "factory-backup-20270302T030001Z.gz"]);
  });

  test("a backup that was complete when the factory stopped is recorded as good, and no second one is written", async () => {
    await backUp(T0);
    await db.pool.query("update backup_try set outcome = null, finished_at = null, size = null");
    await backUp(later(1));
    assert.deepEqual((await backupTries(db.pool)).map((t) => t.outcome), ["good"]);
    assert.ok((await backupTries(db.pool))[0]!.size! > 0);
    assert.deepEqual(readdirSync(dir), [NAME]);
  });

  test("a try cut off partway is recorded as failed and its partial file deleted", async () => {
    await backUp(T0);
    renameSync(join(dir, NAME), join(dir, partialName(NAME)));
    await db.pool.query("update backup_try set outcome = null, finished_at = null, size = null");
    await backUp(later(1));
    assert.deepEqual((await backupTries(db.pool)).map((t) => [t.outcome, t.reason]), [["failed", "The factory stopped before the backup was complete."], ["good", null]]);
    assert.ok(!existsSync(join(dir, partialName(NAME))));
  });

  test("a backup ends as the worker stops, with that as its reason and nothing left in the folder", async () => {
    const stopping = new AbortController();
    await backUp(T0, { signal: stopping.signal, createFile: (path) => {
      stopping.abort(new Error("The factory stopped."));
      return createWriteStream(path);
    } });
    assert.deepEqual((await backupTries(db.pool)).map((t) => [t.outcome, t.reason]), [["failed", "The factory stopped."]]);
    assert.deepEqual(readdirSync(dir), []);
  });

  test("two checks at once write one backup", async () => {
    await Promise.all([backUp(T0), backUp(T0)]);
    assert.equal((await backupTries(db.pool)).length, 1);
  });

  test("the session table is named nowhere in a backup", async () => {
    await backUp(T0);
    assert.ok(!gunzipSync(readFileSync(join(dir, NAME))).includes('"table":"session"'));
  });

  test("a time ahead of the clock puts no backup off", async () => {
    await backUp(later(1000));
    assert.equal(await backupDue(db.pool, later(1000)), false);
    assert.equal(await backupDue(db.pool, later(1024)), false, "24 hours old isn't more than 24 hours");
    assert.equal(await backupDue(db.pool, T0), true);
  });

  test("Floor is told of a failure until a later try is good, and not while one runs", async () => {
    await db.pool.query("insert into backup_try (started_at, finished_at, outcome, reason, folder, file) values ($1, $1, 'failed', 'disk full', '/b', 'a'), ($2, null, null, null, '/b', 'b')", [T0, later(1)]);
    assert.deepEqual(await backupsShown(db.pool, later(1)), { on: true, lastGood: null, old: false, failed: "disk full" });
    await db.pool.query("update backup_try set outcome = 'good', finished_at = started_at, size = 5 where file = 'b'");
    assert.deepEqual(await backupsShown(db.pool, later(50)), { on: true, lastGood: { finishedAt: later(1).toISOString(), size: 5 }, old: true, failed: null });
  });
});
