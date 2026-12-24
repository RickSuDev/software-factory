import assert from "node:assert/strict";
import { test } from "node:test";
import { exactlyOneCell, type CheckedWorker, type OneCellCheck } from "./one-cell-check.ts";

// A fake of the workers on a clock of the test's own: `at` maps a time on that clock to what happens then.
type Fake = { name: string; lock?: boolean; tickedAt?: number; launches?: [at: number, item: string][] };

function check(fakes: Fake[], over: Partial<OneCellCheck> = {}) {
  let now = 0;
  let waited = 0;
  const workers: CheckedWorker[] = fakes.map((f) => ({
    name: f.name,
    launched: () => (f.launches ?? []).filter(([at]) => at <= now).map(([, item]) => item),
    ticked: () => f.tickedAt !== undefined && f.tickedAt <= now,
    holdsLock: async () => f.lock ?? false,
  }));
  const c: OneCellCheck = {
    item: "id-a", label: "A", workers, limitMs: 30_000,
    async wait(ms) {
      now += ms;
      waited += ms;
    },
    ...over,
  };
  return { c, waited: () => waited };
}

const three = (first: Partial<Fake>, second: Partial<Fake> = {}, third: Partial<Fake> = {}): Fake[] => [
  { name: "first", ...first }, { name: "second", ...second }, { name: "third", ...third },
];

test("a cell that starts late is waited for, and its worker named", async () => {
  const { c } = check(three({ lock: true, tickedAt: 0, launches: [[7_000, "id-a"]] }));
  assert.deepEqual(await exactlyOneCell(c), { by: "first" });
});

test("a cell already started passes without running the workers past a settling wait", async () => {
  const { c, waited } = check(three({}, { lock: true, tickedAt: 0, launches: [[0, "id-a"]] }));
  assert.deepEqual(await exactlyOneCell(c), { by: "second" });
  assert.ok(waited() < c.limitMs, `it waited ${waited()} ms`);
});

test("cells for other items don't count", async () => {
  const { c } = check(three({ lock: true, tickedAt: 0, launches: [[0, "id-b"]] }), { limitMs: 4_000 });
  await assert.rejects(exactlyOneCell(c), /no cell for item "A" had started/);
});

test("two workers launching a cell for the item fail it, naming both and not the third", async () => {
  const { c } = check(three({ lock: true, launches: [[1_000, "id-a"]] }, {}, { launches: [[1_000, "id-a"]] }));
  await assert.rejects(exactlyOneCell(c), (e: Error) => {
    assert.match(e.message, /the first worker launched a cell for item "A"/);
    assert.match(e.message, /the third worker launched a cell for item "A"/);
    assert.doesNotMatch(e.message, /second worker launched/);
    return true;
  });
});

test("a second cell a scheduler tick after the first still fails it", async () => {
  const { c } = check(three({ lock: true, launches: [[1_000, "id-a"]] }, { launches: [[4_000, "id-a"]] }));
  await assert.rejects(exactlyOneCell(c), /the second worker launched a cell for item "A"/);
});

test("no cell by the limit fails it, saying how long it waited, who held the lock and that it had ticked", async () => {
  const { c, waited } = check(three({}, { lock: true, tickedAt: 300 }));
  await assert.rejects(exactlyOneCell(c), (e: Error) => {
    const lines = e.message.split("\n");
    assert.ok(lines.some((l) => /no cell for item "A" had started/.test(l) && /30 seconds/.test(l)), e.message);
    assert.ok(lines.some((l) => /the second worker held the worker lock/.test(l)), e.message);
    assert.ok(lines.some((l) => /the second worker had ticked/.test(l)), e.message);
    assert.doesNotMatch(e.message, /(first|third) worker held/);
    return true;
  });
  assert.equal(waited(), 30_000);
});

test("a lock holder that never ticked is said to have not ticked", async () => {
  const { c } = check(three({ lock: true }), { limitMs: 2_000 });
  await assert.rejects(exactlyOneCell(c), (e: Error) => {
    assert.match(e.message, /the first worker held the worker lock/);
    assert.match(e.message, /the first worker had not ticked/);
    assert.doesNotMatch(e.message, /first worker had ticked/);
    return true;
  });
});

test("no worker holding the lock is said so", async () => {
  const { c } = check(three({ tickedAt: 0 }, { tickedAt: 0 }, { tickedAt: 0 }), { limitMs: 2_000 });
  await assert.rejects(exactlyOneCell(c), /none of the three workers held the worker lock/);
});

test("a limit that isn't a whole number of seconds is given in milliseconds", async () => {
  const { c, waited } = check(three({ lock: true }), { limitMs: 2_500 });
  await assert.rejects(exactlyOneCell(c), /2500 ms/);
  assert.equal(waited(), 2_500);
});
