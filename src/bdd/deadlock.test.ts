import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DEADLOCK, FIX_COMMIT, putBackWithoutFix } from "./deadlock.ts";

const root = process.cwd();
const beforeFix = (file: string) => execFileSync("git", ["show", `${FIX_COMMIT}^:${file}`], { cwd: root, encoding: "utf8" });

test("putBackWithoutFix puts each file the fix changed back as it stood before the fix, whatever main holds", () => {
  const dir = mkdtempSync(join(tmpdir(), "deadlock-test-"));
  try {
    const made = putBackWithoutFix(root, dir);
    assert.deepEqual(made.problems, []);
    assert.deepEqual(made.putBack, DEADLOCK.fixFiles);
    for (const file of DEADLOCK.fixFiles) {
      const old = beforeFix(file);
      assert.notEqual(old, readFileSync(join(root, file), "utf8"), `${file} before the fix is what main holds`);
      assert.equal(readFileSync(join(dir, file), "utf8"), old);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("putBackWithoutFix names a file the fix never changed, and only that file, and doesn't write it", () => {
  const dir = mkdtempSync(join(tmpdir(), "deadlock-test-"));
  try {
    const made = putBackWithoutFix(root, dir, [...DEADLOCK.fixFiles, "README.md"]);
    assert.deepEqual(made.putBack, DEADLOCK.fixFiles);
    assert.equal(made.problems.length, 1);
    assert.match(made.problems[0]!, /^README\.md: .*never changed/);
    assert.throws(() => readFileSync(join(dir, "README.md")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("putBackWithoutFix keeps the regression test as it is", () => {
  const dir = mkdtempSync(join(tmpdir(), "deadlock-test-"));
  try {
    const made = putBackWithoutFix(root, dir, [DEADLOCK.regressionTest]);
    assert.deepEqual(made.putBack, []);
    assert.equal(made.problems.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
