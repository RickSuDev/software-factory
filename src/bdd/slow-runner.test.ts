import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSlow, readSlowed, slowDown, slowedNote } from "../../features/support/slow-runner.ts";

test("a slow runner is read from <stopMs>/<everyMs>, and only when it leaves the process some time to run", () => {
  assert.deepEqual(parseSlow("100/200"), { stopMs: 100, everyMs: 200 });
  for (const v of [undefined, "", "100", "200/100", "100/100", "0/200", "a/b"]) assert.equal(parseSlow(v), undefined, String(v));
});

test("a run's note of how it was slowed reads back as it was written", () => {
  const s = { stopMs: 100, everyMs: 200, pauses: 12, ranMs: 2_450, stalls: 11 };
  assert.deepEqual(readSlowed(`progress dots...${slowedNote(s)}\n`), s);
});

test("this process, slowed for 100 ms out of every 200, is kept from running once every 200 ms and its event loop stalls", async () => {
  const slowing = slowDown(process.pid, { stopMs: 100, everyMs: 200 });
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  const s = await slowing.stop();
  assert.ok(s, "the slowing said nothing of how it went");
  assert.deepEqual([s.stopMs, s.everyMs], [100, 200]);
  assert.ok(s.ranMs >= 1_900 && s.ranMs < 3_000, `it ran for ${s.ranMs} ms`);
  const due = Math.floor(s.ranMs / 200);
  assert.ok(s.pauses >= Math.floor(due * 0.9) && s.pauses <= due + 1, `${s.pauses} pauses in ${s.ranMs} ms`);
  assert.ok(s.stalls >= Math.ceil(s.pauses / 2), `${s.stalls} stalls in ${s.pauses} pauses`);
});

test("once stopped, the process runs on unslowed", async () => {
  const slowing = slowDown(process.pid, { stopMs: 100, everyMs: 200 });
  await new Promise((resolve) => setTimeout(resolve, 500));
  await slowing.stop();
  let worst = 0;
  let last = Date.now();
  const timer = setInterval(() => {
    const t = Date.now();
    worst = Math.max(worst, t - last);
    last = t;
  }, 5);
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  clearInterval(timer);
  assert.ok(worst < 80, `the event loop still stood still for ${worst} ms`);
});
