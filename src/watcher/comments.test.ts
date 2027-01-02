// #371: which comments a poll takes in, and when it says a board's comments were read.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, before, beforeEach, describe, mock, test } from "node:test";
import { fakeBacklog, fakeRepoHost } from "../adapters/fake.ts";
import { fakeClock } from "../clock.ts";
import { withTx } from "../store/db.ts";
import { claimComment } from "../store/outbox.ts";
import { dbTest, startTestDb } from "../store/test-db.ts";
import { workOutbox } from "../worker/outbox.ts";
import { readComments } from "./comments.ts";
import { handleWebhook } from "./webhook.ts";

const REPO = "octo/repo";
const ASKED = "2026-12-01T10:00:00.500Z";
const NOW = new Date("2026-12-01T12:00:00Z");

describe("readComments", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  let fake: ReturnType<typeof fakeBacklog>;
  let sourceId: string;
  let reads: string[];

  before(async () => { db = await startTestDb(); });
  after(async () => { await db?.stop(); });
  beforeEach(async () => {
    await db.pool.query("truncate backlog_source, item, event, outbox cascade");
    sourceId = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit') returning id")).rows[0].id;
    fake = fakeBacklog();
    reads = [];
    const read = fake.adapter.issueComments.bind(fake.adapter);
    fake.adapter.issueComments = async (...a) => { reads.push(a[0]); return read(...a); };
  });

  const item = async (ext: string, state: string, asked: string | null = ASKED) => {
    const id = (await db.pool.query<{ id: string }>("insert into item (source_id, external_id, title, state) values ($1, $2, 't', $3) returning id", [sourceId, ext, state])).rows[0].id;
    if (asked) await db.pool.query("insert into question (item_id, kind, body, asked_at) values ($1, 'needs_input', 'Which?', $2)", [id, asked]);
    return id;
  };
  const say = (ext: string, body: string, postedAt = "2026-12-01T10:05:00Z") => fake.postComment({ externalId: ext, repo: REPO, login: "pat", body, postedAt });
  const read = (repoOf: (ext: string) => Promise<string | null> = async () => REPO) =>
    readComments({ pool: db.pool, adapter: fake.adapter, sourceId, clock: fakeClock(NOW), repoOf });
  const queued = async () => (await db.pool.query<{ body: string }>(
    "select e.payload->'event'->>'body' as body from outbox o join event e on e.id = o.event_id where o.consumer = 'comment_commands' order by o.seq")).rows.map((r) => r.body);
  const readAt = async () => (await db.pool.query<{ at: Date | null }>("select comments_read_at as at from backlog_source")).rows[0].at;

  test("only commands posted once the question was asked are queued, in the order they were posted, and once", async () => {
    await item("1", "NeedsInput");
    say("1", "/answer too early", "2026-12-01T10:00:00Z");
    say("1", "just talk");
    say("1", "/answer a");
    say("1", "/answer b");
    await read();
    await read();
    assert.deepEqual(await queued(), ["/answer a", "/answer b"]);
  });

  test("a comment another channel took in is passed over", async () => {
    const id = await item("1", "NeedsInput");
    const c = say("1", "/answer a");
    assert.deepEqual(await withTx(db.pool, (tx) => claimComment(tx, c.id, [id])), [id]);
    assert.deepEqual(await withTx(db.pool, (tx) => claimComment(tx, c.id, [id])), []);
    await read();
    assert.deepEqual(await queued(), []);
  });

  test("only items that wait on a person are read, a timed-out one among them", async () => {
    await item("1", "NeedsInput");
    await item("2", "InProgress", null);
    await item("3", "NeedsInput", null);
    for (const [ext, event] of [["4", "timed_out"], ["5", "withdrawn"]]) {
      const id = await item(ext, "Abandoned");
      await db.pool.query("insert into event (actor, actor_id, item_id, kind, payload) values ('system', 'x', $1, 'transition', $2)", [id, { to: "Abandoned", event }]);
    }
    await read();
    assert.deepEqual(reads, ["1", "4"]);
  });

  test("withdrawn items with a question still open cost a poll no query and no read, one that timed out before among them", async () => {
    await item("1", "NeedsInput");
    const queries = async () => {
      const real = db.pool.query;
      let n = 0;
      db.pool.query = ((...a: unknown[]) => { n++; return (real as (...b: unknown[]) => unknown).apply(db.pool, a); }) as typeof real;
      try { await read(); } finally { db.pool.query = real; }
      return n;
    };
    const before = await queries();
    for (const ext of ["2", "3", "4"]) {
      const id = await item(ext, "Abandoned");
      for (const [event, at] of [["timed_out", "2026-12-01T11:00:00Z"], ["withdrawn", "2026-12-01T11:30:00Z"]]) {
        await db.pool.query("insert into event (actor, actor_id, item_id, kind, payload, at) values ('system', 'x', $1, 'transition', $2, $3)", [id, { to: "Abandoned", event }, at]);
      }
    }
    assert.equal(await queries(), before);
    assert.deepEqual(reads, ["1", "1"]);
  });

  test("an item off the board isn't read, and its comment waits until it's back", async () => {
    await item("1", "NeedsInput");
    say("1", "/answer a");
    await read(async () => null);
    assert.deepEqual([reads, await queued()], [[], []]);
    assert.deepEqual(await readAt(), NOW, "it doesn't hold back the time for the board's other items");
    await read();
    assert.deepEqual(await queued(), ["/answer a"]);
  });

  test("a command taken in by a poll or a webhook is applied once the worker's own board read holds its item again", async () => {
    await db.pool.query(`insert into "user" (issuer, subject, role, product_owner, github_login) values ('https://dev.example.com', 'pat', 'viewer', true, 'pat') on conflict do nothing`);
    const error = mock.method(console, "error", () => {});
    const getItem = fake.adapter.getItem;
    const work = () => workOutbox({ pool: db.pool, backlogFor: () => fake.adapter, repoHost: fakeRepoHost() });
    for (const [ext, by] of [["1", "poll"], ["2", "webhook"]]) {
      await fake.seed({ externalId: ext, title: "t", repo: REPO });
      const id = await item(ext, "NeedsInput");
      const c = say(ext, "/answer euros");
      if (by === "webhook") {
        const rawBody = Buffer.from("{}");
        const answer = await handleWebhook(
          { pool: db.pool, secret: "s", parse: () => ({ kind: "comment", externalId: ext, repo: REPO, login: "pat", body: c.body, commentId: c.id, postedAt: c.postedAt }) },
          { rawBody, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", "s").update(rawBody).digest("hex")}`, "x-github-delivery": "d-371", "x-github-event": "issue_comment" } },
        );
        assert.equal(answer.status, 204);
      } else await read();
      fake.adapter.getItem = async () => null;
      await work();
      const answer = async () => (await db.pool.query("select answer from question where item_id = $1", [id])).rows[0].answer;
      assert.equal(await answer(), null, by);
      fake.adapter.getItem = getItem;
      await read();
      await db.pool.query("update outbox set next_attempt_at = now()");
      await work();
      assert.equal(await answer(), "euros", by);
    }
    error.mock.restore();
  });

  test("a failed read stops no other item, and keeps the time the comments were last read", async () => {
    await item("1", "NeedsInput");
    await item("2", "NeedsInput");
    say("2", "/answer b");
    const ok = fake.adapter.issueComments;
    fake.adapter.issueComments = async (...a) => { if (a[0] === "1") throw new Error("502"); return ok(...a); };
    await read();
    assert.deepEqual(await queued(), ["/answer b"]);
    assert.equal(await readAt(), null);
    fake.adapter.issueComments = ok;
    await read();
    assert.deepEqual(await readAt(), NOW);
  });
});
