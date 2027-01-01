// Step definitions for features/pbi-1581-policy-file-named-without-its-folder.feature.
//
// The feature runs on PBI 395's, PBI 414's and #857's steps and contract (features/steps/pbi-395.steps.ts,
// pbi-414.steps.ts and pbi-857.steps.ts): their item, their repo with a dor.md, their rules on main, their fake judge
// whose last line names the rules it finds, their readiness check and their reading of what the check recorded. This
// file adds the wordings where the judge names only files, each just as the scenario gives it, such as "pr-review.md".
import { After, Before, Given } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { ctx as ruleCtx, judge } from "./pbi-395.steps.ts";
import { long, testDb } from "./pbi-8.steps.ts";

Before({ tags: "@pbi-1581", ...long }, async function () {
  const d = await testDb();
  assert.ok(d, "the shared test database didn't start");
  await d.pool.query('truncate item, event, backlog_source, repo, "user", override cascade');
});

After({ tags: "@pbi-1581", ...long }, async function () {
  await ruleCtx(this).api?.close();
});

Given("the readiness judge passes every line and finds the item changes {string} and {string}", function (a: string, b: string) {
  judge(this, [a, b]);
});

Given("the readiness judge passes line {int}, fails line {int} because {string} and finds the item changes {string}",
  function (n: number, m: number, reason: string, file: string) {
    assert.equal(n, 1, "the first line is the criteria line");
    assert.equal(m, 2, "the rules line is line 2");
    judge(this, [file], [{ index: m, reason }]);
  });
