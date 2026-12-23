// Step definitions for features/pbi-1034-live-evidence-read-with-current-parser.feature.
//
// The scenarios run on PBI 960's running factory harness (features/steps/pbi-960.steps.ts), whose Before hook sets it
// up for @pbi-1034 too: the fake board, the fake repo host with main's commits "0ld0001", "m3rge01" and "n3wer01", the
// fake running factory, and the fake clock. Its steps for the running factory, the worker's output, the API's answers,
// the check, the issue's comments and Floor serve these scenarios as they are.
//
// "Item <n> is Accepted and its merged PR's body is:" puts item <n> in place as PBI 960's items are, Accepted with its
// open run recording PR 57 merged into main as "m3rge01", the PR's body being the doc string.
// "The factory kept <evidence> as item <n>'s live evidence when CI passed on main" is what the factory read from the PR
// body when CI passed on main, as an older parser read it: CI's checks on "m3rge01" pass, and the open run records
// that evidence as the live evidence pollMergedCi keeps. The kept evidence is written straight to the run, since the
// current parser, which pollMergedCi uses, may read the body otherwise.
// An item whose evidence is found leaves Waiting on you by moving to Done, so "Floor doesn't list item <n> under Waiting
// on you" here needn't find it still Accepted: the scenarios check it's Done first.
import { Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { LiveEvidence } from "../../src/scheduler/live-evidence.ts";
import { long, need } from "./pbi-8.steps.ts";
import { acceptedItem, ciPassed, entry, MERGE, mine } from "./pbi-960.steps.ts";

Given("item {int} is Accepted and its merged PR's body is:", long, async function (n: number, body: string) {
  await acceptedItem(this, n, body);
  mine(this).doneLeavesWaiting = true;
});

async function kept(world: object, n: number, evidence: LiveEvidence): Promise<void> {
  const m = mine(world);
  assert.equal(n, m.n, `the scenario's item is ${m.n}, not ${n}`);
  assert.ok(m.itemId, `item ${n} isn't in place`);
  ciPassed(m, MERGE);
  const r = await need().pool.query(
    "update run set live_evidence = $2 where item_id = $1 and ended_at is null",
    [m.itemId, JSON.stringify(evidence)],
  );
  assert.equal(r.rowCount, 1, `item ${n} has no open run to keep its live evidence on`);
}

Given("the factory kept the worker log line {string} as item {int}'s live evidence when CI passed on main", long, async function (line: string, n: number) {
  await kept(this, n, { kind: "log", line });
});

Given("the factory kept the route {string}, holding {string}, as item {int}'s live evidence when CI passed on main", long, async function (route: string, holds: string, n: number) {
  await kept(this, n, { kind: "route", route, holds });
});

Then("Floor's Waiting on you entry for item {int} doesn't name {string}", long, async function (_n: number, text: string) {
  const t = await entry(this);
  assert.ok(!t.includes(text), `the entry names "${text}":\n${t}`);
});
