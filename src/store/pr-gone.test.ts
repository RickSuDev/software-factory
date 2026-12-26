// #596: the Queued items at address or pr-review whose PR merged or closed, which the scheduler passes over.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { goneOf, type PrWait } from "./pr-gone.ts";

const row = (itemId: string, pr: number, repo = "acme/shop"): PrWait => ({ itemId, repo, pr });
type State = { open: boolean; merged: boolean };

function fakeHost(states: Record<number, State | Error>) {
  const calls: string[] = [];
  return {
    calls,
    async prState(repo: string, n: number) {
      calls.push(`${repo}#${n}`);
      const s = states[n];
      if (s instanceof Error) throw s;
      return { ...s, mergeSha: null, mergeable: null, lastChangesRequestedAt: null };
    },
  };
}

describe("goneOf", () => {
  it("passes over an item whose PR merged", async () => {
    assert.deepEqual([...(await goneOf([row("m", 57)], fakeHost({ 57: { open: false, merged: true } })))], ["m"]);
  });

  it("passes over an item whose PR closed without a merge", async () => {
    assert.deepEqual([...(await goneOf([row("c", 58)], fakeHost({ 58: { open: false, merged: false } })))], ["c"]);
  });

  it("keeps an item whose PR is open", async () => {
    assert.deepEqual([...(await goneOf([row("o", 59)], fakeHost({ 59: { open: true, merged: false } })))], []);
  });

  it("keeps an item whose PR can't be read, and still passes over the rest", async () => {
    const errors: unknown[] = [];
    const log = console.error;
    console.error = (...a: unknown[]) => void errors.push(a);
    try {
      const host = fakeHost({ 60: new Error("502"), 57: { open: false, merged: true } });
      assert.deepEqual([...(await goneOf([row("u", 60), row("m", 57)], host))], ["m"]);
    } finally {
      console.error = log;
    }
    assert.equal(errors.length, 1);
  });

  it("reads each PR once", async () => {
    const host = fakeHost({ 57: { open: false, merged: true } });
    await goneOf([row("m", 57), row("m2", 57)], host);
    assert.deepEqual(host.calls, ["acme/shop#57"]);
  });
});
