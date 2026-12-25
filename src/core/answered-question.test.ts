import assert from "node:assert/strict";
import { test } from "node:test";
import { answerForBrief, answeredBrief, answeredNote, waitAnsweredAt, type RunAttempt, type RunQuestion } from "./answered-question.ts";

const q = (body: string, answer: string | null, answeredAt: string | null, kind = "needs_input"): RunQuestion =>
  ({ kind, body, askedAt: "2026-12-20T09:00:00Z", answer, answeredAt });
const a = (status: string, answeredAt: string | null = null, stageId = "green", attempt = 1): RunAttempt => ({ stageId, attempt, status, answeredAt });

test("with no answered question there's nothing to brief", () => {
  assert.equal(answerForBrief([], []), null);
  assert.equal(answerForBrief([q("Which?", null, null)], []), null);
});

test("an answered question is handed on with its answer and the answer's time", () => {
  assert.deepEqual(answerForBrief([q("Which?", "This one.", "2026-12-20T10:15:00Z")], [a("failed")]),
    { question: "Which?", answer: "This one.", at: "2026-12-20T10:15:00Z" });
});

test("a failed or stopped attempt briefed with the answer leaves it for the next", () => {
  const qs = [q("Which?", "This one.", "2026-12-20T10:15:00Z")];
  assert.equal(answerForBrief(qs, [a("failed", "2026-12-20T10:15:00Z"), a("stopped", "2026-12-20T10:15:00.000Z")])?.answer, "This one.");
});

test("a passed attempt briefed with the answer uses it, with or without milliseconds", () => {
  const qs = [q("Which?", "This one.", "2026-12-20T10:15:00Z")];
  assert.equal(answerForBrief(qs, [a("passed", "2026-12-20T10:15:00.000Z")]), null);
});

test("a passed attempt whose brief carried no answer leaves it for the next agent", () => {
  const qs = [q("Which?", "This one.", "2026-12-20T10:15:00Z")];
  assert.equal(answerForBrief(qs, [a("passed")])?.answer, "This one.");
});

test("of two unused answers only the newer is handed on, whatever order they come in", () => {
  const qs = [q("Newer?", "Yes.", "2026-12-20T12:30:00Z"), q("Older?", "No.", "2026-12-20T10:15:00Z")];
  assert.deepEqual(answerForBrief(qs, []), { question: "Newer?", answer: "Yes.", at: "2026-12-20T12:30:00Z" });
});

test("once the newest answer is used, an older unused one isn't handed on", () => {
  const qs = [q("Older?", "No.", "2026-12-20T10:15:00Z"), q("Newer?", "Yes.", "2026-12-20T12:30:00Z")];
  assert.equal(answerForBrief(qs, [a("passed", "2026-12-20T12:30:00Z")]), null);
});

test("a sign-off question's answer is Specify's, not handed on", () => {
  assert.equal(answerForBrief([q("Sign off?", "/approve", "2026-12-20T10:15:00Z", "sign_off")], []), null);
});

test("the brief section quotes the question and the answer", () => {
  const b = answeredBrief({ question: "Which?", answer: "This one.", at: "2026-12-20T10:15:00Z" });
  assert.match(b, /Which\?/);
  assert.match(b, /This one\./);
  assert.match(b, /2026-12-20T10:15:00Z/);
});

test("the attempt's note says its brief carried the owner's answer, and when they answered", () => {
  const n = answeredNote("2026-12-20T10:15:00Z");
  assert.match(n, /brief.*answer|answer.*brief/);
  assert.match(n, /2026-12-20T10:15:00Z/);
});

const ci = (attempt: RunAttempt): RunAttempt => ({ ...attempt, ciPending: true });

test("a briefed attempt that stopped on pending CI uses the answer once a later attempt of its stage passes", () => {
  const qs = [q("Which?", "This one.", "2026-12-20T10:15:00Z")];
  assert.equal(answerForBrief(qs, [ci(a("stopped", "2026-12-20T10:15:00Z", "green", 1)), a("passed", null, "green", 2)]), null);
});

test("a briefed attempt stopped on pending CI keeps the answer while its stage hasn't passed since", () => {
  const qs = [q("Which?", "This one.", "2026-12-20T10:15:00Z")];
  assert.equal(answerForBrief(qs, [ci(a("stopped", "2026-12-20T10:15:00Z", "green", 2))])?.answer, "This one.");
  assert.equal(answerForBrief(qs, [ci(a("stopped", "2026-12-20T10:15:00Z", "green", 2)), a("passed", null, "green", 1)])?.answer, "This one.");
  assert.equal(answerForBrief(qs, [ci(a("stopped", "2026-12-20T10:15:00Z", "green", 1)), a("passed", null, "pr-review", 2)])?.answer, "This one.");
});

test("a briefed attempt stopped for another reason keeps the answer when a later attempt passes unbriefed", () => {
  const qs = [q("Which?", "This one.", "2026-12-20T10:15:00Z")];
  assert.equal(answerForBrief(qs, [a("stopped", "2026-12-20T10:15:00Z", "green", 1), a("passed", null, "green", 2)])?.answer, "This one.");
});

test("a CI wait names the answer of an attempt that stopped on its commit, past attempts that only took the wait up", () => {
  const pending = (attempt: number, sha: string, answeredAt: string | null = null): RunAttempt => ({ stageId: "green", attempt, status: "stopped", answeredAt, ciPending: true, ciPendingSha: sha });
  assert.equal(waitAnsweredAt([pending(1, "f1", "2026-12-20T10:15:00Z"), pending(2, "f1"), pending(3, "f1")], "green", "f1"), "2026-12-20T10:15:00.000Z");
  assert.equal(waitAnsweredAt([pending(1, "f1"), pending(2, "f1")], "green", "f1"), undefined, "the pushing attempt carried no answer");
  assert.equal(waitAnsweredAt([pending(1, "f1", "2026-12-20T10:15:00Z"), a("failed", null, "green", 2), pending(3, "f2")], "green", "f2"), undefined, "a wait on another commit doesn't count");
  assert.equal(waitAnsweredAt([pending(1, "f1", "2026-12-20T10:15:00Z"), a("failed", null, "green", 2)], "green", "f1"), "2026-12-20T10:15:00.000Z", "a capped wait taken up again after the pending-CI question");
  assert.equal(waitAnsweredAt([pending(1, "f1", "2026-12-20T10:15:00Z")], "address", "f1"), undefined, "another stage's attempts don't count");
});
