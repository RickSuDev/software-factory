import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decisionOf, type Decided } from "./cell-api.ts";

const t = (m: number) => new Date(Date.UTC(2026, 11, 10, 9, m));
const row = (decision: Decided["decision"], answer: string, m: number): Decided => ({ decision, answer, answered_at: t(m) });

describe("the decision a claim carries (PBI 500)", () => {
  test("an unlock and a later answer: the reason, with the answer", () => {
    assert.deepEqual(decisionOf([row("approve", "", 0), row("answer", "Yes", 5)], { reason: "the rule changed", created_at: t(2) }),
      { kind: "unlocked", text: "the rule changed", answer: "Yes" });
  });

  test("/changes and two later answers: the requested changes, with the newer answer", () => {
    assert.deepEqual(decisionOf([row("answer", "A finance lead", 3), row("changes", "second approval", 1), row("answer", "VAT included", 6)]),
      { kind: "changes", text: "second approval", answer: "VAT included" });
  });

  test("an unlock with no answer since: the reason alone", () => {
    assert.deepEqual(decisionOf([row("approve", "", 0)], { reason: "r", created_at: t(2) }), { kind: "unlocked", text: "r" });
  });

  test("an /approve after the unlock: the newest decision, with no reason", () => {
    const rows = [row("answer", "Yes", 3), row("approve", "", 5), row("answer", "Keep it", 7)];
    assert.deepEqual(decisionOf(rows, { reason: "r", created_at: t(2) }), { kind: "answer", text: "Keep it" });
    assert.deepEqual(decisionOf(rows.slice(0, 2), { reason: "r", created_at: t(2) }), { kind: "approve", text: "" });
  });

  test("an /approve after /changes: the newest decision, with no requested changes", () => {
    assert.deepEqual(decisionOf([row("changes", "c", 1), row("approve", "", 4), row("answer", "Semicolon", 6)]), { kind: "answer", text: "Semicolon" });
  });

  test("an unlock after /changes wins, and /changes after an unlock wins", () => {
    assert.deepEqual(decisionOf([row("changes", "c", 1)], { reason: "r", created_at: t(2) }), { kind: "unlocked", text: "r" });
    assert.deepEqual(decisionOf([row("changes", "c", 3)], { reason: "r", created_at: t(2) }), { kind: "changes", text: "c" });
  });

  test("no unlock and no /changes: the newest answer, or nothing", () => {
    assert.deepEqual(decisionOf([row("answer", "first", 1), row("answer", "second", 2)]), { kind: "answer", text: "second" });
    assert.equal(decisionOf([]), null);
  });

  test("PBI 525: a sign-off question records the owner's whole reply, and the claim carries the note without its command", () => {
    assert.deepEqual(decisionOf([row("changes", "/changes Cover refunds\ntoo", 1)]), { kind: "changes", text: "Cover refunds\ntoo" });
    assert.deepEqual(decisionOf([row("approve", "/approve", 1)]), { kind: "approve", text: "" });
    // A dashboard note has no command, and is carried as it is.
    assert.deepEqual(decisionOf([row("changes", "Cover refunds", 1)]), { kind: "changes", text: "Cover refunds" });
    // An answer is the answer: one that starts with a word like /changes keeps it.
    assert.deepEqual(decisionOf([row("answer", "/changes are fine", 1)]), { kind: "answer", text: "/changes are fine" });
  });
});

describe("a decision that answered a question saying the base fails (PBI 754)", () => {
  const based = (answer: string, m: number): Decided => ({ ...row("answer", answer, m), base_failure: true });

  test("the poller's answer or an owner's, to the base question, is marked, so the claim merges the base", () => {
    assert.deepEqual(decisionOf([based("CI passed on b4se002", 3)]), { kind: "answer", text: "CI passed on b4se002", baseFailure: true });
    assert.deepEqual(decisionOf([row("answer", "Which file?", 1), based("I fixed main, go again.", 4)]),
      { kind: "answer", text: "I fixed main, go again.", baseFailure: true });
  });

  test("an answer to any other question isn't marked, nor is a base answer an older one", () => {
    assert.deepEqual(decisionOf([row("answer", "config/app.yml wins.", 2)]), { kind: "answer", text: "config/app.yml wins." });
    assert.deepEqual(decisionOf([based("go", 1), row("answer", "config/app.yml wins.", 2)]), { kind: "answer", text: "config/app.yml wins." });
  });
});
