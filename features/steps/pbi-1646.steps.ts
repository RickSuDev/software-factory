// Step definitions for features/pbi-1646-rule-in-words-beside-policy-path-needs-cover.feature.
//
// The feature runs on PBI 395's and PBI 414's steps (features/steps/pbi-395.steps.ts and pbi-414.steps.ts): their item,
// their repo with a dor.md, their rules on main, their readiness check and reading of what the check recorded. This
// file adds what #1646 needs:
// - "Its one rules entry is ..." is PBI 395's fake judge, whose `rules` list holds that text as one entry, unsplit.
// - "That finding names the rule ..." reads the dor.md result the last "failed item ... on line N" step found.
import { Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { ctx as ruleCtx, judge } from "./pbi-395.steps.ts";

Given("the readiness judge passes every line and its one rules entry is {string}", function (entry: string) {
  judge(this, [entry]);
});

Then("that finding names the rule {string}", function (rule: string) {
  const f = ruleCtx(this).finding;
  assert.ok(f, "no finding was read");
  assert.ok((f.reason ?? "").includes(rule), `the finding "${f.reason ?? ""}" doesn't name ${rule}`);
});
