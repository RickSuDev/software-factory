// Step definitions for features/pbi-1012-live-evidence-skips-trailer-and-prose-code.feature.
//
// "A merged PR whose body is" holds the doc string as the PR body. "The factory reads its live evidence" is
// src/scheduler/live-evidence.ts's parseLiveEvidence on that body, the reading the factory makes when CI passes on main.
// "It finds no live evidence" is parseLiveEvidence answering null. "The log line it waits for" is the line of the log
// evidence it answers, and "the route and what it holds" the route evidence's route and holds.
//
// "Item 482 is Accepted and its merged PR's body is" sets up PBI 960's running factory harness, with the doc string as
// PR 57's body. Every other step those scenarios use, the running factory, the worker's output, CI on main, the check,
// the item's state, its issue's comments and Floor, is PBI 960's, read against that harness.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { type LiveEvidence, parseLiveEvidence } from "../../src/scheduler/live-evidence.ts";
import { long } from "./pbi-8.steps.ts";
import { acceptedItem, setUpRunningFactory } from "./pbi-960.steps.ts";

type Ctx = { body?: string; read?: { evidence: LiveEvidence | null } };
type World = { pbi1012?: Ctx };

function mine(world: object): Ctx {
  const w = world as World;
  return (w.pbi1012 ??= {});
}

function read(world: object): LiveEvidence | null {
  const r = mine(world).read;
  assert.ok(r, "the factory hasn't read the PR's live evidence");
  return r.evidence;
}

Given("a merged PR whose body is:", function (body: string) {
  assert.ok(body.includes("## "), "the PR body has no section heading");
  mine(this).body = body;
});

When("the factory reads its live evidence", function () {
  const m = mine(this);
  assert.ok(m.body !== undefined, "no PR body is in place");
  m.read = { evidence: parseLiveEvidence(m.body) };
});

Then("it finds no live evidence", function () {
  const e = read(this);
  assert.equal(e, null, `the factory reads live evidence from the PR body: ${JSON.stringify(e)}`);
});

Then("the log line it waits for is {string}", function (line: string) {
  const e = read(this);
  assert.deepEqual(e, { kind: "log", line }, `the factory reads ${JSON.stringify(e)}, not the log line "${line}"`);
});

Then("it reads the route {string} and that its answer holds {string}", function (route: string, holds: string) {
  const e = read(this);
  assert.deepEqual(e, { kind: "route", route, holds }, `the factory reads ${JSON.stringify(e)}, not the route "${route}" holding "${holds}"`);
});

// PBI 1034's scenarios use this step too, on the harness its Before hook already set up.
Given("item {int} is Accepted and its merged PR's body is:", long, async function (n: number, body: string) {
  if (!(this as { pbi960?: unknown }).pbi960) await setUpRunningFactory(this);
  await acceptedItem(this, n, body);
});
