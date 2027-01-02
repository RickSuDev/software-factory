// #1732: each try at a backup, as the factory recorded it.
import type pg from "pg";

export type BackupTry = {
  startedAt: Date;
  /** Null while the try runs, and for one cut off when the factory stopped. */
  finishedAt: Date | null;
  outcome: "good" | "failed" | null;
  /** Why a failed try failed. */
  reason: string | null;
  /** A good backup's file name in the backup folder, and its size in bytes. */
  name: string | null;
  size: number | null;
};

/** Every try at a backup, oldest first. */
export async function backupTries(_pool: pg.Pool): Promise<BackupTry[]> {
  // A stub: no try is recorded yet.
  return [];
}
