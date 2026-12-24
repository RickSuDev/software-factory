import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { drops, gone, main, readSummary, type Summary } from "./compare.ts";

const fig = (pct: number) => ({ total: 100, covered: pct, skipped: 0, pct });
const entry = (lines: number, branches: number) => ({ lines: fig(lines), branches: fig(branches) });

test("identical summaries have no drops", () => {
  const s: Summary = { total: entry(80, 70), "src/a.ts": entry(80, 70) };
  assert.deepEqual(drops(s, structuredClone(s)), []);
});

test("a rise is no drop", () => {
  assert.deepEqual(drops({ "src/a.ts": entry(60, 50) }, { "src/a.ts": entry(80, 75) }), []);
});

test("each figure that fell is a drop, naming the file and both figures, and the totals are not compared", () => {
  const base: Summary = { total: entry(90, 90), "src/a.ts": entry(80, 70), "src/b.ts": entry(90, 70), "src/c.ts": entry(100, 100) };
  const now: Summary = { total: entry(10, 10), "src/a.ts": entry(60, 70), "src/b.ts": entry(90, 40), "src/c.ts": entry(100, 100) };
  assert.deepEqual(drops(base, now), [
    { file: "src/a.ts", kind: "line", from: 80, to: 60 },
    { file: "src/b.ts", kind: "branch", from: 70, to: 40 },
  ]);
});

test("a file the new summary no longer lists, or a new file, is no drop", () => {
  assert.deepEqual(drops({ "src/gone.ts": entry(80, 80) }, { "src/new.ts": entry(0, 0) }), []);
});

test("a file the new summary no longer lists is gone, and a new file isn't", () => {
  assert.deepEqual(gone({ total: entry(80, 80), "src/gone.ts": entry(80, 80), "src/a.ts": entry(80, 80) }, { "src/a.ts": entry(80, 80), "src/new.ts": entry(0, 0) }), ["src/gone.ts"]);
});

test("main names a file the new summary no longer lists, and still exits 0 when nothing dropped", async () => {
  const dir = mkdtempSync(join(tmpdir(), "compare-test-"));
  const write = process.stdout.write.bind(process.stdout);
  let out = "";
  process.stdout.write = ((s: string) => ((out += s), true)) as typeof process.stdout.write;
  try {
    const base = join(dir, "base.json");
    const now = join(dir, "now.json");
    writeFileSync(base, JSON.stringify({ "src/a.ts": entry(80, 75), "src/gone.ts": entry(50, 50) }));
    writeFileSync(now, JSON.stringify({ "src/a.ts": entry(80, 75) }));
    assert.equal(await main([base, now]), 0);
    assert.match(out, /^src\/gone\.ts: no longer in the summary$/m);
  } finally {
    process.stdout.write = write;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an absolute path and the same path from the project root are one file", () => {
  assert.deepEqual(drops({ "src/a.ts": entry(80, 80) }, { "/x/project/src/a.ts": entry(60, 80) }, "/x/project"), [
    { file: "src/a.ts", kind: "line", from: 80, to: 60 },
  ]);
});

test("a summary that's missing or isn't a summary can't be read, and the error names its path", () => {
  const dir = mkdtempSync(join(tmpdir(), "compare-test-"));
  try {
    const missing = join(dir, "missing.json");
    assert.throws(() => readSummary(missing), (e: Error) => e.message.includes(missing));
    const bad = join(dir, "bad.json");
    writeFileSync(bad, "[1, 2]");
    assert.throws(() => readSummary(bad), (e: Error) => e.message.includes(bad));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("main exits 0 with no drops, 1 naming each drop, and 2 when given the wrong arguments", async () => {
  const dir = mkdtempSync(join(tmpdir(), "compare-test-"));
  const write = process.stdout.write.bind(process.stdout);
  const writeErr = process.stderr.write.bind(process.stderr);
  let out = "";
  process.stdout.write = ((s: string) => ((out += s), true)) as typeof process.stdout.write;
  process.stderr.write = ((s: string) => ((out += s), true)) as typeof process.stderr.write;
  try {
    const base = join(dir, "base.json");
    const now = join(dir, "now.json");
    writeFileSync(base, JSON.stringify({ "src/a.ts": entry(80, 75) }));
    writeFileSync(now, JSON.stringify({ "src/a.ts": entry(80, 75) }));
    assert.equal(await main([base, now]), 0);
    writeFileSync(now, JSON.stringify({ "src/a.ts": entry(80, 50) }));
    out = "";
    assert.equal(await main([base, now]), 1);
    assert.match(out, /src\/a\.ts: branch coverage dropped from 75% to 50%/);
    assert.doesNotMatch(out, /line coverage/);
    assert.equal(await main([base]), 2);
  } finally {
    process.stdout.write = write;
    process.stderr.write = writeErr;
    rmSync(dir, { recursive: true, force: true });
  }
});
