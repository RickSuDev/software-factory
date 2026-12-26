import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { LeaseLost, type CellApi } from "./api-client.ts";
import { cancelledCiQuestion, PENDING_CI_CAP_MS, pendingCiQuestion } from "./ci-cap.ts";

const SHA = "abc1234";

function api(pending?: string[]): { api: CellApi; asked: string[] } {
  const asked: string[] = [];
  const base = {} as CellApi;
  return {
    asked,
    api: pending === undefined ? base : { ...base, pendingChecks: async (sha: string) => { asked.push(sha); return pending; } },
  };
}

describe("pendingCiQuestion", () => {
  test("is null while CI has been pending for less than 60 minutes, and asks nothing", async () => {
    const a = api(["ci"]);
    assert.equal(await pendingCiQuestion(a.api, SHA, 0), null);
    assert.equal(await pendingCiQuestion(a.api, SHA, PENDING_CI_CAP_MS - 1), null);
    assert.deepEqual(a.asked, []);
  });

  test("at 60 minutes names each check still pending on the commit", async () => {
    const a = api(["ci", "e2e"]);
    const q = await pendingCiQuestion(a.api, SHA, PENDING_CI_CAP_MS);
    assert.ok(q);
    assert.match(q, /60 minutes/);
    assert.match(q, /abc1234/);
    assert.match(q, /"ci"/);
    assert.match(q, /"e2e"/);
    assert.deepEqual(a.asked, [SHA]);
  });

  test("waits the repo's own cap, and the question names it (PBI 853)", async () => {
    const a = api(["ci"]);
    const cap = 90 * 60_000;
    assert.equal(await pendingCiQuestion(a.api, SHA, 61 * 60_000, cap), null);
    assert.equal(await pendingCiQuestion(a.api, SHA, cap - 1, cap), null);
    assert.deepEqual(a.asked, []);
    const q = await pendingCiQuestion(a.api, SHA, cap, cap);
    assert.ok(q);
    assert.match(q, /pending for 90 minutes/);
    assert.doesNotMatch(q, /60 minutes/);
  });

  test("after a read of CI that failed on every try, says so and gives the last answer, without reading the pending checks (#1150)", async () => {
    const a = api(["ci"]);
    const q = await pendingCiQuestion(a.api, SHA, PENDING_CI_CAP_MS, PENDING_CI_CAP_MS, "GET /checks failed after 5 tries: 503 GitHub answered 504");
    assert.ok(q);
    assert.match(q, /CI on abc1234 stayed pending for 60 minutes/);
    assert.match(q, /The last read of CI on abc1234 failed: GET \/checks failed after 5 tries: 503 GitHub answered 504\./);
    assert.deepEqual(a.asked, []);
    assert.equal(await pendingCiQuestion(a.api, SHA, PENDING_CI_CAP_MS - 1, PENDING_CI_CAP_MS, "503"), null);
  });

  test("still asks a person when the cell API names no pending check, and says so", async () => {
    const q = await pendingCiQuestion(api([]).api, SHA, PENDING_CI_CAP_MS + 1);
    assert.ok(q);
    assert.match(q, /abc1234/);
    assert.match(q, /No check named itself as pending/);
  });

  test("still asks a person when the cell API has no pendingChecks, saying it couldn't read the checks", async () => {
    const q = await pendingCiQuestion(api().api, SHA, PENDING_CI_CAP_MS + 1);
    assert.ok(q);
    assert.match(q, /abc1234/);
    assert.match(q, /couldn't read which checks are pending/);
  });

  test("still asks a person when pendingChecks fails, saying the factory couldn't read the checks, and logs the error", async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    const failing = { pendingChecks: async () => { throw new Error("GET pending-checks 500"); } } as unknown as CellApi;
    const q = await pendingCiQuestion(failing, SHA, PENDING_CI_CAP_MS);
    assert.ok(q);
    assert.match(q, /abc1234/);
    assert.match(q, /The factory couldn't read which checks are pending/);
    assert.doesNotMatch(q, /No check named itself as pending/);
    assert.doesNotMatch(q, /500/);
    assert.equal(logged.mock.callCount(), 1);
    assert.ok(logged.mock.calls[0].arguments.some((a) => a instanceof Error && a.message === "GET pending-checks 500"));
  });

  test("lets LeaseLost through, so a fenced cell ends its run", async () => {
    const fenced = { pendingChecks: async () => { throw new LeaseLost("lease moved"); } } as unknown as CellApi;
    await assert.rejects(pendingCiQuestion(fenced, SHA, PENDING_CI_CAP_MS), LeaseLost);
  });
});

describe("cancelledCiQuestion", () => {
  test("is null under the cap, and then asks about the cancelled run, saying it neither failed nor passed (PBI 423)", () => {
    assert.equal(cancelledCiQuestion(SHA, PENDING_CI_CAP_MS - 1), null);
    const q = cancelledCiQuestion(SHA, PENDING_CI_CAP_MS);
    assert.ok(q);
    assert.match(q, /abc1234 was cancelled/);
    assert.match(q, /neither failed nor passed/);
    assert.match(q, /60 minutes/);
  });
});

describe("FAILED_CI_READ_LINE", () => {
  test("is one worker line naming #1150, printed from its startup line file", async () => {
    const { FAILED_CI_READ_LINE } = await import("./ci-cap.ts");
    const { line } = await import("../worker/start-lines/1150.ts");
    assert.match(FAILED_CI_READ_LINE, /^worker: .*\(#1150\)$/);
    assert.equal(line(), FAILED_CI_READ_LINE);
  });
});

describe("NOT_ON_BRANCH_YET_LINE", () => {
  test("is one worker line naming #858, printed from its startup line file", async () => {
    const { NOT_ON_BRANCH_YET_LINE } = await import("./ci-cap.ts");
    const { line } = await import("../worker/start-lines/858.ts");
    assert.match(NOT_ON_BRANCH_YET_LINE, /^worker: .*\(#858\)$/);
    assert.equal(line(), NOT_ON_BRANCH_YET_LINE);
  });
});
