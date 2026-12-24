import assert from "node:assert/strict";
import { test } from "node:test";
import type { Results, ScenarioResult } from "../bdd/messages.ts";
import { asks, couldNotRead, redEndQuestion, redEvidence } from "./red-end.ts";

test("a message with a question anywhere in it asks something, not only on its last line", () => {
  assert.equal(asks("I still can't read it.\n\nHow would you like to go on?\n\n1. **Allow the read** of the output file"), true);
  assert.equal(asks("Should I also stub the totals service, or leave that for Green?"), true);
  assert.equal(asks("Step definitions are in place; the scenarios fail on their Then."), false);
});

test("a ? inside code asks nothing", () => {
  assert.equal(asks("The step matches `^the total is (\\d+)?$` now."), false);
  assert.equal(asks("Done.\n\n```ts\nconst x = a ? b : c;\n```"), false);
});

test("a message saying its agent couldn't read the run's results is told, in its several wordings", () => {
  assert.equal(couldNotRead("I couldn't read the test run's results, so I can't tell."), true);
  assert.equal(couldNotRead("Step definitions are written, but I couldn't read the run's results, so I can't confirm the scenarios fail."), true);
  assert.equal(couldNotRead("I still can't read the run's results: the read was refused again."), true);
  assert.equal(couldNotRead("I was unable to read the report."), true);
  assert.equal(couldNotRead("The scenarios fail on their Then, as the run's results show."), false);
});

test("an ending that asks nothing and read the results gives no question", () => {
  assert.equal(redEndQuestion("Step definitions are in place; the scenarios fail on their Then."), null);
});

test("an ending that asks, or couldn't read the results, gives a question holding the agent's words whole", () => {
  const asked = "The step definitions are written. Should I also stub the totals service, or leave that for Green?";
  assert.ok(redEndQuestion(asked)!.includes(asked));
  assert.match(redEndQuestion(asked)!, /asked how to go on/);
  const unread = "Step definitions are written, but I couldn't read the run's results, so I can't confirm the scenarios fail.";
  assert.ok(redEndQuestion(unread)!.includes(unread));
  assert.match(redEndQuestion(unread)!, /couldn't read the run's results/);
});

const r = (name: string, verdict: ScenarioResult["verdict"], tags = ["@pbi-482"]): ScenarioResult => ({ name, tags, verdict, reason: "" });
const results = (...xs: ScenarioResult[]): Results => new Map(xs.map((x, i) => [`p${i}`, x]));

test("the red evidence names the report and gives each expected scenario its verdict, not run for one with none", () => {
  const e = redEvidence("reports/cucumber.ndjson", results(r("A", "red"), r("B", "green"), r("C", "crash")), "@pbi-482", ["A", "B", "C", "D"]);
  assert.deepEqual(e, { report: "reports/cucumber.ndjson", scenarios: [
    { name: "A", verdict: "red" }, { name: "B", verdict: "green" }, { name: "C", verdict: "crash" }, { name: "D", verdict: "not run" },
  ] });
});

test("a scenario of another item doesn't count for an expected one by the same name", () => {
  const e = redEvidence("r.ndjson", results(r("A", "red", ["@pbi-470"])), "@pbi-482", ["A"]);
  assert.deepEqual(e.scenarios, [{ name: "A", verdict: "not run" }]);
});

test("no report gives every expected scenario as not run", () => {
  assert.deepEqual(redEvidence("r.ndjson", null, "@pbi-482", ["A", "B"]).scenarios, [{ name: "A", verdict: "not run" }, { name: "B", verdict: "not run" }]);
});

test("an outline's rows share a name: fewer rows than expected is not run, and one green row makes it green", () => {
  assert.equal(redEvidence("r", results(r("A", "red")), "@pbi-482", ["A", "A"]).scenarios[0]!.verdict, "not run");
  assert.equal(redEvidence("r", results(r("A", "red"), r("A", "green")), "@pbi-482", ["A", "A"]).scenarios[0]!.verdict, "green");
});

test("a scenario a cut-short run never finished is not run", () => {
  assert.equal(redEvidence("r", results(r("A", "crash")), "@pbi-482", ["A"], []).scenarios[0]!.verdict, "not run");
  assert.equal(redEvidence("r", results(r("A", "red")), "@pbi-482", ["A"], ["p0"]).scenarios[0]!.verdict, "red");
});
