// #1732: what the scenarios don't show of the daily backup and the restore: odd values, leftovers, and the order of events.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { copyFileSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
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

  const restore = (pool: pg.Pool, to: BlobAccount, log: string[] = [], o: { folder?: string; name?: string } = {}) =>
    restoreBackup({ pool, blob: to.connection, folder: dir, name: NAME, log: (l) => void log.push(l), ...o });

  /** Writes `n` backups, one a day from the `from`th day on. */
  async function daily(n: number, from = 0, pool = db.pool): Promise<void> {
    for (let i = from; i < from + n; i++) await backUp(later(i * 25), { pool });
  }
  const nameOn = (day: number) => backupName(later(day * 25));
  const days = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => nameOn(from + i));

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

  test("a restore from the owner's renamed copy leaves that copy the owner's, and the original the factory's to delete", async () => {
    await backUp(T0);
    copyFileSync(join(dir, NAME), join(dir, "my own copy.gz"));
    const pool = await emptyDb();
    const to = await blobAccount();
    extra.push(() => to.close());
    await restore(pool, to, [], { name: "my own copy.gz" });
    assert.deepEqual((await backupTries(pool)).map((t) => [t.outcome, t.name]), [["good", NAME]]);
    await daily(7, 1, pool);
    assert.deepEqual(readdirSync(dir).sort(), [...days(1, 7), "my own copy.gz"]);
  });

  /** Restores from `folder` into a new factory, and gives its database and what the restore printed. */
  async function restoredFrom(folder: string, name = NAME): Promise<{ pool: pg.Pool; log: string[] }> {
    const pool = await emptyDb();
    const to = await blobAccount();
    extra.push(() => to.close());
    const log: string[] = [];
    await restore(pool, to, log, { folder, name });
    return { pool, log };
  }
  function otherFolder(): string {
    const other = mkdtempSync(join(tmpdir(), "backup-other-"));
    extra.push(async () => rmSync(other, { recursive: true, force: true }));
    return other;
  }

  test("a restore from the owner's archived copy of a deleted backup never deletes that copy", async () => {
    const archive = otherFolder();
    await backUp(T0);
    copyFileSync(join(dir, NAME), join(archive, NAME));
    await daily(7, 1);
    assert.equal(existsSync(join(dir, NAME)), false, "the factory deleted its own");
    const { pool, log } = await restoredFrom(archive);
    assert.deepEqual((await pool.query("select folder, file from backup_try")).rows, [{ folder: dir, file: NAME }]);
    assert.doesNotMatch(log.join("\n"), /as its own/);
    await daily(8, 8, pool);
    assert.deepEqual(readdirSync(archive), [NAME]);
  });

  test("a restore takes over the backups whose recorded folder is gone, names them, and deletes them in turn", async () => {
    const moved = otherFolder();
    await daily(2);
    for (const f of days(0, 1)) copyFileSync(join(dir, f), join(moved, f));
    rmSync(dir, { recursive: true });
    const { pool, log } = await restoredFrom(moved, nameOn(1));
    assert.equal(log.length, 3);
    assert.match(log[0]!, /is gone, so the factory now counts the ones in .* as its own/);
    assert.deepEqual(log.slice(1), days(0, 1).map((f) => `  ${f}`));
    await pool.query("update wip_policy set backup_folder = $1", [moved]);
    await daily(7, 2, pool);
    assert.deepEqual(readdirSync(moved).sort(), days(2, 8));
  });

  test("a restore names the backup files the restored database has no record of, and the factory leaves them", async () => {
    await daily(3);
    const half = partialName(nameOn(3));
    writeFileSync(join(dir, half), "cut off");
    writeFileSync(join(dir, "notes.txt"), "mine");
    const { pool, log } = await restoredFrom(dir);
    assert.match(log[0]!, /has no record of these backup files, so it never deletes them/);
    assert.deepEqual(log.slice(1), [...days(1, 2), half].map((f) => `  ${join(realpathSync(dir), f)}`));
    await daily(8, 4, pool);
    assert.deepEqual(readdirSync(dir).sort(), [...days(1, 2), half, ...days(5, 11), "notes.txt"].sort());
  });

  test("a restore from the only backup, in its own folder, has nothing to say of other files", async () => {
    await backUp(T0);
    assert.deepEqual((await restoredFrom(`${dir}/`)).log, []);
  });

  test("a restore from an archive names the newer files in the backup folder too", async () => {
    const archive = otherFolder();
    await daily(2);
    copyFileSync(join(dir, NAME), join(archive, NAME));
    const { log } = await restoredFrom(archive);
    assert.deepEqual(log.slice(1), [join(realpathSync(archive), NAME), join(realpathSync(dir), nameOn(1))].map((f) => `  ${f}`));
  });

  test("a backup from a newer factory is refused, and nothing is changed", async () => {
    blob.put("transcripts/a", "a");
    await backUp(T0);
    const path = join(dir, NAME);
    const text = gunzipSync(readFileSync(path)).toString("latin1");
    const newer = text.replace('"migrations":[', '"migrations":["9999_from_the_future.sql",');
    assert.notEqual(newer, text);
    writeFileSync(path, gzipSync(Buffer.from(newer, "latin1")));
    const pool = await emptyDb();
    const to = await blobAccount();
    extra.push(() => to.close());
    await assert.rejects(restore(pool, to), /from a newer factory than this one, which has no migration 9999_from_the_future\.sql\./);
    assert.equal((await pool.query("select 1 from pg_tables where schemaname = 'public'")).rowCount, 0);
    assert.equal(to.blobs.size, 0);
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

  test("a backup that reads nothing for 10 minutes fails, and the next one isn't held up", { timeout: 60_000 }, async () => {
    const path = "transcripts/stuck";
    blob.put(path, randomBytes(200_000));
    const hung = blob.hangOn(path);
    const timers = new Set<{ end: () => void; ms: number }>();
    const startTimer = (end: () => void, ms: number) => {
      const t = { end, ms };
      timers.add(t);
      return () => void timers.delete(t);
    };
    const running = backUp(T0, { startTimer });
    await hung;
    assert.deepEqual([...timers].map((t) => t.ms), [600_000], "one timer runs, and what was read restarted it");
    // Whatever still arrives of the blob's first half restarts the timer, so the newest one is ended until the backup is.
    const ending = setInterval(() => [...timers].forEach((t) => t.end()), 20);
    await running.finally(() => clearInterval(ending));
    assert.deepEqual((await backupTries(db.pool)).map((t) => [t.outcome, t.reason]), [["failed", "Nothing could be read or written for 10 minutes."]]);
    assert.deepEqual(readdirSync(dir), []);
    assert.equal(timers.size, 0, "no timer outlives the backup");
    blob.blobs.delete(path);
    await backUp(later(1));
    assert.deepEqual((await backupTries(db.pool)).map((t) => t.outcome), ["failed", "good"]);
  });

  test("an 8th backup that is recorded as good only at a later check still replaces the oldest", async () => {
    await daily(7);
    await db.pool.query(`create function refuse_good() returns trigger language plpgsql as $$ begin raise exception 'the database stopped'; end $$;
      create trigger refuse_good before update on backup_try for each row when (new.outcome = 'good') execute function refuse_good()`);
    try {
      await daily(1, 7);
    } finally {
      await db.pool.query("drop function refuse_good cascade");
    }
    assert.deepEqual(readdirSync(dir).sort(), days(0, 7), "the 8th is there and not recorded as good yet");
    await backUp(later(7 * 25 + 1));
    assert.deepEqual(readdirSync(dir).sort(), days(1, 7));
    assert.equal((await backupTries(db.pool)).filter((t) => t.outcome === "good").length, 8);
  });

  test("a factory that stopped before it deleted the oldest of 8 deletes it at its next check, with no backup due", async () => {
    await daily(8);
    copyFileSync(join(dir, nameOn(7)), join(dir, NAME));
    await db.pool.query("update backup_try set removed_at = null");
    await backUp(later(7 * 25 + 0.01));
    assert.deepEqual(readdirSync(dir).sort(), days(1, 7));
  });

  test("an old backup that can't be deleted is tried again an hour later, not at every check", async () => {
    await daily(7);
    // A folder in its place, which deleting a file fails on.
    rmSync(join(dir, NAME));
    mkdirSync(join(dir, NAME));
    const errors: unknown[] = [];
    const log = { log: () => {}, error: (...a: unknown[]) => void errors.push(a[0]) };
    await backUp(later(7 * 25), { log });
    await backUp(later(7 * 25 + 0.5), { log });
    assert.equal(errors.length, 1);
    rmdirSync(join(dir, NAME));
    await backUp(later(7 * 25 + 1), { log });
    assert.equal((await db.pool.query("select 1 from backup_try where removed_at is not null")).rowCount, 1);
    assert.equal(errors.length, 1);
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
