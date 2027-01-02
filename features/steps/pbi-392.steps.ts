// Step definitions for features/pbi-392-takeover-race-comes-back.feature.
//
// Each scenario runs the real `npm run bdd:repeat` on #157's takeover scenario through #376's steps, under #376's
// PBI376_FAULT set to "first-notices-late". Each runs the script itself: the Given gives #376's context an environment
// of its own, so #376 never starts the runs of its other faults ahead for it.
//
// What the Givens hand the inner runs through the environment, which #376's hooks and `rehome` act on:
// - PBI376_FAULT=first-notices-late: the first worker hears of its lost lock only once its board poll has taken in a
//   copy of item "H". An order of events, with no number of seconds in it.
// - PBI392_NO_HOLD=1: `rehome` (features/steps/pbi-156.steps.ts) sets the copy aside without putting it on hold. With
//   PBI392_NO_HOLD_RUN=<i> too, only run i does, and the runs count themselves in the file PBI392_RUN_COUNT names, one
//   line per run, since each run is a process of its own.
//
// Each run's report (#571) holds a note from #376's hooks, in these words, once the order of events above has happened:
// `the first worker took in a copy of item "H" before it heard of its lost lock`.
import { After, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ctx as p376, failedRuns, launchedNoCell } from "./pbi-376.steps.ts";
import { each, report } from "./pbi-571.steps.ts";

/** The directory of each scenario's run count, when it has one. */
const counters = new WeakMap<object, string>();

After({ tags: "@pbi-392" }, function () {
  const dir = counters.get(this);
  if (dir) rmSync(dir, { recursive: true, force: true });
});

// ---- Given ----

Given("the `first-notices-late` fault is set for every run", function () {
  const c = p376(this);
  c.fault = "first-notices-late";
  c.env ??= {};
});

Given("the hold on the copy is taken out for every run", function () {
  const c = p376(this);
  c.env = { ...c.env, PBI392_NO_HOLD: "1" };
});

Given("the hold on the copy is taken out for run {int} only", function (run: number) {
  const dir = mkdtempSync(join(tmpdir(), "pbi392-runs-"));
  counters.set(this, dir);
  const c = p376(this);
  c.env = { ...c.env, PBI392_NO_HOLD: "1", PBI392_NO_HOLD_RUN: String(run), PBI392_RUN_COUNT: join(dir, "runs") };
});

// ---- Then ----

// The seconds are the second worker's own, on its fake clock (#396), which a step may say or leave out.

Then("the report of each run says the first worker took in a copy of item {string} before it heard of its lost lock", function (name: string) {
  const says = `the first worker took in a copy of item "${name}" before it heard of its lost lock`;
  for (const i of each(this)) {
    const r = report(this, i);
    assert.ok(r.includes(says), `the report of run ${i} doesn't say ${says}:\n${r}`);
  }
});

Then("run {int} failed because the second worker launched no cell for item {string} within {int} seconds( on its clock)", function (run: number, name: string, s: number) {
  const r = report(this, run);
  assert.deepEqual(failedRuns(r), [run], `the script doesn't report run ${run} as failed:\n${r}`);
  launchedNoCell(r, 1, name, s);
});
