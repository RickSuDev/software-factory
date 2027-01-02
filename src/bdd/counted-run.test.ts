import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isCountedRun } from "./counted-run.ts";

test("only the run with the number asked for is the one, each call counting one run", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "counted-run-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const counter = join(dir, "runs");
  assert.deepEqual([1, 2, 3].map(() => isCountedRun("2", counter)), [false, true, false]);
});

test("with no number asked for, every run is the one, and none is counted", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "counted-run-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const counter = join(dir, "runs");
  assert.equal(isCountedRun(undefined, counter), true);
  assert.equal(existsSync(counter), false);
});

test("a number asked for with no file to count in is an error", () => {
  assert.throws(() => isCountedRun("2", undefined), /no file to count the runs in/);
});
