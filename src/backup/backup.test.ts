// #1732: what the scenarios don't show of the daily backup and the restore: odd values, leftovers, and the order of events.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { copyFileSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { Writable } from "node:stream";
import { after, before, beforeEach, describe, test, type TestContext } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import type pg from "pg";
import { blobAccount, type BlobAccount } from "../../features/support/blob-account.ts";
import { backupDue, backupsShown, backupTries, shortReason, withoutFolder } from "../store/backups.ts";
import { createPool, migrate } from "../store/db.ts";
import { dbTest, startTestDb } from "../store/test-db.ts";
import { backUpIfDue } from "./backup.ts";
import { backupName, NotWhole, partialName, readBackup } from "./format.ts";
import { restoreBackup, type RestoreDeps } from "./restore.ts";

const T0 = new Date("2027-03-02T03:00:00.123Z");
const later = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);
const NAME = "factory-backup-20270302T030000Z.gz";

test("a backup's name is the second its try started, in UTC", () => {
  assert.equal(backupName(T0), NAME);
  assert.equal(partialName(NAME), `${NAME}.partial`);
});

test("the folder's path is taken out of a reason however it's spelled there, and before the reason is cut", () => {
  const long = `/home/${"x".repeat(300)}/someone`;
  // `join` writes this folder with the system's own separator, so the error's path and what's left of it follow the system too.
  const joined = join("/a//someone/", "b");
  for (const [text, folder, want] of [
    ["The backup folder /a/someone isn't there.", "/a/someone", "The backup folder isn't there."],
    [`EBUSY: rename '${joined}.partial' -> '${joined}'`, "/a//someone/", `EBUSY: rename 'the backup folder${sep}b.partial' -> 'the backup folder${sep}b'`],
    ["EPERM: open 'C:\\a\\someone\\b'", "C:\\a\\someone\\", "EPERM: open 'the backup folder\\b'"],
    ["EPERM: open '/a/some  one/b'", "/a/some  one", "EPERM: open 'the backup folder/b'"],
    [`EBUSY: rename '${long}/b.partial' -> '${long}/b'`, long, "EBUSY: rename 'the backup folder/b.partial' -> 'the backup folder/b'"],
    ["read/write failed", "/", "read/write failed"],
  ] as const) assert.equal(shortReason(withoutFolder(text, folder)), want);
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

  const restore = (pool: pg.Pool, to: BlobAccount, log: string[] = [], o: Partial<RestoreDeps> = {}) =>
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

  for (const [what, which, left] of [
    ["the look for files", (method) => method === "GET", []],
    ["a container's making", (method, path) => method === "PUT" && path === "transcripts/", []],
    ["a file", (method, path) => method === "PUT" && path === "transcripts/b", []],
    ["a large file's block", (method, path) => method === "PUT" && path === "transcripts/c-large", []],
    ["a file, and then the deletes", (method, path) => method === "DELETE" || path === "transcripts/b", ["transcripts/a"]],
  ] as [string, (method: string, path: string) => boolean, string[]][]) {
    test(`a restore whose blob storage never answers ${what} ends after 10 minutes`, { timeout: 60_000 }, async () => {
      blob.put("transcripts/a", "a");
      blob.put("transcripts/b", "b");
      blob.put("transcripts/c-large", randomBytes(9_000_000));
      await backUp(T0);
      const pool = await emptyDb();
      const to = await blobAccount();
      extra.push(() => to.close());
      const timers = new Set<{ end: () => void; ms: number }>();
      const waits: number[][] = [];
      to.neverAnswer(which, () => {
        waits.push([...timers].map((t) => t.ms));
        for (const t of timers) t.end();
      });
      const log: string[] = [];
      const startTimer = (end: () => void, ms: number) => {
        const t = { end, ms };
        timers.add(t);
        return () => void timers.delete(t);
      };
      await assert.rejects(restore(pool, to, log, { startTimer }), { message: "The blob storage didn't answer for 10 minutes." });
      assert.deepEqual(waits, left.length ? [[600_000], [600_000]] : [[600_000]], "each request that got no answer was waited for once");
      assert.equal(timers.size, 0, "no timer outlives the restore");
      assert.deepEqual([...to.blobs.keys()], left);
      assert.equal(log.filter((l) => l.startsWith("The blob storage may still hold files")).length, left.length, "it says when files may be left");
      assert.equal((await pool.query("select 1 from pg_tables where schemaname = 'public'")).rowCount, 0);
    });
  }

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
    assert.deepEqual(log.slice(1), [...days(1, 2), half].map((f) => `  ${join(realpathSync.native(dir), f)}`));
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
    assert.deepEqual(log.slice(1), [join(realpathSync.native(archive), NAME), join(realpathSync.native(dir), nameOn(1))].map((f) => `  ${f}`));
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
    for (const t of timers) t.end();
    await running;
    assert.deepEqual((await backupTries(db.pool)).map((t) => [t.outcome, t.reason]), [["failed", "Nothing could be read or written for 10 minutes."]]);
    assert.deepEqual(readdirSync(dir), []);
    assert.equal(timers.size, 0, "no timer outlives the backup");
    blob.blobs.delete(path);
    await backUp(later(1));
    assert.deepEqual((await backupTries(db.pool)).map((t) => t.outcome), ["failed", "good"]);
  });

  /** The database's pool, on which the first query that holds `text` is never answered, nor is any later one on its connection. */
  function deadAt(text: string, reached: () => void): pg.Pool {
    let dead: pg.PoolClient | undefined;
    const connect = async () => {
      const c = await db.pool.connect();
      const proxy: pg.PoolClient = new Proxy(c, { get: (_, key) => {
        if (key === "query") return (sql: string, values?: unknown[]) => {
          if (!dead && sql.includes(text)) {
            dead = c;
            setImmediate(reached);
          }
          return dead === c ? new Promise(() => {}) : c.query(sql, values);
        };
        const v = Reflect.get(c, key) as unknown;
        return typeof v === "function" ? v.bind(c) : v;
      } });
      return proxy;
    };
    const query = async (sql: string, values?: unknown[]) => {
      const c = await connect();
      try {
        return await c.query(sql, values);
      } finally {
        c.release();
      }
    };
    return { connect, query } as unknown as pg.Pool;
  }
  function handTimers() {
    const timers = new Set<() => void>();
    const startTimer = (end: () => void, ms: number) => {
      assert.equal(ms, 600_000);
      const t = () => end();
      timers.add(t);
      return () => void timers.delete(t);
    };
    return { timers, startTimer, fire: () => [...timers].forEach((t) => t()) };
  }
  const outcomes = async () => (await backupTries(db.pool)).map((t) => [t.outcome, t.reason]);
  const STALLED = "Nothing could be read or written for 10 minutes.";

  for (const [what, text] of [["its first query", "set statement_timeout"], ["a read of rows", "fetch "], ["the snapshot's end", "commit"]] as const) {
    test(`a backup whose database session never answers ${what} fails after 10 minutes, and the next one isn't held up`, { timeout: 60_000 }, async () => {
      const { timers, startTimer, fire } = handTimers();
      await backUp(T0, { startTimer, pool: deadAt(text, fire) });
      assert.deepEqual(await outcomes(), [["failed", STALLED]]);
      assert.deepEqual(readdirSync(dir), []);
      assert.equal(timers.size, 0, "no timer outlives the backup");
      await backUp(later(0.5));
      assert.equal((await outcomes()).length, 1, "it isn't tried again within the hour");
      await backUp(later(1));
      assert.deepEqual((await outcomes()).map(([o]) => o), ["failed", "good"]);
    });
  }

  test("a backup whose database session stopped answering still ends as the worker stops", { timeout: 60_000 }, async () => {
    const stopping = new AbortController();
    await backUp(T0, { signal: stopping.signal, pool: deadAt("fetch ", () => stopping.abort(new Error("The factory stopped."))) });
    assert.deepEqual(await outcomes(), [["failed", "The factory stopped."]]);
    assert.deepEqual(readdirSync(dir), []);
  });

  test("a backup whose write never ends fails after 10 minutes, and the next one isn't held up", { timeout: 60_000 }, async () => {
    const { timers, startTimer, fire } = handTimers();
    // As a file's stream does, it waits for the write under way before it closes.
    await backUp(T0, { startTimer, createFile: () => new Writable({ write: () => void setImmediate(fire), destroy: () => {} }) });
    assert.deepEqual(await outcomes(), [["failed", STALLED]]);
    assert.deepEqual(readdirSync(dir), []);
    assert.equal(timers.size, 0);
    await backUp(later(1));
    assert.deepEqual((await outcomes()).map(([o]) => o), ["failed", "good"]);
  });

  for (const [what, text] of [["for the folder", "select backup_folder"], ["for the backup lock", "pg_try_advisory_lock"], ["to add a try", "insert into backup_try"]] as const) {
    test(`a check whose database never answers when asked ${what} ends after 10 minutes, and a later one writes the backup`, { timeout: 60_000 }, async () => {
      const { timers, startTimer, fire } = handTimers();
      await assert.rejects(backUp(T0, { startTimer, pool: deadAt(text, fire) }), { message: "The database didn't answer for 10 minutes." });
      assert.deepEqual(readdirSync(dir), []);
      assert.equal(timers.size, 0);
      await backUp(later(1));
      assert.deepEqual((await outcomes()).map(([o]) => o), ["good"]);
    });
  }

  test("a good backup whose record the database never answers is recorded at a later check", { timeout: 60_000 }, async () => {
    const { timers, startTimer, fire } = handTimers();
    await backUp(T0, { startTimer, pool: deadAt("set outcome = 'good'", fire) });
    assert.deepEqual(await outcomes(), [[null, null]]);
    assert.equal(timers.size, 0);
    await backUp(later(1));
    assert.deepEqual(await outcomes(), [["good", null]]);
    assert.deepEqual(readdirSync(dir), [NAME]);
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
    await daily(7);
    const first = readFileSync(join(dir, NAME));
    await daily(1, 7);
    writeFileSync(join(dir, NAME), first);
    await db.pool.query("update backup_try set removed_at = null");
    await backUp(later(7 * 25 + 0.01));
    assert.deepEqual(readdirSync(dir).sort(), days(1, 7));
  });

  /** Has node:fs/promises' `name` fail with `code` while `fails()`, as Windows does for a file another program holds. */
  function failing(t: TestContext, name: "rename" | "rm" | "open", code: string, fails: (path: string) => boolean): { calls: number } {
    const seen = { calls: 0 };
    const real = fsp[name] as (...a: unknown[]) => Promise<unknown>;
    const m = t.mock.method(fsp, name, (async (...a: unknown[]) => {
      if (!fails(String(a[0]))) return real(...a);
      seen.calls++;
      throw Object.assign(new Error(`${code}: locked, ${name} '${String(a[0])}'`), { code });
    }) as never);
    syncBuiltinESMExports();
    t.after(() => {
      m.mock.restore();
      syncBuiltinESMExports();
    });
    return seen;
  }
  const logged = () => {
    const lines: string[] = [];
    const add = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
    return { lines, log: { log: add, error: add } };
  };
  const removedFiles = async () => (await db.pool.query<{ file: string }>("select file from backup_try where removed_at is not null order by seq")).rows.map((r) => r.file);

  test("an old backup that can't be deleted is tried again an hour later, not at every check, and the log never names the folder", async (t) => {
    await daily(7);
    let locked = true;
    const rm = failing(t, "rm", "EBUSY", (p) => locked && p.endsWith(NAME));
    const { lines, log } = logged();
    await backUp(later(7 * 25), { log });
    await backUp(later(7 * 25 + 0.5), { log });
    assert.equal(rm.calls, 1);
    assert.equal(lines.filter((l) => l.includes("couldn't be deleted")).length, 1);
    locked = false;
    await backUp(later(7 * 25 + 1), { log });
    assert.deepEqual(await removedFiles(), [NAME]);
    assert.ok(!lines.join("\n").includes(dir), lines.join("\n"));
  });

  test("backups that are lost or cut short don't count towards the newest 7, so they cost no whole one", async () => {
    await daily(7);
    for (let i = 1; i < 4; i++) truncateSync(join(dir, nameOn(i)), 10);
    for (let i = 4; i < 7; i++) rmSync(join(dir, nameOn(i)));
    await daily(1, 7);
    assert.deepEqual(readdirSync(dir).sort(), [...days(0, 3), nameOn(7)]);
    assert.deepEqual(await removedFiles(), days(4, 6), "the lost ones are recorded as gone");
    // Six more whole ones make 8, so the oldest whole one goes, and the cut ones are left alone.
    await daily(6, 8);
    assert.deepEqual(readdirSync(dir).sort(), [...days(1, 3), ...days(7, 13)]);
  });

  test("whatever the owner put under a backup's name is left alone, be it a file or a folder", async () => {
    await daily(2);
    for (const day of [0, 1]) rmSync(join(dir, nameOn(day)));
    writeFileSync(join(dir, nameOn(0)), "owner's own notes");
    mkdirSync(join(dir, nameOn(1)));
    await daily(9, 2);
    assert.equal(readFileSync(join(dir, nameOn(0)), "utf8"), "owner's own notes");
    assert.ok(statSync(join(dir, nameOn(1))).isDirectory());
    assert.deepEqual(readdirSync(dir).sort(), [...days(0, 1), ...days(4, 10)]);
  });

  test("while a folder can't be reached its backups are neither counted nor recorded as gone, and they're settled once it's back", async () => {
    await daily(3);
    const away = `${dir}-away`;
    extra.push(async () => rmSync(away, { recursive: true, force: true }));
    renameSync(dir, away);
    const other = otherFolder();
    await db.pool.query("update wip_policy set backup_folder = $1", [other]);
    await daily(6, 3);
    await backUp(later(8 * 25 + 1));
    await backUp(later(8 * 25 + 2));
    assert.deepEqual(readdirSync(other).sort(), days(3, 8));
    assert.deepEqual(await removedFiles(), []);
    renameSync(away, dir);
    await backUp(later(8 * 25 + 3));
    assert.deepEqual(await removedFiles(), days(0, 1));
    assert.deepEqual(readdirSync(dir), [nameOn(2)]);
  });

  test("a partial file whose folder went away is deleted once the folder is back", async () => {
    const away = `${dir}-away`;
    extra.push(async () => rmSync(away, { recursive: true, force: true }));
    await backUp(T0, { createFile: (path) => {
      writeFileSync(path, "half");
      renameSync(dir, away);
      return createWriteStream(path);
    } });
    await backUp(later(1));
    await backUp(later(2));
    assert.deepEqual((await backupTries(db.pool)).map((t) => t.outcome), ["failed", "failed", "failed"]);
    assert.deepEqual(await removedFiles(), [backupName(later(1)), backupName(later(2))], "only the tries that made no file");
    renameSync(away, dir);
    await backUp(later(3));
    assert.deepEqual(readdirSync(dir), [backupName(later(3))]);
  });

  test("a partial file another program holds for a moment is tried again each second, whichever step meets the lock", async (t) => {
    for (const [i, [name, code]] of ([["rename", "EBUSY"], ["rename", "EPERM"], ["open", "EACCES"]] as const).entries()) {
      const waits: number[] = [];
      let made = false;
      const seen = failing(t, name, code, (p) => p.endsWith(".partial") && (name !== "open" || made) && waits.length < 2);
      await backUp(later(i * 25), {
        createFile: (path) => {
          made = true;
          return createWriteStream(path);
        },
        wait: async (ms) => void waits.push(ms),
      });
      assert.deepEqual(waits, [1000, 1000], `${name} ${code}`);
      assert.equal(seen.calls, 2);
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.deepEqual((await backupTries(db.pool)).map((x) => x.outcome), ["good", "good", "good"]);
  });

  test("a partial file that stays locked fails the backup after a minute, another error fails it at once, and a stop ends the wait", async (t) => {
    let code = "EBUSY";
    const waits: number[] = [];
    const real = fsp.rename;
    let onRename = () => {};
    const m = t.mock.method(fsp, "rename", (async () => {
      onRename();
      throw Object.assign(new Error(`${code}: no`), { code });
    }) as never);
    syncBuiltinESMExports();
    try {
      await backUp(T0, { wait: async (ms) => void waits.push(ms) });
      assert.equal(waits.length, 59);
      // Nothing changed and it isn't due, so the next check doesn't try again.
      await backUp(later(0.5), { wait: async (ms) => void waits.push(ms) });
      assert.equal(waits.length, 59);
      code = "ENOSPC";
      await backUp(later(1), { wait: async (ms) => void waits.push(ms) });
      assert.equal(waits.length, 59);
      code = "EBUSY";
      const stopping = new AbortController();
      let renames = 0;
      // The stop comes once the real wait after the first try has begun. A wait it didn't end would lead to a second try.
      onRename = () => {
        renames++;
        setImmediate(() => stopping.abort(new Error("The factory stopped.")));
      };
      await backUp(later(2), { signal: stopping.signal });
      assert.equal(renames, 1);
    } finally {
      m.mock.restore();
      syncBuiltinESMExports();
    }
    assert.equal(fsp.rename, real);
    assert.deepEqual((await backupTries(db.pool)).map((x) => x.reason), ["EBUSY: no", "ENOSPC: no", "The factory stopped."]);
    assert.deepEqual(readdirSync(dir), []);
  });

  test("once a clock that ran ahead is set back, new backups are kept, the oldest go, and Floor shows the new one", async () => {
    await daily(7, 30);
    for (const [i, h] of [0, 25, 50].entries()) {
      await backUp(later(h));
      assert.deepEqual(readdirSync(dir).sort(), [...[0, 25, 50].slice(0, i + 1).map((x) => backupName(later(x))), ...days(31 + i, 36)].sort());
      assert.equal((await backupsShown(db.pool, later(h), true)).lastGood?.finishedAt, later(h).toISOString());
    }
    await db.pool.query("update wip_policy set backup_folder = $1", [join(dir, "not-there")]);
    await backUp(later(75));
    assert.match((await backupsShown(db.pool, later(75), true)).failed!, /isn't there/, "a failure after the clock was set back shows too");
  });

  test("two factories that back up into one folder in the same second each write a whole backup of their own", async () => {
    blob.put("transcripts/large", randomBytes(3_000_000));
    const second = await emptyDb();
    await migrate(second);
    await second.query("update wip_policy set backup_folder = $1", [dir]);
    await Promise.all([backUp(T0), backUp(T0, { pool: second })]);
    const names = [NAME, "factory-backup-20270302T030001Z.gz"];
    assert.deepEqual(readdirSync(dir).sort(), names);
    for (const n of names) await readBackup(join(dir, n));
    const tries = [...await backupTries(db.pool), ...await backupTries(second)];
    assert.deepEqual(tries.map((t) => t.outcome), ["good", "good"]);
    assert.deepEqual(tries.map((t) => t.name).sort(), names);
  });

  test("a partial file of another factory's, there first or made between the look and the claim, is left alone", async (t) => {
    const theirs = join(dir, partialName(NAME));
    const real = fsp.open;
    const m = t.mock.method(fsp, "open", (async (path: string, flags: string) => {
      if (path === theirs) writeFileSync(theirs, "theirs");
      return real(path, flags);
    }) as never);
    syncBuiltinESMExports();
    try {
      await backUp(T0);
    } finally {
      m.mock.restore();
      syncBuiltinESMExports();
    }
    await backUp(later(25), { createFile: () => { throw new Error("no"); } });
    await backUp(later(26));
    assert.equal(readFileSync(theirs, "utf8"), "theirs");
    assert.deepEqual(readdirSync(dir).sort(), [partialName(NAME), "factory-backup-20270302T030001Z.gz", backupName(later(26))].sort());
  });

  test("a restore takes over no file of another size under a backup's name", async () => {
    const moved = otherFolder();
    await daily(2);
    copyFileSync(join(dir, nameOn(1)), join(moved, nameOn(1)));
    writeFileSync(join(moved, NAME), "mine");
    rmSync(dir, { recursive: true });
    const { log } = await restoredFrom(moved, nameOn(1));
    assert.match(log[0]!, /as its own/);
    assert.equal(log[1], `  ${nameOn(1)}`);
    assert.match(log.slice(2).join("\n"), new RegExp(`no record of[^]*${NAME}`));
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
    assert.deepEqual(await backupsShown(db.pool, later(1), true), { on: true, lastGood: null, old: false, failed: "disk full" });
    await db.pool.query("update backup_try set outcome = 'good', finished_at = started_at, size = 5 where file = 'b'");
    assert.deepEqual(await backupsShown(db.pool, later(50), true), { on: true, lastGood: { finishedAt: later(1).toISOString(), size: 5 }, old: true, failed: null });
  });
});
