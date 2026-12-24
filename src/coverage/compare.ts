// `npm run coverage:compare -- <baseline> <new>` (#726) holds a change to the suite to a baseline coverage summary: it
// exits 0 when no file's line or branch coverage dropped, and otherwise exits non-zero, naming each file that dropped
// with its figure in the baseline and its figure now. Not built yet: this stub compares nothing.

/** Compares the two summaries `argv` names and gives back the exit code. */
export async function main(_argv: string[]): Promise<number> {
  process.stderr.write("npm run coverage:compare: not built yet\n");
  return 1;
}
