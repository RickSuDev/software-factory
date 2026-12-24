// Turns the coverage V8 writes for each process (NODE_V8_COVERAGE) into line and branch figures for one source file
// (#726), in istanbul's json-summary shape, so `npm run coverage` needs no coverage library.
//
// V8's block coverage gives each function a list of ranges, the first the function itself and the rest the blocks
// inside it that ran a different number of times: an untaken else, a ternary's unused side, the code after a return.
// Node strips a TypeScript file's types by blanking them, so a range's offsets are offsets in the file as written.
//
// Lines. A line counts when it holds code once its types are stripped: not blank, not a comment, and not closing
// punctuation alone, such as `}` or `});`. It's covered when, in some process, the innermost range around its first
// character past any closing punctuation ran, so `} else {` is read at its else.
//
// Branches. Each range V8 gives a file is a branch, but the module's own top-level range: a function, by its first
// range, and each block inside one that ran a different number of times. A branch is covered when some process ran
// it, whether that process gave the branch's own range or ran its start as part of a wider one. An if/else whose two
// sides both ran merges into the function's range or one range, and one that took a single side leaves the other side
// as a range with no count, so a function that took one side of its one if is at 50%. A file no process loaded has one
// branch, the file itself, uncovered.
import { stripTypeScriptTypes } from "node:module";

export type Figure = { total: number; covered: number; skipped: number; pct: number };
export type Figures = { lines: Figure; branches: Figure };
export type V8Range = { startOffset: number; endOffset: number; count: number };
export type V8Function = { functionName: string; isBlockCoverage: boolean; ranges: V8Range[] };

/** A line of code, and the offset its count is read at. */
export type CodeLine = { line: number; offset: number };

/** What every process that loaded one file ran of it, so far. */
export type FileCounts = {
  lines: CodeLine[];
  /** Each distinct process's ranges, by their JSON, so a thousand processes that ran the file alike count once. */
  runs: Map<string, Run>;
};

/** One process's ranges of a file: all of them, and those that are branches. */
type Run = { ranges: V8Range[]; branches: V8Range[] };

/** Covered out of total as a percentage floored to two places, istanbul's way; 100 when there is nothing to count. */
export function percent(covered: number, total: number): number {
  if (total === 0) return 100;
  return Math.floor((covered / total) * 10000) / 100;
}

const figure = (total: number, covered: number): Figure => ({ total, covered, skipped: 0, pct: percent(covered, total) });

/** `source` as the runtime sees it: a TypeScript file with its types blanked out, offsets kept. */
function runtimeText(source: string, path: string): string {
  if (!/\.(ts|mts|cts)$/.test(path) || path.endsWith(".d.ts")) return source;
  const emit = process.emitWarning;
  // stripTypeScriptTypes warns that it's experimental on every first call; that says nothing about the run.
  process.emitWarning = () => {};
  try {
    return stripTypeScriptTypes(source, { mode: "strip" });
  } catch {
    return source;
  } finally {
    process.emitWarning = emit;
  }
}

const CLOSING = new Set([" ", "\t", "\r", "}", ")", "]", ";", ","]);

/** The lines of `source` that hold code, each with the offset its count is read at. */
export function executableLines(source: string, path: string): CodeLine[] {
  const text = runtimeText(source, path);
  const out: CodeLine[] = [];
  let start = 0;
  let inComment = false;
  const rows = text.split("\n");
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const trimmed = row.trim();
    const lineStart = start;
    start += row.length + 1;
    if (inComment) {
      if (trimmed.includes("*/")) inComment = false;
      continue;
    }
    if (trimmed === "" || trimmed.startsWith("//")) continue;
    if (trimmed.startsWith("/*")) {
      if (!trimmed.includes("*/", 2)) inComment = true;
      continue;
    }
    let col = 0;
    while (col < row.length && CLOSING.has(row[col])) col++;
    if (col === row.length || row.startsWith("//", col)) continue;
    out.push({ line: i + 1, offset: lineStart + col });
  }
  return out;
}

/** The counts for `source` before any process has run it. */
export function newFileCounts(source: string, path: string): FileCounts {
  return { lines: executableLines(source, path), runs: new Map() };
}

/** The count of the innermost of `ranges` around `offset`, or 0 when none is. */
function countAt(ranges: V8Range[], offset: number): number {
  let best: V8Range | undefined;
  for (const r of ranges) {
    if (r.startOffset <= offset && offset < r.endOffset && (!best || r.endOffset - r.startOffset < best.endOffset - best.startOffset)) best = r;
  }
  return best ? best.count : 0;
}

/** Adds one process's coverage of the file, its V8 functions, to `counts`. */
export function addProcess(counts: FileCounts, functions: V8Function[]): void {
  const ranges = functions.flatMap((f) => f.ranges);
  const branches = functions.flatMap((f) => f.ranges.filter((r, i) => !(i === 0 && f.functionName === "" && r.startOffset === 0)));
  const key = JSON.stringify(ranges);
  if (!counts.runs.has(key)) counts.runs.set(key, { ranges, branches });
}

const rangeKey = (r: V8Range) => `${r.startOffset}:${r.endOffset}`;

/** The file's line and branch figures, from what every process ran of it. */
export function fileFigures(counts: FileCounts): Figures {
  const runs = [...counts.runs.values()];
  const covered = counts.lines.filter((l) => runs.some((r) => countAt(r.ranges, l.offset) > 0)).length;
  const lines = figure(counts.lines.length, covered);
  if (runs.length === 0) return { lines, branches: counts.lines.length === 0 ? figure(0, 0) : figure(1, 0) };
  const branches = new Map<string, V8Range>();
  for (const r of runs) for (const b of r.branches) branches.set(rangeKey(b), b);
  // A process that ran a block alike to the code around it gave no range for it, so it's read at the block's start.
  const ran = (b: V8Range) =>
    runs.some((r) => {
      const own = r.branches.find((x) => rangeKey(x) === rangeKey(b));
      return own ? own.count > 0 : countAt(r.ranges, b.startOffset) > 0;
    });
  return { lines, branches: figure(branches.size, [...branches.values()].filter(ran).length) };
}

/** The sum of each figure over `files`. */
export function totals(files: Figures[]): Figures {
  const sum = (k: keyof Figures) => figure(files.reduce((n, f) => n + f[k].total, 0), files.reduce((n, f) => n + f[k].covered, 0));
  return { lines: sum("lines"), branches: sum("branches") };
}
