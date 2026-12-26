import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanupFailure, exitAfterCleanup, runCleanup } from "./cleanup.ts";

test("every cleanup step runs even when one before it fails", async () => {
  const ran: string[] = [];
  const lines: string[] = [];
  const failed = await runCleanup(
    [
      { name: "stopping the test databases", run: async () => { ran.push("db"); throw new Error("no such container"); } },
      { name: "stopping the processes the run started", run: () => { ran.push("processes"); } },
    ],
    (l) => lines.push(l),
  );
  assert.deepEqual(ran, ["db", "processes"]);
  assert.deepEqual(failed, ["stopping the test databases"]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /stopping the test databases failed/);
  assert.match(lines[0], /no such container/);
});

test("a cleanup run in which nothing fails writes nothing", async () => {
  const lines: string[] = [];
  assert.deepEqual(await runCleanup([{ name: "a", run: () => undefined }], (l) => lines.push(l)), []);
  assert.deepEqual(lines, []);
});

test("the failure line is one line, naming the step and the reason", () => {
  const line = cleanupFailure("stopping the test databases", new Error("first\nsecond"));
  assert.equal(line, "npm run bdd: stopping the test databases failed as the run ended: first second\n");
  assert.match(cleanupFailure("x", "plain text"), /x failed as the run ended: plain text/);
});

test("a run that passed but whose cleanup failed doesn't pass; any other code stays", () => {
  assert.equal(exitAfterCleanup(0, ["stopping the test databases"]), 1);
  assert.equal(exitAfterCleanup(0, []), 0);
  assert.equal(exitAfterCleanup(3, ["stopping the test databases"]), 3);
  assert.equal(exitAfterCleanup(1, []), 1);
});
