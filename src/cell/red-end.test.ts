// Red's end, pure (#820, #1714): the agent's structured answer, the red evidence and the pass it allows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { RED_ANSWER_SCHEMA, redAnswer, redAnswerQuestion, redEvidence, redPassRefusal } from "./red-end.ts";
import type { Results, ScenarioResult } from "../bdd/messages.ts";

const SUMMARY = "The step definitions are written. QUESTION: should Green stub it?";
const answer = { summary: SUMMARY, couldNotReadResults: null, question: null };

test("an answer with both other fields null asks nothing, whatever its summary says (#1714)", () => {
  assert.deepEqual(redAnswer(answer), answer);
  assert.equal(redAnswerQuestion(answer), null);
});

test("a field that is blank, only punctuation or only a word for empty holds nothing (#1714)", () => {
  for (const empty of ["", " \n", "-", "\u2014", "...", "None", "none.", "**N/A**", "n.a.", "(null)", "`nil`", "No", "NOTHING", "No question", "No questions.", "Not applicable"]) {
    assert.deepEqual(redAnswer({ ...answer, question: empty }), answer, JSON.stringify(empty));
    assert.deepEqual(redAnswer({ ...answer, couldNotReadResults: empty }), answer, JSON.stringify(empty));
  }
});

test("a field that says anything more than a word for empty is kept whole (#1714)", () => {
  for (const text of ["None of the totals name a currency. Which one?", "No results", "Nothing after line 200", "N/A or 0 for an empty order?", "Null or zero?", "\u5e63\u7a2e\uff1f"]) {
    assert.equal(redAnswer({ ...answer, question: text })!.question, text);
    assert.equal(redAnswer({ ...answer, couldNotReadResults: ` ${text}\n` })!.couldNotReadResults, text);
  }
});

test("a question or unread results give a question that holds the whole answer (#1714)", () => {
  const question = "Name the currency.";
  const couldNotReadResults = "The output stops after 200 lines.";
  const asked = redAnswerQuestion({ ...answer, question })!;
  assert.ok(asked.includes(question) && asked.includes(SUMMARY), asked);
  assert.doesNotMatch(asked, /couldn't read/);
  const unread = redAnswerQuestion({ ...answer, couldNotReadResults })!;
  assert.ok(unread.includes(couldNotReadResults) && unread.includes(SUMMARY), unread);
  assert.doesNotMatch(unread, /asked a question/);
  const both = redAnswerQuestion({ ...answer, question, couldNotReadResults })!;
  for (const part of [question, couldNotReadResults, SUMMARY]) assert.ok(both.includes(part), both);
});

test("a FEATURE CHANGE line of an earlier turn joins the question, unless the summary asks for the same file (#1714)", () => {
  const earlier = ["Done.\nFEATURE CHANGE: a.feature: old", "FEATURE CHANGE: b.feature: held"];
  const last = { ...answer, summary: "FEATURE CHANGE: a.feature: new", question: "Name the currency." };
  const asked = redAnswerQuestion(last, earlier)!;
  assert.ok(asked.includes("FEATURE CHANGE: b.feature: held") && asked.includes("FEATURE CHANGE: a.feature: new"), asked);
  assert.doesNotMatch(asked, /a\.feature: old/);
  assert.doesNotMatch(redAnswerQuestion(last, ["Done."])!, /Earlier in the session/);
  assert.equal(redAnswerQuestion(answer, earlier), null);
});

test("an answer that is missing, or that lacks a field or gives one the wrong type, is none (#1714)", () => {
  const without = (key: string) => Object.fromEntries(Object.entries(answer).filter(([k]) => k !== key));
  for (const a of [null, undefined, "done", ...RED_ANSWER_SCHEMA.required.map(without), { ...answer, question: 3 }]) assert.equal(redAnswer(a), null, JSON.stringify(a));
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

test("an outline's rows that share a name each keep their own verdict, and each missing one is not run", () => {
  const verdicts = (rs: Results) => redEvidence("r", rs, "@pbi-482", ["A", "A"]).scenarios;
  assert.deepEqual(verdicts(results(r("A", "red"))), [{ name: "A", verdict: "red" }, { name: "A", verdict: "not run" }]);
  assert.deepEqual(verdicts(results(r("A", "green", ["@pbi-482", "@regression"]), r("A", "red"))), [{ name: "A", verdict: "green" }, { name: "A", verdict: "red" }]);
});

test("a Red pass is refused with no evidence, or with evidence of a scenario that didn't run or crashed", () => {
  const of = (...verdicts: ("red" | "green" | "crash" | "not run")[]) => ({ report: "r", scenarios: verdicts.map((verdict, i) => ({ name: `S${i}`, verdict })) });
  assert.match(redPassRefusal(undefined) ?? "", /no red evidence/);
  assert.match(redPassRefusal(of()) ?? "", /no red evidence/);
  assert.match(redPassRefusal(of("red", "not run")) ?? "", /"S1" as not run/);
  assert.match(redPassRefusal(of("red", "crash")) ?? "", /"S1" as crash/);
  assert.equal(redPassRefusal(of("red", "green")), null);
});

test("a scenario a cut-short run never finished is not run", () => {
  assert.equal(redEvidence("r", results(r("A", "crash")), "@pbi-482", ["A"], []).scenarios[0]!.verdict, "not run");
  assert.equal(redEvidence("r", results(r("A", "red")), "@pbi-482", ["A"], ["p0"]).scenarios[0]!.verdict, "red");
});
