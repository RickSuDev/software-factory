// The one definition of `the step passes`, which two items' locked features use: #1155's, for a page step it ran
// itself, and #1190's, for a stand-in step of its separate run. Cucumber fails a step that two definitions match, so
// each item registers a check here instead of a definition of its own. A check returns false when the scenario isn't
// one of its item's, and asserts that the step passed otherwise.
import { Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";

type Check = (world: object) => boolean;

const checks: Check[] = [];

/** Adds `check` to the ones `the step passes` asks, in turn, until one says the scenario is its item's. */
export function onTheStepPasses(check: Check): void {
  checks.push(check);
}

Then("the step passes", function () {
  for (const check of checks) if (check(this)) return;
  assert.fail("no item's scenario ran a step for `the step passes` to read");
});
