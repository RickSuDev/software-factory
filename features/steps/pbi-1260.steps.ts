// Step definitions for features/pbi-1260-main-green-after-49e3976.feature.
//
// The practice scenario and the nested run are #1248's (features/steps/pbi-1248.steps.ts): the practice scenario is
// written into a scratch copy of the repo, and one cucumber-js worker runs it and then #1207's locked-row scenario, on
// the one test database that worker starts. #1248's steps also say that the practice scenario passed and that the
// nested run exits 0. The scenario is a regression scenario: what it checks already holds, so nothing here is a stub.
import { Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { ctx as pbi1248, NAMES, order, passed, run, runNested } from "./pbi-1248.steps.ts";

const LOCKED_ROW = {
  name: "The item's row is locked during the first tick and then let go, and the item still gets its pull request",
  feature: "features/pbi-1207-walking-skeleton-waits-for-claim.feature",
};
/** Sorts before #1207's feature, so the practice scenario runs first however cucumber-js orders the paths. */
const PRACTICE_FEATURE = "features/pbi-12069-practice.feature";

/** As #1248's nested runs: a run's own time limit, and five minutes more. */
const nested = { timeout: 25 * 60_000 };

When("a nested run with one worker runs the practice scenario and then #1207's locked-row scenario, on one test database", nested, async function () {
  const { practices } = pbi1248(this);
  assert.equal(practices.length, 1, "one practice scenario was written");
  assert.ok(PRACTICE_FEATURE < LOCKED_ROW.feature, "the practice feature doesn't sort before #1207's");
  practices[0]!.feature = PRACTICE_FEATURE;
  await runNested(this, LOCKED_ROW);
});

Then("the nested run ran the practice scenario before the locked-row scenario", function () {
  assert.deepEqual(order(run(this).report), [NAMES["no free slot"], LOCKED_ROW.name], "the scenarios the nested run ran, in order");
});

Then("the locked-row scenario passed", function () {
  passed(this, LOCKED_ROW.name);
});
