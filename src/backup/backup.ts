// #1732: the daily backup of the factory's database and blob storage to the folder the owner sets on the Configuration
// page. The worker calls backUpIfDue on a loop of its own, apart from the scheduler's tick, so no claim waits for one.
import type { Writable } from "node:stream";
import type pg from "pg";

/** The name the worker's loop runs the check under, in its log and its `runs`. */
export const BACKUP_JOB = "checking whether a backup is due";

export type BackupDeps = {
  pool: pg.Pool;
  /** FACTORY_BLOB: the connection string of the blob account that is backed up. */
  blob: string;
  /** The time now: what a backup is due by, and when a try started and finished. */
  now: () => Date;
  /** Opens every file the backup writes in the backup folder. `createWriteStream` by default. */
  createFile?: (path: string) => Writable;
};

/**
 * Writes a backup when one is due, and returns once it's finished, has failed or isn't due. A failed backup is recorded
 * (src/store/backups.ts) and doesn't throw.
 */
export async function backUpIfDue(_d: BackupDeps): Promise<void> {
  // A stub: no backup is written yet.
}
