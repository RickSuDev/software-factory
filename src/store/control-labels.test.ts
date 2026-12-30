// #1548: what features/pbi-1548-on-hold-and-start-now-labels.feature leaves out of taking labels in and writing them.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { fakeBacklog } from "../adapters/fake.ts";
import { githubBacklog } from "../adapters/github/backlog.ts";
import { labelClock, takeInLabels, writeLabels, type LabelRefusals } from "./control-labels.ts";
import { dbTest, startTestDb } from "./test-db.ts";

describe("the on-hold and start-now labels", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  let backlog: ReturnType<typeof fakeBacklog>;
  let source: string;
  let id: string;

  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db?.stop();
  });
  beforeEach(async () => {
    await db.pool.query(`truncate item, override, "user", backlog_source cascade`);
    source = (await db.pool.query("insert into backlog_source (adapter, url) values ('fake', 'unit') returning id")).rows[0].id;
    await db.pool.query(`insert into "user" (issuer, subject, github_login, role) values ('https://x.test', 'octo', 'Octo', 'operator')`);
    backlog = fakeBacklog();
    await backlog.seed({ externalId: "7" });
    id = (await db.pool.query("insert into item (source_id, external_id, title, state) values ($1, '7', 't', 'Queued') returning id", [source])).rows[0].id;
  });

  const read = async () => [(await backlog.adapter.getItem("7"))!];
  const takeIn = async (board?: Awaited<ReturnType<typeof read>>, began?: string) =>
    takeInLabels({ pool: db.pool, adapter: backlog.adapter, sourceId: source, began: began ?? await labelClock(db.pool) }, board ?? await read());
  const write = (stop?: () => boolean) => writeLabels({ pool: db.pool, backlogFor: () => backlog.adapter, ...(stop ? { stop } : {}) });
  const row = async () => (await db.pool.query("select held, on_hold_label, start_now_label from item where id = $1", [id])).rows[0];
  const overrides = async () => (await db.pool.query(
    `select o.kind, o.reason, u.github_login as by, c.github_login as cleared_by, o.cleared_cause from override o join "user" u on u.id = o.created_by
     left join "user" c on c.id = o.cleared_by where target_id = $1 order by o.created_at`, [id])).rows;

  test("an operator's label counts whatever the case of the label or the login, and records who set and cleared it", async () => {
    backlog.setLabel("7", "Start-Now", true, "octo");
    await takeIn();
    assert.deepEqual(await overrides(), [{ kind: "start_now", reason: "start-now label added on GitHub", by: "Octo", cleared_by: null, cleared_cause: null }]);
    backlog.setLabel("7", "Start-Now", false, "OCTO");
    await takeIn();
    assert.deepEqual(await overrides(), [{
      kind: "start_now", reason: "start-now label added on GitHub", by: "Octo", cleared_by: "Octo", cleared_cause: "start-now label removed on GitHub",
    }]);
  });

  test("a read older than the label's last change waits for the next poll", async () => {
    backlog.setLabel("7", "on-hold", true, "octo");
    const old = await read();
    backlog.setLabel("7", "on-hold", false, "sam");
    await takeIn(old);
    assert.deepEqual(await row(), { held: false, on_hold_label: false, start_now_label: false });
    assert.deepEqual(await overrides(), []);
  });

  // labelClock's time `minutes` from now, as a poll that begins then takes it.
  const later = async (minutes: number) =>
    (await db.pool.query("select (clock_timestamp() + $1 * interval '1 minute')::text as at", [minutes])).rows[0].at as string;

  test("a label that went with no event, as when it's deleted from the repo, is put back once the events have settled", async () => {
    await db.pool.query("update item set held = true where id = $1", [id]);
    await write();
    const { labelChanges } = backlog.adapter;
    const written = await labelChanges("7");
    let asked = 0;
    backlog.adapter.labelChanges = async () => { asked++; return written; };
    backlog.setLabel("7", "on-hold", false);
    await takeIn(undefined, await later(4));
    assert.equal((await row()).on_hold_label, true, "the events may still catch up");
    for (let i = 0; i < 5; i++) {
      await takeIn(undefined, await later(6 + i));
      await write();
    }
    assert.ok((await read())[0].labels.includes("on-hold"));
    assert.deepEqual(await row(), { held: true, on_hold_label: true, start_now_label: false });
    assert.deepEqual(await overrides(), []);
    assert.equal(asked, 2);
  });

  test("a label that came with no event, as when another label is renamed to it, is taken off once the events have settled", async () => {
    backlog.setLabel("7", "on-hold", true);
    backlog.adapter.labelChanges = async () => [];
    await takeIn(undefined, await later(4));
    assert.equal((await row()).on_hold_label, false);
    await takeIn(undefined, await later(6));
    await write();
    assert.ok(!(await read())[0].labels.includes("on-hold"));
    assert.deepEqual(await row(), { held: false, on_hold_label: false, start_now_label: false });
  });

  test("a write GitHub keeps refusing is retried on the next tick, then after longer and longer waits up to an hour", async () => {
    await db.pool.query("update item set held = true where id = $1", [id]);
    const { addLabel } = backlog.adapter;
    let ms = 0;
    const sent: number[] = [];
    backlog.adapter.addLabel = async () => { sent.push(ms / 60_000); throw Object.assign(new Error("refused"), { status: 403 }); };
    const refusals: LabelRefusals = new Map();
    const tick = () => writeLabels({ pool: db.pool, backlogFor: () => backlog.adapter, refusals, now: () => ms });
    for (; ms < 200 * 60_000; ms += 15_000) await tick();
    assert.deepEqual(sent, [0, 0.25, 1.25, 3.25, 7.25, 15.25, 31.25, 63.25, 123.25, 183.25]);
    // A hold that ends and is set again starts over.
    await db.pool.query("update item set held = false where id = $1", [id]);
    await tick();
    assert.equal(refusals.size, 0);
    await db.pool.query("update item set held = true where id = $1", [id]);
    await tick();
    assert.equal(sent.length, 11);
    // A write GitHub takes forgets the refusals.
    backlog.adapter.addLabel = addLabel;
    await tick();
    assert.equal((await row()).on_hold_label, true);
    assert.equal(refusals.size, 0);
  });

  test("a tick starts no more writes once they've run for 30 seconds, and the next tick sends the rest", async () => {
    await backlog.seed({ externalId: "8" });
    await db.pool.query("insert into item (source_id, external_id, title, state, held) values ($1, '8', 't', 'Queued', true)", [source]);
    await db.pool.query("update item set held = true where id = $1", [id]);
    let ms = 0;
    const sent: string[] = [];
    const { addLabel } = backlog.adapter;
    backlog.adapter.addLabel = async (ext, label, repo) => { sent.push(ext); ms += 30_000; await addLabel(ext, label, repo); };
    const tick = () => writeLabels({ pool: db.pool, backlogFor: () => backlog.adapter, now: () => ms });
    await tick();
    assert.deepEqual(sent, ["7"]);
    await tick();
    assert.deepEqual(sent, ["7", "8"]);
  });

  test("a label the factory wrote and took off since the poll began isn't taken in", async () => {
    const began = await labelClock(db.pool);
    await db.pool.query("update item set held = true where id = $1", [id]);
    await write();
    const on = await read();
    await db.pool.query("update item set held = false where id = $1", [id]);
    await write();
    await takeIn(on, began);
    assert.deepEqual(await row(), { held: false, on_hold_label: false, start_now_label: false });
    assert.ok(!(await read())[0].labels.includes("on-hold"));
  });

  test("a label that already matches the control is recorded with no event request", async () => {
    await db.pool.query("update item set held = true where id = $1", [id]);
    backlog.setLabel("7", "on-hold", true, "octo");
    backlog.adapter.labelChanges = async () => assert.fail("the label changes were read");
    await takeIn();
    assert.equal((await row()).on_hold_label, true);
    assert.deepEqual(await overrides(), []);
  });

  test("a failed read of the changes leaves the label for the next poll", async () => {
    const { labelChanges } = backlog.adapter;
    backlog.setLabel("7", "on-hold", true, "octo");
    backlog.adapter.labelChanges = async () => { throw new Error("502"); };
    await takeIn();
    assert.equal((await row()).held, false);
    backlog.adapter.labelChanges = labelChanges;
    await takeIn();
    assert.deepEqual(await row(), { held: true, on_hold_label: true, start_now_label: false });
  });

  test("a label on a deleted issue is tried once, then recorded as matching", async () => {
    let writes = 0;
    const client = {
      async request(route: string) {
        if (route === "GET /repos/{owner}/{repo}") return { data: { has_issues: true } };
        if (route.includes("/labels")) writes++;
        throw Object.assign(new Error("This issue was deleted"), { status: 410 });
      },
      async graphql() { throw new Error("the board was read"); },
    };
    const adapter = githubBacklog({
      app: { octokit: client, getInstallationOctokit: async () => client } as never, installationId: 1, owner: { type: "org", login: "acme" }, projectToken: null, projectNumber: 1,
      fieldMap: { acceptanceCriteriaHeading: "Acceptance criteria", statusField: "Status", optInLabel: "factory", sprintField: null, readinessFields: [], statusFor: {} as never },
    });
    const tick = () => writeLabels({ pool: db.pool, backlogFor: () => adapter });
    await db.pool.query("update item set state = 'Abandoned', repo = 'o/r', start_now_label = true where id = $1", [id]);
    await tick();
    await tick();
    assert.equal(writes, 1);
    assert.equal((await row()).start_now_label, false);
    // A Failed item stays Failed when its issue is deleted, and can still be put on hold.
    await db.pool.query("update item set state = 'Failed', held = true where id = $1", [id]);
    await tick();
    await tick();
    assert.equal(writes, 2);
  });

  test("no label is written while the writes are stopped", async () => {
    await db.pool.query("update item set held = true where id = $1", [id]);
    await write(() => true);
    assert.ok(!(await read())[0].labels.includes("on-hold"));
    await write();
    assert.ok((await read())[0].labels.includes("on-hold"));
  });
});
