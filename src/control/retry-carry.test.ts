import assert from "node:assert/strict";
import { test } from "node:test";
import { BRIEFED_FINDING_CHARS, briefedFindingsOf, retryCarryOf } from "./cell-api.ts";

const REFUSED = { message: "retryCarry must be { tried, findings }" };

test("a carry of zero tries, from a first try briefed with findings, is read back unchanged (PBI 784)", () => {
  assert.deepEqual(retryCarryOf({ tried: 0, findings: ["Totals omit VAT"] }), { tried: 0, findings: ["Totals omit VAT"] });
});

test("a carry of tries spent before this one is read back unchanged", () => {
  assert.deepEqual(retryCarryOf({ tried: 2, findings: [] }), { tried: 2, findings: [] });
});

test("a carry whose tries are negative or not a whole number is refused", () => {
  for (const tried of [-1, 1.5, "1", null]) assert.throws(() => retryCarryOf({ tried, findings: [] }), REFUSED, String(tried));
});

test("a carry whose findings aren't all strings is refused", () => {
  assert.throws(() => retryCarryOf({ tried: 0, findings: [1] }), REFUSED);
  assert.throws(() => retryCarryOf({ tried: 0 }), REFUSED);
  assert.throws(() => retryCarryOf(null), REFUSED);
});

test("a carry's unread findings are read back, cut as its findings are, and refused when they aren't all strings (#1483)", () => {
  const long = "x".repeat(BRIEFED_FINDING_CHARS + 1);
  const cut = "x".repeat(4000);
  assert.deepEqual(retryCarryOf({ tried: 1, findings: [long, "b"], unreadFindings: [long] }),
    { tried: 1, findings: [cut, "b"], unreadFindings: [cut] });
  assert.deepEqual(retryCarryOf({ tried: 1, findings: ["b"], unreadFindings: [] }), { tried: 1, findings: ["b"] });
  for (const unreadFindings of ["b", [1], null]) {
    assert.throws(() => retryCarryOf({ tried: 1, findings: [], unreadFindings }), { message: "retryCarry.unreadFindings must be a list of strings when given" });
  }
});

test("a carried finding is kept whole up to a briefed finding's limit, and a longer one is cut, not dropped (#850)", () => {
  const whole = "x".repeat(BRIEFED_FINDING_CHARS);
  assert.deepEqual(retryCarryOf({ tried: 0, findings: [whole, `${whole}x`] }).findings, [whole, "x".repeat(4000)]);
});

test("a carried finding's NULs and unpaired surrogates are replaced, since Postgres refuses them (#850)", () => {
  assert.deepEqual(retryCarryOf({ tried: 0, findings: ["a\u0000b", "half \uDE16 an emoji", "\u{1F916}"] }).findings, ["a\uFFFDb", "half \uFFFD an emoji", "\u{1F916}"]);
});

test("a finding too long to keep whole loses its credentials before the cut (#1803)", () => {
  const long = `${"x".repeat(3988)} ghp_${"Q".repeat(36)} ${"y".repeat(BRIEFED_FINDING_CHARS)}`;
  assert.deepEqual(retryCarryOf({ tried: 0, findings: [long] }).findings, [`${"x".repeat(3988)} [removed] y`]);
});

test("a briefed finding loses its credentials, as the same finding in a carry does (#1803)", () => {
  const finding = `the log shows:\nghp_${"Q".repeat(36)}`;
  assert.deepEqual(briefedFindingsOf("started", [finding]), ["the log shows:\n[removed]"]);
  assert.deepEqual(briefedFindingsOf("started", [finding]), retryCarryOf({ tried: 0, findings: [finding] }).findings);
});

test("a kept finding loses a header's value after an escaped tab in JSON (#1803)", () => {
  const finding = (value: string) => JSON.stringify({ log: `Bearer\t${value} end` });
  const held = finding("QQQQQQQQQQQQ");
  assert.deepEqual(briefedFindingsOf("started", [held]), [finding("[removed]")]);
  assert.deepEqual(retryCarryOf({ tried: 0, findings: [held] }).findings, [finding("[removed]")]);
});
