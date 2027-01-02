import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { alreadyRerunNote, failedNames, firstRunNotes, firstRuns, flakyNotes, notRerunNote, passedReruns, refusedNotes, rerunNotes } from "./ci-rerun.ts";

const SHA = "c0ffee1234567890";

describe("failedNames", () => {
  test("names each failed check once, and none that passed or still runs", () => {
    assert.deepEqual(failedNames([
      { name: "lint", conclusion: "success", url: "u" },
      { name: "ci", conclusion: "failure", url: "u" },
      { name: "e2e", conclusion: "failure", url: "u" },
      { name: "ci", conclusion: "failure", url: "v" },
      { name: "deploy", conclusion: "pending", url: "u" },
    ]), ["ci", "e2e"]);
    assert.deepEqual(failedNames(null), []);
  });
});

describe("notRerunNote (#907)", () => {
  test("says the failed checks weren't re-run on the short commit and how many tests failed", () => {
    assert.equal(notRerunNote(SHA, ["ci"], 3), `The failed check "ci" wasn't re-run on c0ffee1, since 3 tests failed there.`);
    assert.equal(notRerunNote(SHA, ["ci", "e2e"], 4), `The failed checks "ci" and "e2e" weren't re-run on c0ffee1, since 4 tests failed there.`);
  });
});

describe("alreadyRerunNote (#907)", () => {
  test("says the checks were re-run before on the short commit and how many tests failed", () => {
    assert.equal(alreadyRerunNote(SHA, ["ci"], 3), `The check "ci" was already re-run once on c0ffee1, so nothing is re-run there again. 3 tests failed there.`);
    assert.equal(alreadyRerunNote(SHA, ["ci", "e2e"], 4), `The checks "ci" and "e2e" were already re-run once on c0ffee1, so nothing is re-run there again. 4 tests failed there.`);
  });
});

describe("rerunNotes", () => {
  test("says each check was re-run on the short commit and passed on the re-run", () => {
    assert.deepEqual(rerunNotes(SHA, ["ci"], "success", [{ name: "ci", conclusion: "success", url: "u" }]), [
      `The check "ci" failed on c0ffee1, so the factory re-ran it once, and it passed on the re-run.`,
    ]);
  });

  test("says which check failed again and which passed", () => {
    assert.deepEqual(rerunNotes(SHA, ["ci", "e2e"], "failure", [
      { name: "ci", conclusion: "success", url: "u" },
      { name: "e2e", conclusion: "failure", url: "w" },
    ]), [
      `The check "ci" failed on c0ffee1, so the factory re-ran it once, and it passed on the re-run.`,
      `The check "e2e" failed on c0ffee1, so the factory re-ran it once, and it failed again on the re-run.`,
    ]);
  });

  test("doesn't call a check whose re-run still runs passed", () => {
    assert.deepEqual(rerunNotes(SHA, ["ci", "e2e"], "failure", [
      { name: "ci", conclusion: "failure", url: "v" },
      { name: "e2e", conclusion: "pending", url: "w" },
    ]), [
      `The check "ci" failed on c0ffee1, so the factory re-ran it once, and it failed again on the re-run.`,
      `The check "e2e" failed on c0ffee1, so the factory re-ran it once, and its re-run hadn't finished when CI was read.`,
    ]);
  });

  test("doesn't call a check the repo host doesn't list after the re-run passed (#1053)", () => {
    assert.deepEqual(rerunNotes(SHA, ["ci"], "success", [{ name: "lint", conclusion: "success", url: "u" }]), [
      `The check "ci" failed on c0ffee1, so the factory re-ran it once, and its re-run hadn't finished when CI was read.`,
    ]);
  });

  test("falls back on CI's overall answer when the checks couldn't be read", () => {
    assert.deepEqual(rerunNotes(SHA, ["ci"], "failure", null), [
      `The check "ci" failed on c0ffee1, so the factory re-ran it once, and CI was still red after the re-run.`,
    ]);
    assert.deepEqual(rerunNotes(SHA, ["ci"], "success", null), [
      `The check "ci" failed on c0ffee1, so the factory re-ran it once, and it passed on the re-run.`,
    ]);
  });

  test("says a check whose re-run was cancelled was cancelled, not that it passed (PBI 423)", () => {
    assert.deepEqual(rerunNotes(SHA, ["ci", "e2e"], "failure", [
      { name: "ci", conclusion: "failure", url: "v" },
      { name: "e2e", conclusion: "cancelled", url: "w" },
    ]), [
      `The check "ci" failed on c0ffee1, so the factory re-ran it once, and it failed again on the re-run.`,
      `The check "e2e" failed on c0ffee1, so the factory re-ran it once, and its re-run was cancelled.`,
    ]);
  });
});

describe("refusedNotes", () => {
  test("says each check couldn't be re-run on the short commit, and why", () => {
    assert.deepEqual(refusedNotes(SHA, ["ci"], new Error("403 Forbidden")), [
      `The check "ci" failed on c0ffee1, and the factory couldn't re-run it (403 Forbidden), so the failure stands.`,
    ]);
  });

  test("gives each check its own reason when the cell API says the repo host re-ran none of them (PBI 420)", () => {
    const error = "the repo host re-ran none of the checks: ci: GitHub answered 403 to POST /a with no message; e2e: GitHub answered 422 to POST /b: not done; really";
    const e = new Error(`POST /rerun-checks: 400 ${JSON.stringify({ error })}`);
    assert.deepEqual(refusedNotes(SHA, ["ci", "e2e"], e), [
      `The check "ci" failed on c0ffee1, and the factory couldn't re-run it (GitHub answered 403 to POST /a with no message), so the failure stands.`,
      `The check "e2e" failed on c0ffee1, and the factory couldn't re-run it (GitHub answered 422 to POST /b: not done; really), so the failure stands.`,
    ]);
  });
});

// #1065: a re-run that passes names the tests its first run failed, and what became of their flaky issues.
describe("flaky re-runs", () => {
  const before = [
    { name: "ci", conclusion: "failure" as const, url: "https://ci/1", failingTests: ["totals include VAT", "rounds to cents"] },
    { name: "build", conclusion: "failure" as const, url: "https://ci/2" },
    { name: "lint", conclusion: "success" as const, url: "https://ci/3" },
  ];
  test("takes each re-run check's first run from CI before the re-run", () => {
    assert.deepEqual(firstRuns(["ci", "build"], before), [
      { name: "ci", url: "https://ci/1", tests: ["totals include VAT", "rounds to cents"] },
      { name: "build", url: "https://ci/2", tests: [] },
    ]);
  });

  test("only the checks that passed on the re-run count, with the re-run's URL", () => {
    const after = [
      { name: "ci", conclusion: "success" as const, url: "https://ci/1r" },
      { name: "build", conclusion: "failure" as const, url: "https://ci/2r" },
    ];
    const first = firstRuns(["ci", "build"], before);
    assert.deepEqual(passedReruns(SHA, ["ci", "build", "e2e"], "failure", after, first), [
      { check: "ci", sha: SHA, firstRunUrl: "https://ci/1", rerunUrl: "https://ci/1r", tests: ["totals include VAT", "rounds to cents"] },
    ]);
    assert.deepEqual(passedReruns(SHA, ["build"], "success", null, first).map((r) => r.check), ["build"]);
    assert.deepEqual(passedReruns(SHA, ["build"], "failure", null, first), []);
  });

  test("names the first run's failing tests, or says its log named none", () => {
    const [ci, build] = passedReruns(SHA, ["ci", "build"], "success", null, firstRuns(["ci", "build"], before)).map((r) => firstRunNotes([r])[0]);
    assert.match(ci, /^The first run of the check "ci" on c0ffee1 failed the tests "totals include VAT" and "rounds to cents"/);
    assert.match(build, /^The first run of the check "build" on c0ffee1 named no failing test/);
  });

  test("says what became of each test's flaky issue", () => {
    const notes = flakyNotes([
      { test: "a", issue: 1001, action: "filed" }, { test: "b", issue: 900, action: "commented" },
      { test: "c", issue: 900, action: "already" }, { test: "d", error: "403: Resource not accessible by integration" },
    ]);
    assert.match(notes[0], /filed flaky issue #1001 for the test "a"/);
    assert.match(notes[1], /commented on flaky issue #900/);
    assert.match(notes[2], /#900 already holds/);
    assert.match(notes[3], /flaky issue for the test "d" couldn't be filed \(403: Resource not accessible by integration\)/);
  });
});
