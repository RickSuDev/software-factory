// #893: who has the WIP slot an item whose CI wait has ended couldn't take.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeRepoHost } from "../adapters/fake.ts";
import { overdueItems } from "../store/ci-wait-overdue.ts";
import { dbTest, startTestDb } from "../store/test-db.ts";
import { claimedVia, reportOverdueWaits, slotReasons, type Running, type Via } from "./overdue-ci.ts";

const runs = (ext: string, o: Partial<Running> = {}): Running => ({ id: ext, ext, pr: false, lentBy: null, ...o });
const PR = { id: "a", pr: true, prWork: true };
const NEW = { id: "g", pr: false, prWork: false };
const policy = { wip: 2, openPrs: 1, capacity: 4 };
const NONE = new Map<string, Via>();
const by = (via: Via, ...ids: string[]) => new Map(ids.map((id) => [id, via] as const));
const first = (...ids: string[]) => by("order", ...ids);

test("a PR item names its own borrower alone, not another lender's or a PR item in its own slot", () => {
  assert.deepEqual(slotReasons(PR, [runs("2", { lentBy: "a" }), runs("3", { pr: true })], NONE, policy), ["Its kept slot is lent to #2"]);
});
test("with no loan of its own, it names what runs without a PR, and the PR items only when nothing else does", () => {
  assert.deepEqual(slotReasons(PR, [runs("2"), runs("3", { pr: true })], NONE, policy), ["Its kept slot is taken by #2"]);
  assert.deepEqual(slotReasons(PR, [runs("3", { pr: true }), runs("4", { pr: true })], NONE, policy), ["Its kept slot is taken by #3 and #4"]);
  assert.deepEqual(slotReasons(PR, [runs("2", { lentBy: "b" }), runs("4", { lentBy: "c" })], NONE, policy), ["Its kept slot is taken by #2 and #4"]);
});
test("an item the tick claimed into the last slot is ahead in the claim order", () => {
  assert.deepEqual(slotReasons(PR, [runs("3", { pr: true }), runs("4", { pr: true })], first("4"), policy), ["#4 is ahead of it in the claim order"]);
});
test("what runs without a PR has the kept slot, whatever the tick claimed into the others", () => {
  const ahead = "#4 is ahead of it in the claim order";
  const claimed = runs("4", { pr: true });
  assert.deepEqual(slotReasons(PR, [runs("2"), claimed], first("4"), policy), ["Its kept slot is taken by #2", ahead]);
  assert.deepEqual(slotReasons(PR, [runs("4")], first("4"), { ...policy, wip: 1 }), [ahead], "an item the tick claimed is named once");
  assert.deepEqual(slotReasons(PR, [runs("2", { lentBy: "b" }), claimed], first("4"), policy), [ahead], "a borrower is in its lender's slot");
  assert.deepEqual(slotReasons(PR, [runs("2", { lentBy: "4" }), claimed], first("4"), policy), ["Its kept slot is taken by #2", ahead], "unless its lender runs in another");
});
test("an item without a PR has every slot and review capacity as reasons, and PR work isn't held by capacity", () => {
  const full = { wip: 1, openPrs: 4, capacity: 4 };
  assert.deepEqual(slotReasons(NEW, [runs("2")], NONE, full), ["Every WIP slot is taken, by #2", "The open factory PRs are at review capacity, 4 of 4"]);
  assert.deepEqual(slotReasons({ ...NEW, prWork: true }, [runs("2")], NONE, full), ["Every WIP slot is taken, by #2"]);
});
test("a claimed item is ahead only when it sorts ahead, in the PR work's own order when both are PR work", () => {
  const order = { queue: ["g", "p", "a", "h"], prWork: ["a", "p", "d"] };
  assert.equal(claimedVia("h", "g", order, []), "order");
  assert.equal(claimedVia("g", "h", order, []), "other");
  assert.equal(claimedVia("g", "p", order, []), "kept");
  assert.equal(claimedVia("h", "p", order, ["p"]), "order");
  assert.equal(claimedVia("g", "p", order, ["p"]), "returned");
  assert.equal(claimedVia("p", "a", order, []), "order", "p comes first only in the whole queue");
  assert.equal(claimedVia("a", "p", order, ["p"]), "returned");
  assert.equal(claimedVia("g", "p", { queue: [], prWork: [] }, []), "other", "with no order read, none is called ahead");
});
test("an item claimed past this one is named by how it got its slot, never as ahead of it", () => {
  const one = { ...policy, wip: 1 };
  const pr = (ext: string) => runs(ext, { pr: true });
  const slot = "Every WIP slot is taken, by #4";
  assert.deepEqual(slotReasons(NEW, [pr("4")], by("kept", "4"), one), [slot, "The free WIP slot was kept for #4, which has an open factory PR"]);
  assert.deepEqual(slotReasons(NEW, [runs("4")], by("kept", "4"), one), [slot, "The free WIP slot was kept for #4, which an item with an open factory PR depends on"]);
  assert.deepEqual(slotReasons(NEW, [pr("3"), pr("4")], by("kept", "3", "4"), policy),
    ["Every WIP slot is taken, by #3 and #4", "The free WIP slots were kept for #3 and #4, which have open factory PRs"]);
  assert.deepEqual(slotReasons(NEW, [runs("4", { lentBy: "b" })], by("other", "4"), one), [slot]);
  assert.deepEqual(slotReasons(PR, [pr("4")], by("returned", "4"), one), ["#4 took back the WIP slot it had lent"]);
  assert.deepEqual(slotReasons(PR, [pr("4")], by("other", "4"), one), ["Its kept slot is taken by #4"]);
});
test("a free slot is no reason", () => {
  assert.deepEqual(slotReasons(PR, [runs("2", { lentBy: "b" })], first("2"), policy), []);
});
test("a free slot kept for an item that can't be claimed names that item, beside what has the other slots", () => {
  const kept = "The free WIP slot is kept for #5, which can't be claimed now";
  assert.deepEqual(slotReasons(NEW, [], NONE, { ...policy, wip: 1 }, ["5"]), [kept]);
  assert.deepEqual(slotReasons(NEW, [runs("2")], NONE, policy, ["5"]), ["The other WIP slots are taken, by #2", kept]);
  assert.deepEqual(slotReasons(PR, [runs("2")], NONE, policy, ["5"]), ["Its kept slot is taken by #2", kept]);
  assert.deepEqual(slotReasons(PR, [runs("3", { pr: true })], NONE, policy, ["5"]), [kept], "a PR item in its own slot took no other");
  assert.deepEqual(slotReasons(NEW, [], NONE, policy, ["5", "6"]), ["The free WIP slots are kept for #5 and #6, which can't be claimed now"]);
  assert.deepEqual(slotReasons(NEW, [], NONE, policy, ["5"]), [], "a slot no item keeps is free too");
});

test("an overdue item short of its data has that as its reason (#1731)", dbTest, async () => {
  const db = await startTestDb();
  try {
    const id = async (sql: string, args: unknown[] = []) => (await db.pool.query<{ id: string }>(`${sql} returning id`, args)).rows[0]!.id;
    const source = await id("insert into backlog_source (adapter, url) values ('fake', 'overdue-data')");
    const repo = await id("insert into repo (host_adapter, url) values ('fake', 'https://github.com/acme/shop')");
    const item = await id("insert into item (source_id, external_id, title, state, waits_for_data) values ($1, '501', 't', 'Queued', $2)",
      [source, JSON.stringify([{ externalId: "400", repo: "acme/shop", have: 12, need: 20, what: "red attempts" }])]);
    await id("insert into run (item_id, repo_id, next_stage) values ($1, $2, 'green')", [item, repo]);
    const wait = await id("insert into event (item_id, actor, actor_id, kind, payload) values ($1, 'system', 't', 'transition', $2)",
      [item, { event: "ci_pending", sha: "c1", since: "2026-12-06T09:00:00Z", capMinutes: 60 }]);
    await reportOverdueWaits(
      { pool: db.pool, repoHost: fakeRepoHost(), now: new Date("2026-12-06T12:00:00Z"), killFlag: false, hold: null, readsHeld: false },
      { before: new Set([wait]), claimed: [], halted: false }, { actor: "system", actorId: "t" });
    assert.deepEqual((await overdueItems(db.pool)).get(item)?.reasons, ["Waits for data from #400: 12 of 20 red attempts"]);
  } finally {
    await db.stop();
  }
});
