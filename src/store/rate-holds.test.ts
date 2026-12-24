import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { pgHoldStore } from "./rate-holds.ts";
import { dbTest, startTestDb } from "./test-db.ts";

// #826: the rate-limit holds every process keeps to.
describe("the shared rate-limit holds", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db.stop();
  });
  const at = (hhmm: string) => new Date(`2026-12-24T${hhmm}:00Z`);

  test("keeps the later hold of a key, and loads only the holds still to end", async () => {
    const store = pgHoldStore(db.pool);
    await store.save({ installation: "826", until: at("14:30"), remaining: 0, limit: 5000 });
    await store.save({ installation: "826", until: at("14:05"), remaining: 4200, limit: 5000 });
    await store.save({ installation: "board:octo", until: at("14:02"), remaining: null, limit: null });
    assert.deepEqual(await store.load(at("14:00")), [
      { installation: "826", until: at("14:30"), remaining: 0, limit: 5000 },
      { installation: "board:octo", until: at("14:02"), remaining: null, limit: null },
    ].sort((a, b) => (a.installation < b.installation ? -1 : 1)));
    assert.deepEqual((await store.load(at("14:10"))).map((h) => h.installation), ["826"]);
  });
});
