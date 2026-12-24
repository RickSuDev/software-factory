import assert from "node:assert/strict";
import { test } from "node:test";
import { addProcess, executableLines, fileFigures, newFileCounts, percent, totals, type V8Function } from "./summarize.ts";

const at = (source: string, text: string) => source.indexOf(text);

test("a line counts as code unless it's blank, a comment, a type the runtime strips, or closing punctuation alone", () => {
  const source = [
    "// a comment",
    "/**",
    " * a doc comment",
    " */",
    "type A = { x: number };",
    "export function f(a: number): number {",
    "  if (a > 0) {",
    "    return a;",
    "  }",
    "",
    "  return -a;",
    "}",
  ].join("\n");
  assert.deepEqual(executableLines(source, "src/f.ts").map((l) => l.line), [6, 7, 8, 11]);
});

test("a line's sample point skips closing punctuation, so `} else {` is read at its else", () => {
  const source = "if (a) {\n  x();\n} else {\n  y();\n}\n";
  const lines = executableLines(source, "src/f.ts");
  assert.equal(lines[2].line, 3);
  assert.equal(source.slice(lines[2].offset, lines[2].offset + 4), "else");
});

test("a JavaScript file's lines are read as they are, with no types to strip", () => {
  assert.deepEqual(executableLines("const a = 1;\n\nconst b = 2;\n", "src/a.mjs").map((l) => l.line), [1, 3]);
});

test("percentages are floored to two places, and a figure with nothing to count is 100%", () => {
  assert.equal(percent(1, 3), 33.33);
  assert.equal(percent(2, 3), 66.66);
  assert.equal(percent(0, 0), 100);
  assert.equal(percent(0, 4), 0);
});

// The ranges V8 gives for `half(true)`: the module, the function, and its untaken else.
const HALF = `export function half(flag: boolean): string {
  if (flag) {
    return "yes";
  } else {
    const a = 1;
    return String(a);
  }
}
`;

function halfRanges(called: number, elseCount: number): V8Function[] {
  const fn = at(HALF, "function half");
  const els = at(HALF, " else {");
  return [
    { functionName: "", isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: HALF.length, count: 1 }] },
    {
      functionName: "half",
      isBlockCoverage: true,
      ranges: [
        { startOffset: fn, endOffset: HALF.length - 1, count: called },
        ...(elseCount === called ? [] : [{ startOffset: els, endOffset: HALF.length - 3, count: elseCount }]),
      ],
    },
  ];
}

test("a function's ranges are its branches, the module's own range is not, and an untaken else is uncovered", () => {
  const counts = newFileCounts(HALF, "src/half.ts");
  addProcess(counts, halfRanges(1, 0));
  const f = fileFigures(counts);
  assert.deepEqual(f.branches, { total: 2, covered: 1, skipped: 0, pct: 50 });
  assert.ok(f.lines.covered < f.lines.total);
  assert.ok(f.lines.covered > 0);
});

test("counts from separate processes add up, so a branch one process took and another didn't is covered", () => {
  const counts = newFileCounts(HALF, "src/half.ts");
  addProcess(counts, halfRanges(1, 0));
  addProcess(counts, halfRanges(1, 1));
  const f = fileFigures(counts);
  assert.equal(f.branches.pct, 100);
  assert.equal(f.lines.pct, 100);
});

test("a file no process loaded has every line uncovered and one uncovered branch", () => {
  const f = fileFigures(newFileCounts(HALF, "src/half.ts"));
  assert.equal(f.lines.covered, 0);
  assert.ok(f.lines.total > 0);
  assert.deepEqual(f.branches, { total: 1, covered: 0, skipped: 0, pct: 0 });
});

test("a file of types alone has nothing to count, loaded or not", () => {
  const f = fileFigures(newFileCounts("export type A = { x: number };\n", "src/types.ts"));
  assert.deepEqual(f.lines, { total: 0, covered: 0, skipped: 0, pct: 100 });
  assert.deepEqual(f.branches, { total: 0, covered: 0, skipped: 0, pct: 100 });
});

test("the totals sum each figure over the files", () => {
  const t = totals([
    { lines: { total: 4, covered: 3, skipped: 0, pct: 75 }, branches: { total: 2, covered: 1, skipped: 0, pct: 50 } },
    { lines: { total: 6, covered: 0, skipped: 0, pct: 0 }, branches: { total: 1, covered: 0, skipped: 0, pct: 0 } },
  ]);
  assert.deepEqual(t.lines, { total: 10, covered: 3, skipped: 0, pct: 30 });
  assert.deepEqual(t.branches, { total: 3, covered: 1, skipped: 0, pct: 33.33 });
});
