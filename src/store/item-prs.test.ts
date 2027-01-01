import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { itemPrs } from "./item-prs.ts";
import { dbTest, startTestDb } from "./test-db.ts";

describe("itemPrs (#717)", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  let source: string;
  let n = 0;
  const item = async () =>
    (await db.pool.query<{ id: string }>("insert into item (source_id, external_id, title, state) values ($1, $2, 't', 'InProgress') returning id", [source, String(++n)])).rows[0].id;
  const url = (pr: number) => `https://github.com/acme/widgets/pull/${pr}`;
  const run = (itemId: string, number: number, pr: number | null, address: string | null, ended: boolean) =>
    db.pool.query(
      "insert into run (item_id, run_number, pr_number, pr_url, ended_at) values ($1, $2, $3, $4, case when $5 then now() end)", [itemId, number, pr, address, ended]);

  before(async () => {
    db = await startTestDb();
    source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit') returning id")).rows[0].id;
  });
  after(async () => {
    await db?.stop();
  });

  test("gives each item the PR of its own newest run with one, whether that run is open or has ended", async () => {
    const [open, ended, two] = [await item(), await item(), await item()];
    await run(open, 1, 1, url(1), false);
    await run(ended, 1, 2, url(2), true);
    await run(two, 2, 4, url(4), true);
    await run(two, 1, 3, url(3), true);
    const got = await itemPrs(db.pool, [open, ended, two]);
    assert.deepEqual([open, ended, two].map((id) => got.get(id)), [1, 2, 4].map((pr) => ({ pr_number: pr, pr_url: url(pr) })));
  });

  test("looks past a newer run that has opened no PR", async () => {
    const id = await item();
    await run(id, 1, 5, url(5), true);
    await run(id, 2, null, null, false);
    assert.deepEqual((await itemPrs(db.pool, [id])).get(id), { pr_number: 5, pr_url: url(5) });
  });

  test("gives a newest PR with no address as it is, not an older run's PR in its place", async () => {
    const id = await item();
    await run(id, 1, 6, url(6), true);
    await run(id, 2, 7, null, false);
    assert.deepEqual((await itemPrs(db.pool, [id])).get(id), { pr_number: 7, pr_url: null });
  });

  test("holds nothing for an item whose runs never opened a PR, or that has no run", async () => {
    const [ran, never] = [await item(), await item()];
    await run(ran, 1, null, null, true);
    assert.equal((await itemPrs(db.pool, [ran, never])).size, 0);
    assert.equal((await itemPrs(db.pool, [])).size, 0);
  });
});
