import assert from "node:assert/strict";
import { test } from "node:test";
import { nestedArgs, WITHOUT_HELPER } from "./nested-run.ts";

test("a nested run loads features/support and the chosen step files, in one worker, with its report in the file given", () => {
  const args = nestedArgs({ cwd: "/repo", paths: ["features/a.feature"], args: ["--name", "^A$"] }, ["features/steps/a.steps.ts"], "/tmp/r.ndjson");
  assert.deepEqual(args, [
    "--import", "features/support/**/*.ts",
    "--import", "features/steps/a.steps.ts",
    "--format", "message:/tmp/r.ndjson",
    "--format", "progress",
    "--parallel", "1",
    "--force-exit",
    "--name", "^A$",
    "features/a.feature",
  ]);
});

test("a caller's own --parallel and stdout --format win, and its further imports are loaded", () => {
  const args = nestedArgs({ cwd: "/repo", paths: [], args: ["--parallel", "2", "--format", "summary"], imports: ["/tmp/practice.steps.mjs"] }, [], "/tmp/r.ndjson");
  assert.deepEqual(args, [
    "--import", "features/support/**/*.ts",
    "--import", "/tmp/practice.steps.mjs",
    "--format", "message:/tmp/r.ndjson",
    "--force-exit",
    "--parallel", "2", "--format", "summary",
  ]);
});

test("every place the helper's list names is a step file, with a reason", () => {
  for (const w of WITHOUT_HELPER) {
    assert.match(w.file, /^features\/steps\/[\w.-]+\.ts$/);
    assert.ok(w.reason.split(/\s+/).length >= 5, `${w.file} gives no reason`);
  }
});
