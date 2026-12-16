// PBI 596: the items at address or pr-review whose PR has already merged or closed are passed over.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { endedPrs, type PrWork } from "./pr-ended.ts";

const work = (itemId: string, prNumber: number, repo = "acme/shop"): PrWork => ({ itemId, repo, prNumber });

function fakeHost(states: Record<string, { open: boolean; merged: boolean } | "fail">) {
  const calls: string[] = [];
  return {
    calls,
    async prState(repo: string, prNumber: number) {
      const key = `${repo}#${prNumber}`;
      calls.push(key);
      const s = states[key];
      if (s === undefined || s === "fail") throw new Error(`GitHub answered 502 reading ${key}`);
      return { ...s, mergeSha: s.merged ? "m3rge01" : null, mergeable: null, lastChangesRequestedAt: null };
    },
  };
}

describe("endedPrs", () => {
  it("passes over an item whose PR merged, and one whose PR closed without a merge", async () => {
    const host = fakeHost({
      "acme/shop#57": { open: false, merged: true },
      "acme/shop#58": { open: false, merged: false },
      "acme/shop#59": { open: true, merged: false },
    });
    const ended = await endedPrs([work("M", 57), work("C", 58), work("O", 59)], host);
    assert.deepEqual([...ended].sort(), ["C", "M"]);
  });

  it("claims an item whose PR state can't be read, and still passes over the others", async () => {
    const host = fakeHost({ "acme/shop#57": { open: false, merged: true }, "acme/shop#60": "fail" });
    const ended = await endedPrs([work("U", 60), work("M", 57)], host);
    assert.deepEqual([...ended], ["M"]);
  });

  it("reads nothing when no item waits at address or pr-review", async () => {
    const host = fakeHost({});
    assert.equal((await endedPrs([], host)).size, 0);
    assert.deepEqual(host.calls, []);
  });

  it("reads each PR once however many items name it", async () => {
    const host = fakeHost({ "acme/shop#57": { open: false, merged: true }, "acme/admin#57": { open: true, merged: false } });
    const ended = await endedPrs([work("A", 57), work("B", 57), work("C", 57, "acme/admin")], host);
    assert.deepEqual([...ended].sort(), ["A", "B"]);
    assert.deepEqual(host.calls.sort(), ["acme/admin#57", "acme/shop#57"]);
  });
});
