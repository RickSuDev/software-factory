// #1083: the startup lines' unit test. Its last two tests read the folder beside it, src/worker/start-lines/, so a new
// file there is checked with no change here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { duplicateStartLines, printStartLines, readStartLines, START_LINES_DIR } from "./start-lines.ts";

function folder(t: { after(fn: () => void): void }, files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "start-lines-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

const gives = (line: string) => `export const line = (): string => ${JSON.stringify(line)};\n`;

test("reads the line of each .ts file in the folder, given as text or by a function, by file name, skipping test files and other files", async (t) => {
  const dir = folder(t, {
    "b.ts": gives("B is live."),
    "c.ts": "export const line = \"C is live.\";\n",
    "a.ts": "export const line = async (): Promise<string> => \"A is live.\";\n",
    "a.test.ts": gives("not a line"),
    "notes.md": "not a line",
  });
  assert.deepEqual(await readStartLines(dir), [{ file: "a.ts", line: "A is live." }, { file: "b.ts", line: "B is live." }, { file: "c.ts", line: "C is live." }]);
});

test("gives a reason for a file that exports no line, whose function throws, or that gives empty or non-text", async (t) => {
  const dir = folder(t, {
    "broken.ts": "export function line(): string {\n  throw new Error(\"line text not ready\");\n}\n",
    "empty.ts": gives("  "),
    "no-line.ts": "export const notALine = 1;\n",
    "number.ts": "export const line = (): number => 3;\n",
    "two.ts": gives("one\ntwo"),
  });
  const read = await readStartLines(dir);
  assert.deepEqual(read.map((r) => r.file), ["broken.ts", "empty.ts", "no-line.ts", "number.ts", "two.ts"]);
  assert.ok(read.every((r) => "reason" in r), JSON.stringify(read));
  assert.match((read[0] as { reason: string }).reason, /line text not ready/);
  assert.match((read[2] as { reason: string }).reason, /exports no `line`/);
});

test("prints each line once and logs each faulty file by name with its reason", async (t) => {
  const dir = folder(t, { "good.ts": gives("Good is live."), "broken.ts": "export const line = (): string => { throw new Error(\"nope\"); };\n" });
  const printed: string[] = [];
  const logged: string[] = [];
  await printStartLines(dir, { log: (l) => printed.push(l), error: (l) => logged.push(l) });
  assert.deepEqual(printed, ["Good is live."]);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /broken\.ts/);
  assert.match(logged[0], /nope/);
});

test("finds two files that give the same text", () => {
  assert.deepEqual(duplicateStartLines([
    { file: "first.ts", line: "Same." }, { file: "other.ts", line: "Other." }, { file: "second.ts", line: "Same." }, { file: "bad.ts", reason: "x" },
  ]), [{ line: "Same.", files: ["first.ts", "second.ts"] }]);
});

test("no two startup line files give the same text", async () => {
  const dups = duplicateStartLines(await readStartLines(START_LINES_DIR));
  assert.deepEqual(dups, [], dups.map((d) => `${d.files.join(" and ")} give the same startup line: "${d.line}"`).join("\n"));
});

test("each startup line file gives one line of text", async () => {
  const faulty = (await readStartLines(START_LINES_DIR)).filter((r) => "reason" in r);
  assert.deepEqual(faulty, [], faulty.map((r) => `${r.file}: ${(r as { reason: string }).reason}`).join("\n"));
});
