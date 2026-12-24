// Step definitions for features/pbi-1031-command-time-limit-90-minutes.feature.
//
// The scenarios run PBI 399's harness (pbi-399.steps.ts): PBI 18's cell engine against a fake control plane, agent and
// repo host, with each of the repo's commands a stand-in that runs on a fake clock for the minutes a step sets, and
// is stopped at the limit the engine gives it. The run is for item 482, whose scenarios were signed off.
//
// "The repo's .factory/config.yml is this repo's own" makes the config the cell runs with this repo's own
// .factory/config.yml, as it is in the checkout: its `command_timeout_minutes`, and its commands, each a stand-in.
// "This repo's bdd.run" is the bdd.run that file names. "The factory reads this repo's" is PBI 229's step, which reads
// the file through parseRepoConfig as PBI 399's does.
//
// A finding "says the cell stopped a command at its time limit" when it says the cell stopped something and names a
// limit, as PBI 399's findings about a stopped command do.
import { Before, Given, Then } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pbi399 } from "./pbi-399.steps.ts";

const CONFIG = ".factory/config.yml";

Before({ tags: "@pbi-1031" }, function () {
  pbi399.begin(this);
});

// ---- Given ----

Given(/^the repo's "\.factory\/config\.yml" is this repo's own$/, function () {
  pbi399.useOwnConfig(this, readFileSync(join(process.cwd(), CONFIG), "utf8"));
});

Given("this repo's bdd.run runs for {int} minutes and writes a whole report in which every scenario passed", function (minutes: number) {
  const rows = pbi399.scenarios(this).map((r) => ({ ...r, state: "passed" as const }));
  pbi399.plan(this, pbi399.bddRun(this), { minutes, exit: 0, report: pbi399.wholeReport(rows) });
});

Given("this repo's bdd.run runs for {int} minutes and writes a whole report in which these scenarios ended:", function (minutes: number, table: DataTable) {
  const rows = pbi399.rowsOf(table);
  pbi399.setScenarios(this, rows);
  pbi399.plan(this, pbi399.bddRun(this), { minutes, exit: rows.some((r) => r.state !== "passed") ? 1 : 0, report: pbi399.wholeReport(rows) });
});

Given("this repo's bdd.run runs for {int} minutes", function (minutes: number) {
  pbi399.plan(this, pbi399.bddRun(this), { minutes });
});

// ---- Then: the config ----

Then("its time limit for each command a cell runs is not {int} minutes", function (n: number) {
  const r = pbi399.read(this);
  assert.ok(r?.config, `the factory didn't read a valid config${r?.error ? `: ${r.error}` : ""}`);
  assert.notEqual(r.config.commandTimeoutMinutes, n, `the config's time limit is ${n} minutes`);
});

// ---- Then: the time limit ----

Then("the cell didn't stop this repo's bdd.run", function () {
  const cmd = pbi399.bddRun(this);
  const stopped = pbi399.runsOf(this, cmd).filter((e) => e.stopped);
  assert.deepEqual(stopped, [], `the cell stopped "${cmd}"`);
});

Then("the cell stopped this repo's bdd.run after {int} minutes", function (n: number) {
  const cmd = pbi399.bddRun(this);
  const r = pbi399.runsOf(this, cmd);
  assert.ok(r.some((e) => e.stopped && e.minutes === n), `the cell didn't stop "${cmd}" after ${n} minutes: its runs were ${JSON.stringify(r)}`);
});

Then("the attempt's finding says the cell stopped this repo's bdd.run at its time limit of {int} minutes", function (n: number) {
  pbi399.assertStopped(pbi399.findings(this), pbi399.bddRun(this), n, "the attempt's findings");
});

// ---- Then: the findings ----

Then("no finding of the attempt says the cell stopped a command at its time limit", function () {
  const bad = pbi399.findings(this).filter((f) => /\bstop(ped|s)?\b/i.test(f) && /\blimit\b/i.test(f));
  assert.deepEqual(bad, [], "a finding says the cell stopped a command at its time limit");
});

Then("no finding of the attempt says the BDD run didn't finish", function () {
  const bad = pbi399.findings(this).filter(pbi399.didntFinish);
  assert.deepEqual(bad, [], "a finding says the BDD run didn't finish");
});
