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
  return h;
};
const ended = async (h: ReturnType<typeof host> | null, now = at("12:00"), w = wait, limit = LIMIT) =>
  (await waitEndedAt(w, limit, h, now)).toISOString().slice(11, 16);

describe("waitEndedAt", () => {
  it("is when the last check finished, whatever order the host lists them in", async () => {
    assert.equal(await ended(host(check("ci", "failure", "09:40"), check("lint", "success", "09:10"))), "09:40");
  });
  it("is the limit when CI finished after it, still runs, or a commit status is pending", async () => {
    assert.equal(await ended(host(check("ci", "success", "10:20"))), "10:00");
    assert.equal(await ended(host(check("lint", "success", "09:10"), check("ci", "pending"))), "10:00");
    const status = host(check("ci", "success", "09:10"));
    status.statuses.set("acme/shop@c1", [{ context: "deploy", state: "pending" }]);
    assert.equal(await ended(status), "10:00");
  });
  it("is the limit when a required check never reported beside one that finished", async () => {
    const h = host(check("lint", "success", "09:10"));
    h.branchRules.set("acme/shop@main", ["ci"]);
    assert.equal(await ended(h), "10:00");
  });
  it("is 10 minutes after the wait began on a commit no check reported on", async () => {
    assert.equal(await ended(host()), "09:10");
  });
  it("is never before the wait began, nor after now", async () => {
    assert.equal(await ended(host(check("ci", "success", "08:30"))), "09:00");
    assert.equal(await ended(host(check("ci", "success", "09:40")), at("09:30")), "09:30");
  });
  it("doesn't take a re-run's old run for the end", async () => {
    const w = { ...wait, rerunOld: [{ name: "ci", url: "https://ci/ci" }] };
    assert.equal(await ended(host(check("ci", "failure", "09:05")), at("12:00"), w), "10:00");
    assert.equal(await ended(host(check("ci", "success", "09:30", "https://ci/2")), at("12:00"), w), "09:30");
  });
  it("is the end of the hour a person's cancelled run waits, even under a shorter cap (#1040)", async () => {
    const w = { ...wait, cancelledAt: at("08:50") };
    const limit = waitLimit(w, 30 * 60_000);
    assert.equal(limit.toISOString(), at("09:50").toISOString());
    assert.equal(await ended(host(check("ci", "cancelled", "08:50")), at("12:00"), w, limit), "09:50");
  });
  it("is the limit, or now before it, when CI can't be read", async (t) => {
    t.mock.method(console, "error", () => {});
    const broken = Object.assign(host(), { async ciChecksOnSha(): Promise<CiCheck[]> { throw new Error("boom"); } });
    assert.equal(await ended(broken), "10:00");
    assert.equal(await ended(broken, at("09:20")), "09:20");
    assert.equal(await ended(null), "10:00");
  });
});
