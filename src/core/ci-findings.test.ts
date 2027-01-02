import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { CiCheck } from "../adapters/types.ts";
import { testsToChargeAtOnce } from "./ci-findings.ts";

const failed = (name: string, ...failingTests: string[]): CiCheck => ({ name, conclusion: "failure", url: "u", failingTests });

describe("testsToChargeAtOnce (#907)", () => {
  test("counts the tests once one failed check names 3", () => {
    assert.equal(testsToChargeAtOnce([failed("ci", "a", "b", "c")]), 3);
  });

  test("counts each test once over all the failed checks", () => {
    assert.equal(testsToChargeAtOnce([failed("ci", "a", "b"), failed("e2e", "b", "c")]), 3);
    assert.equal(testsToChargeAtOnce([failed("ci", "a", "b", "c"), failed("e2e", "c", "d")]), 4);
    assert.equal(testsToChargeAtOnce([failed("ci", "a", "b"), failed("e2e", "a", "b")]), 0);
  });

  test("is 0 below 3, and a log that names no test or can't be read adds none", () => {
    assert.equal(testsToChargeAtOnce(null), 0);
    assert.equal(testsToChargeAtOnce([failed("ci", "a", "b"), failed("lint"), { name: "e2e", conclusion: "failure", url: "u", logUnread: true }]), 0);
  });

  test("counts only failed checks' tests", () => {
    assert.equal(testsToChargeAtOnce([failed("ci", "a", "b"), { name: "e2e", conclusion: "cancelled", url: "u", failingTests: ["c"] }]), 0);
  });
});
