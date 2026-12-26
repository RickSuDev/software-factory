// #1409: the check behind the detached-start unit test. A program started detached gets a console window of its own on
// Windows, and a signal to its process group doesn't reach it there, so the program is left running.

/** One program started detached whatever the platform: its file, relative to the repo with `/` separators, and the line that holds the setting. */
export type DetachedStart = { file: string; line: number };
/** `report` is the unit test's failure message, which names each place as `<file>:<line>`; empty when `ok`. */
export type DetachedStartResult = { ok: boolean; findings: DetachedStart[]; report: string };

/** Reads every `.ts`, `.mjs` and `.js` file under `src/` and `features/` of the repo at `root`. */
export function detachedStarts(_root: string): DetachedStartResult {
  throw new Error("detachedStarts isn't written yet (#1409)");
}
