import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { CI_RUN, ciRunOf, failedIn, isCiRun, shareOf, timesFrom, unitTestsFrom, UNIT_TESTS, type SharedScenario } from "./shares.ts";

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

test("machine 1 starts from what its unit tests cost, so it gets that much less of the suite", () => {
  const seconds = { "features/desk.feature": { a: [4], b: [4], c: [4], d: [4] } };
  writeFileSync(timesFile, JSON.stringify({ ...seconds, [UNIT_TESTS]: 7 }));
  assert.deepEqual(shares(desk("a", "b", "c", "d"), 2), [["c"], ["a", "b", "d"]]);
  writeFileSync(timesFile, JSON.stringify({ ...seconds, [UNIT_TESTS]: "soon" }));
  assert.deepEqual(shares(desk("a", "b", "c", "d"), 2), [["a", "c"], ["b", "d"]]);
});

test("however much the unit tests cost, no machine's scenarios go above the even share by more than the longest", () => {
  writeFileSync(timesFile, JSON.stringify({ "features/desk.feature": { a: [4], b: [4], c: [4], d: [4] }, [UNIT_TESTS]: 1000 }));
  // The even share is 8 and the longest 4, so machine 2 stops at 12.
  assert.deepEqual(shares(desk("a", "b", "c", "d"), 2), [["d"], ["a", "b", "c"]]);
});

test("the unit tests' cost changes nothing when no scenario's time is known", () => {
  writeFileSync(timesFile, JSON.stringify({ [UNIT_TESTS]: 500 }));
  assert.deepEqual(shares(desk("a", "b", "c", "d"), 2), [["a", "c"], ["b", "d"]]);
});

test("CI runs the unit tests on machine 1 alone, as the sharing counts them", () => {
  const ci = readFileSync(join(import.meta.dirname, "..", "..", ".github", "workflows", "ci.yml"), "utf8");
  assert.equal(ci.match(/run: npm test$/gm)?.length, 1);
  assert.match(ci, /if: [^\n]*&& matrix\.shard == 1\n\s*run: npm test$/m);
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

test("the unit tests count as the scenarios that would have kept the machine busy as long", () => {
  const run = (from: number, to: number) => [{ testRunStarted: { timestamp: at(from) } }, { testRunFinished: { timestamp: at(to) } }].map((l) => JSON.stringify(l)).join("\n");
  // 30 seconds of scenarios in runs that lasted 6 and 4 seconds: 3 for each second.
  const reports = [`${report("x", desk("a", "b"), [[0, 100, 110], [1, 100, 105]])}\n${run(100, 106)}`, `${report("y", desk("a", "b", "c"), [[2, 0, 15]])}\n${run(0, 4)}`];
  assert.equal(unitTestsFrom(reports, 20), 60);
});

const RUNS = "https://github.com/RickSuDev/software-factory/actions/runs";

test("a CI run is known by the URL of a run of this repo, or of one attempt at it", () => {
  for (const url of [`${RUNS}/53055341531`, `${RUNS}/53055341531/attempts/2`]) assert.equal(isCiRun(url), true, url);
  for (const other of [
    undefined, 53055341531, "", "53055341531", RUNS, `${RUNS}/`, `${RUNS}/latest`, `${RUNS}/53055341531x`, `see ${RUNS}/53055341531`, `${RUNS}/53055341531\n`,
    "https://github.com/RickSuDev/software-factory/pull/1641",
    "https://github.com/acme/widgets/actions/runs/53055341531",
    "https://github.com/RickSuDev/software-factory-copy/actions/runs/53055341531",
  ]) assert.equal(isCiRun(other), false, String(other));
});

test("ciRunOf gives the run a times file names, and nothing for a file that names none or can't be read", () => {
  writeFileSync(timesFile, JSON.stringify({ [CI_RUN]: `${RUNS}/1` }));
  assert.equal(ciRunOf(timesFile), `${RUNS}/1`);
  for (const text of ["{}", JSON.stringify({ [CI_RUN]: "measured on my laptop" }), "null", "{"]) {
    writeFileSync(timesFile, text);
    assert.equal(ciRunOf(timesFile), undefined, text);
  }
  rmSync(timesFile);
  assert.equal(ciRunOf(timesFile), undefined);
});

test("failedIn names each scenario that didn't pass on its last attempt, on any machine", () => {
  const ran = (name: string, ...statuses: string[]) => [
    { pickle: { id: `p-${name}`, uri: "features/desk.feature", name, tags: [], steps: [{ id: "ps", text: "it is so", type: "Outcome" }] } },
    { testCase: { id: `c-${name}`, pickleId: `p-${name}`, testSteps: [{ id: "t", pickleStepId: "ps" }] } },
    ...statuses.flatMap((status, n) => [
      { testCaseStarted: { id: `s-${name}-${n}`, testCaseId: `c-${name}`, attempt: n } },
      { testStepFinished: { testCaseStartedId: `s-${name}-${n}`, testStepId: "t", testStepResult: { status } } },
    ]),
  ];
  const text = (...lines: object[][]) => lines.flat().map((l) => JSON.stringify(l)).join("\n");
  const first = text(ran("passed", "PASSED"), ran("failed", "FAILED"), ran("retried", "FAILED", "PASSED"));
  const second = text(ran("undefined", "UNDEFINED"), ran("also passed", "PASSED"));
  assert.deepEqual(failedIn([first, second]), ["failed", "undefined"]);
  assert.deepEqual(failedIn([text(ran("passed", "PASSED"))]), []);
});
