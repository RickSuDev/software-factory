// #1575: a step's name without credentials, and a transcript's step lines read back as steps.
import assert from "node:assert/strict";
import { test } from "node:test";
import { STEP_TYPE, stepName, stepReader } from "./factory-steps.ts";

test("a step's name keeps no token, URL password or authorization header's value", () => {
  assert.equal(stepName("npm test"), "npm test");
  assert.equal(stepName(`npm test ghp_${"x".repeat(36)}`), "npm test [removed]");
  assert.equal(stepName("npm test https://me:pw@host/x"), "npm test https://[removed]@host/x");
  assert.equal(stepName("npm ci --registry https://me@corp.com:hunt@er2@npm.corp.com/"), "npm ci --registry https://[removed]@npm.corp.com/");
  for (const value of ["Bearer abc", "ApiKey abc", "abc"]) {
    assert.equal(stepName(`curl -H "Authorization: ${value}" https://host`), 'curl -H "Authorization: [removed]" https://host');
  }
});

test("an end line fills in the step its id names, when a command ran twice, and a step with no end stays unfinished", () => {
  const read = stepReader();
  const line = (id: string, more: object) => read({ type: STEP_TYPE, id, kind: "command", name: "npm test", ...more });
  const start = { event: "start", startedAt: "2027-01-02T08:19:20.000Z" };
  const first = line("step-1", start);
  assert.equal(line("step-1", { event: "end", durationMs: 5, result: "failed" }), null);
  const second = line("step-2", start);
  assert.deepEqual([first, second].map((s) => [s?.durationMs, s?.result]), [[5, "failed"], [null, null]]);
});

test("a line that isn't a well-formed step is no step", () => {
  const read = stepReader();
  for (const l of [null, 42, { type: "assistant" }, { type: STEP_TYPE, event: "start", id: "a", name: "x", startedAt: "soon" }, { type: STEP_TYPE, event: "end", id: "gone", durationMs: 1, result: "passed" }]) {
    assert.equal(read(l), null);
  }
});
