import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { FactoryItem } from "../adapters/types.ts";
import { parseCriteria, type Policy, type Verdict } from "../policy/policy.ts";
import { NO_DOUBTS_ANSWER, NO_REASON, NOT_JUDGED, readinessRecord, UNREADABLE } from "./record.ts";

const at = new Date("2026-12-20T09:00:00Z");
const text = "- [ ] Has a title\n- [ ] Fits one Sprint\n";
const dor: Policy = { name: "dor", source: "repo", sha: "s", text, criteria: parseCriteria(text) };
const item = { acceptanceCriteria: ["A search lists matches", "No match says so"] } as FactoryItem;
const line = (index: number, status: Verdict["status"], reason: string): Verdict => ({ index, criterion: dor.criteria[index - 1].text, status, reason });
const passed = [line(1, "passed", "It has one."), line(2, "passed", " ")];
const reply = (...lines: object[]) => lines.map((l) => JSON.stringify(l)).join("\n");

describe("readinessRecord (#528)", () => {
  test("holds each line, each acceptance criterion and each doubt once, and a missing reason says so", () => {
    const r = readinessRecord(item, dor, passed, {
      readable: true,
      reply: reply({ criterion: 1, scenario: true, reason: "A test can read it." }, { flags: [], doubts: ["How many?", "How many?", "", null] }),
    }, at);
    assert.deepEqual(r, {
      checkedAt: at, verdict: "passed",
      criteria: [{ line: "Has a title", result: "passed", reason: "It has one." }, { line: "Fits one Sprint", result: "passed", reason: NO_REASON }],
      acceptanceCriteria: [
        { text: "A search lists matches", canBeScenario: true, reason: "A test can read it." },
        { text: "No match says so", canBeScenario: false, reason: NOT_JUDGED },
      ],
      openQuestions: ["How many?"],
    });
  });

  test("a no wins over a yes for the same acceptance criterion, and an answer that is neither doesn't count", () => {
    const r = readinessRecord(item, dor, passed, {
      readable: true,
      reply: reply({ criterion: 1, scenario: true, reason: "yes" }, { criterion: 1, scenario: false, reason: "vague" }, { criterion: 2, scenario: "true", reason: "x" }, { flags: [] }),
    }, at);
    assert.deepEqual(r.acceptanceCriteria.map((a) => [a.canBeScenario, a.reason]), [[false, "vague"], [false, NOT_JUDGED]]);
  });

  test("an acceptance criterion numbered with index keeps the judge's answer, and criterion wins when both are given (#1817)", () => {
    const of = (...lines: object[]) => readinessRecord(item, dor, passed, { readable: true, reply: reply(...lines, { flags: [] }) }, at)
      .acceptanceCriteria.map((a) => [a.canBeScenario, a.reason]);
    const want = [[true, "listed"], [false, "vague"]];
    assert.deepEqual(of({ index: 1, scenario: true, reason: "listed" }, { index: 2, scenario: false, reason: "vague" }), want);
    assert.deepEqual(of({ criterion: 1, index: 2, scenario: true, reason: "listed" }, { criterion: 2, index: 1, scenario: false, reason: "vague" }), want);
    assert.deepEqual(of({ index: 1, status: "passed", reason: "a dor.md line" }), [[false, NOT_JUDGED], [false, NOT_JUDGED]]);
  });

  test("an unreadable reply gives every entry that reason, and its open questions say so too", () => {
    const r = readinessRecord(item, dor, [line(1, "failed", "x"), line(2, "failed", "x")], { readable: false, reply: "I refuse" }, at);
    assert.deepEqual([...r.criteria, ...r.acceptanceCriteria].map((e) => e.reason), Array(4).fill(UNREADABLE));
    assert.deepEqual([r.verdict, r.openQuestions], ["failed", [UNREADABLE]]);
  });

  const questions = (readable: boolean, ...lines: object[]) => readinessRecord(item, dor, passed, { readable, reply: reply(...lines) }, at).openQuestions;
  const last = { flags: [], oversized: false };

  test("a doubt is kept whichever line of the reply it's on, and whatever its shape", () => {
    assert.deepEqual(questions(true, last, { doubts: ["Which page?"] }), ["Which page?"]);
    assert.deepEqual(questions(true, { doubts: ["Which page?"] }, { ...last, doubts: [] }), ["Which page?"]);
    assert.deepEqual(questions(true, { criterion: 1, scenario: true, reason: "x", doubts: ["Which page?"] }, { ...last, doubts: ["How many?"] }), ["Which page?", "How many?"]);
    assert.deepEqual(questions(true, { ...last, doubts: "Which page?" }), ["Which page?"]);
    assert.deepEqual(questions(true, { ...last, doubts: [{ question: "Which page?" }] }), ['{"question":"Which page?"}']);
    assert.deepEqual(questions(false, { doubts: ["Which page?"] }), ["Which page?"]);
  });

  test("only a list the judge gave is an explicit empty one: a reply that gives none says the judge didn't answer", () => {
    assert.deepEqual(questions(true, { ...last, doubts: [] }), []);
    assert.deepEqual(questions(true, last, { doubts: [] }), []);
    assert.deepEqual(questions(true, last), [NO_DOUBTS_ANSWER]);
    for (const doubts of [null, false, 0]) assert.deepEqual(questions(true, { ...last, doubts }), [NO_DOUBTS_ANSWER]);
  });

  test("an engine rule that failed before the judge was asked is the reason of every entry, and stands on its own too", () => {
    const why = "No .factory/dod.md in this repo";
    const r = readinessRecord(item, dor, [{ index: 0, criterion: "engine rule", status: "failed", reason: why }], null, at);
    assert.equal(r.verdict, "failed");
    assert.deepEqual(r.otherFailures, [why]);
    assert.equal(r.criteria.length, 2);
    for (const e of [...r.criteria, ...r.acceptanceCriteria]) assert.equal(e.reason, `It wasn't judged: ${why}`);
  });

  test("a flag fails a record whose lines all passed, and the record says which flag", () => {
    const flag: Verdict = { index: 0, criterion: "readiness flag", status: "failed", reason: "The item text asks for credentials" };
    const r = readinessRecord(item, dor, [...passed, flag], { readable: true, reply: reply({ flags: ["asks for credentials"] }) }, at);
    assert.deepEqual([r.verdict, r.otherFailures], ["failed", [flag.reason]]);
  });
});
