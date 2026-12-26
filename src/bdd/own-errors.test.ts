import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { ownErrors } from "./own-errors.ts";

const quiet = <T>(fn: () => Promise<T>) => {
  const before = console.error;
  console.error = () => {};
  return fn().finally(() => { console.error = before; });
};

test("collects the errors the function logs itself, across awaits and timers it starts", async () => {
  await quiet(async () => {
    const { result, errors } = await ownErrors(async () => {
      console.error("first:", new Error("boom"));
      await sleep(5);
      await new Promise<void>((r) => setTimeout(() => (console.error("from its timer"), r()), 5));
      return 7;
    });
    assert.equal(result, 7);
    assert.equal(errors.length, 2);
    assert.match(errors[0]!, /^first: Error: boom/);
    assert.equal(errors[1], "from its timer");
  });
});

test("leaves out errors that something else in the process logs while the function runs", async () => {
  await quiet(async () => {
    const leftover = setInterval(() => console.error("rate limit: reading the shared holds failed"), 2);
    try {
      const { errors } = await ownErrors(async () => {
        await sleep(30);
        console.error("scheduler: claiming item 482 failed");
      });
      assert.deepEqual(errors, ["scheduler: claiming item 482 failed"]);
    } finally {
      clearInterval(leftover);
    }
  });
});

test("still passes every error on to the console, and puts console.error back afterwards", async () => {
  const seen: unknown[][] = [];
  const before = console.error;
  console.error = (...args: unknown[]) => void seen.push(args);
  try {
    const patched = console.error;
    await ownErrors(async () => console.error("mine"));
    console.error("after");
    assert.equal(console.error, patched);
    assert.deepEqual(seen, [["mine"], ["after"]]);
  } finally {
    console.error = before;
  }
});

test("puts console.error back when the function throws", async () => {
  const before = console.error;
  await assert.rejects(ownErrors(async () => { throw new Error("tick failed"); }), /tick failed/);
  assert.equal(console.error, before);
});
