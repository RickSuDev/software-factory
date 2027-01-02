// #1731: when a data collection PBI's count starts, and what it counts.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { headWaits } from "./ci-wait.ts";
import { amountHeldTo, blockerWaits, COMMIT_REREAD_MS, dataWait, dropReopened, startCount, uncounted, type CountingDeps, type DataIssue } from "./data-count.ts";
import { withTx } from "./db.ts";
import { claimNext, factoryQueue, prWork } from "./items.ts";
import { prWaits } from "./pr-gone.ts";
import { dbTest, startTestDb } from "./test-db.ts";

const REPO = "acme/factory";
const T0 = new Date("2026-12-05T12:00:00Z");
const later = (ms: number) => new Date(T0.getTime() + ms);
const closed = (externalId: string, line: string, more: Partial<DataIssue> = {}): DataIssue =>
  ({ externalId, repo: REPO, open: false, closedAs: "completed", labels: ["Data-Collection"], body: `## Enough data\n\n${line}\n`, ...more });

test("amountHeldTo holds only to a closed, completed data collection issue with an amount", () => {
  assert.equal(amountHeldTo(closed("1", "7 days"))?.need, 7);
  assert.equal(amountHeldTo(closed("1", "7 days", { closedAs: undefined }))?.need, 7, "a close with no recorded reason counts as completed");
  for (const other of [{ open: true }, { closedAs: "not_planned" as const }, { closedAs: "duplicate" as const }, { labels: [] }, { body: "" }]) {
    assert.equal(amountHeldTo(closed("1", "7 days", other)), null, JSON.stringify(other));
  }
});

describe("the count of a data collection PBI", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  let source: string;
  let repos: Record<string, string>;
  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db?.stop();
  });
  beforeEach(async () => {
    await db.pool.query("truncate item, backlog_source, repo cascade");
    source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit') returning id")).rows[0].id;
    repos = {};
    for (const r of [REPO, "acme/shop"]) {
      repos[r] = (await db.pool.query<{ id: string }>("insert into repo (host_adapter, url) values ('fake', $1) returning id", [`https://github.com/${r}`])).rows[0].id;
    }
  });

  async function item(ext: string, state: string, merge?: string, repo = REPO): Promise<string> {
    const id = (await db.pool.query<{ id: string }>(
      "insert into item (source_id, external_id, title, state, repo, data_collection_label) values ($1, $2, $2, $3, $4, true) returning id", [source, ext, state, repo],
    )).rows[0].id;
    if (merge) {
      await db.pool.query(
        "insert into run (item_id, run_number, next_stage, config_sha, sop_version, scenarios_sha, repo_id, merge_sha) values ($1, 1, 'green', 'c', 's', 'x', $2, $3)", [id, repos[repo], merge]);
    }
    return id;
  }
  /** A factory running `sha`, or nothing it can tell, over the commits `holds` lists. */
  const deps = (sha: string | null, holds: string[] = [], now = T0): CountingDeps => ({
    pool: db.pool, sourceId: source, now: () => now, factory: { repo: "Acme/Factory", commit: async () => (sha ? { sha } : null) },
    repoHost: { holdsCommit: async (_r, _s, ancestor) => holds.includes(ancestor) },
  });
  const since = async (ext: string) =>
    (await db.pool.query<{ since: Date }>("select since from data_count where external_id = $1", [ext])).rows[0]?.since;
  const start = (d: CountingDeps, externalId: string, closedToo = false, repo = REPO) => startCount(d, { externalId, repo }, closedToo);

  test("starts only once the PBI is Done and the running commit holds its merge, and never again", async () => {
    const id = await item("400", "Accepted", "m1");
    await start(deps("run", ["m1"]), "400", true);
    assert.equal(await since("400"), undefined, "it isn't Done");
    await db.pool.query("update item set state = 'Done' where id = $1", [id]);
    await start(deps("old"), "400");
    await start(deps(null), "400");
    assert.equal(await since("400"), undefined, "the running commit doesn't hold the merge, or isn't known");
    assert.deepEqual(await uncounted(db.pool, source), [{ externalId: "400", repo: REPO }]);
    await start(deps("run", ["m1"]), "400");
    assert.deepEqual(await since("400"), T0);
    assert.deepEqual(await uncounted(db.pool, source), []);
    await start(deps("m1", [], later(1000)), "400");
    assert.deepEqual(await since("400"), T0);
  });

  test("a split PBI waits for each child's merge, and one in another repo for no commit", async () => {
    const parent = await item("400", "Done");
    await item("401", "Done", "m1");
    await item("402", "Done", "m2");
    for (const [n, ext] of ["401", "402"].entries()) {
      await db.pool.query("insert into split_child (parent_id, position, external_id, title, url) values ($1, $2, $3, 't', 'u')", [parent, n, ext]);
    }
    await start(deps("run", ["m1"]), "400");
    assert.equal(await since("400"), undefined);
    await start(deps("run", ["m1", "m2"]), "400");
    assert.deepEqual(await since("400"), T0);
    await item("500", "Done", "m9", "acme/shop");
    await start(deps(null), "500", false, "acme/shop");
    assert.deepEqual(await since("500"), T0);
  });

  test("one a person finished by hand starts once its issue is closed as completed", async () => {
    await item("400", "Abandoned");
    for (const ext of ["400", "999"]) {
      await start(deps("run"), ext);
      assert.equal(await since(ext), undefined);
      await start(deps("run"), ext, true);
      assert.deepEqual(await since(ext), T0);
    }
  });

  test("one held on another board starts by that board's item, not as one finished by hand", async () => {
    const other = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'other') returning id")).rows[0].id;
    const id = await item("400", "Accepted", "m1");
    const from = (d: CountingDeps) => start({ ...d, sourceId: other }, "400", true);
    await from(deps("run", ["m1"]));
    assert.equal(await since("400"), undefined, "it isn't Done on its own board");
    await db.pool.query("update item set state = 'Done' where id = $1", [id]);
    await from(deps("old"));
    assert.equal(await since("400"), undefined, "the running commit doesn't hold the merge");
    await from(deps("run", ["m1"]));
    assert.deepEqual(await since("400"), T0);
  });

  test("a Failed one starts once its issue is closed as completed and the running commit holds its merge", async () => {
    await item("400", "Failed", "m1");
    await start(deps("run", ["m1"]), "400");
    await start(deps("old"), "400", true);
    assert.equal(await since("400"), undefined);
    await start(deps("run", ["m1"]), "400", true);
    assert.deepEqual(await since("400"), T0);
  });

  const DAY = 86_400_000;
  /** One poll's read of issue 400 as a blocker of an item. */
  const readAs = (open: boolean, now: Date, line = "7 days") => {
    const d = deps("run", ["m1"], now);
    return blockerWaits(db.pool, d.now, d)(closed("400", line, { open }));
  };

  test("one closed by mistake and reopened starts a new count once it's closed again", async () => {
    const id = await item("400", "Abandoned");
    await readAs(false, T0);
    assert.deepEqual(await since("400"), T0);
    for (const ms of [1000, 2000]) {
      assert.equal(await readAs(true, later(ms)), null);
      assert.equal(await since("400"), undefined, "an open one has no count");
    }
    await db.pool.query("update item set state = 'Done' where id = $1", [id]);
    await db.pool.query("insert into run (item_id, run_number, next_stage, config_sha, sop_version, scenarios_sha, repo_id, merge_sha) values ($1, 1, 'green', 'c', 's', 'x', $2, 'm1')", [id, repos[REPO]]);
    assert.equal((await readAs(false, later(30 * DAY)))?.have, 0);
    assert.equal((await readAs(false, later(31 * DAY)))?.have, 1, "a later poll keeps the count");
  });

  for (const [line, what] of [["1 finished items", "its own move to Done"], ["1 red attempts", "an attempt that ended before it was Done"], ["1 days", "a day that passed before it was Done"]]) {
    test(`one that reaches Done while the poll runs starts its count then, without ${what}`, async () => {
      const id = await item("400", "Accepted", "m1");
      const run = (await db.pool.query<{ id: string }>("select id from run where item_id = $1", [id])).rows[0].id;
      let now = T0;
      const d = { ...deps("run", ["m1"]), now: () => now };
      const waitOf = blockerWaits(db.pool, d.now, d);
      const doneAt = later(2 * DAY);
      await db.pool.query("insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at) values ($1, 'red', 1, 'passed', $2, $3)", [run, T0, later(DAY)]);
      await db.pool.query("update item set state = 'Done' where id = $1", [id]);
      await db.pool.query(
        "insert into event (item_id, actor, actor_id, kind, payload, at) values ($1, 'system', 'unit', 'transition', $2, $3)", [id, JSON.stringify({ from: "Accepted", to: "Done" }), doneAt]);
      now = later(2 * DAY + 1);
      assert.equal((await waitOf(closed("400", line)))?.have, 0);
      assert.deepEqual(await since("400"), now);
      const started = now;
      now = later(2 * DAY + 1000);
      assert.equal((await blockerWaits(db.pool, d.now, d)(closed("400", line)))?.have, 0, "the next poll finds the same");
      assert.deepEqual(await since("400"), started);
    });
  }

  test("one that closes between two dependents' reads in one poll holds the second to its data", async () => {
    await item("400", "Done", "m1");
    const d = deps("run", ["m1"]);
    const waitOf = blockerWaits(db.pool, d.now, d);
    assert.equal(await waitOf(closed("400", "20 red attempts", { open: true })), null, "an open one blocks by itself");
    assert.deepEqual(await waitOf(closed("400", "20 red attempts")), { externalId: "400", repo: REPO, have: 0, need: 20, what: "red attempts" });
    assert.deepEqual(await since("400"), T0);
  });

  test("one with no item that is reopened loses its count, whatever its amount", async () => {
    await readAs(false, T0);
    await readAs(true, later(1000), "soon");
    assert.equal(await since("400"), undefined);
  });

  test("a Done one keeps its count when its issue is reopened", async () => {
    await item("400", "Done", "m1");
    await readAs(false, T0);
    await readAs(true, later(1000));
    await dropReopened(db.pool, () => true);
    assert.deepEqual(await since("400"), T0);
  });

  test("with no item waiting, a count goes once the factory is at work on the PBI again or its issue is read as open", async () => {
    const id = await item("400", "Abandoned");
    await item("401", "Failed");
    for (const ext of ["400", "401", "999"]) await start(deps("run"), ext, true);
    await dropReopened(db.pool, () => false);
    for (const ext of ["400", "401", "999"]) assert.deepEqual(await since(ext), T0, "it's still closed");
    await db.pool.query("update item set state = 'Eligible' where id = $1", [id]);
    for (let pass = 0; pass < 2; pass++) {
      await dropReopened(db.pool, (p) => p.externalId === "401" && p.repo === REPO);
      assert.deepEqual([await since("400"), await since("401"), await since("999")], [undefined, undefined, T0]);
    }
  });

  test("one with a merge doesn't start while the factory's repo is unknown", async () => {
    await item("400", "Done", "m1");
    await start({ ...deps("m1"), factory: { repo: null, commit: async () => ({ sha: "m1" }) } }, "400", true);
    assert.equal(await since("400"), undefined);
  });

  test("a poll works out each blocker once, and GitHub is asked about a commit and a merge once an hour until it says yes", async () => {
    await item("400", "Done", "m1");
    const memo: CountingDeps["memo"] = new Map();
    let asked = 0;
    let holds = false;
    const poll = async (ms: number) => {
      const d: CountingDeps = { ...deps("run", [], later(ms)), memo, repoHost: { holdsCommit: async () => { asked++; return holds; } } };
      let commits = 0;
      d.factory = { repo: REPO, commit: async () => { commits++; return { sha: "run" }; } };
      const waitOf = blockerWaits(db.pool, d.now, d);
      const waits = [await waitOf(closed("400", "7 days")), await waitOf(closed("400", "7 days", { repo: "Acme/Factory" }))];
      assert.deepEqual(waits.map((w) => w?.have), [0, 0]);
      assert.equal(commits, 1, "the second dependent reuses the first one's answer");
    };
    await poll(0);
    await poll(COMMIT_REREAD_MS - 1);
    assert.equal(asked, 1);
    assert.equal(await since("400"), undefined);
    holds = true;
    await poll(COMMIT_REREAD_MS);
    assert.equal(asked, 2);
    assert.deepEqual(await since("400"), later(COMMIT_REREAD_MS));
    await db.pool.query("delete from data_count");
    await poll(3 * COMMIT_REREAD_MS);
    assert.equal(asked, 2, "a yes is never asked again");
  });

  test("counts nothing before it starts, then attempts, finished items and days after it", async () => {
    const id = await item("400", "Done", "m1");
    const run = (await db.pool.query<{ id: string }>("select id from run where item_id = $1", [id])).rows[0].id;
    const attempt = (stage: string, n: number, ended: Date | null, status = "passed") => db.pool.query(
      "insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at) values ($1, $2, $3, $6, $4, $5)", [run, stage, n, T0, ended, status]);
    await attempt("red", 1, T0);
    await attempt("red", 2, later(1));
    await attempt("red", 3, null);
    await attempt("green", 1, later(1));
    const have = async (line: string, now = later(1000)) => (await dataWait(db.pool, closed("400", line), now))?.have;
    assert.equal(await have("9 red attempts"), 0);
    await start(deps("m1"), "400");
    assert.equal(await have("9 red attempts"), 1);
    assert.equal(await have("1 red attempts"), undefined);
    await attempt("red", 4, later(2), "stopped");
    assert.equal(await have("9 red attempts"), 1, "a stopped attempt neither passed nor failed");
    await attempt("red", 5, later(3), "failed");
    assert.equal(await have("9 red attempts"), 2);

    const moved = (itemId: string, to: string, at: Date) => db.pool.query(
      "insert into event (item_id, actor, actor_id, kind, payload, at) values ($1, 'system', 'unit', 'transition', $2, $3)", [itemId, JSON.stringify({ from: "Accepted", to }), at]);
    await moved(id, "Done", T0);
    const other = await item("401", "Done");
    await moved(other, "Done", later(1));
    await moved(other, "Done", later(2));
    await moved(await item("402", "Abandoned"), "Abandoned", later(1));
    assert.equal(await have("9 finished items"), 1, "an item counts once");

    assert.equal(await have("7 days", later(7 * 86_400_000 - 1)), 6);
    assert.equal(await have("7 days", later(7 * 86_400_000)), undefined);
  });

  test("an item short of its data isn't claimed, and one with a PR keeps no slot for it", async () => {
    const id = await item("501", "Queued");
    await db.pool.query(
      "insert into run (item_id, run_number, next_stage, config_sha, sop_version, scenarios_sha, repo_id, pr_number) values ($1, 1, 'address', 'c', 's', 'x', $2, 7)", [id, repos[REPO]]);
    const wait = { externalId: "400", repo: REPO, have: 1, need: 2, what: "red attempts" };
    await db.pool.query("update item set waits_for_data = $2 where id = $1", [id, JSON.stringify([wait])]);
    const claim = () => withTx(db.pool, (c) => claimNext(c, "scheduler", T0));
    assert.deepEqual((await factoryQueue(db.pool)).map((r) => r.waits_for_data), [[wait]]);
    assert.equal((await prWork(db.pool))[0].keeps, false);
    assert.deepEqual([await prWaits(db.pool), await headWaits(db.pool)], [[], []], "its PR and CI aren't read");
    assert.equal(await claim(), null);
    await db.pool.query("update item set waits_for_data = '[]' where id = $1", [id]);
    assert.equal((await prWork(db.pool))[0].keeps, true);
    assert.deepEqual([(await prWaits(db.pool)).map((w) => w.itemId), (await headWaits(db.pool)).map((w) => w.itemId)], [[id], [id]]);
    assert.equal((await claim())?.itemId, id);
  });
});
