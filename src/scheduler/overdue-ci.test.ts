// #893: who has the WIP slot an item whose CI wait has ended couldn't take.
import assert from "node:assert/strict";
import { test } from "node:test";
import { slotReasons, type Running } from "./overdue-ci.ts";

const runs = (ext: string, o: Partial<Running> = {}): Running => ({ id: ext, ext, pr: false, lentBy: null, ...o });
const PR = { id: "a", pr: true, prWork: true };
const NEW = { id: "g", pr: false, prWork: false };
const policy = { wip: 2, openPrs: 1, capacity: 4 };

test("a PR item names its own borrower alone, not another lender's or a PR item in its own slot", () => {
  assert.deepEqual(slotReasons(PR, [runs("2", { lentBy: "a" }), runs("3", { pr: true })], [], policy), ["Its kept slot is lent to #2"]);
});
test("with no loan of its own, it names what runs without a PR, and the PR items only when nothing else does", () => {
  assert.deepEqual(slotReasons(PR, [runs("2"), runs("3", { pr: true })], [], policy), ["Its kept slot is taken by #2"]);
  assert.deepEqual(slotReasons(PR, [runs("3", { pr: true }), runs("4", { pr: true })], [], policy), ["Its kept slot is taken by #3 and #4"]);
  assert.deepEqual(slotReasons(PR, [runs("2", { lentBy: "b" }), runs("4", { lentBy: "c" })], [], policy), ["Its kept slot is taken by #2 and #4"]);
});
test("an item the tick claimed into the last slot is ahead in the claim order", () => {
  assert.deepEqual(slotReasons(PR, [runs("3", { pr: true }), runs("4", { pr: true })], ["4"], policy), ["#4 is ahead of it in the claim order"]);
});
test("what runs without a PR has the kept slot, whatever the tick claimed into the others", () => {
  const ahead = "#4 is ahead of it in the claim order";
  const claimed = runs("4", { pr: true });
  assert.deepEqual(slotReasons(PR, [runs("2"), claimed], ["4"], policy), ["Its kept slot is taken by #2", ahead]);
  assert.deepEqual(slotReasons(PR, [runs("4")], ["4"], { ...policy, wip: 1 }), [ahead], "an item the tick claimed is named once");
  assert.deepEqual(slotReasons(PR, [runs("2", { lentBy: "b" }), claimed], ["4"], policy), [ahead], "a borrower is in its lender's slot");
  assert.deepEqual(slotReasons(PR, [runs("2", { lentBy: "4" }), claimed], ["4"], policy), ["Its kept slot is taken by #2", ahead], "unless its lender runs in another");
});
test("an item without a PR has every slot and review capacity as reasons, and PR work isn't held by capacity", () => {
  const full = { wip: 1, openPrs: 4, capacity: 4 };
  assert.deepEqual(slotReasons(NEW, [runs("2")], [], full), ["Every WIP slot is taken, by #2", "The open factory PRs are at review capacity, 4 of 4"]);
  assert.deepEqual(slotReasons({ ...NEW, prWork: true }, [runs("2")], [], full), ["Every WIP slot is taken, by #2"]);
});
test("a free slot is no reason", () => {
  assert.deepEqual(slotReasons(PR, [runs("2", { lentBy: "b" })], ["2"], policy), []);
});
test("a free slot kept for an item that can't be claimed names that item, beside what has the other slots", () => {
  const kept = "The free WIP slot is kept for #5, which can't be claimed now";
  assert.deepEqual(slotReasons(NEW, [], [], { ...policy, wip: 1 }, ["5"]), [kept]);
  assert.deepEqual(slotReasons(NEW, [runs("2")], [], policy, ["5"]), ["The other WIP slots are taken, by #2", kept]);
  assert.deepEqual(slotReasons(PR, [runs("2")], [], policy, ["5"]), ["Its kept slot is taken by #2", kept]);
  assert.deepEqual(slotReasons(PR, [runs("3", { pr: true })], [], policy, ["5"]), [kept], "a PR item in its own slot took no other");
  assert.deepEqual(slotReasons(NEW, [], [], policy, ["5", "6"]), ["The free WIP slots are kept for #5 and #6, which can't be claimed now"]);
  assert.deepEqual(slotReasons(NEW, [], [], policy, ["5"]), [], "a slot no item keeps is free too");
});
