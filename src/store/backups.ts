// #1732: each try at a backup, as the factory recorded it, and the folder the owner set for them.
import { normalize } from "node:path";
import type pg from "pg";

export type BackupTry = {
  startedAt: Date;
  /** Null while the try runs, and for one cut off when the factory stopped, until the next check finds it. */
  finishedAt: Date | null;
  outcome: "good" | "failed" | null;
  /** Why a failed try failed, as the error said it, so it may name the backup folder. */
  reason: string | null;
  /** A good backup's file name in the backup folder, and its size in bytes. */
  name: string | null;
  size: number | null;
};

const HOUR_MS = 3_600_000;
/** A backup is due once the last good one finished longer ago than this. */
export const BACKUP_EVERY_MS = 24 * HOUR_MS;
/** A backup that failed, or was cut off, is tried again this long after it started. */
export const RETRY_AFTER_MS = HOUR_MS;
/** Floor warns once the last good backup finished longer ago than this. */
export const OLD_AFTER_MS = 48 * HOUR_MS;

type Db = pg.Pool | pg.ClientBase;

/** Every try at a backup, oldest first by when its row was added, so a clock that was set back changes no order. */
export async function backupTries(pool: Db): Promise<BackupTry[]> {
  const rows = (await pool.query<Omit<BackupTry, "size"> & { size: string | null }>(
    `select started_at as "startedAt", finished_at as "finishedAt", outcome, reason, case when outcome = 'good' then file end as name, size
     from backup_try order by seq`,
  )).rows;
  return rows.map((r) => ({ ...r, size: r.size === null ? null : Number(r.size) }));
}

/** The folder the owner set, or null while none is set. */
export async function backupFolder(pool: Db): Promise<string | null> {
  return (await pool.query<{ backup_folder: string | null }>("select backup_folder from wip_policy limit 1")).rows[0]?.backup_folder || null;
}

/**
 * Whether a backup is due at `now`: no good one finished in the last 24 hours, and no try started in the last hour. A
 * time after `now`, left by a clock that ran ahead, counts for nothing, so it can't put backups off.
 */
export async function backupDue(pool: Db, now: Date): Promise<boolean> {
  const r = (await pool.query<{ good: Date | null; tried: Date | null }>(
    `select max(finished_at) filter (where outcome = 'good' and finished_at <= $1) as good,
       max(started_at) filter (where outcome is distinct from 'good' and started_at <= $1) as tried from backup_try`, [now],
  )).rows[0]!;
  const since = (t: Date | null) => (t ? now.getTime() - t.getTime() : Infinity);
  return since(r.good) > BACKUP_EVERY_MS && since(r.tried) >= RETRY_AFTER_MS;
}

/**
 * `text` with "the backup folder" in place of the folder's path, as it was set or as `join` writes it. The path may hold
 * the owner's name, and both the worker's log and what a viewer reads can be quoted on a public issue.
 */
export function withoutFolder(text: string, folder: string): string {
  const spellings = [folder, normalize(folder)].map((p) => p.replace(/[\\/]+$/, "")).filter(Boolean).sort((a, b) => b.length - a.length);
  return spellings.reduce((t, p) => t.replaceAll(`backup folder ${p}`, "backup folder").replaceAll(p, "the backup folder"), text);
}

/** A failure's reason on one line and cut to 500 characters, which comes after withoutFolder, so no part of a path is left. */
export const shortReason = (reason: string): string => reason.replace(/\s+/g, " ").slice(0, 500);

/** What Floor shows of the backups. With no folder set they're off, and nothing else is given. */
export type BackupsShown = {
  on: boolean;
  lastGood: { finishedAt: string; size: number } | null;
  /** Whether the last good backup is more than 2 days old. */
  old: boolean;
  /** Why the last try that ended failed, or null when it was good or none has ended. */
  failed: string | null;
};

/** What Floor shows at `now`. Only with `seesFolder`, which an operator has, may `failed` name the folder's path. */
export async function backupsShown(pool: Db, now: Date, seesFolder: boolean): Promise<BackupsShown> {
  if (!(await backupFolder(pool))) return { on: false, lastGood: null, old: false, failed: null };
  const good = (await pool.query<{ finished_at: Date; size: string }>(
    "select finished_at, size from backup_try where outcome = 'good' order by seq desc limit 1")).rows[0];
  const last = (await pool.query<{ outcome: string; reason: string | null; folder: string }>(
    "select outcome, reason, folder from backup_try where outcome is not null order by seq desc limit 1")).rows[0];
  const reason = last?.reason || "no reason was recorded";
  return {
    on: true,
    lastGood: good ? { finishedAt: good.finished_at.toISOString(), size: Number(good.size) } : null,
    old: !!good && now.getTime() - good.finished_at.getTime() > OLD_AFTER_MS,
    failed: last?.outcome === "failed" ? shortReason(seesFolder ? reason : withoutFolder(reason, last.folder)) : null,
  };
}
