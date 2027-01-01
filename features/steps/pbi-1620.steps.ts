// Step definitions for features/pbi-1620-removed-api-key-ends-its-no-credit-wait.feature.
//
// Every scenario runs PBI 89's control plane on PBI 4's test database, with a fake board and a fake repo host. Items are
// PBI 265's on that board, the scheduler is PBI 17's tick with its recording launcher, and `item "A" is "InProgress"` and
// `items "A" and "B" are "Queued"` are PBI 17's and PBI 177's. "No other item is Queued" is PBI 515's.
//
// How each part runs, so the steps say nothing of how the factory records which of the two set a wait:
// - "A run waits" goes the way a real one does. The messages the Agent SDK gives for the refusal go through
//   src/agent/run.ts's foldMessages, the cell engine ends its claim on the result (in PBI 18's harness), and what it
//   sends goes through the cell's own client to the real cell API, for the item's run. Only a wait's end is changed, and
//   only where a scenario names a time the message can't carry: an empty key's wait is always an hour from now.
// - "The worker starts" runs src/worker/main.ts's main in a process of its own (features/fixtures/pbi-1620/), with the
//   Claude settings the real AppHost hands the worker when the checkout's user secrets hold the credentials the scenario
//   names. The AppHost passes the worker the token alone when there are both, since the Agent SDK would pick the key, so
//   a worker that reads only its own ANTHROPIC_API_KEY can't tell a key that is still set from one that was removed. The
//   step holds the worker lock, so the worker stands by after its start and the scenario's tick is the only one. So what
//   the start does for the waits it does in main or startWorker before it holds the lock, as clearRestartOnStart does.
// - Each tick and each look at Floor is given its time. The API reads it through PBI 89's `apiNow`, and the page is
//   rendered at it.
//
// The contract these steps read:
// - A run waits while it's open and its `resume_at` is later than now.
// - While an open run waits, Floor says `No item starts until <YYYY-MM-DD HH:MM>, when the run's wait ends`, once, with
//   the time in the viewer's zone. With none waiting, it says "no item starts" nowhere.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { foldMessages } from "../../src/agent/run.ts";
import { httpCellApi, type TransitionBody } from "../../src/cell/api-client.ts";
import { runToken } from "../../src/control/cell-api.ts";
import { localTime } from "../../src/http/format.ts";
import { WORKER_LOCK_KEY } from "../../src/worker/main.ts";
import { renderPage } from "../support/split-services.ts";
import { ctx as p17, tick } from "./pbi-17.steps.ts";
import { runTheCell, setUp } from "./pbi-18.steps.ts";
import { text } from "./pbi-175.steps.ts";
import { browserOf, signIn, viaBff } from "./pbi-19.steps.ts";
import { inState, itemOf, newItem, user } from "./pbi-265.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";
import { readWiring } from "./pbi-84.steps.ts";
import { CELL_SECRET, ctx as p89 } from "./pbi-89.steps.ts";

const execFileAsync = promisify(execFile);
const REPO = join(import.meta.dirname, "..", "..");
const START_WORKER = join(REPO, "features", "fixtures", "pbi-1620", "start-worker.ts");
const OWNER = "owner";
/** The repo PBI 265's items are in. */
const ITEM_REPO = "octo/repo";
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const re = (s: string) => new RegExp(`^${s}$`);
const pool = () => need().pool;

/** What refused the agent's call: the API key with no credit left, or the subscription's usage limit. */
type Reason = "the API key had no credit left" | "the subscription's usage limit was reached";
const REASON = "(the API key had no credit left|the subscription's usage limit was reached)";

type Ctx = {
  /** When each item's run stops waiting, by the item's name. */
  until: Map<string, Date>;
  /** The end of the hour an empty key's wait runs for, and the time the subscription's usage limit resets. */
  hourEnds?: Date;
  limitResets?: Date;
  zone: string;
  /** The API's time. Unset, it's the real one. */
  now?: Date;
  floor?: string;
};

const ctxs = new WeakMap<object, Ctx>();
function ctx(world: object): Ctx {
  let c = ctxs.get(world);
  if (!c) ctxs.set(world, c = { until: new Map(), zone: "UTC" });
  return c;
}

function set<T>(v: T | undefined, what: string): T {
  assert.ok(v !== undefined, `the scenario sets up no ${what}`);
  return v;
}

// ---- hooks ----

Before({ tags: "@pbi-1620", ...long }, async function () {
  const d = await testDb();
  assert.ok(d, "src/store/test-db.ts doesn't exist");
  await d.pool.query(`truncate item, event, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 1, review_capacity = 3, usage_paused_until = null");
  const c = ctx(this);
  (this as { apiNow?: () => Date }).apiNow = () => c.now ?? new Date();
});

After({ tags: "@pbi-1620", ...long }, async function () {
  // PBI 89 closes its control plane only in its own scenarios.
  const c = p89(this);
  await c.close?.();
  if (c.server) {
    c.server.closeAllConnections();
    await new Promise<void>((resolve) => c.server!.close(() => resolve()));
  }
});

// ---- the factory and its items ----

Given("the factory has {int} free WIP slots", long, async function (n: number) {
  await pool().query("update wip_policy set current_wip = $1", [n]);
});

Given(re(`item "([^"]+)" is Queued and has never run`), long, async function (name: string) {
  // Its first claim pins the run to the head of the repo's default branch, so the factory knows the repo and its head.
  await pool().query("insert into repo (host_adapter, url) values ('fake', $1) on conflict (url) do nothing", [`https://github.com/${ITEM_REPO}`]);
  p89(this).host!.heads.set(ITEM_REPO, "0123456789abcdef0123456789abcdef01234567");
  const id = await newItem(this, name, "Queued");
  assert.equal((await pool().query("select 1 from run where item_id = $1", [id])).rowCount, 0, `item "${name}" has a run`);
});

// ---- runs that wait ----

const ids = { uuid: "00000000-0000-0000-0000-000000000000", session_id: "s1" };

/** The messages the Agent SDK gives for a call refused for `reason`. */
async function* refused(reason: Reason, resetsAt: Date): AsyncGenerator<SDKMessage> {
  const noCredit = reason === "the API key had no credit left";
  if (!noCredit) yield { type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: resetsAt.getTime() / 1000 }, ...ids } as unknown as SDKMessage;
  yield {
    type: "result", subtype: "success", is_error: true, result: noCredit ? "Credit balance is too low" : "Claude AI usage limit reached", errors: [],
    total_cost_usd: 0, modelUsage: {}, duration_ms: 1, duration_api_ms: 1, num_turns: 1, stop_reason: null, permission_denials: [], ...ids,
  } as unknown as SDKMessage;
}

/** What the cell engine sends the cell API as it ends its claim, when its agent's call is refused for `reason`. */
async function endOfClaim(reason: Reason, resetsAt: Date): Promise<TransitionBody> {
  const world = {};
  const cell = setUp(world, "understand", false);
  try {
    cell.agent = async (a: { model: string }) => ({ ...(await foldMessages(refused(reason, resetsAt))), model: a.model });
    await runTheCell(world);
    assert.equal(cell.error, null, `the cell failed: ${String(cell.error)}`);
    assert.equal(cell.result, "limited", "the cell didn't end its claim on the refused call");
    const sent = cell.calls.filter((x) => x.route === "/transition").map((x) => x.body as TransitionBody);
    assert.equal(sent.length, 1, `the cell sent ${sent.length} transitions, not 1`);
    return sent[0]!;
  } finally {
    rmSync(cell.root, { recursive: true, force: true });
  }
}

/**
 * Has the item's run wait, its agent's call refused for `reason`. It waits until `until`, or for an empty key with no
 * `until`, for the hour the factory gives it. The item goes back to Queued. Returns when the wait ends.
 */
async function waits(world: object, name: string, reason: Reason, until?: Date): Promise<Date> {
  const control = p89(world);
  assert.ok(control.origin, "the control plane isn't running");
  const body = await endOfClaim(reason, until ?? new Date());
  if (until) body.resumeAt = until.toISOString();
  await inState(world, name, "InProgress");
  const id = itemOf(world, name).id;
  const run = (await pool().query<{ id: string; generation: number }>(
    "select r.id, i.lease_generation as generation from run r join item i on i.id = r.item_id where i.id = $1", [id])).rows[0]!;
  const api = httpCellApi({ controlUrl: control.origin, runId: run.id, runToken: runToken(CELL_SECRET, run.id, run.generation), generation: run.generation });
  await api.transition(body);
  const after = await runOf(world, name);
  assert.equal(after.state, "Queued", `item "${name}" is ${after.state} once its call was refused, not Queued`);
  const end = new Date(body.resumeAt!);
  assert.equal(after.resume_at?.getTime(), end.getTime(), `item "${name}"'s run doesn't wait until ${body.resumeAt}`);
  ctx(world).until.set(name, end);
  return end;
}

async function runOf(world: object, name: string) {
  const r = await pool().query<{ state: string; resume_at: Date | null; ended_at: Date | null }>(
    "select i.state, r.resume_at, r.ended_at from run r join item i on i.id = r.item_id where i.id = $1", [itemOf(world, name).id]);
  assert.equal(r.rowCount, 1, `item "${name}" has ${r.rowCount} runs, not 1`);
  return r.rows[0]!;
}

const utc = (at: string) => new Date(`${at.replace(" ", "T")}:00Z`);

Given(re(`item "([^"]+)"'s run waits for an hour because the API key had no credit left`), long, async function (name: string) {
  const before = Date.now();
  const end = await waits(this, name, "the API key had no credit left");
  // The factory counts the hour in whole seconds.
  assert.ok(end.getTime() > before - 1_000 + 60 * MIN, `the wait ends at ${end.toISOString()}, less than an hour after ${new Date(before).toISOString()}`);
  ctx(this).hourEnds ??= end;
});

Given(re(`item "([^"]+)"'s run waits (\\d+) days for the subscription's usage limit to reset`), long, async function (name: string, days: string) {
  const resets = new Date(Math.floor(Date.now() / 1000) * 1000 + Number(days) * DAY);
  ctx(this).limitResets = await waits(this, name, "the subscription's usage limit was reached", resets);
});

Given(re(`item "([^"]+)"'s run waits until "([^"]+)" UTC because ${REASON}`), long, async function (name: string, at: string, reason: Reason) {
  await waits(this, name, reason, utc(at));
});

Given(re(`item "([^"]+)"'s run ended while it waited until "([^"]+)" UTC`), long, async function (name: string, at: string) {
  await waits(this, name, "the subscription's usage limit was reached", utc(at));
  // As the poller ends the open run of an item whose acceptance criteria changed.
  await pool().query("update run set ended_at = now(), outcome = 'criteria_changed' where item_id = $1 and ended_at is null", [itemOf(this, name).id]);
  const run = await runOf(this, name);
  assert.ok(run.ended_at, `item "${name}"'s run is still open`);
  assert.equal(run.resume_at?.getTime(), utc(at).getTime(), `item "${name}"'s ended run no longer records its wait`);
});

// ---- the worker starts ----

const TOKEN = { "claude-oauth-token": "subscription-token" };
const KEY = { "claude-api-key": "the-api-key" };
/** What the checkout's user secrets hold, for each way the scenarios say the worker starts. */
const CREDENTIALS: Record<string, Record<string, string>> = {
  "a subscription token and no API key": TOKEN,
  "a subscription token and an API key": { ...TOKEN, ...KEY },
  "a subscription token and an API key setting that holds only spaces": { ...TOKEN, "claude-api-key": "   " },
  "that API key and no subscription token": KEY,
  "that API key and a subscription token": { ...TOKEN, ...KEY },
};

When(re(`the worker starts with (${Object.keys(CREDENTIALS).join("|")})`), long, async function (credentials: string) {
  const worker = readWiring(false, true, CREDENTIALS[credentials]).resources.find((r) => r.name === "worker");
  assert.ok(worker, "the AppHost adds no worker");
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, HOME: process.env.HOME, SystemRoot: process.env.SystemRoot,
    ...worker.env,
    FACTORY_ENV: "local", FACTORY_DB_URI: (need() as unknown as { url: string }).url, FACTORY_BLOB: "UseDevelopmentStorage=true",
    CELL_SECRET, GITHUB_APP_ID: "1", GITHUB_APP_KEY: "k", GITHUB_PROJECT_TOKEN: "", CELL_IMAGE: "none", CELL_CONTROL_URL: "http://127.0.0.1:9",
    FACTORY_REPO: ITEM_REPO,
  };
  const holder = await pool().connect();
  try {
    const got = await holder.query<{ locked: boolean }>("select pg_try_advisory_lock($1) as locked", [WORKER_LOCK_KEY]);
    assert.ok(got.rows[0]!.locked, "another worker still holds the worker lock");
    const run = await execFileAsync(process.execPath, [START_WORKER], { cwd: REPO, env, encoding: "utf8", timeout: 240_000 });
    assert.match(run.stderr, /^worker start: started$/m, `the worker didn't start:\n${run.stderr}`);
    await holder.query("select pg_advisory_unlock($1)", [WORKER_LOCK_KEY]);
  } finally {
    holder.release();
  }
});

// ---- the scheduler ticks ----

async function tickAt(world: object, now: Date): Promise<void> {
  const s = p17(world);
  s.backlog = p89(world).fake as never;
  s.repoHost = p89(world).host as never;
  s.now = now;
  await tick(s);
}

const beforeHourEnds = (world: object) => new Date(set(ctx(world).hourEnds, "wait of an hour").getTime() - 30 * MIN);

When("the scheduler ticks once before that hour is over", long, async function () {
  await tickAt(this, beforeHourEnds(this));
});

When("the scheduler ticks once before the usage limit resets", long, async function () {
  await tickAt(this, new Date(set(ctx(this).limitResets, "usage limit").getTime() - DAY));
});

Then(re(`item "([^"]+)"'s run no longer waits`), long, async function (name: string) {
  const { resume_at } = await runOf(this, name);
  const now = set(p17(this).now, "tick");
  assert.ok(resume_at === null || resume_at <= now, `item "${name}"'s run still waits until ${resume_at?.toISOString()}`);
});

async function stillWaits(world: object, name: string, until: Date): Promise<void> {
  const run = await runOf(world, name);
  assert.equal(run.ended_at, null, `item "${name}"'s run has ended`);
  assert.equal(run.resume_at?.toISOString(), until.toISOString(), `item "${name}"'s run doesn't wait until ${until.toISOString()}`);
}

Then(re(`item "([^"]+)"'s run still waits until that hour is over`), long, async function (name: string) {
  await stillWaits(this, name, set(ctx(this).until.get(name), `wait for item "${name}"`));
});

Then(re(`item "([^"]+)"'s run still waits until the usage limit resets`), long, async function (name: string) {
  await stillWaits(this, name, set(ctx(this).limitResets, "usage limit"));
});

// ---- Floor ----

async function signInOwner(world: object, zone: string): Promise<void> {
  const { dash } = p89(world);
  assert.ok(dash, "the control plane isn't running");
  await user(OWNER, "owner");
  await signIn(dash, OWNER);
  ctx(world).zone = zone;
}

Given("the owner, whose time zone is UTC, is signed in", long, async function () {
  await signInOwner(this, "UTC");
});

Given("the owner, whose time zone is {string}, is signed in", long, async function (zone: string) {
  await signInOwner(this, zone);
});

/** Opens Floor at `now`, as the SPA shows it: its own page, rendered from what the API answered through the BFF. */
async function openFloor(world: object, now: Date): Promise<void> {
  const c = ctx(world);
  const { dash } = p89(world);
  assert.ok(dash, "the control plane isn't running");
  c.now = now;
  const r = await viaBff(dash, await browserOf(dash, OWNER), "GET", "/bff/v1/floor");
  assert.equal(r.status, 200, `Floor answered ${r.status}: ${r.body.slice(0, 300)}`);
  // React marks where two pieces of text meet with an empty comment, which isn't text.
  const page = await renderPage("floor", JSON.parse(r.body), { zone: c.zone, now });
  c.floor = text(page.replace(/<!--[\s\S]*?-->/g, ""));
}

When("the owner opens Floor at {string} UTC", long, async function (at: string) {
  await openFloor(this, utc(at));
});

When("the owner opens Floor before that hour is over", long, async function () {
  await openFloor(this, beforeHourEnds(this));
});

function saysNoItemStartsUntil(world: object, until: string): void {
  const floor = set(ctx(world).floor, "look at Floor");
  // A time in an element of its own, as the page's <time>, leaves a space where its tag closes.
  const said = [...floor.matchAll(/no item starts until (\d{4}-\d\d-\d\d \d\d:\d\d) ?, when the run's wait ends/gi)].map((m) => m[1]);
  assert.deepEqual(said, [until], `Floor doesn't say once that no item starts until ${until}, when the run's wait ends: ${floor.slice(0, 600)}`);
}

Then("Floor says no item starts until {string}, when the run's wait ends", function (until: string) {
  saysNoItemStartsUntil(this, until);
});

Then("Floor says no item starts until that hour is over", function () {
  saysNoItemStartsUntil(this, localTime(set(ctx(this).hourEnds, "wait of an hour"), ctx(this).zone));
});

Then("Floor doesn't say that no item starts", function () {
  const floor = set(ctx(this).floor, "look at Floor");
  assert.ok(!/no item starts/i.test(floor), `Floor says that no item starts: ${floor.slice(0, 600)}`);
});
