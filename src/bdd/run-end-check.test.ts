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

test("given how the run ended, the message holds its exit code and its last lines of output", () => {
  const output = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n") + "\n\n";
  const failure = runEndCheck([bff(101, 20001, "Practice 1")], () => true, { status: 1, signal: null, output });
  assert.ok(failure);
  assert.match(failure, /exit code 1\b/);
  for (let i = 11; i <= 30; i++) assert.ok(failure.includes(`line ${i}\n`) || failure.endsWith(`line ${i}`), `line ${i} is missing: ${failure}`);
  assert.ok(!failure.includes("line 10\n"), failure);
});

test("a run that passed still has its exit code 0 in the message", () => {
  const failure = runEndCheck([bff(101, 20001, "Practice 1")], () => true, { status: 0, signal: null, output: "done\n" });
  assert.match(String(failure), /exit code 0\b/);
  assert.match(String(failure), /done/);
});

test("a run ended by a signal says so, and a run that printed nothing says that", () => {
  const failure = runEndCheck([bff(101, 20001, "Practice 1")], () => true, { status: null, signal: "SIGKILL", output: "" });
  assert.match(String(failure), /signal SIGKILL/);
  assert.match(String(failure), /printed nothing/);
});

test("the check passes when no BFF still runs, however the run ended", () => {
  assert.equal(runEndCheck([bff(101, 20001, "Practice 1")], () => false, { status: 1, signal: null, output: "x" }), undefined);
});
