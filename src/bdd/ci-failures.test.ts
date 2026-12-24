import assert from "node:assert/strict";
import { test } from "node:test";
import { failingTests } from "../core/failing-tests.ts";
import { failureSummary } from "./ci-failures.ts";

const scenarios = (...names: string[]) => ["Failed scenarios:", ...names.map((n, i) => `  ${i + 1}) ${n} # features/x.feature:${i + 3}`), `9 scenarios (${names.length} failed)`].join("\n");

test("the summary names every failed machine's tests once, unit tests included, as the factory's reader reads them", () => {
  const unit = "✖ failing tests:\n\ntest at src/a.test.ts:1:1\n✖ adds two numbers (1.2ms)\n  AssertionError\n";
  const summary = failureSummary([`${unit}${scenarios("refunds (partial)")}`, scenarios("signs in # twice", "refunds (partial)")]);
  assert.deepEqual(failingTests(summary), ["adds two numbers", "refunds (partial)", "signs in # twice"]);
});

test("logs that name no test give nothing, so the check names none", () => {
  assert.equal(failureSummary(["src/a.ts(1,1): error TS2322", ""]), "");
});
