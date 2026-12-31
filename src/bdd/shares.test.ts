import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { shareOf, timesFrom, type SharedScenario } from "./shares.ts";

const dir = mkdtempSync(join(tmpdir(), "shares-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const timesFile = join(dir, "times.json");
const desk = (...names: string[]): SharedScenario[] => names.map((name) => ({ uri: "features/desk.feature", name }));
const shares = (scenarios: SharedScenario[], machines: number) =>
  Array.from({ length: machines }, (_, i) => shareOf(scenarios, { machine: i + 1, machines, timesFile }).map((s) => s.name));

test("each scenario goes to the machine with the least time so far, the longest first, and keeps the suite's order", () => {
  writeFileSync(timesFile, JSON.stringify({ "features/desk.feature": { a: [1], b: [9], c: [5], d: [4], e: [2] } }));
  // b 9 | c 5, d 4 | then e 2 to the first of the two at 9, and a 1 to the other.
  assert.deepEqual(shares(desk("a", "b", "c", "d", "e"), 2), [["b", "e"], ["a", "c", "d"]]);
});

test("scenarios of one name take the times of their name in the file's order", () => {
  writeFileSync(timesFile, JSON.stringify({ "features/desk.feature": { row: [1, 1, 8] }, "features/door.feature": { row: [6] } }));
  const all = [...desk("row", "row", "row"), { uri: "features/door.feature", name: "row" }];
  const share = (machine: number) => shareOf(all, { machine, machines: 2, timesFile }).map((s) => all.indexOf(s));
  assert.deepEqual([share(1), share(2)], [[2], [0, 1, 3]]);
});

test("a scenario with no measured time counts as the mean of the measured ones", () => {
  writeFileSync(timesFile, JSON.stringify({ "features/desk.feature": { a: [10], b: [2] } }));
  // a 10 | new 6, b 2
  assert.deepEqual(shares(desk("a", "b", "new"), 2), [["a"], ["b", "new"]]);
});

test("with no times file the scenarios are dealt out in turn", () => {
  rmSync(timesFile, { force: true });
  assert.deepEqual(shares(desk("a", "b", "c", "d", "e"), 2), [["a", "c", "e"], ["b", "d"]]);
});

test("scenarios named like an object's own members have no time unless the file gives one", () => {
  writeFileSync(timesFile, "{}");
  assert.deepEqual(shares([{ uri: "constructor", name: "name" }, { uri: "toString", name: "length" }], 2), [["name"], ["length"]]);
});

const at = (seconds: number) => ({ seconds: Math.floor(seconds), nanos: Math.round((seconds % 1) * 1e9) });
/** A machine's report: every scenario of the suite, and the attempts [scenario's place, start, end] it ran. */
function report(prefix: string, suite: SharedScenario[], attempts: [number, number, number][]): string {
  const lines: object[] = suite.map((s, i) => ({ pickle: { id: `${prefix}p${i}`, ...s } }));
  for (const i of new Set(attempts.map((a) => a[0]))) lines.push({ testCase: { id: `${prefix}c${i}`, pickleId: `${prefix}p${i}` } });
  attempts.forEach(([i, from, to], n) => lines.push(
    { testCaseStarted: { id: `${prefix}s${n}`, testCaseId: `${prefix}c${i}`, timestamp: at(from) } },
    { testCaseFinished: { testCaseStartedId: `${prefix}s${n}`, timestamp: at(to) } },
  ));
  return lines.map((l) => JSON.stringify(l)).join("\n");
}

test("timesFrom joins every machine's report, adds up a retried scenario's attempts, and leaves out what never ran", () => {
  const suite = [...desk("a", "row", "row", "local"), { uri: "features/door.feature", name: "a" }];
  const times = timesFrom([report("x", suite, [[0, 100, 101.5], [2, 101, 104]]), report("y", suite, [[1, 7, 9], [4, 9, 10], [4, 11, 11.25]])]);
  assert.deepEqual(times, { "features/desk.feature": { a: [1.5], row: [2, 3] }, "features/door.feature": { a: [1.25] } });
});
