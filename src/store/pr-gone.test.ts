// #596, #1340: the Queued items whose PR merged at any stage, or closed at address or pr-review, which the scheduler passes over.
import assert from "node:assert/strict";
import { describe, it, test } from "node:test";
import { readStartLines } from "../worker/start-lines.ts";
import { goneOf, MERGED_PR_LINE, type PrWait } from "./pr-gone.ts";

const row = (itemId: string, pr: number, stage: string | null = "address"): PrWait => ({ itemId, repo: "acme/shop", pr, stage });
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

  for (const stage of ["red", "green", "self-review", "open-pr", "address", "pr-review", null]) {
    it(`passes over an item at ${stage ?? "no recorded stage"} whose PR merged (#1340)`, async () => {
      assert.deepEqual([...(await goneOf([row("m", 57, stage)], fakeHost({ 57: { open: false, merged: true } })))], ["m"]);
    });
  }

  for (const stage of ["address", "pr-review"]) {
    it(`passes over an item at ${stage} whose PR closed without a merge`, async () => {
      assert.deepEqual([...(await goneOf([row("c", 58, stage)], fakeHost({ 58: { open: false, merged: false } })))], ["c"]);
    });
  }

  for (const stage of ["green", "open-pr"]) {
    it(`keeps an item at ${stage} whose PR closed without a merge, since open-pr opens a fresh one (#1340)`, async () => {
      assert.deepEqual([...(await goneOf([row("c", 58, stage)], fakeHost({ 58: { open: false, merged: false } })))], []);
    });
  }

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

test("one startup line says an item whose PR has merged is passed over at every stage (#1340)", async () => {
  const lines = (await readStartLines()).filter((l) => "line" in l && l.line === MERGED_PR_LINE);
  assert.deepEqual(lines.map((l) => l.file), ["1340.ts"]);
  assert.match(MERGED_PR_LINE, /^worker: .*#1340/);
});
