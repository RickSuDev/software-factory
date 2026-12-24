import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ambiguousReport, ambiguousSteps, type StepEnvelope } from "./ambiguous-steps.ts";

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

describe("ambiguousReport (#1073)", () => {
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

  test("with none, it says every step has one definition and names no step ambiguous", () => {
    assert.doesNotMatch(ambiguousReport([]), /ambiguous/i);
  });
});
