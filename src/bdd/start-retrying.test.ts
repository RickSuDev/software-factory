import { test } from "node:test";
import assert from "node:assert/strict";
import { startRetrying } from "./start-retrying.ts";

const inUse = (port: number) => Object.assign(new Error(`listen EADDRINUSE: address already in use :::${port}`), { code: "EADDRINUSE" });

function picker(ports: number[]) {
  const picked: number[] = [];
  return { picked, pick: async () => { const p = ports[picked.length]; picked.push(p); return p; } };
}

test("starts on the first port when it is free", async () => {
  const p = picker([1001]);
  const r = await startRetrying({ name: "the API", pick: p.pick, start: async (port) => `up on ${port}` });
  assert.deepEqual(r, { value: "up on 1001", port: 1001 });
  assert.deepEqual(p.picked, [1001]);
});

test("moves to another picked port each time the port is taken", async () => {
  const p = picker([1001, 1002, 1003]);
  const r = await startRetrying({ name: "the API", pick: p.pick, start: async (port) => { if (port < 1003) throw inUse(port); return port; } });
  assert.equal(r.port, 1003);
  assert.deepEqual(p.picked, [1001, 1002, 1003]);
});

test("fails at once, with its reason, when the start fails for another reason", async () => {
  const p = picker([1001, 1002, 1003]);
  await assert.rejects(
    startRetrying({ name: "the API", pick: p.pick, start: async (port) => { if (port === 1001) throw inUse(port); throw new Error("the database refused"); } }),
    (e: Error) => e.message === "the database refused",
  );
  assert.deepEqual(p.picked, [1001, 1002]);
});

test("gives up after 5 taken ports and says the port was in use", async () => {
  const p = picker([1, 2, 3, 4, 5, 6]);
  await assert.rejects(
    startRetrying({ name: "the API", pick: p.pick, start: async (port) => { throw inUse(port); } }),
    (e: Error & { code?: string }) =>
      e.message.startsWith("the API couldn't start: its port was in use on each of the 5 ports it tried (1, 2, 3, 4, 5)") && e.code === "EADDRINUSE",
  );
  assert.deepEqual(p.picked, [1, 2, 3, 4, 5]);
});

test("a failure in the pick itself fails at once", async () => {
  await assert.rejects(startRetrying({ name: "x", pick: async () => { throw new Error("no ports"); }, start: async () => 1 }), /no ports/);
});
