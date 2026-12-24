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
// Branches. A file's branches come from its source, parsed once, so a file has the same branches in every summary
// whatever its scenarios ran, and two summaries' percentages are out of the same total. They're istanbul's: each side
// of an if, the else it has or the one it leaves implicit, each side of a ternary, each operand of &&, || and ??, and
// each case of a switch. A side is covered when, in some process, the innermost range around its start ran: V8 gives
// a block its own range only when it ran a different number of times from the code around it, so a side with no range
// of its own ran as often as its surroundings. An implicit else is covered when some process ran the if more often
// than its then side. Loops and functions aren't branches, so a function that took one side of its one if is at 50%.
// A file no process loaded has every branch uncovered, and a file with no branches is at 100%.
import { stripTypeScriptTypes } from "node:module";
import { parseAst } from "rolldown/parseAst";

export type Figure = { total: number; covered: number; skipped: number; pct: number };
export type Figures = { lines: Figure; branches: Figure };
export type V8Range = { startOffset: number; endOffset: number; count: number };
export type V8Function = { functionName: string; isBlockCoverage: boolean; ranges: V8Range[] };

/** A line of code, and the offset its count is read at. */
export type CodeLine = { line: number; offset: number };

/**
 * One branch: the offset its count is read at, and, for an implicit else, the offset of its if, which has to have run
 * more often than the then side read at `offset`.
 */
export type Branch = { offset: number; implicitElseOf?: number };

/** What every process that loaded one file ran of it, so far. */
export type FileCounts = {
  lines: CodeLine[];
  branches: Branch[];
  /** Each distinct process's ranges, by their JSON, so a thousand processes that ran the file alike count once. */
  runs: Map<string, V8Range[]>;
};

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

type Node = { type: string; start: number; end: number; [key: string]: unknown };

const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && typeof (v as Node).type === "string";

/** The branches of `source`, in the order they appear; none when it doesn't parse. */
export function sourceBranches(source: string, path: string): Branch[] {
  const lang = /\.(tsx)$/.test(path) ? "tsx" : /\.(ts|mts|cts)$/.test(path) ? "ts" : /\.jsx$/.test(path) ? "jsx" : "js";
  let program: unknown;
  try {
    program = parseAst(source, { lang });
  } catch {
    return [];
  }
  const out: Branch[] = [];
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) {
      for (const x of v) visit(x);
      return;
    }
    if (!isNode(v)) return;
    switch (v.type) {
      case "IfStatement": {
        const then = v.consequent as Node;
        out.push({ offset: then.start });
        out.push(isNode(v.alternate) ? { offset: v.alternate.start } : { offset: then.start, implicitElseOf: v.start });
        break;
      }
      case "ConditionalExpression":
        out.push({ offset: (v.consequent as Node).start }, { offset: (v.alternate as Node).start });
        break;
      case "LogicalExpression":
        out.push({ offset: (v.left as Node).start }, { offset: (v.right as Node).start });
        break;
      case "SwitchCase":
        out.push({ offset: v.start });
        break;
    }
    for (const [key, x] of Object.entries(v)) if (key !== "type" && typeof x === "object") visit(x);
  };
  visit(program);
  return out.sort((a, b) => a.offset - b.offset);
}

/** The counts for `source` before any process has run it. */
export function newFileCounts(source: string, path: string): FileCounts {
  return { lines: executableLines(source, path), branches: sourceBranches(runtimeText(source, path), path), runs: new Map() };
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
  const key = JSON.stringify(ranges);
  if (!counts.runs.has(key)) counts.runs.set(key, ranges);
}

/** Whether the process that gave `ranges` took `b`. */
function took(ranges: V8Range[], b: Branch): boolean {
  const n = countAt(ranges, b.offset);
  return b.implicitElseOf === undefined ? n > 0 : countAt(ranges, b.implicitElseOf) > n;
}

/** The file's line and branch figures, from what every process ran of it. */
export function fileFigures(counts: FileCounts): Figures {
  const runs = [...counts.runs.values()];
  const covered = counts.lines.filter((l) => runs.some((r) => countAt(r, l.offset) > 0)).length;
  const branches = counts.branches.filter((b) => runs.some((r) => took(r, b))).length;
  return { lines: figure(counts.lines.length, covered), branches: figure(counts.branches.length, branches) };
}

/** The sum of each figure over `files`. */
export function totals(files: Figures[]): Figures {
  const sum = (k: keyof Figures) => figure(files.reduce((n, f) => n + f[k].total, 0), files.reduce((n, f) => n + f[k].covered, 0));
  return { lines: sum("lines"), branches: sum("branches") };
}
