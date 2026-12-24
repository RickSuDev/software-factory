import assert from "node:assert/strict";
import { test } from "node:test";
import { runEndCheck } from "./run-end-check.ts";

const bff = (pid: number, port: number, scenario: string | null) => ({ pid, port, scenario });

test("the check passes when every BFF of the run has exited, whoever holds their ports now", () => {
  assert.equal(runEndCheck([bff(101, 20001, "Practice 1"), bff(102, 20002, "Practice 2")], () => false), undefined);
});

test("the check fails for a BFF still running and names its process id, port and scenario", () => {
  const failure = runEndCheck([bff(101, 20001, "Practice 1"), bff(102, 20002, "Practice 2")], (pid) => pid === 102);
  assert.ok(failure);
  assert.match(failure, /\b102\b/);
  assert.match(failure, /\b20002\b/);
  assert.match(failure, /"Practice 2"/);
  assert.doesNotMatch(failure, /\b101\b|\b20001\b|Practice 1/);
});

test("the check names every BFF still running", () => {
  const failure = runEndCheck([bff(101, 20001, "Practice 1"), bff(102, 20002, "Practice 2"), bff(103, 20003, "Practice 3")], (pid) => pid !== 102);
  assert.ok(failure);
  for (const s of ["101", "20001", "Practice 1", "103", "20003", "Practice 3"]) assert.ok(failure.includes(s), `${s} isn't named: ${failure}`);
  assert.ok(!failure.includes("20002"), failure);
});

test("a BFF that recorded no scenario is still named by process id and port", () => {
  const failure = runEndCheck([bff(101, 20001, null)], () => true);
  assert.ok(failure?.includes("101") && failure.includes("20001"), String(failure));
});
