import assert from "node:assert/strict";
import { test } from "node:test";
import { exactlyOneCell, type CheckedWorker, type OneCellCheck } from "./one-cell-check.ts";

// A fake of the workers on a clock of the test's own: `at` maps a time on that clock to what happens then.
// `tickEndsAtReal` is when, in the test's real time, the worker's first tick ends, however far its clock has moved:
// a tick waiting on a slow Postgres.
type Fake = { name: string; lock?: boolean; tickedAt?: number; tickEndsAtReal?: number; launches?: [at: number, item: string][] };

function check(fakes: Fake[], over: Partial<OneCellCheck> = {}) {
  let now = 0;
  let waited = 0;
  let real = 0;
  const workers: CheckedWorker[] = fakes.map((f) => ({
    name: f.name,
    launched: () => (f.launches ?? []).filter(([at]) => at <= now).map(([, item]) => item),
    ticked: () => (f.tickedAt !== undefined && f.tickedAt <= now) || (f.tickEndsAtReal !== undefined && f.tickEndsAtReal <= real),
    holdsLock: async () => f.lock ?? false,
  }));
  const c: OneCellCheck = {
    item: "id-a", label: "A", workers, limitMs: 30_000,
    async wait(ms) {
      now += ms;
      waited += ms;
    },
    async pause(ms) {
      real += ms;
    },
    tickWaitMs: 10_000,
    ...over,
  };
  return { c, waited: () => waited, real: () => real };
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

test("one worker launching two cells for the item fails it", async () => {
  const { c } = check(three({ lock: true, tickedAt: 0, launches: [[0, "id-a"], [0, "id-a"]] }));
  await assert.rejects(exactlyOneCell(c), (e: Error) => {
    assert.match(e.message, /two cells started for item "A"/);
    assert.match(e.message, /the first worker launched two cells for item "A"/);
    return true;
  });
});

test("a lock holder whose first tick is still waiting on Postgres is waited for in real time before the limit counts down", async () => {
  // Its cell starts only once its first tick has ended, a while after the check began, and moving its clock doesn't hurry that.
  const fakes = three({ lock: true, tickEndsAtReal: 4_000 });
  const { c, waited, real } = check(fakes);
  const first = c.workers[0];
  c.workers = [{ ...first, launched: () => (first.ticked() ? ["id-a"] : []) }, ...c.workers.slice(1)];
  assert.deepEqual(await exactlyOneCell(c), { by: "first" });
  assert.equal(real(), 4_000);
  assert.ok(waited() < c.limitMs, `it waited ${waited()} ms of the workers' time`);
});

test("the wait for a first tick is bounded, and the check then fails at its limit", async () => {
  const { c, waited, real } = check(three({ lock: true }), { tickWaitMs: 3_000 });
  await assert.rejects(exactlyOneCell(c), /the first worker had not ticked/);
  assert.equal(real(), 3_000);
  assert.equal(waited(), 30_000);
});

test("with no worker holding the lock the check doesn't wait for a first tick", async () => {
  const { c, real } = check(three({}), { limitMs: 2_000 });
  await assert.rejects(exactlyOneCell(c), /none of the three workers held the worker lock/);
  assert.equal(real(), 0);
});
