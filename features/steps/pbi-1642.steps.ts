// Step definitions for features/pbi-1642-hold-set-on-failed-item-while-tick-runs.feature.
//
// Every scenario runs on #1548's set-up, and #1562's After hook lets a stopped tick end; both files' hooks run for these
// scenarios too. #1562's "a scheduler tick has read the holds and releases and not yet applied them" stops the real tick.
// PBI 105's `item "A" is Failed`, PBI 265's controls, #1548's holds, PBI 17's states and PBI 89's "the scheduler ticks
// once" are reused.
//
// The contract these steps set up, which the code reads:
// - The tick that stopped has read the overrides before the operator's hold is in the table, and ends finished items'
//   overrides only after it goes on. So an override it hasn't read must still be active once it has ended.
import { Then } from "@cucumber/cucumber";
import "./pbi-1548.steps.ts";
import "./pbi-1562.steps.ts";
import { assertNoneActive } from "./pbi-1602.steps.ts";
import { long } from "./pbi-8.steps.ts";

Then(/^no override of item "([^"]+)" is still active$/, long, async function (name: string) {
  await assertNoneActive(this, name);
});
