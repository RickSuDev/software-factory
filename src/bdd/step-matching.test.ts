import { ExpressionFactory, ParameterTypeRegistry } from "@cucumber/cucumber-expressions";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fasterMatching, literalStart, useFasterMatching } from "./step-matching.ts";

const factory = new ExpressionFactory(new ParameterTypeRegistry());
const define = (...patterns: (string | RegExp)[]) => patterns.map((p) => ({ pattern: p, expression: factory.createExpression(p) }));

test("literalStart gives the text every match starts with, and none when a match may start otherwise", () => {
  const cases: [RegExp, string][] = [
    [/^the clerk stamps (\d+) letters$/, "the clerk stamps "],
    [/^a\/b \$5\. (.+)$/, "a/b $5. "],
    [/^letters? here$/, "letter"],
    [/^lett(?:er)? here$/, "lett"],
    [/^ab* c$/, "a"],
    [/^ab{2}c$/, "a"],
    [/^ab+c$/, "a"],
    [/^tab\there$/, "tab"],
    [/^a\d$/, "a"],
    [/^the desk|the door$/, ""],
    [/^the (?:desk|door)$/, "the "],
    [/^the [|] (a\|b)$/, "the "],
    [/^the [\]|] door$/, "the "],
    [/closes the desk/, ""],
    [/^The desk$/i, ""],
    [/^the desk$/m, ""],
    [/^the desk$/g, ""],
    [/^$/, ""],
  ];
  for (const [re, want] of cases) assert.equal(literalStart(re), want, String(re));
});

test("fasterMatching finds none, one or several definitions, in their own order, with match's arguments", () => {
  const defs = define("{word} closes the desk", "the clerk stamps {int} letter(s)", "the clerk stamps {word} letters", /closes the (desk|door)/, /^The clerk/i);
  const find = fasterMatching(defs);
  const found = (text: string) => find(text).map((m) => [m.definition.pattern, m.args.map((a) => a.getValue({}))]);
  assert.deepEqual(found("nobody is here"), []);
  assert.deepEqual(found("Ada closes the desk"), [["{word} closes the desk", ["Ada"]], [/closes the (desk|door)/, ["desk"]]]);
  assert.deepEqual(found("the clerk stamps 12 letters"), [["the clerk stamps {int} letter(s)", [12]], ["the clerk stamps {word} letters", ["12"]], [/^The clerk/i, []]]);
});

test("an expression of a kind it doesn't know is asked itself", () => {
  const expression = { source: "odd", match: (t: string) => (t === "odd" ? [] : null) };
  assert.equal(fasterMatching([{ expression }])("odd").length, 1);
  assert.equal(fasterMatching([{ expression }])("even").length, 0);
});

test("a pattern with the flag g is found as often as its own match finds it", () => {
  const text = "a desk by a desk";
  const [own, faster] = [define(/desk/g), define(/desk/g)];
  const find = fasterMatching(faster);
  for (let i = 0; i < 4; i++) assert.equal(find(text).length, own[0]!.expression.match(text) ? 1 : 0);
});

test("useFasterMatching makes a class's matchesStepName answer as fasterMatching does, for each definition", () => {
  class Definition {
    expression;
    constructor(expression: ReturnType<typeof factory.createExpression>) {
      this.expression = expression;
    }
    matchesStepName(_text: string): boolean {
      throw new Error("cucumber-js's own was asked");
    }
  }
  useFasterMatching(Definition);
  const [a, b] = define("the desk opens", "the door opens").map((d) => new Definition(d.expression));
  for (let i = 0; i < 2; i++) {
    assert.equal(a!.matchesStepName("the desk opens"), true);
    assert.equal(b!.matchesStepName("the desk opens"), false);
    assert.equal(b!.matchesStepName("the door opens"), true);
  }
});

test("features/support/step-matching.ts puts the faster matching in cucumber-js's own StepDefinition", async () => {
  const { default: StepDefinition } = createRequire(import.meta.url)("@cucumber/cucumber/lib/models/step_definition") as { default: { prototype: { matchesStepName: unknown } } };
  const own = StepDefinition.prototype.matchesStepName;
  await import("../../features/support/step-matching.ts");
  assert.equal(typeof own, "function");
  assert.notEqual(StepDefinition.prototype.matchesStepName, own);
});
