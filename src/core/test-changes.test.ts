import assert from "node:assert/strict";
import { test } from "node:test";
import { isTestFile, namesPath, outOfScopeTests, pbiOf } from "./test-changes.ts";

test("a test file is a *.test.ts file or any file under a steps/ directory (#536)", () => {
  for (const p of ["a.test.ts", "src/api/main.test.ts", "steps/a.ts", "features/steps/helpers.ts", "steps/pbi-1/x.json"]) assert.equal(isTestFile(p), true, p);
  for (const p of ["src/api/main.ts", "src/checkout/steps.ts", "src/latest.ts", "docs/testing.md", "src/mysteps/a.ts"]) assert.equal(isTestFile(p), false, p);
});

test("a message names a path only when it holds the whole of it, and not as part of a longer one (#536)", () => {
  const path = "steps/a.test.ts";
  for (const m of ["I changed steps/a.test.ts.", "`steps/a.test.ts`", "(steps/a.test.ts:12)", "./steps/a.test.ts", "see /tmp/cell/repo/steps/a.test.ts", "steps/a.test.ts"]) {
    assert.equal(namesPath(m, path, "/tmp/cell/repo"), true, m);
  }
  for (const m of ["", "a.test.ts", "features/steps/a.test.ts", "my-steps/a.test.ts", "steps/a.test.tsx", "steps/a.test.ts.snap", "steps/aXtest.ts"]) {
    assert.equal(namesPath(m, path, "/tmp/cell/repo"), false, m);
  }
});

test("a path's item comes from its pbi-<number> segment (#536)", () => {
  assert.equal(pbiOf("steps/pbi-281/a.ts"), "281");
  assert.equal(pbiOf("features/steps/pbi-281.steps.ts"), "281");
  assert.equal(pbiOf("features/steps/pbi-412-refunds.steps.ts"), "412");
  for (const p of ["src/api/main.test.ts", "steps/notpbi-3.ts", "steps/pbi-3x.ts"]) assert.equal(pbiOf(p), null, p);
});

test("out of scope leaves out what Red added or modified, but not what Red only deleted, and never links the item itself (#536)", () => {
  const red = [{ path: "a.test.ts", change: "added" as const }, { path: "b.test.ts", change: "modified" as const }, { path: "c.test.ts", change: "deleted" as const }];
  const green = ["a.test.ts", "b.test.ts", "c.test.ts", "steps/pbi-7.ts", "steps/pbi-8.ts"].map((path) => ({ path, change: "modified" as const, explained: path === "c.test.ts" }));
  assert.deepEqual(outOfScopeTests(green, red, "7"), [
    { path: "c.test.ts", change: "modified", explained: true, pbi: null },
    { path: "steps/pbi-7.ts", change: "modified", explained: false, pbi: null },
    { path: "steps/pbi-8.ts", change: "modified", explained: false, pbi: "8" },
  ]);
});
