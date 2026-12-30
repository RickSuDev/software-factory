// #879: the read of how an issue closed, and the limit the webhook gives it.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fakeBacklog } from "../adapters/fake.ts";
import { readCloseDetail } from "./close-detail.ts";

const timers = () => process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;

describe("readCloseDetail", () => {
  test("gives the detail of a read that answers in time, and leaves no timer behind", async () => {
    const adapter = { ...fakeBacklog().adapter, readIssue: async () => ({ closed: true, labels: [], closedBy: "maria" }) };
    const before = timers();
    assert.deepEqual(await readCloseDetail(adapter, "7", "o/r", 60_000), { closedBy: "maria" });
    assert.equal(timers(), before);
  });

  test("logs a read that passes its limit and gives none", async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    const adapter = { ...fakeBacklog().adapter, readIssue: () => new Promise<never>(() => {}) };
    assert.deepEqual(await readCloseDetail(adapter, "7", "o/r", 10), {});
    assert.match(String(logged.mock.calls[0].arguments[1]), /no answer within 10 ms/);
  });
});
