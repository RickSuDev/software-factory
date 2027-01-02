// #536: the test files a Red or Green attempt changed, and which of a Green attempt's are outside the item's own tests.
// The cell works out what an attempt changed (src/cell/test-changes.ts), the cell API keeps it in
// stage_run.test_changes, and the API marks what Run detail shows.

export const TEST_CHANGE_KINDS = ["added", "modified", "deleted"] as const;
export type TestChangeKind = (typeof TEST_CHANGE_KINDS)[number];
/** One test file an attempt changed. `explained`, on a Green attempt's, says whether its final message holds the file's whole path. */
export type TestChange = { path: string; change: TestChangeKind; explained?: boolean };
/** A test file a Green attempt changed that no Red attempt of the item created or modified. `pbi` is the other item whose file it is, or null. */
export type OutOfScopeTest = { path: string; change: TestChangeKind; explained: boolean; pbi: string | null };

/** Whether a repo path is a test file: one named `*.test.ts`, or any file under a `steps/` directory. */
export function isTestFile(path: string): boolean {
  return path.endsWith(".test.ts") || /(?:^|\/)steps\//.test(path);
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether `message` holds the whole of `path`, on its own or after `./` or the checkout's own directory, `dir`. A longer
 * path that only ends or starts with it is another file, so `features/steps/a.ts` doesn't name `steps/a.ts`.
 */
export function namesPath(message: string, path: string, dir?: string): boolean {
  const text = dir ? message.replaceAll(`${dir}/`, "./") : message;
  return new RegExp(`(?<![\\p{L}\\p{N}_./-])(?:\\./)?${escaped(path)}(?![\\p{L}\\p{N}_/-]|\\.[\\p{L}\\p{N}_])`, "u").test(text);
}

/** The number in the path's `pbi-<number>` segment, as in `steps/pbi-281/a.ts` and `steps/pbi-281.steps.ts`, or null. */
export function pbiOf(path: string): string | null {
  return /(?:^|\/)pbi-(\d+)(?![\p{L}\p{N}_])/u.exec(path)?.[1] ?? null;
}

/**
 * Green's changes to test files that `red`, all that the item's Red attempts changed, doesn't hold as added or modified.
 * `item` is the item's own number, which no file links to.
 */
export function outOfScopeTests(green: TestChange[], red: TestChange[], item: string): OutOfScopeTest[] {
  const own = new Set(red.filter((c) => c.change !== "deleted").map((c) => c.path));
  return green.filter((c) => !own.has(c.path)).map(({ path, change, explained }) => {
    const pbi = pbiOf(path);
    return { path, change, explained: explained === true, pbi: pbi === item ? null : pbi };
  });
}
