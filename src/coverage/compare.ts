// `npm run coverage:compare -- <baseline> <new>` (#726) holds a change to the suite to a baseline coverage summary: it
// exits 0 when no file's line or branch coverage dropped, and otherwise exits 1, naming each file that dropped with its
// figure in the baseline and its figure now. A summary it can't read fails it, naming the path, as do wrong arguments.
//
// A file is compared only when both summaries list it: a file that's gone, or new, has no figure to drop from. A file
// the baseline lists and the new summary doesn't is named as no longer in the summary, so a source file that left the
// measurement shows, but it doesn't change the exit code. The totals aren't compared, since a new file with little
// coverage lowers them though no file dropped.
import { readFileSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";

export type Figure = { total: number; covered: number; skipped?: number; pct: number };
export type Summary = Record<string, { lines: Figure; branches: Figure }>;
export type Drop = { file: string; kind: "line" | "branch"; from: number; to: number };

/** The summary at `path`, or an error naming the path when it's missing or isn't a coverage summary. */
export function readSummary(path: string): Summary {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new Error(`can't read the coverage summary ${path}: ${(e as Error).message}`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`can't read the coverage summary ${path}: it isn't a JSON object`);
  for (const [file, entry] of Object.entries(raw as Summary)) {
    if (typeof entry?.lines?.pct !== "number" || typeof entry?.branches?.pct !== "number") {
      throw new Error(`can't read the coverage summary ${path}: ${file} has no line and branch percentages`);
    }
  }
  return raw as Summary;
}

/** `summary`'s files by their path from `root` with forward slashes, without the totals. */
function byFile(summary: Summary, root: string): Map<string, Summary[string]> {
  const out = new Map<string, Summary[string]>();
  for (const [key, entry] of Object.entries(summary)) {
    if (key === "total") continue;
    out.set((isAbsolute(key) ? relative(root, key) : key).split(sep).join("/"), entry);
  }
  return out;
}

/** Each file and figure, line or branch, that fell from `baseline` to `current`. */
export function drops(baseline: Summary, current: Summary, root = process.cwd()): Drop[] {
  const now = byFile(current, root);
  const out: Drop[] = [];
  for (const [file, before] of byFile(baseline, root)) {
    const after = now.get(file);
    if (!after) continue;
    if (after.lines.pct < before.lines.pct) out.push({ file, kind: "line", from: before.lines.pct, to: after.lines.pct });
    if (after.branches.pct < before.branches.pct) out.push({ file, kind: "branch", from: before.branches.pct, to: after.branches.pct });
  }
  return out;
}

/** Each file `baseline` lists that `current` doesn't. */
export function gone(baseline: Summary, current: Summary, root = process.cwd()): string[] {
  const now = byFile(current, root);
  return [...byFile(baseline, root).keys()].filter((file) => !now.has(file));
}

/** Compares the two summaries `argv` names and gives back the exit code. */
export async function main(argv: string[]): Promise<number> {
  if (argv.length !== 2) {
    process.stderr.write("npm run coverage:compare: give the baseline summary and the new one: npm run coverage:compare -- <baseline> <new>\n");
    return 2;
  }
  let baseline: Summary;
  let current: Summary;
  try {
    baseline = readSummary(argv[0]);
    current = readSummary(argv[1]);
  } catch (e) {
    process.stderr.write(`npm run coverage:compare: ${(e as Error).message}\n`);
    return 2;
  }
  for (const file of gone(baseline, current)) process.stdout.write(`${file}: no longer in the summary\n`);
  const found = drops(baseline, current);
  if (found.length === 0) {
    process.stdout.write("npm run coverage:compare: no file's line or branch coverage dropped.\n");
    return 0;
  }
  process.stdout.write(`npm run coverage:compare: ${found.length === 1 ? "one figure" : `${found.length} figures`} dropped:\n`);
  for (const d of found) process.stdout.write(`${d.file}: ${d.kind} coverage dropped from ${d.from}% to ${d.to}%\n`);
  return 1;
}
