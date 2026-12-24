import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { GitHubRateLimits, githubOctokit } from "../adapters/github/rate-limit.ts";
import { withTx } from "./db.ts";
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

  test("factory_app, the services' role, can save and load a hold", async () => {
    const c = await db.pool.connect();
    try {
      await c.query("set role factory_app");
      const store = pgHoldStore(c as never);
      await store.save({ installation: "role-check", until: at("23:59"), remaining: 0, limit: 5000 });
      assert.ok((await store.load(at("00:00"))).some((h) => h.installation === "role-check"));
    } finally {
      c.release(true);
    }
  });

  test("as many cell calls as the pool has clients, each asking GitHub inside its transaction, all finish", async () => {
    const limits = new GitHubRateLimits({ log: () => {}, store: pgHoldStore(db.pool) });
    const github = (async () => new Response("{}", { headers: { "content-type": "application/json" } })) as typeof fetch;
    const kit = new (githubOctokit({ limits, installation: "826", fetch: github }))({ auth: "ghs_test" });
    const calls = Promise.all(Array.from({ length: db.pool.options.max ?? 10 }, () => withTx(db.pool, async (c) => {
      await c.query("select 1");
      await kit.request("GET /repos/{owner}/{repo}", { owner: "o", repo: "r" });
    })));
    let timer: NodeJS.Timeout | undefined;
    const done = await Promise.race([calls.then(() => "finished"), new Promise((r) => { timer = setTimeout(r, 15_000, "still waiting after 15 seconds"); })]);
    clearTimeout(timer);
    assert.equal(done, "finished");
  });
});
