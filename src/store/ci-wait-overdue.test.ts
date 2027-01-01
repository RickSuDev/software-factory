// #893: when a CI wait that is over ended.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fakeRepoHost } from "../adapters/fake.ts";
import type { CiCheck } from "../adapters/types.ts";
import { waitEndedAt, waitLimit } from "./ci-wait-overdue.ts";
import type { CiWait } from "./ci-wait.ts";

const at = (hhmm: string) => new Date(`2026-12-06T${hhmm}:00Z`);
const wait: CiWait = { itemId: "1", repo: "acme/shop", sha: "c1", since: at("09:00") };
const LIMIT = at("10:00");
const check = (name: string, conclusion: CiCheck["conclusion"], done?: string, url = `https://ci/${name}`): CiCheck =>
  ({ name, conclusion, url, ...(done ? { completedAt: at(done).toISOString() } : {}) });
const host = (...checks: CiCheck[]) => {
  const h = fakeRepoHost();
  if (checks.length) h.ciChecks.set("acme/shop@c1", checks);
  const has = (c: CiCheck["conclusion"]) => checks.some((x) => x.conclusion === c);
  if (checks.length) h.checks.set("acme/shop@c1", has("failure") ? "failure" : has("pending") ? "pending" : has("cancelled") ? "cancelled" : "success");
  return h;
};
const ended = async (h: ReturnType<typeof host> | null, now = at("12:00"), w: Parameters<typeof waitEndedAt>[0] = wait, limit = LIMIT) =>
  (await waitEndedAt(w, limit, h, now))?.toISOString().slice(11, 16) ?? null;
/** The wait of an item at address with its PR open, whose head's rule holds it too. */
const onHead = { ...wait, headPr: 7 };

describe("waitEndedAt", () => {
  it("is when the last check finished, whatever order the host lists them in", async () => {
    assert.equal(await ended(host(check("ci", "failure", "09:40"), check("lint", "success", "09:10"))), "09:40");
  });
  it("is the limit when CI finished after it or still runs, and none before the limit", async () => {
    assert.equal(await ended(host(check("ci", "success", "10:20"))), "10:00");
    for (const beside of ["success", "failure"] as const) {
      const running = host(check("lint", beside, "09:10"), check("ci", "pending"));
      assert.equal(await ended(running), "10:00");
      assert.equal(await ended(running, at("09:59")), null);
      assert.equal(await ended(running, at("10:00")), "10:00");
    }
  });
  it("waits for a pending commit status at address alone", async () => {
    const status = host(check("ci", "success", "09:10"));
    status.statuses.set("acme/shop@c1", [{ context: "deploy", state: "pending" }]);
    assert.equal(await ended(status, at("09:30"), onHead), null);
    assert.equal(await ended(status, at("12:00"), onHead), "10:00");
    assert.equal(await ended(status, at("09:30")), "09:10");
  });
  it("waits for a required check that hasn't reported to the limit at address, and for 10 minutes at any other stage", async () => {
    const h = host(check("lint", "success", "09:05"));
    h.branchRules.set("acme/shop@main", ["ci"]);
    h.prState = async () => ({ mergeable: true }) as Awaited<ReturnType<typeof h.prState>>;
    assert.equal(await ended(h, at("09:59"), onHead), null);
    assert.equal(await ended(h, at("12:00"), onHead), "10:00");
    assert.equal(await ended(h, at("09:09")), null);
    assert.equal(await ended(h, at("09:30")), "09:10");
    // No workflow runs on a PR that conflicts with its base, so the check can't report and doesn't hold the item.
    h.prState = async () => ({ mergeable: false }) as Awaited<ReturnType<typeof h.prState>>;
    assert.equal(await ended(h, at("09:30"), onHead), "09:10");
  });
  it("goes past what a person's answer about the commit went past", async () => {
    const h = host(check("lint", "success", "09:05"));
    h.statuses.set("acme/shop@c1", [{ context: "deploy", state: "pending" }]);
    const body = "CI on c1 stayed pending for 60 minutes, so the cell stopped waiting. This check is still pending: \"deploy\". Look at why the check hasn't reported, then rerun it.";
    assert.equal((await waitEndedAt(onHead, LIMIT, h, at("09:30"), [{ sha: "c1", body }]))?.toISOString(), at("09:05").toISOString());
  });
  it("is 10 minutes after the wait began on a commit no check reported on, and at once on a head that moved on", async () => {
    assert.equal(await ended(host()), "09:10");
    assert.equal(await ended(host(), at("09:09")), null);
    assert.equal(await ended(host(), at("09:09"), { ...onHead, moved: true }), "09:00");
  });
  it("is the limit when a finished check doesn't say when it finished", async () => {
    assert.equal(await ended(host(check("ci", "success")), at("09:30")), null);
    assert.equal(await ended(host(check("ci", "success"))), "10:00");
  });
  it("is never before the wait began, nor after now", async () => {
    assert.equal(await ended(host(check("ci", "success", "08:30"))), "09:00");
    assert.equal(await ended(host(check("ci", "success", "09:40")), at("09:30")), "09:30");
  });
  it("doesn't take a re-run's old run for the end", async () => {
    const w = { ...wait, rerunOld: [{ name: "ci", url: "https://ci/ci" }] };
    assert.equal(await ended(host(check("ci", "failure", "09:05")), at("12:00"), w), "10:00");
    assert.equal(await ended(host(check("ci", "failure", "09:05")), at("09:30"), w), null);
    assert.equal(await ended(host(check("ci", "success", "09:30", "https://ci/2")), at("12:00"), w), "09:30");
  });
  it("is the end of the hour a person's cancelled run waits, even under a shorter cap (#1040)", async () => {
    const w = { ...wait, cancelledAt: at("08:50") };
    const limit = waitLimit(w, 30 * 60_000);
    assert.equal(limit.toISOString(), at("09:50").toISOString());
    assert.equal(await ended(host(check("ci", "cancelled", "08:50")), at("12:00"), w, limit), "09:50");
    assert.equal(await ended(host(check("ci", "cancelled", "08:50")), at("09:49"), w, limit), null);
  });
  it("is the limit when CI can't be read, and none before the limit", async (t) => {
    t.mock.method(console, "error", () => {});
    const broken = Object.assign(host(), { async ciChecksOnSha(): Promise<CiCheck[]> { throw new Error("boom"); } });
    assert.equal(await ended(broken), "10:00");
    assert.equal(await ended(broken, at("09:20")), null);
    assert.equal(await ended(null), "10:00");
    assert.equal(await ended(null, at("09:20")), null);
  });
});
