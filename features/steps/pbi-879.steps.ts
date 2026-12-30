// Step definitions for features/pbi-879-retro-reads-how-its-item-closed.feature.
//
// Every scenario runs PBI 451's close path and Retro sweep, with PBI 452's filing sweep after it, against PBI 451's fake
// board and scripted Retro agent and PBI 452's fake repos. Their steps are reused: the factory's own repo and opt-in
// label, a PBI whose run has records, closing as Done, and PBI 710's "the worker sweeps Retros".
//
// The contract these steps read:
// - The records built for a Retro are the worker's: stageRecords(pool, itemId) (src/control/retro.ts), read from the
//   database. "The records for the Retro of X are built" reads them, and the Retro sweep is given them too.
// - The table of a PBI whose run has records seeds the database, each row an hour after the one before it, ending
//   before the scenario's time: a row of a stage the SOP runs is a stage attempt (PBI 451's ranStages) started then, a
//   "Readiness check N" row a readiness check run then, an "X round N findings" row the message X's attempt N ended
//   with, an "X attempt N CI failure" row the CI failure that attempt was sent back with, a "CI re-run of S" row a
//   re-run of the checks on the commit S requested then, and a "Feature change" row a feature change request made then,
//   as PBI 917's are.
// - A record and a stage named in a table match a built one without regard to case, or to hyphens and spaces, so the
//   built "specify attempt 1 transcript" is "Specify attempt 1 transcript". The records "hold every one of" a table's
//   records "in order" when each row matches a built record, each later than the one before.
// - The close record is the built record that carries `close` (ClosedHow): the event that closed the item, the state it
//   left and the one it reached, when, and who closed it, "person" or "factory", with the person's login and comment.
// - "X waits in SignOff" is the item at SignOff on its open sign-off, asked an hour before the scenario's time. "Waits
//   in NeedsInput on a question Green asked" is the item at NeedsInput on an open question its Green attempt 1 asked.
// - A person closing the item's issue, or taking its label off, is the poller's withdrawal: the fake board's issue is
//   closed (or loses the label), and the item moves through transitionItem with `withdrawn`, as the system, the
//   poller's actor, with withdrawalDetail (src/core/issue-close.ts) of the issue's read as its detail, at the scenario's
//   time. The issue's read names who closed it and when, and lists its comments: a comment made before is posted an
//   hour before the close, and the comment a person closes it with is posted at the close, as GitHub's "Close with
//   comment" does. "At T" sets the scenario's time to T first.
// - A sign-off or a question that times out is the scheduler's `timed_out`, as the system, at the scenario's time.
// - After each close, the board mirror runs over the item's outbox rows, as PBI 451's close path does. The Retro sweep
//   runs only where a step says so, or in PBI 451's "closes as Done".
// - The Retro's prompt is the first Retro call's. It "lists the close record" when one of its lines names the close
//   record, `Record: <its name>`, as the Retro was given it. That line "says X was withdrawn from S to T by a person" when
//   it holds "withdrawn", S, T and "a person".
import { Before, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { stageRecords, type ClosedHow, type RetroRecord } from "../../src/control/retro.ts";
import { withdrawalDetail, type IssueComment } from "../../src/core/issue-close.ts";
import type { ItemEvent } from "../../src/core/states.ts";
import { withTx } from "../../src/store/db.ts";
import { transitionItem } from "../../src/store/items.ts";
import { ctx as retroCtx, item, mirrorBoard, now, setNow } from "./pbi-451.steps.ts";
import { onPbiAdded } from "./pbi-452.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

const HOUR_MS = 3600_000;
const system = { actor: "system" as const, actorId: "poller" };
const scheduler = { actor: "system" as const, actorId: "scheduler" };

type Ctx = {
  /** The records last built for a Retro, by a step or by the Retro sweep. */
  built: RetroRecord[] | null;
  /** The comments on each issue, by its number, as the issue's read lists them. */
  comments: Map<number, IssueComment[]>;
};

function ctx(world: object): Ctx {
  const w = world as { pbi879?: Ctx };
  if (!w.pbi879) {
    const c: Ctx = { built: null, comments: new Map() };
    w.pbi879 = c;
    retroCtx(world).recordsOf = async (itemId) => {
      c.built = await stageRecords(pool(), itemId);
      return c.built;
    };
  }
  return w.pbi879;
}

const pool = () => need().pool;

Before({ tags: "@pbi-879" }, function () {
  ctx(this);
});

/** A record's or a stage's name, matched without regard to case, hyphens or spaces. */
const norm = (s: string) => s.toLowerCase().replace(/[-\s]+/g, " ").trim();

// ---- the records of the run ----

/** The item's attempt `attempt` of `stage`, in its latest run. */
async function attemptOf(itemId: string, stage: string, attempt: number): Promise<string> {
  const r = await pool().query<{ id: string }>(
    `select s.id from stage_run s join run u on u.id = s.run_id where u.item_id = $1 and s.stage_id = $2 and s.attempt = $3
     order by u.run_number desc limit 1`, [itemId, stage, attempt],
  );
  assert.ok(r.rows[0], `the item ran no ${stage} attempt ${attempt}`);
  return r.rows[0].id;
}

async function latestRun(itemId: string): Promise<string> {
  const r = await pool().query<{ id: string }>("select id from run where item_id = $1 order by run_number desc limit 1", [itemId]);
  assert.ok(r.rows[0], "the item has no run");
  return r.rows[0].id;
}

const stageId = (stage: string) => norm(stage).replace(/ /g, "-");

// Seeds each record of the table that is no stage attempt, and times every row an hour after the one before.
onPbiAdded.push(async (world, title, itemId, records) => {
  if (!(world as { pbi879?: Ctx }).pbi879) return;
  const start = now(world).getTime() - (records.length + 2) * HOUR_MS;
  const runId = await latestRun(itemId);
  const timed = new Set<string>();
  for (const [i, r] of records.entries()) {
    const at = new Date(start + i * HOUR_MS);
    const stage = norm(r.stage);
    if (stage === "readiness") {
      await pool().query(
        `insert into readiness_check (item_id, kind, model, tokens_in, tokens_out, cost_usd, ran_at, verdict)
         values ($1, 'judge', 'claude-opus-5-5', 1000, 50, 0.01, $2, $3)`, [itemId, at, { outcome: "ready" }],
      );
    } else if (stage === "feature change") {
      const files = [{ path: "features/checkout.feature", reason: "The scenario Specify wrote checks the wrong total.", before: "", after: "" }];
      await pool().query("update run set feature_change = $2 where id = $1", [runId, JSON.stringify(files)]);
      await pool().query(
        "insert into event (actor, actor_id, item_id, kind, payload, at) values ('agent', $2, $1, 'transition', $3, $4)",
        [itemId, runId, { from: "InProgress", to: "FeatureChangeRequest", event: "feature_change_requested", featureChange: files }, at],
      );
    } else if (stage === "ci") {
      const sha = /re-run of (\w+)/i.exec(r.record)?.[1];
      assert.ok(sha, `the record "${r.record}" names no commit`);
      await pool().query("insert into ci_rerun (run_id, sha, checks, requested_at) values ($1, $2, $3, $4)",
        [runId, `${sha}${"0".repeat(40 - sha.length)}`, ["test"], at]);
    } else {
      const attempt = Number(/(?:attempt|round) (\d+)/.exec(r.record)?.[1] ?? 1);
      const id = await attemptOf(itemId, stageId(r.stage), attempt);
      if (/ findings$/i.test(r.record)) {
        await pool().query("update stage_run set message = $2 where id = $1", [id, "Found one problem in the item's code."]);
      } else if (/ CI failure$/i.test(r.record)) {
        await pool().query("update stage_run set ci_failure = $2 where id = $1", [id, { sha: "def5678", checks: [{ name: "test" }] }]);
      }
      if (!timed.has(id)) {
        timed.add(id);
        await pool().query("update stage_run set started_at = $2, ended_at = $3 where id = $1", [id, at, new Date(at.getTime() + HOUR_MS / 2)]);
      }
    }
  }
});

// ---- where the item waits ----

Given("{string} waits in SignOff", long, async function (title: string) {
  const id = item(this, title).id;
  await pool().query("update item set state = 'SignOff' where id = $1", [id]);
  await pool().query("insert into question (item_id, kind, body, asked_at) values ($1, 'sign_off', $2, $3)",
    [id, "Do these scenarios say what you want?", new Date(now(this).getTime() - HOUR_MS)]);
});

Given("{string} waits in NeedsInput on a question Green asked", long, async function (title: string) {
  const id = item(this, title).id;
  await pool().query("update item set state = 'NeedsInput' where id = $1", [id]);
  await pool().query("insert into question (item_id, stage_run_id, kind, body, asked_at) values ($1, $2, 'needs_input', $3, $4)",
    [id, await attemptOf(id, "green", 1), "Which currency does the total use?", new Date(now(this).getTime() - HOUR_MS)]);
});

Given("{string} commented {string} on issue {int} in {string}", function (login: string, body: string, n: number, _repo: string) {
  const c = ctx(this);
  c.comments.set(n, [...(c.comments.get(n) ?? []), { login, body, postedAt: new Date(now(this).getTime() - HOUR_MS).toISOString() }]);
});

// ---- how the item closes ----

/** The title of the scenario's item that is issue `n`. */
function titleOf(world: object, n: number): string {
  const hit = [...retroCtx(world).items].find(([, v]) => v.ext === String(n));
  assert.ok(hit, `no item is issue ${n} in this scenario`);
  return hit[0];
}

async function moveItem(world: object, title: string, event: ItemEvent, actor: typeof system, detail: Record<string, unknown>): Promise<void> {
  await withTx(pool(), (c) => transitionItem(c, item(world, title).id, event, actor, detail, { at: now(world) }));
  await mirrorBoard(world);
}

/** A person closes issue `n`, with the comment `comment` or none, and the poller withdraws its item. */
async function personCloses(world: object, login: string, n: number, comment: string | null): Promise<void> {
  const c = ctx(world);
  const title = titleOf(world, n);
  const closedAt = now(world).toISOString();
  if (comment !== null) c.comments.set(n, [...(c.comments.get(n) ?? []), { login, body: comment, postedAt: closedAt }]);
  await retroCtx(world).board.closeAs(item(world, title).ext, "not_planned");
  const detail = withdrawalDetail({ closedBy: login, closedAt, comments: [...(c.comments.get(n) ?? [])] });
  await moveItem(world, title, "withdrawn", system, detail);
}

When("the owner {string} closes issue {int} in {string} at {string}", long, async function (login: string, n: number, _repo: string, iso: string) {
  setNow(this, new Date(iso));
  await personCloses(this, login, n, null);
});

When("the owner {string} closes issue {int} in {string}", long, async function (login: string, n: number, _repo: string) {
  await personCloses(this, login, n, null);
});

When("{string} closes issue {int} in {string} with the comment {string}", long, async function (login: string, n: number, _repo: string, comment: string) {
  await personCloses(this, login, n, comment);
});

When("{string} closes issue {int} in {string} with no comment", long, async function (login: string, n: number, _repo: string) {
  await personCloses(this, login, n, null);
});

When("the owner {string} takes the label {string} off issue {int} in {string}", long, async function (_login: string, label: string, n: number, _repo: string) {
  const title = titleOf(this, n);
  const board = retroCtx(this).board;
  const ext = item(this, title).ext;
  const onBoard = await board.adapter.getItem(ext);
  assert.ok(onBoard, `issue ${n} isn't on the board`);
  await board.seed({ ...onBoard, labels: onBoard.labels.filter((l) => l !== label) });
  const detail = withdrawalDetail({ comments: [...(ctx(this).comments.get(n) ?? [])] });
  await moveItem(this, title, "withdrawn", system, detail);
});

When("the sign-off of {string} times out", long, async function (title: string) {
  await moveItem(this, title, "timed_out", scheduler, {});
});

When("the question on {string} times out", long, async function (title: string) {
  await moveItem(this, title, "timed_out", scheduler, {});
});

When("the records for the Retro of {string} are built", long, async function (title: string) {
  ctx(this).built = await stageRecords(pool(), item(this, title).id);
});

// ---- the records ----

function built(world: object): RetroRecord[] {
  const b = ctx(world).built;
  assert.ok(b, "no records were built for a Retro");
  return b;
}

const describe = (rs: RetroRecord[]) => rs.map((r) => `${r.stage}: ${r.record}${r.close ? " (close record)" : ""}`).join("\n") || "(none)";

/** The one close record among the built records. */
function theClose(world: object): RetroRecord & { close: ClosedHow } {
  const rs = built(world);
  const closes = rs.filter((r) => r.close);
  assert.equal(closes.length, 1, `the records hold ${closes.length} close records, not one:\n${describe(rs)}`);
  return closes[0] as RetroRecord & { close: ClosedHow };
}

Then("the records hold one close record", function () {
  theClose(this);
});

Then("the last of the records is the close record", function () {
  const rs = built(this);
  assert.ok(rs.length > 0 && rs[rs.length - 1].close, `the last of the records isn't a close record:\n${describe(rs)}`);
  theClose(this);
});

Then("the records hold every one of these records, in order:", function (table: DataTable) {
  const rs = built(this);
  let from = 0;
  for (const row of table.hashes()) {
    const at = rs.findIndex((r, i) => i >= from && norm(r.stage) === norm(row.stage) && norm(r.record) === norm(row.record));
    assert.ok(at >= 0, `the records don't hold "${row.stage}: ${row.record}" after the ones before it:\n${describe(rs)}`);
    from = at + 1;
  }
});

Then("the close record names the event {string}", function (event: string) {
  assert.equal(theClose(this).close.event, event);
});

Then("the close record says {string} went from {string} to {string}", function (_title: string, from: string, to: string) {
  const { close } = theClose(this);
  assert.deepEqual({ from: close.from, to: close.to }, { from, to });
});

Then("the close record says it closed at {string}", function (iso: string) {
  assert.equal(new Date(theClose(this).close.at).toISOString(), new Date(iso).toISOString());
});

Then("the close record says a person closed it", function () {
  assert.equal(theClose(this).close.by, "person");
});

Then("the close record doesn't say a person closed it", function () {
  assert.notEqual(theClose(this).close.by, "person");
});

Then("the close record says the factory closed it", function () {
  assert.equal(theClose(this).close.by, "factory");
});

Then("the close record doesn't say the factory closed it", function () {
  assert.notEqual(theClose(this).close.by, "factory");
});

Then("the close record names the person {string}", function (login: string) {
  assert.equal(theClose(this).close.login, login);
});

Then("the close record doesn't name the person {string}", function (login: string) {
  const r = theClose(this);
  assert.notEqual(r.close.login, login);
  assert.ok(!(r.detail ?? "").includes(login), `the close record's detail names "${login}": ${r.detail}`);
});

Then("the close record carries the comment {string}", function (comment: string) {
  assert.equal(theClose(this).close.comment, comment);
});

Then("the close record doesn't carry the comment {string}", function (comment: string) {
  const r = theClose(this);
  assert.notEqual(r.close.comment, comment);
  assert.ok(!(r.detail ?? "").includes(comment), `the close record's detail holds "${comment}": ${r.detail}`);
});

Then("the close record carries no comment", function () {
  const { close } = theClose(this);
  assert.equal(close.comment, undefined, `the close record carries the comment "${close.comment}"`);
});

Then("the close record names no person and carries no comment", function () {
  const { close } = theClose(this);
  assert.equal(close.login, undefined, `the close record names the person "${close.login}"`);
  assert.equal(close.comment, undefined, `the close record carries the comment "${close.comment}"`);
});

// ---- the Retro's prompt ----

function prompt(world: object): string {
  const [call] = retroCtx(world).calls;
  assert.ok(call, "the Retro agent was never called");
  return call.prompt;
}

/** The prompt's line that names the close record the Retro was given. */
function closeLine(world: object): string {
  const p = prompt(world);
  const name = theClose(world).record;
  const line = p.split("\n").find((l) => l.includes(`Record: ${name}`));
  assert.ok(line, `the Retro's prompt doesn't list the close record "${name}":\n${p}`);
  return line;
}

Then("the Retro's prompt lists the close record of {string}", function (_title: string) {
  closeLine(this);
});

Then("the Retro's prompt says {string} was withdrawn from {string} to {string} by a person", function (_title: string, from: string, to: string) {
  const line = closeLine(this);
  for (const word of [/\bwithdrawn\b/i, new RegExp(`\\b${from}\\b`), new RegExp(`\\b${to}\\b`), /\ba person\b/i]) {
    assert.match(line, word, `the Retro's prompt's close record line doesn't hold ${word}: ${line}`);
  }
});
