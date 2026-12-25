import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeClock } from "../clock.ts";
import { LEAST_LIMIT_MS, tryWaitFor, waitFor, waitForSettled } from "./wait.ts";

const start = new Date("2026-12-25T00:00:00Z");
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r));
};
/** Follows how `p` settles. */
function follow(p: Promise<unknown>) {
  const s: { state: "waiting" | "passed" | "failed"; error?: Error } = { state: "waiting" };
  p.then(() => void (s.state = "passed"), (e: Error) => void Object.assign(s, { state: "failed", error: e }));
  return s;
}

test("waitFor passes once the thing holds, 59 seconds in by the real clock", async () => {
  const clock = fakeClock(start);
  const s = follow(waitFor("it holds", () => clock.now().getTime() - start.getTime() >= 59_000, { clock }));
  await clock.advance(58_000);
  await settle();
  assert.equal(s.state, "waiting");
  await clock.advance(1_000);
  await settle();
  assert.equal(s.state, "passed");
  assert.equal(clock.pending(), 0, "the helper left a timer set");
});

test("waitFor gives up at its limit, naming what it waited for, and leaves no timer", async () => {
  const clock = fakeClock(start);
  const s = follow(waitFor("the worker took the lock", () => false, { clock, limitMs: 90_000 }));
  await clock.advance(89_999);
  await settle();
  assert.equal(s.state, "waiting");
  await clock.advance(1);
  await settle();
  assert.equal(s.state, "failed");
  assert.match(s.error!.message, /timed out after 90 seconds waiting until the worker took the lock/);
  assert.equal(clock.pending(), 0);
});

test("waitFor refuses a limit under the least limit before it checks at all", async () => {
  let checks = 0;
  await assert.rejects(
    waitFor("the worker exited", () => (checks++, true), { limitMs: 30_000 }),
    /the limit of 30 seconds is under the least limit of 60 seconds/,
  );
  assert.equal(checks, 0);
  await assert.rejects(tryWaitFor("x", () => true, { limitMs: LEAST_LIMIT_MS - 1 }), /under the least limit/);
});

test("waitFor gives up once a worker's fake clock passes its fake limit, the real clock standing still", async () => {
  const real = fakeClock(start);
  const worker = fakeClock(start);
  const s = follow(waitFor("late", () => worker.now().getTime() - start.getTime() >= 15_000, { clock: real, fake: { clock: worker, limitMs: 10_000 } }));
  await worker.advance(10_000);
  await settle();
  assert.equal(s.state, "failed");
  assert.match(s.error!.message, /10 seconds of a worker's own fake time waiting until late/);
  assert.equal(real.pending() + worker.pending(), 0);
});

test("waitFor runs `between` in place of its own pause", async () => {
  let n = 0;
  await waitFor("three betweens", () => n >= 3, { between: async () => void n++ });
  assert.equal(n, 3);
});

test("tryWaitFor answers false at its limit, and waitForSettled waits for a promise", async () => {
  const clock = fakeClock(start);
  let answer: boolean | undefined;
  void tryWaitFor("never", () => false, { clock }).then((a) => (answer = a));
  await clock.advance(LEAST_LIMIT_MS);
  await settle();
  assert.equal(answer, false);
  assert.equal(await tryWaitFor("now", () => true), true);
  await waitForSettled("a rejected promise", Promise.reject(new Error("no")));
});

test("tryWaitFor lets an error from its check through, in place of answering false", async () => {
  await assert.rejects(tryWaitFor("x", () => { throw new Error("db down"); }), /db down/);
  await assert.rejects(tryWaitFor("x", async () => { throw new Error("aspire failed"); }), /aspire failed/);
});
