// Step definitions for features/pbi-1207-walking-skeleton-waits-for-claim.feature. The scenarios run on PBI 21's walking
// skeleton (src/e2e.ts) and its steps, and add "another connection": a second Postgres connection, beside the factory's
// own, that holds the item's row locked over chosen ticks, as something else might while the scheduler tries to claim it.
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type pg from "pg";
import { ctx, ext, failure, throughSpecify, type Ctx } from "./pbi-21.steps.ts";
import { long, need } from "./pbi-8.steps.ts";
import { onTheStepFails } from "./the-step-outcome.steps.ts";

type Lock = { client: pg.PoolClient | null };
type State = { lock: Lock; from: number };

function own(world: object): State {
  const w = world as { pbi1207?: State };
  w.pbi1207 ??= { lock: { client: null }, from: 0 };
  return w.pbi1207;
}

async function itemId(c: Ctx, title: string): Promise<string> {
  const r = await need().pool.query<{ id: string }>("select id from item where source_id = $1 and external_id = $2", [c.f.sourceId, ext(c, title)]);
  assert.ok(r.rows[0], `"${title}" has no item row`);
  return r.rows[0].id;
}

/** Another connection takes the item's row lock and holds it in an open transaction. */
async function lock(l: Lock, id: string): Promise<void> {
  if (l.client) return;
  const client = await need().pool.connect();
  await client.query("begin");
  await client.query("select 1 from item where id = $1 for update", [id]);
  l.client = client;
}

/** The other connection lets the row go. */
async function unlock(l: Lock): Promise<void> {
  const client = l.client;
  if (!client) return;
  l.client = null;
  try {
    await client.query("rollback");
  } finally {
    client.release();
  }
}

After({ tags: "@pbi-1207", ...long }, async function () {
  const s = (this as { pbi1207?: State }).pbi1207;
  if (s) await unlock(s.lock);
});

/** The other connection holds the item's row over the next `ticks` ticks, counted from now, then lets it go. */
async function holdFor(world: object, title: string, ticks: number) {
  const c = ctx(world);
  const s = own(world);
  const id = await itemId(c, title);
  s.from = c.f.ticks.length;
  c.f.onTick = {
    before: async (n) => {
      if (n - s.from <= ticks) await lock(s.lock, id);
    },
    after: async (n) => {
      if (n - s.from >= ticks) await unlock(s.lock);
    },
  };
}

Given("the factory has taken the item through readiness and Specify", long, async function () {
  await throughSpecify(ctx(this));
});

Given("the product owner has approved the scenarios in Run detail", long, async function () {
  const c = ctx(this);
  await c.f.approveInRunDetail(c.current);
});

Given("another connection holds the row of {string} locked while the first tick runs, then lets it go", long, async function (title: string) {
  await holdFor(this, title, 1);
});

Given("another connection holds the row of {string} locked while the first three ticks run, then lets it go", long, async function (title: string) {
  await holdFor(this, title, 3);
});

Given("another connection keeps the row of {string} locked", long, async function (title: string) {
  const c = ctx(this);
  const s = own(this);
  s.from = c.f.ticks.length;
  await lock(s.lock, await itemId(c, title));
});

Given("the step's time to claim an item is {int} seconds", function (seconds: number) {
  const c = ctx(this);
  own(this).from = c.f.ticks.length;
  c.f.claimTimeoutMs = seconds * 1000;
});

Given("the item {string} waits on an answer from the product owner", long, async function (title: string) {
  const c = ctx(this);
  await c.f.poll();
  const id = await itemId(c, title);
  await need().pool.query("update item set state = 'NeedsInput' where id = $1", [id]);
  await need().pool.query("insert into question (item_id, kind, body) values ($1, 'needs_input', 'Which columns go in the export?')", [id]);
});

When("the test factory ticks", long, async function () {
  const c = ctx(this);
  own(this).from = c.f.ticks.length;
  await c.f.tick();
});

/** The ticks since the scenario's lock or tick step, in order. */
function since(world: object) {
  return ctx(world).f.ticks.slice(own(world).from);
}

Then("the first tick claimed nothing", function () {
  const t = since(this);
  assert.ok(t.length >= 1, "no tick ran");
  assert.deepEqual(t[0].started, [], "the first tick claimed the item");
});

Then("the first three ticks claimed nothing", function () {
  const t = since(this);
  assert.ok(t.length >= 3, `only ${t.length} tick(s) ran`);
  for (const [i, x] of t.slice(0, 3).entries()) assert.deepEqual(x.started, [], `tick ${i + 1} claimed the item`);
});

Then("the tick claimed nothing", function () {
  const t = since(this);
  assert.equal(t.length, 1, `${t.length} ticks ran`);
  assert.deepEqual(t[0].started, [], "the tick claimed an item");
});

Then("the test factory ran one scheduler tick", function () {
  assert.equal(since(this).length, 1);
});

/** The PRs on the fake repo host built from the item's run branches. */
function prsOf(c: Ctx, title: string) {
  const branch = `factory/pbi-${ext(c, title)}-`;
  return c.f.host.prs.filter((p) => p.branch.startsWith(branch));
}

Then("{string} has an open pull request", function (title: string) {
  const c = ctx(this);
  const prs = prsOf(c, title);
  assert.ok(prs.some((p) => p.open), `"${title}" has no open pull request: ${JSON.stringify(prs.map((p) => ({ number: p.number, open: p.open })))}`);
});

Then("{string} has no pull request", function (title: string) {
  const c = ctx(this);
  assert.deepEqual(prsOf(c, title).map((p) => p.number), []);
});

// `the step fails` is #1155's too, so its one definition is in the-step-outcome.steps.ts. This scenario is the one
// that started the factory.
onTheStepFails((world) => {
  if ((world as { pbi21?: unknown }).pbi21 === undefined) return false;
  assert.ok(failure(world) !== undefined, "the step didn't fail");
  return true;
});

function message(world: object): string {
  const e = failure(world);
  assert.ok(e !== undefined, "the step didn't fail");
  return e instanceof Error ? e.message : String(e);
}

Then("the step's failure message names the item {string}", function (title: string) {
  const m = message(this);
  const c = ctx(this);
  assert.ok(m.includes(title) || m.includes(ext(c, title)), `the message doesn't name "${title}": ${m}`);
});

Then("the step's failure message names the state {string}", function (state: string) {
  const m = message(this);
  assert.match(m, new RegExp(`\\b${state}\\b`), `the message doesn't name the state ${state}`);
});

Then("the item {string} is still {word}", long, async function (title: string, state: string) {
  const c = ctx(this);
  assert.equal(await c.f.state(ext(c, title)), state);
});

Then("the item {string} still waits on an answer from the product owner", long, async function (title: string) {
  const c = ctx(this);
  const id = await itemId(c, title);
  assert.equal(await c.f.state(ext(c, title)), "NeedsInput");
  const open = await need().pool.query("select 1 from question where item_id = $1 and answer is null and closed_at is null", [id]);
  assert.equal(open.rowCount, 1, "the question no longer waits on an answer");
});
