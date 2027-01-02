// #1732: the restore command, `npm run restore -- <backup's file name> --folder <backup folder>`. It restores the named
// backup into the database at FACTORY_DB_URI and the blob account at FACTORY_BLOB, both of which must be empty.
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { createPool } from "../store/db.ts";
import { restoreBackup } from "./restore.ts";

const USAGE = "Usage: npm run restore -- <backup's file name> --folder <backup folder>";

/** Runs the command and returns its exit code: 0 once everything is restored, 1 after an error that changed nothing. */
export async function main(args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  let name: string | undefined;
  let folder: string | undefined;
  try {
    const read = parseArgs({ args, options: { folder: { type: "string" } }, allowPositionals: true });
    folder = read.values.folder;
    if (read.positionals.length === 1) name = read.positionals[0];
  } catch (e) {
    console.error((e as Error).message);
  }
  if (!name || !folder) {
    console.error(USAGE);
    return 1;
  }
  const missing = ["FACTORY_DB_URI", "FACTORY_BLOB"].filter((n) => !env[n]);
  if (missing.length) {
    console.error(`${missing.join(" and ")} must be set to the database and the blob storage to restore into.`);
    return 1;
  }
  const pool = createPool(env.FACTORY_DB_URI);
  try {
    const r = await restoreBackup({ pool, blob: env.FACTORY_BLOB!, folder: resolve(folder), name, log: (line) => console.log(line) });
    console.log(`Restored ${name}, taken at ${r.takenAt}: ${r.rows} rows and ${r.blobs} stored files. Everyone signs in again.`);
    return 0;
  } catch (e) {
    const err = e as Error & { code?: string };
    console.error(err.message || err.code || String(e));
    return 1;
  } finally {
    await pool.end();
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), process.env);
