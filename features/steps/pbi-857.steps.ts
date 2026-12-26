// Step definitions for features/pbi-857-rules-section-held-only-to-rule-places.feature.
//
// The feature runs on PBI 395's and PBI 414's steps and contract (features/steps/pbi-395.steps.ts and pbi-414.steps.ts):
// their item, their repo with a dor.md, their rules on main, their fake judge whose last line names the rules it finds,
// their readiness check, item page approval and reading of what the check recorded. This file adds what #857 needs:
// - "A readiness judge reply whose rules name ..." is a judge reply whose last flags line, {"flags":[],...}, carries
//   those names, in that order, as its `rules`.
// - "The readiness gate reads that reply" picks the reply's last flags line out of its JSON lines, as the gate does,
//   and reads its `rules` with judgedRules (src/gate/rule-changes.ts), which gives the rules the gate holds the
//   item's "Changes the factory's rules" section to.
// - "The rules ... are X alone" and "are X and Y" hold that list to exactly those keys, in any order. "No rule" is an
//   empty list.
// - "The readiness judge passes every line and finds the item changes "<path>" and spec section ..." is PBI 395's fake
//   judge naming each of those places, the path first, as the judge names them.
// - "The readiness check's only failed finding ... is the wait for the owner's approval" reads every result of the
//   item's last readiness check that didn't pass: there is exactly one, an engine result about the owner's approval.
// - "That finding" is the dor.md result the last "failed item ... on line N" step found.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { judgedRules } from "../../src/gate/rule-changes.ts";
import { jsonLines } from "../../src/policy/policy.ts";
import { ctx as pollCtx, polled } from "./pbi-12.steps.ts";
import { ctx as ruleCtx, judge, lastResults, showResults } from "./pbi-395.steps.ts";
import { long } from "./pbi-8.steps.ts";

type Ctx = { reply?: string; held?: string[] };

function ctx(world: object): Ctx {
  const w = world as { pbi857?: Ctx };
  w.pbi857 ??= {};
  return w.pbi857;
}

// ---- the judge's reply, read by the gate ----

function reply(world: object, rules: string[]): void {
  ctx(world).reply = [
    "Line 1 passes, and so does line 2.",
    JSON.stringify({ index: 1, status: "passed", reason: "passed" }),
    JSON.stringify({ flags: [], oversized: false, rules }),
  ].join("\n");
}

Given("a readiness judge reply whose rules name {string} and {string}", function (a: string, b: string) {
  reply(this, [a, b]);
});

Given("a readiness judge reply whose rules name {string}", function (a: string) {
  reply(this, [a]);
});

When("the readiness gate reads that reply", function () {
  const r = ctx(this).reply;
  assert.ok(r !== undefined, "no judge reply was given");
  const flagLines = jsonLines(r).filter((o) => Array.isArray(o.flags));
  assert.ok(flagLines.length > 0, `the reply has no flags line:\n${r}`);
  ctx(this).held = judgedRules(flagLines.at(-1)!.rules);
});

function held(world: object): string[] {
  const h = ctx(world).held;
  assert.ok(h, "the gate read no reply");
  return h;
}

const sorted = (xs: string[]) => [...xs].sort();

Then("the rules the gate holds the section to are {string} alone", function (a: string) {
  const h = held(this);
  assert.deepEqual(h, [a], `the gate holds the section to ${JSON.stringify(h)}, not ${a} alone`);
});

Then("the rules the gate holds the section to are {string} and {string}", function (a: string, b: string) {
  const h = held(this);
  assert.deepEqual(sorted(h), sorted([a, b]), `the gate holds the section to ${JSON.stringify(h)}, not ${a} and ${b}`);
});

Then("the gate holds the section to no rule", function () {
  const h = held(this);
  assert.deepEqual(h, [], `the gate holds the section to ${JSON.stringify(h)}`);
});

// ---- the fake judge of the readiness check ----

Given("the readiness judge passes every line and finds the item changes {string} and spec section {string}", function (path: string, section: string) {
  judge(this, [path, section]);
});

Given("the readiness judge passes every line and finds the item changes {string} and spec sections {string} and {string}", function (path: string, a: string, b: string) {
  judge(this, [path, a, b]);
});

Given("the readiness judge passes line {int}, fails line {int} because {string} and finds the item changes {string} and spec section {string}",
  function (n: number, m: number, reason: string, path: string, section: string) {
    assert.equal(n, 1, "the first line is the criteria line");
    assert.equal(m, 2, "the rules line is line 2");
    judge(this, [path, section], [{ index: m, reason }]);
  });

// ---- what the readiness check recorded ----

Then("the readiness check's only failed finding for item {string} is the wait for the owner's approval", long, async function (ext: string) {
  polled(pollCtx(this));
  const rs = await lastResults(this, ext);
  const failed = rs.filter((r) => r.status !== "passed");
  assert.equal(failed.length, 1, `item ${ext}'s last readiness check has ${failed.length} failed findings:\n${showResults(rs)}`);
  const f = failed[0]!;
  assert.ok(f.criterion_index === 0 && /approv/i.test(`${f.criterion} ${f.reason ?? ""}`),
    `item ${ext}'s only failed finding isn't the wait for the owner's approval:\n${showResults(rs)}`);
});

function finding(world: object): string {
  const f = ruleCtx(world).finding;
  assert.ok(f, "no finding was read");
  return f.reason ?? "";
}

Then("that finding doesn't name {string}", function (said: string) {
  const f = finding(this);
  assert.ok(!f.includes(said), `the finding names ${said}: ${f}`);
});

Then("that finding names the policy file {string}", function (path: string) {
  const f = finding(this);
  assert.ok(f.includes(path), `the finding "${f}" doesn't name ${path}`);
});
