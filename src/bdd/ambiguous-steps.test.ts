import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ambiguousReport, ambiguousSteps, scenarioOf, undefinedSteps, type StepEnvelope } from "./ambiguous-steps.ts";

const def = (id: string, source: string, uri: string, line = 3): StepEnvelope => ({ stepDefinition: { id, pattern: { source }, sourceReference: { uri, location: { line } } } });
const pickle = (id: string, uri: string, steps: [string, string][]): StepEnvelope => ({ pickle: { id, uri, steps: steps.map(([sid, text]) => ({ id: sid, text })) } });
const testCase = (pickleId: string, steps: [string, string[]][]): StepEnvelope => ({ testCase: { pickleId, testSteps: steps.map(([pickleStepId, stepDefinitionIds]) => ({ pickleStepId, stepDefinitionIds })) } });

describe("ambiguousSteps (#1073)", () => {
  test("a step two definitions match is named with both files, once however many scenarios use it", () => {
    const steps = ambiguousSteps([
      def("d1", "the owner reads the Backlog watcher row", "features/steps/pbi-578.steps.ts"),
      def("d2", "the owner reads the Backlog watcher row", "features/steps/pbi-579.steps.ts", 7),
      def("d3", "the poller runs once", "features/steps/pbi-12.steps.ts"),
      pickle("p1", "features/a.feature", [["s1", "the owner reads the Backlog watcher row"], ["s2", "the poller runs once"]]),
      pickle("p2", "features/b.feature", [["s3", "the owner reads the Backlog watcher row"]]),
      testCase("p1", [["s1", ["d1", "d2"]], ["s2", ["d3"]]]),
      testCase("p2", [["s3", ["d1", "d2"]]]),
    ]);
    assert.deepEqual(steps, [{
      text: "the owner reads the Backlog watcher row",
      usedIn: ["features/a.feature", "features/b.feature"],
      definitions: [
        { pattern: "the owner reads the Backlog watcher row", at: "features/steps/pbi-578.steps.ts:3" },
        { pattern: "the owner reads the Backlog watcher row", at: "features/steps/pbi-579.steps.ts:7" },
      ],
    }]);
  });

  test("steps with one definition each, or none, are not ambiguous", () => {
    assert.deepEqual(ambiguousSteps([
      def("d1", "x", "features/steps/x.steps.ts"),
      pickle("p1", "features/a.feature", [["s1", "x"], ["s2", "y"]]),
      testCase("p1", [["s1", ["d1"]], ["s2", []]]),
    ]), []);
  });
});

describe("undefinedSteps (#1073)", () => {
  test("a step no definition matches is named once with each feature file that uses it, and a hook's step isn't", () => {
    const envelopes: StepEnvelope[] = [
      def("d1", "the poller runs once", "features/steps/pbi-12.steps.ts"),
      pickle("p1", "features/a.feature", [["s1", "the poller runs twice"], ["s2", "the poller runs once"]]),
      pickle("p2", "features/b.feature", [["s3", "the poller runs twice"]]),
      testCase("p1", [["s1", []], ["s2", ["d1"]]]),
      testCase("p2", [["s3", []]]),
      { testCase: { pickleId: "p2", testSteps: [{ stepDefinitionIds: [] }] } },
    ];
    assert.deepEqual(undefinedSteps(envelopes), [{ text: "the poller runs twice", usedIn: ["features/a.feature", "features/b.feature"] }]);
    assert.deepEqual(ambiguousSteps(envelopes), []);
  });

  test("asked for scenarios, it names each scenario that uses the step, two in one feature file included (#1078)", () => {
    const named = (id: string, name: string, stepId: string): StepEnvelope => ({ pickle: { id, name, uri: "features/a.feature", steps: [{ id: stepId, text: "the plant is watered" }] } });
    const envelopes: StepEnvelope[] = [named("p1", "The week", "s1"), named("p2", "The month", "s2"), testCase("p1", [["s1", []]]), testCase("p2", [["s2", []]])];
    assert.deepEqual(undefinedSteps(envelopes, scenarioOf), [{
      text: "the plant is watered",
      usedIn: ['the scenario "The week" (features/a.feature)', 'the scenario "The month" (features/a.feature)'],
    }]);
  });

  test("steps with one definition or more are not undefined", () => {
    assert.deepEqual(undefinedSteps([
      def("d1", "x", "features/steps/1.ts"),
      def("d2", "x", "features/steps/2.ts"),
      def("d3", "y", "features/steps/3.ts"),
      pickle("p1", "features/a.feature", [["s1", "x"], ["s2", "y"]]),
      testCase("p1", [["s1", ["d1", "d2"]], ["s2", ["d3"]]]),
    ]), []);
  });
});

describe("ambiguousReport (#1073)", () => {
  test("an undefined step is named with the feature files that use it, and not as ambiguous", () => {
    const out = ambiguousReport([], [{ text: "the poller runs twice", usedIn: ["features/a.feature"] }]);
    assert.match(out, /Undefined step "the poller runs twice", used in features\/a\.feature/);
    assert.doesNotMatch(out, /ambiguous/i);
    assert.doesNotMatch(out, /every step/);
  });

  test("each ambiguous step gets one paragraph that names it and its files", () => {
    const out = ambiguousReport([
      { text: "a", usedIn: ["features/a.feature"], definitions: [{ pattern: "a", at: "features/steps/1.ts:1" }, { pattern: "a", at: "features/steps/2.ts:1" }] },
      { text: "b", usedIn: ["features/b.feature"], definitions: [{ pattern: "b", at: "features/steps/3.ts:1" }, { pattern: "b", at: "features/steps/4.ts:1" }] },
    ]);
    const paragraphs = out.split(/\n\s*\n/).filter((p) => /ambiguous step "/i.test(p));
    assert.equal(paragraphs.length, 2);
    assert.ok(paragraphs[0].includes('"a"') && paragraphs[0].includes("features/steps/1.ts") && paragraphs[0].includes("features/steps/2.ts"));
    assert.ok(paragraphs[1].includes('"b"') && paragraphs[1].includes("features/steps/3.ts") && paragraphs[1].includes("features/steps/4.ts"));
  });

  test("it opens with the name of the check that asks for it (#1078)", () => {
    const out = ambiguousReport([], [{ text: "a", usedIn: ["features/a.feature"] }], "@local steps");
    assert.match(out, /^@local steps: 1 undefined step\./);
    assert.doesNotMatch(out, /merge-check/);
  });

  test("with none, it says every step has one definition and names no step ambiguous", () => {
    assert.doesNotMatch(ambiguousReport([]), /ambiguous/i);
  });
});
