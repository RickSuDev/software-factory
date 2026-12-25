import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { lendsSlot, OPEN_PR_LENDING_LINE, shareSlots } from "./slots.ts";

// PBI 711: each item with an open factory PR keeps one slot until its PR closes, in claim order, and the open factory
// PRs at review_capacity leave no slot for any other item.
describe("shareSlots", () => {
  const pr = (id: string, keeps = true, ready = true) => ({ id, pr: true, keeps, ready, lending: false, waiting: false });
  const dependency = (id: string, keeps = true) => ({ id, pr: false, keeps, ready: true, lending: false, waiting: false });
  const onCi = (id: string) => ({ id, pr: true, keeps: true, ready: true, lending: true, waiting: true });

  test("below review capacity, a PR item keeps one slot and the rest take other work", () => {
    assert.deepEqual(shareSlots(2, [pr("P")], 2), { lent: [], kept: ["P"], others: 1 });
  });

  test("a running PR item already holds its slot, so it keeps none of the free ones", () => {
    assert.deepEqual(shareSlots(3, [pr("P", false)], 2), { lent: [], kept: [], others: 3 });
  });

  test("at review capacity, the PR items keep their slots and no other item gets one", () => {
    assert.deepEqual(shareSlots(4, [pr("P1"), pr("P2")], 2), { lent: [], kept: ["P1", "P2"], others: 0 });
  });

  test("at review capacity, a PR item that keeps no slot still counts", () => {
    assert.deepEqual(shareSlots(4, [pr("P1", false), pr("P2")], 2), { lent: [], kept: ["P2"], others: 0 });
  });

  test("with more PR items than free slots, the first in claim order keep them", () => {
    assert.deepEqual(shareSlots(2, ["P1", "P2", "P3", "P4"].map((x) => pr(x)), 2), { lent: [], kept: ["P1", "P2"], others: 0 });
  });

  test("an item a PR item depends on takes a slot in claim order, and doesn't count toward review capacity", () => {
    assert.deepEqual(shareSlots(2, [pr("A", false), dependency("D")], 2), { lent: [], kept: ["D"], others: 1 });
  });

  test("with no free slot, nothing is kept or shared", () => {
    assert.deepEqual(shareSlots(0, [pr("P")], 3), { lent: [], kept: [], others: 0 });
    assert.deepEqual(shareSlots(-1, [], 3), { lent: [], kept: [], others: 0 });
  });

  test("with no PR work, every free slot takes other work", () => {
    assert.deepEqual(shareSlots(3, [], 2), { lent: [], kept: [], others: 3 });
  });

  test("with more PR items than slots, the ready ones go first, and one waiting on a reviewer keeps none from them", () => {
    assert.deepEqual(shareSlots(1, [pr("R", true, false), pr("Q")], 3), { lent: [], kept: ["Q"], others: 0 });
    assert.deepEqual(shareSlots(2, [pr("R1", true, false), pr("Q1"), pr("R2", true, false), pr("Q2")], 2), { lent: [], kept: ["Q1", "Q2"], others: 0 });
    assert.deepEqual(shareSlots(3, [pr("R1", true, false), pr("Q1"), pr("R2", true, false)], 2), { lent: [], kept: ["Q1", "R1", "R2"], others: 0 });
  });

  test("when the slots cover every PR item, one waiting on a reviewer keeps its slot all the same", () => {
    assert.deepEqual(shareSlots(4, [pr("R", true, false)], 2), { lent: [], kept: ["R"], others: 3 });
  });

});

// PBI 735: a PR item waiting on CI lends its kept slot to the next item in claim order, below review capacity and at it.
describe("shareSlots lends the slot of a PR item waiting on CI", () => {
  const pr = (id: string, keeps = true, ready = true) => ({ id, pr: true, keeps, ready, lending: false, waiting: false });
  const onCi = (id: string) => ({ id, pr: true, keeps: true, ready: true, lending: true, waiting: true });

  test("below review capacity, the slot kept for a PR item waiting on CI is lent", () => {
    assert.deepEqual(shareSlots(1, [onCi("P")], 3), { kept: [], others: 0, lent: ["P"] });
    assert.deepEqual(shareSlots(2, [onCi("P1"), onCi("P2")], 4), { kept: [], others: 0, lent: ["P1", "P2"] });
  });

  test("a slot left free beside the lent one takes other work as a free slot, not on loan", () => {
    assert.deepEqual(shareSlots(2, [onCi("A")], 3), { kept: [], others: 1, lent: ["A"] });
  });

  test("at review capacity, the lent slots still take other work, and no free slot does", () => {
    assert.deepEqual(shareSlots(2, [onCi("P1"), onCi("P2")], 2), { kept: [], others: 0, lent: ["P1", "P2"] });
  });

  test("a slot kept for a PR item that isn't lending, one in FeatureChangeRequest say, isn't lent", () => {
    assert.deepEqual(shareSlots(2, [onCi("P1"), pr("P2", true, false)], 4), { kept: ["P2"], others: 0, lent: ["P1"] });
    assert.deepEqual(shareSlots(2, [onCi("P1"), pr("P2", true, false)], 2), { kept: ["P2"], others: 0, lent: ["P1"] });
  });

  test("a PR item with work to do takes a slot before any is lent", () => {
    assert.deepEqual(shareSlots(1, [onCi("P1"), pr("P2")], 2), { kept: ["P2"], others: 0, lent: [] });
    assert.deepEqual(shareSlots(2, [onCi("P1"), onCi("P2"), pr("P3")], 2), { kept: ["P3"], others: 0, lent: ["P1"] });
  });

  test("with more PR items waiting on CI than free slots, the first in claim order lend theirs", () => {
    assert.deepEqual(shareSlots(1, [onCi("P1"), onCi("P2")], 2), { kept: [], others: 0, lent: ["P1"] });
  });

  test("a running PR item lends nothing, since it holds its own slot", () => {
    assert.deepEqual(shareSlots(1, [{ ...onCi("P"), keeps: false }], 3), { kept: [], others: 1, lent: [] });
  });
});

// PBI 899: a PR item waiting on CI at address or green ranks with the ones waiting on CI at pr-review, but lends nothing.
describe("shareSlots ranks a PR item waiting on CI at address or green with those waiting on CI", () => {
  const pr = (id: string, keeps = true, ready = true) => ({ id, pr: true, keeps, ready, lending: false, waiting: false });
  const onCi = (id: string) => ({ id, pr: true, keeps: true, ready: true, lending: true, waiting: true });
  const held = (id: string) => ({ id, pr: true, keeps: true, ready: true, lending: false, waiting: true });

  test("a PR item with work to do takes the slot ahead of one waiting on CI at address, whatever their claim order", () => {
    assert.deepEqual(shareSlots(1, [held("W"), pr("D")], 4), { kept: ["D"], others: 0, lent: [] });
    assert.deepEqual(shareSlots(2, [pr("D1"), held("W"), pr("D2")], 4), { kept: ["D1", "D2"], others: 0, lent: [] });
  });

  test("one waiting on CI at address ranks with one lending at pr-review, in claim order, ahead of one waiting on a reviewer", () => {
    assert.deepEqual(shareSlots(1, [onCi("L"), held("W")], 4), { kept: [], others: 0, lent: ["L"] });
    assert.deepEqual(shareSlots(1, [held("W"), onCi("L")], 4), { kept: ["W"], others: 0, lent: [] });
    assert.deepEqual(shareSlots(1, [pr("P", true, false), held("W")], 4), { kept: ["W"], others: 0, lent: [] });
  });
});

// #921: a PR item that can't be claimed while it waits on CI at pr-review, address or green, or on a person, lends its slot.
describe("lendsSlot", () => {
  const at = (state: string, nextStage: string | null, ciRunning = false, answered = false) => lendsSlot({ state, nextStage, ciRunning, answered });

  test("a PR item Queued while CI on its commit runs lends its slot at pr-review, address and green", () => {
    for (const stage of ["pr-review", "address", "green"]) assert.equal(at("Queued", stage, true), true, stage);
  });

  test("#1258: a PR item Queued at open-pr while CI on its commit runs lends its slot", () => {
    assert.equal(at("Queued", "open-pr", true), true);
  });

  test("#1258: the worker's startup line comes from start-lines/1258.ts and names the rule", async () => {
    const { line } = await import("../worker/start-lines/1258.ts");
    assert.equal(line(), OPEN_PR_LENDING_LINE);
    assert.match(OPEN_PR_LENDING_LINE, /open-pr.*lends its kept WIP slot \(#1258\)/);
  });

  test("once CI on its commit finishes, a Queued PR item keeps its slot", () => {
    for (const stage of ["pr-review", "address", "green", "open-pr"]) assert.equal(at("Queued", stage, false), false, stage);
  });

  test("a PR item waiting on CI at another stage keeps its slot", () => {
    assert.equal(at("Queued", "self-review", true), false);
  });

  test("a PR item InReview lends its slot", () => {
    assert.equal(at("InReview", "address"), true);
  });

  test("a PR item in NeedsInput lends its slot until its question is answered", () => {
    assert.equal(at("NeedsInput", "address", false, false), true);
    assert.equal(at("NeedsInput", "address", false, true), false);
  });

  test("a PR item in FeatureChangeRequest lends its slot", () => {
    assert.equal(at("FeatureChangeRequest", "address"), true);
  });

  test("a PR item in SignOff keeps its slot", () => {
    assert.equal(at("SignOff", "address"), false);
  });
});
