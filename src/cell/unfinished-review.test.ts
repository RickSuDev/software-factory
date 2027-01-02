import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Review, ReviewComment } from "../adapters/types.ts";
import { reviewBody, SEVERITY_ICONS } from "./review-summary.ts";
import { unfinishedReview } from "./unfinished-review.ts";

const BOT = "factory[bot]";
const HEAD = "abcdef0123456789abcdef0123456789abcdef01";
const URL1 = "https://github.com/o/r/pull/3#discussion_r1";
const finding = { path: "a.ts", line: 4, body: "No VAT." };
const body = (round = 1, url?: string) =>
  reviewBody({ repo: "o/r", round, head: HEAD, findings: [{ ...finding, ...(url ? { url } : {}) }], held: [], checked: [], why: "diff" });
const review = (p: Partial<Review> = {}): Review => ({ id: "7", author: BOT, state: "commented", body: body(), commitSha: HEAD, ...p });
const comment = (p: Partial<ReviewComment> = {}): ReviewComment => ({ threadId: "T1", author: BOT, review: "7", url: URL1, ...finding, ...p });

describe("unfinishedReview (#1549)", () => {
  test("is the factory's newest review when its open threads are neither linked nor answered", () => {
    assert.deepEqual(unfinishedReview([review()], [comment()], BOT), { head: HEAD, round: 1, inSummary: [] });
    assert.deepEqual(unfinishedReview([review({ id: "6" }), review({ body: body(2) })], [comment()], BOT), { head: HEAD, round: 2, inSummary: [] });
  });

  test("it names the findings only its summary holds, and those it still holds from an earlier review's", () => {
    const old = { path: "old.ts", line: 70, body: "Rounds twice.\n\n- once here" };
    const outside = { path: "b.ts", line: 90, body: "Refunds twice." };
    const base = { repo: "o/r", head: HEAD, checked: [], why: "diff" as const };
    const first = review({ id: "6", body: reviewBody({ ...base, round: 1, held: [], findings: [{ ...old, outside: true }] }) });
    const second = review({ body: reviewBody({ ...base, round: 2, held: [{ ...old, inSummary: true }], findings: [finding, { ...outside, outside: true }] }) });
    assert.deepEqual(unfinishedReview([first, second], [comment()], BOT)?.inSummary, [outside, old]);
  });

  test("a line comment whose thread a person resolved isn't read back as a finding only the summary holds", () => {
    const heading = (title: string, rest = "") => `### ${SEVERITY_ICONS.Low} Correctness · ${title}${rest}`;
    const open = { path: "a.ts", line: 4, body: heading("No VAT", "\n\nWhy.") };
    const resolved = { path: "b.ts", line: 8, body: heading("Vague name", "\n\nWhy.") };
    const outside = [{ path: "c.ts", line: 90, body: heading("Refunds twice", "\n\nWhy.") }, { path: "c.ts", line: 91, body: heading("No test") }];
    const posted = reviewBody({ repo: "o/r", round: 1, head: HEAD, held: [], checked: [], why: "diff",
      findings: [open, resolved, ...outside.map((f) => ({ ...f, outside: true }))] });
    // openReviewComments leaves a resolved thread out, so only the open one is given.
    assert.deepEqual(unfinishedReview([review({ body: posted })], [comment(open)], BOT)?.inSummary, outside);
  });

  test("a person's reply in the thread, or a later review by a person, leaves it unfinished", () => {
    assert.ok(unfinishedReview([review(), review({ id: "8", author: "owner" })], [comment(), comment({ author: "owner", review: "8" })], BOT));
  });

  test("a link to another comment whose number starts the same isn't this thread's", () => {
    assert.ok(unfinishedReview([review({ body: body(1, `${URL1}2`) })], [comment()], BOT));
  });

  test("a review whose list links its threads, or whose thread the factory answered, is finished", () => {
    assert.equal(unfinishedReview([review({ body: body(1, URL1) })], [comment()], BOT), null);
    // The reply is a review of its own on GitHub, with no text.
    assert.equal(unfinishedReview([review(), review({ id: "8", body: "" })], [comment(), comment({ body: "It stays.", review: "8" })], BOT), null);
  });

  test("an older review, one with no open thread and a person's are never taken for it", () => {
    assert.equal(unfinishedReview([review(), review({ id: "9", body: body(2) })], [comment()], BOT), null);
    assert.equal(unfinishedReview([review()], [], BOT), null);
    assert.equal(unfinishedReview([review({ author: "owner" })], [comment({ author: "owner" })], BOT), null);
    assert.equal(unfinishedReview([review()], [comment()], null), null);
  });

  test("a host that names no commit, or gives a comment no page, leaves nothing to take up", () => {
    assert.equal(unfinishedReview([review({ commitSha: undefined })], [comment()], BOT), null);
    assert.equal(unfinishedReview([review()], [comment({ url: undefined })], BOT), null);
  });
});
