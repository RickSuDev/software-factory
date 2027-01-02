// #1732: the restore command, `npm run restore -- <backup's file name> --folder <backup folder>`. It restores the named
// backup into the database at FACTORY_DB_URI and the blob account at FACTORY_BLOB, both of which must be empty.

/** Runs the command and returns its exit code: 0 once everything is restored, 1 after an error that changed nothing. */
export async function main(_args: string[], _env: NodeJS.ProcessEnv): Promise<number> {
  // A stub: nothing is restored yet.
  console.error("The restore command isn't written yet.");
  return 1;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), process.env);
