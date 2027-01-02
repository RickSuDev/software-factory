// Step definitions for features/pbi-1731-blocked-item-waits-for-enough-data.feature.
//
// Every scenario runs the real poller, scheduler, orchestrator API, SPA pages and Retro filing on PBI 8's shared test
// database, over PBI 451's fake board, a fake repo host and PBI 452's fake issue host, on one fake clock. The launcher
// only records the cells it starts, and the judge passes every item.
//
// The contract these steps set up, which the code reads:
// - "The factory looks for work" is pollOnce, then tick, at one time. "The factory polls the backlog" is pollOnce alone.
//   A Given that changes what the factory holds or runs ends with a poll and a tick that has no free slot, as the
//   worker's loop would run, so the count can be started in either. It claims nothing.
// - The fake board's `openDependencies` answers an item's open blockers, as GitHub's does, and `blockers` every one, with
//   whether it is open, why it closed, its labels and its body. Its `getItem` and `readIssue` answer a closed issue too.
// - The commit the factory runs is the RunningFactory both pollOnce and tick are given as `factory`. Main is a line of
//   commits on the repo host, which commitsAfter and holdsCommit read: one before any merge, each data collection PBI's
//   merge, the commit the factory then runs, and a newer one.
// - A data collection PBI is an item with the "data-collection" label whose run carries its merge commit. It is at work
//   until it is Done. The factory has polled it, body and labels, at least once before it is Done.
// - Counting starts at the time of the poll and tick that first find the PBI Done and the running commit holding its merge.
//   Each thing that happens later does so at least a minute later. An attempt is a stage_run row with its `ended_at`,
//   and an item reaches Done or Abandoned through transitionItem, all on the fake clock. Nothing is counted from the
//   database's own clock.
// - "The count for PBI N is X of Y" reads Floor, where the item that waits says "Waits for data from #N: X of Y ...".
// - An item waits on an open issue where its page says "Waits on #N ..., still open", as Floor says it today.
// - A data collection PBI's Run detail says "no amount was read", in any letter case, when none was.
// - The writer's JSON reply holds the amount as "enough" in "missingFact", beside "fact", "where" and "decision".
// - "The PBI for the problem" is the issue the Retro's filing made with its filingMarker. Once filed it is on the board,
//   with the blockers the filing gave it.
import { Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fakeRepoHost } from "../../src/adapters/fake.ts";
import type { BacklogAdapter, Blocker, CloseReason, FactoryItem } from "../../src/adapters/types.ts";
import { apiApp } from "../../src/api/main.ts";
import { DATA_COLLECTION_LABEL, fileDueRetros, filingMarker, type MissingFact } from "../../src/control/retro-filing.ts";
import { MAX_TRIES, type Retro } from "../../src/control/retro.ts";
import type { ItemEvent, ItemState } from "../../src/core/states.ts";
import { SPEC_PATH } from "../../src/gate/rule-changes.ts";
import type { RunningFactory } from "../../src/scheduler/live-evidence.ts";
import { tick } from "../../src/scheduler/scheduler.ts";
import { withTx } from "../../src/store/db.ts";
import { transitionItem } from "../../src/store/items.ts";
import { setOverride } from "../../src/store/overrides.ts";
import { pollOnce } from "../../src/watcher/poller.ts";
import { callApi, renderPage, TEST_AUDIENCE, TEST_ISSUER, testBearer } from "../support/split-services.ts";
import { baseFiles } from "./pbi-12.steps.ts";
import { ctx as ctx144 } from "./pbi-144.steps.ts";
import { all, parse, section, text } from "./pbi-279.steps.ts";
import { ctx as retroCtx, newSource, now, setNow } from "./pbi-451.steps.ts";
import { assertLinks, ctx as filingCtx, deps as filingDeps, filedIn, repo as trackerRepo, seedIssue, summary, type Issue } from "./pbi-452.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const REPO = "acme/factory";
const ITEM_REPO = "acme/shop";
const START = new Date("2026-12-05T12:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SLOTS = 10;
const VIEWER = "pbi-1731-viewer";
const OPERATOR = "pbi-1731-operator";
/** The commit the factory runs at first, which holds no data collection PBI's merge. */
const OLD = "c-old";
const RUNS = "c-runs";
const NEWER = "c-newer";
const mergeOf = (ext: string) => `c-merge-${ext}`;
/** The PBI the Retro is on, and its improvement's place. */
const RETRO_ITEM = "120";
const PROBLEM = "Red asked for a change no one could judge";
const FACT = "how often Red asks for a change";
/** The name this file gives the PBI the Retro files for the problem. */
const FILED = "the PBI for the problem";

type Ctx = {
  host: ReturnType<typeof fakeRepoHost>;
  /** Each item the factory holds, by the feature's letter for it, or an issue's number. */
  items: Map<string, { id: string; ext: string }>;
  /** Each item's blockers on GitHub, by external id. */
  blocks: Map<string, string[]>;
  /** The data collection PBIs and ordinary issues the scenario names, which are in the repo's issues too. */
  issues: Set<string>;
  rank: number;
  running: { sha: string; since: Date };
  /** The external ids of the items a cell was started for. */
  started: Set<string>;
  /** When counting started, for the data collection PBI that last had it start. */
  countingFrom?: Date;
  /** The attempt left running, by its row's id. */
  openAttempt?: string;
  /** The writer's amounts, one for each reply, the last one for every reply after it. Null leaves the amount out. */
  amounts: (string | null)[];
  replies: number;
  retroId?: string;
  passage?: string[];
};

function ctx(world: object): Ctx {
  const { pbi1731 } = world as { pbi1731?: Ctx };
  assert.ok(pbi1731, "this isn't a @pbi-1731 scenario");
  return pbi1731;
}

const pool = () => need().pool;
const board = (world: object) => retroCtx(world).board;
const sourceId = (world: object) => retroCtx(world).sourceId!;
/** An issue's number is written `(\d{3})` in these steps: cucumber hands a plain `(\d+)` over as a number, not the board's id. */
const re = (s: string) => new RegExp(`^${s}$`);
const later = (world: object, ms: number) => setNow(world, new Date(now(world).getTime() + ms));

Before({ tags: "@pbi-1731", ...long }, async function () {
  const d = await testDb();
  assert.ok(d, "no test database");
  await d.pool.query(`truncate item, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = $1, review_capacity = $1, usage_paused_until = null", [SLOTS]);
  (this as { pbi1731?: Ctx }).pbi1731 = {
    host: fakeRepoHost(), items: new Map(), blocks: new Map(), issues: new Set(), rank: 0, running: { sha: OLD, since: START },
    started: new Set(), amounts: ["20 red attempts"], replies: 0,
  };
});

// ---- the factory ----

Given("the factory runs the code of its own repo {string}, on a fake clock", long, async function (name: string) {
  assert.equal(name, REPO);
  const c = ctx(this);
  setNow(this, START);
  await newSource(this);
  await pool().query("insert into repo (host_adapter, url) values ('fake', $1), ('fake', $2)", [`https://github.com/${REPO}`, `https://github.com/${ITEM_REPO}`]);
  for (const r of [REPO, ITEM_REPO]) {
    c.host.heads.set(r, OLD);
    for (const [path, body] of Object.entries(baseFiles)) c.host.files.set(`${r}@${OLD}:${path}`, body);
  }
  c.host.branches.set(`${REPO}@main`, [OLD, mergeOf("400"), mergeOf("401"), RUNS, NEWER]);
  c.host.holdsCommit = async (r, sha, ancestor) => {
    const line = c.host.branches.get(`${r}@main`) ?? [];
    return line.includes(ancestor) && line.indexOf(sha) >= line.indexOf(ancestor);
  };
  await pool().query(`insert into "user" (issuer, subject, github_login, role) values ($1, $2, $2, 'viewer'), ($1, $3, $3, 'operator')`, [TEST_ISSUER, VIEWER, OPERATOR]);
  // The step PBI 144 and this feature both word this way runs this poll here.
  ctx144(this).driver = () => poll(this);
});

Given("the backlog board of {string} has the opt-in label {string}", async function (name: string, label: string) {
  assert.equal(name, REPO);
  await pool().query("update backlog_source set field_map = field_map || $2 where id = $1", [sourceId(this), JSON.stringify({ optInLabel: label })]);
  const f = filingCtx(this);
  f.factoryRepo = name;
  f.optInLabel = label;
  // The request to the writer carries the spec. A short one keeps its words apart from what the request itself asks.
  trackerRepo(this, name).files.set(SPEC_PATH, "<html><body><h2>6 Policy files</h2><p>The gate queues an item.</p></body></html>");
  f.write = () => reply(ctx(this));
});

function factory(c: Ctx): RunningFactory {
  return {
    repo: REPO,
    commit: async () => ({ ...c.running }),
    workerOutput: async () => ({ startedAt: c.running.since, lines: [] }),
    answer: async () => ({ status: 404, body: "" }),
  };
}

/** What blocks an item: what a step says, or what the Retro's filing gave a PBI it filed. */
const blocksOf = (world: object, ext: string): string[] =>
  ctx(world).blocks.get(ext) ?? (filingCtx(world).blockers.get(`${REPO}#${ext}`) ?? []).map(String);

async function blockersOf(world: object, ext: string): Promise<Blocker[]> {
  const b = board(world).adapter;
  return Promise.all(blocksOf(world, ext).map(async (id) => {
    const fi = await b.getItem(id);
    assert.ok(fi, `the board has no issue ${id}`);
    const { closedAs } = await b.readIssue!(id, fi.repo);
    return { externalId: id, repo: fi.repo, open: !fi.closed, ...(closedAs ? { closedAs } : {}), labels: fi.labels, body: fi.body };
  }));
}

function adapter(world: object): BacklogAdapter {
  return {
    ...board(world).adapter,
    openDependencies: async (ext) => (await blockersOf(world, ext)).filter((b) => b.open).map((b) => b.externalId),
    blockers: (ext) => blockersOf(world, ext),
  };
}

async function poll(world: object): Promise<void> {
  const c = ctx(world);
  await pollOnce({
    pool: pool(), adapter: adapter(world), repoHost: c.host, sourceId: sourceId(world), factory: factory(c),
    clock: { now: () => now(world) } as NonNullable<Parameters<typeof pollOnce>[0]["clock"]>,
    judge: async (_item, dor) => [
      ...dor.criteria.map((k) => JSON.stringify({ index: k.index, status: "passed", reason: "ok" })), JSON.stringify({ flags: [], oversized: false }),
    ].join("\n"),
  });
}

async function schedule(world: object): Promise<void> {
  const c = ctx(world);
  const envs: Record<string, string>[] = [];
  await tick({
    pool: pool(), now: now(world), killFlag: false, repoHost: c.host, backlogFor: () => adapter(world), factory: factory(c),
    launcher: { async start(env) { envs.push(env); return `cell-${env.ITEM_ID}`; }, async stop() {} },
    secret: "scenario-secret", controlUrl: "http://control.test:7400", sopVersion: "default@1",
  });
  for (const env of envs) {
    const r = (await pool().query<{ external_id: string }>("select external_id from item where id = $1", [env.ITEM_ID])).rows[0];
    assert.ok(r, "the scheduler started a cell for an item the factory doesn't hold");
    c.started.add(r.external_id);
  }
}

/** A poll and a tick of the worker's loop that finds no free slot. */
async function settle(world: object): Promise<void> {
  await poll(world);
  await pool().query("update wip_policy set current_wip = 0");
  await schedule(world);
  await pool().query("update wip_policy set current_wip = $1", [SLOTS]);
}

When("the factory looks for work", long, async function () {
  await poll(this);
  await schedule(this);
});

// ---- issues and items ----

const repoId = async (name: string) =>
  (await pool().query<{ id: string }>("select id from repo where url = $1", [`https://github.com/${name}`])).rows[0].id;

async function seedItem(world: object, ext: string, p: Partial<FactoryItem>): Promise<void> {
  await board(world).seed({ externalId: ext, title: `Item ${ext}`, repo: REPO, rank: ++ctx(world).rank, acceptanceCriteria: ["it works"], ...p });
}

/** Puts an item in the factory in `state`. One at work holds a lease no scenario outlives, and a run with no attempt. */
async function hold(world: object, name: string, ext: string, state: ItemState, name_ = REPO): Promise<string> {
  const c = ctx(world);
  const fi = await board(world).adapter.getItem(ext);
  assert.ok(fi, `the board has no issue ${ext}`);
  const id = (await pool().query<{ id: string }>(
    `insert into item (source_id, external_id, title, state, backlog_rank, repo, data_collection_label) values ($1, $2, $3, $4, $5, $6, $7) returning id`,
    [sourceId(world), ext, fi.title, state, fi.rank, name_, fi.labels.includes(DATA_COLLECTION_LABEL)],
  )).rows[0].id;
  if (state !== "Queued") {
    await pool().query(
      `insert into run (item_id, run_number, next_stage, config_sha, sop_version, scenarios_sha, repo_id, started_at) values ($1, 1, 'green', 'pinned', 'default@1', 'scen', $2, $3)`,
      [id, await repoId(name_), now(world)],
    );
  }
  if (state === "InProgress") {
    await pool().query("update item set lease_generation = 1, lease_owner = 'scheduler', lease_expires = $2 where id = $1", [id, new Date(now(world).getTime() + 365 * DAY)]);
  }
  c.items.set(name, { id, ext });
  return id;
}

/** The external id of an item named by a letter: "A" is 501, clear of the issues the feature numbers. */
const extOf = (letter: string) => String(500 + letter.charCodeAt(0) - 64);

function itemOf(world: object, name: string): { id: string; ext: string } {
  const it = ctx(world).items.get(name);
  assert.ok(it, `no item "${name}" was set up`);
  return it;
}

const HEADING = "## Enough data";
const about = "Record how often it happens, so the change rests on data.";
const withAmount = (line: string) => `${about}\n\n${HEADING}\n\n${line}\n\n## Scope\n\n- Only the recording.\n`;

/** A data collection PBI, at work in the factory, with this body. */
async function dataPbi(world: object, ext: string, body: string): Promise<void> {
  await seedItem(world, ext, { title: `Record ${FACT}`, body, labels: ["factory", DATA_COLLECTION_LABEL] });
  await hold(world, ext, ext, "InProgress");
  ctx(world).issues.add(ext);
}

Given(re(`data collection PBI (\\d{3}), where enough data is "([^"]*)"`), async function (ext: string, line: string) {
  await dataPbi(this, ext, withAmount(line));
});

Given(re(`data collection PBI (\\d{3}) with no "## Enough data" section`), async function (ext: string) {
  await dataPbi(this, ext, `${about}\n\n## Scope\n\n- Only the recording.\n`);
});

Given(re(`data collection PBI (\\d{3}) whose "## Enough data" section is empty`), async function (ext: string) {
  await dataPbi(this, ext, `${about}\n\n${HEADING}\n\n## Scope\n\n- Only the recording.\n`);
});

// An ordinary issue is on no board the factory takes work from, so it carries no opt-in label.
Given(re(`an ordinary issue (\\d{3}) without the "data-collection" label, where enough data is "([^"]*)"`), async function (ext: string, line: string) {
  await seedItem(this, ext, { body: withAmount(line), labels: ["enhancement"] });
  ctx(this).issues.add(ext);
});

Given(re(`an ordinary issue (\\d{3}) that is open`), async function (ext: string) {
  await seedItem(this, ext, { labels: ["enhancement"] });
  ctx(this).issues.add(ext);
});

async function queued(world: object, letter: string, blockers: string[]): Promise<void> {
  const ext = extOf(letter);
  await seedItem(world, ext, { title: `Item ${letter}` });
  ctx(world).blocks.set(ext, blockers);
  const id = await hold(world, letter, ext, "Queued");
  // As the poll that queued it left it.
  await pool().query("update item set blocked_by = $2 where id = $1", [id, (await blockersOf(world, ext)).filter((b) => b.open).map((b) => b.externalId)]);
}

Given(re(`item "([A-Z])" is Queued and blocked by issues? (\\d{3})(?: and (\\d{3}))?`), async function (letter: string, a: string, b?: string) {
  await queued(this, letter, b ? [a, b] : [a]);
});

Given(re(`item "([A-Z])" is Queued behind item "([A-Z])" and blocked by nothing`), async function (letter: string, ahead: string) {
  itemOf(this, ahead);
  await queued(this, letter, []);
});

Given(re(`item "([A-Z])" is Queued and carries no "data-collection" label`), async function (letter: string) {
  await queued(this, letter, []);
});

Given(re(`an operator has marked item "([A-Z])" Start now`), async function (letter: string) {
  const by = (await pool().query<{ id: string }>(`select id from "user" where subject = $1`, [OPERATOR])).rows[0].id;
  await setOverride(pool(), {
    scope: "item", targetId: itemOf(this, letter).id, kind: "start_now", reason: "wanted first", createdBy: by, expiresAt: null, createdAt: now(this),
  });
});

const closeAs = (world: object, ext: string, reason: CloseReason) => board(world).closeAs(ext, reason);

When(re(`issue (\\d{3}) (?:is closed|closes) as (completed|not planned)`), async function (ext: string, how: string) {
  later(this, MINUTE);
  await closeAs(this, ext, how === "completed" ? "completed" : "not_planned");
});

When(re(`the owner reopens issue (\\d{3}) and closes it as not planned`), async function (ext: string) {
  later(this, MINUTE);
  await board(this).reopen(ext);
  await closeAs(this, ext, "not_planned");
});

When(re(`the owner removes item "([A-Z])"'s dependency on issue (\\d{3}) on GitHub`), function (letter: string, ext: string) {
  const c = ctx(this);
  const on = itemOf(this, letter).ext;
  assert.ok(c.blocks.get(on)?.includes(ext), `issue ${ext} doesn't block item "${letter}"`);
  c.blocks.set(on, c.blocks.get(on)!.filter((b) => b !== ext));
});

// ---- a data collection PBI's merge, its Done, and the commit the factory runs ----

const move = (world: object, id: string, event: ItemEvent) =>
  withTx(pool(), (db) => transitionItem(db, id, event, { actor: "system", actorId: "pbi-1731" }, {}, { at: now(world) }));

/** Merges the PBI's PR: it is Accepted, and CI on main hasn't finished. */
async function merge(world: object, ext: string): Promise<void> {
  const { id } = itemOf(world, ext);
  ctx(world).host.checks.set(`${REPO}@${mergeOf(ext)}`, "pending");
  await pool().query("update run set pr_number = $2, pr_url = $3, merge_sha = $4 where item_id = $1", [id, Number(ext) + 5000, `https://github.com/${REPO}/pull/${Number(ext) + 5000}`, mergeOf(ext)]);
  await pool().query("update item set state = 'Accepted', lease_owner = null, lease_expires = null where id = $1", [id]);
}

/** Moves a merged PBI to Done and closes its issue, as the scheduler does once CI passes on main. */
async function done(world: object, ext: string): Promise<void> {
  const { id } = itemOf(world, ext);
  ctx(world).host.checks.set(`${REPO}@${mergeOf(ext)}`, "success");
  await move(world, id, "dod_verified");
  await pool().query("update run set ended_at = $2 where item_id = $1 and ended_at is null", [id, now(world)]);
  await closeAs(world, ext, "completed");
}

const runs = (world: object, sha: string) => {
  ctx(world).running = { sha, since: now(world) };
};

async function mergedAndDone(world: object, ext: string, runsIt: boolean): Promise<void> {
  // The factory has polled the PBI since it took it in.
  await settle(world);
  later(world, MINUTE);
  await merge(world, ext);
  later(world, MINUTE);
  await done(world, ext);
  if (runsIt && ctx(world).running.sha === OLD) runs(world, RUNS);
  await settle(world);
  if (runsIt) ctx(world).countingFrom = now(world);
}

Given(re(`PBI (\\d{3}) is Done, its issue is closed as completed, and counting has started for it`), long, async function (ext: string) {
  await mergedAndDone(this, ext, true);
});

Given(re(`PBI (\\d{3}) (?:is|becomes) Done and its issue is closed as completed`), long, async function (ext: string) {
  await mergedAndDone(this, ext, false);
});

Given(re(`PBI (\\d{3}) is merged but not Done yet, and the factory runs a commit that holds its merge`), long, async function (ext: string) {
  await settle(this);
  later(this, MINUTE);
  await merge(this, ext);
  runs(this, RUNS);
  await settle(this);
});

Given(re(`PBI (\\d{3}) then becomes Done and its issue is closed as completed`), long, async function (ext: string) {
  later(this, MINUTE);
  await done(this, ext);
  await settle(this);
  ctx(this).countingFrom = now(this);
});

Given(re(`the factory runs a commit that doesn't hold the merge of PBI (\\d{3})`), long, async function (ext: string) {
  const c = ctx(this);
  assert.equal(await c.host.holdsCommit!(REPO, c.running.sha, mergeOf(ext)), false, `the running commit holds the merge of PBI ${ext}`);
  await settle(this);
});

When(re(`the factory starts running a commit that holds the merge of PBI \\d+(?: (\\d+) days later)?`), long, async function (days?: string) {
  later(this, days ? Number(days) * DAY : MINUTE);
  runs(this, RUNS);
  await settle(this);
  ctx(this).countingFrom = now(this);
});

When(re(`the factory restarts onto a newer commit that also holds the merge of PBI (\\d{3})`), long, async function (ext: string) {
  later(this, MINUTE);
  runs(this, NEWER);
  assert.ok(await ctx(this).host.holdsCommit!(REPO, NEWER, mergeOf(ext)), `the newer commit doesn't hold the merge of PBI ${ext}`);
  await settle(this);
});

// ---- what is counted ----

/** An item at work whose attempts a step makes, named by its letter, or the one every unnamed attempt is on. */
async function worker(world: object, letter = "Z"): Promise<string> {
  const held = ctx(world).items.get(letter);
  if (held) return held.id;
  await seedItem(world, extOf(letter), { title: `Item ${letter}` });
  return hold(world, letter, extOf(letter), "InProgress");
}

async function startAttempt(world: object, stage: string, letter?: string): Promise<string> {
  const item = await worker(world, letter);
  return (await pool().query<{ id: string }>(
    `insert into stage_run (run_id, stage_id, attempt, status, started_at)
     select r.id, $2, (select count(*) + 1 from stage_run s where s.run_id = r.id and s.stage_id = $2), 'started', $3 from run r where r.item_id = $1 returning id`,
    [item, stage, now(world)],
  )).rows[0].id;
}

async function endAttempt(world: object, id: string, status: string): Promise<void> {
  later(world, MINUTE);
  await pool().query("update stage_run set status = $2, ended_at = $3 where id = $1", [id, status, now(world)]);
}

async function attempts(world: object, n: number, stage: string): Promise<void> {
  for (let i = 0; i < n; i++) await endAttempt(world, await startAttempt(world, stage), "passed");
}

When(re(`(\\d+)(?: more)? ([a-z]+(?:-[a-z]+)?) attempts? (?:ends?|have ended|have been counted)`), long, async function (n: string, stage: string) {
  await attempts(this, Number(n), stage);
});

When(re(`a red attempt on item "([A-Z])" ends as (failed|passed)`), async function (letter: string, status: string) {
  await endAttempt(this, await startAttempt(this, "red", letter), status);
});

Given("a red attempt is running", async function () {
  ctx(this).openAttempt = await startAttempt(this, "red");
});

When("the running red attempt ends", async function () {
  const id = ctx(this).openAttempt;
  assert.ok(id, "no attempt was left running");
  await endAttempt(this, id, "passed");
});

/** `n` other items that close, each with a move of its own. One that reaches Done was Accepted. */
async function close(world: object, n: number, event: "dod_verified" | "withdrawn"): Promise<void> {
  for (let i = 0; i < n; i++) {
    later(world, MINUTE);
    const ext = String(600 + ctx(world).items.size);
    await seedItem(world, ext, {});
    const id = await hold(world, ext, ext, event === "withdrawn" ? "InReview" : "Accepted");
    const to = await move(world, id, event);
    assert.equal(to, event === "withdrawn" ? "Abandoned" : "Done");
    await closeAs(world, ext, event === "withdrawn" ? "not_planned" : "completed");
  }
}

When(re(`(\\d+) other items? (?:reaches|have reached) Done`), long, async function (n: string) {
  await close(this, Number(n), "dod_verified");
});

Given(re(`(\\d+) finished items have been counted`), long, async function (n: string) {
  await close(this, Number(n), "dod_verified");
});

When("1 other item is withdrawn to Abandoned", long, async function () {
  await close(this, 1, "withdrawn");
});

function clockAfterCounting(world: object, ms: number): void {
  const from = ctx(world).countingFrom;
  assert.ok(from, "counting hasn't started");
  setNow(world, new Date(from.getTime() + ms));
}

When(re(`the clock reaches (\\d+) days(?: and (\\d+) hours)? after counting started`), function (days: string, hours?: string) {
  clockAfterCounting(this, Number(days) * DAY + Number(hours ?? 0) * HOUR);
});

Given(re(`(\\d+) days have been counted`), function (days: string) {
  clockAfterCounting(this, Number(days) * DAY);
});

// ---- claims ----

async function assertWaits(world: object, name: string): Promise<void> {
  const it = itemOf(world, name);
  const { state } = (await pool().query<{ state: string }>("select state from item where id = $1", [it.id])).rows[0];
  assert.ok(!ctx(world).started.has(it.ext), `item "${name}" was claimed`);
  assert.equal(state, "Queued", `item "${name}"'s state`);
}

async function assertClaimed(world: object, name: string): Promise<void> {
  const it = itemOf(world, name);
  const { state, blocked_by } = (await pool().query<{ state: string; blocked_by: string[] }>("select state, blocked_by from item where id = $1", [it.id])).rows[0];
  assert.ok(ctx(world).started.has(it.ext), `item "${name}" wasn't claimed: it is ${state}, blocked by ${JSON.stringify(blocked_by)}`);
  assert.equal(state, "InProgress", `item "${name}"'s state`);
}

Then(re(`item "([A-Z])" isn't claimed and stays in Queued`), async function (letter: string) {
  await assertWaits(this, letter);
});

Then(re(`item "([A-Z])" is claimed`), async function (letter: string) {
  await assertClaimed(this, letter);
});

Then("the PBI for the problem isn't claimed and stays in Queued", async function () {
  await assertWaits(this, FILED);
});

Then("the PBI for the problem is claimed", async function () {
  await assertClaimed(this, FILED);
});

// ---- Floor and Run detail ----

async function read(world: object, page: "floor" | "item", path: string): Promise<string> {
  const at = () => now(world);
  const api = apiApp({
    pool: pool(), issuer: TEST_ISSUER, audience: TEST_AUDIENCE, webhookSecret: "pbi-1731", readBlob: async () => null, env: {}, verify: testBearer,
    now: at, repoHost: ctx(world).host,
  });
  try {
    const r = await callApi(api.app, pool(), VIEWER, "GET", path);
    assert.equal(r.status, 200, `${path} answered ${r.status}: ${r.text.slice(0, 300)}`);
    return await renderPage(page, r.json, { now: at() });
  } finally {
    await api.close();
  }
}

/** The text of each row of Floor's "Production Line", with the page each links to. */
async function lineRows(world: object): Promise<{ hrefs: string[]; text: string }[]> {
  const line = section(parse(await read(world, "floor", "/v1/floor")), "Production Line");
  return all(line).filter((e) => e.tag === "tr").map((e) => ({
    hrefs: all(e).filter((x) => x.tag === "a").map((x) => x.attrs.href ?? ""), text: text(e),
  }));
}

async function floorRow(world: object, name: string): Promise<string> {
  const { id } = itemOf(world, name);
  const row = (await lineRows(world)).find((r) => r.hrefs.some((h) => h.endsWith(`/runs/${id}`)));
  assert.ok(row, `"Production Line" doesn't list item "${name}"`);
  return row.text;
}

async function runDetail(world: object, name: string): Promise<string> {
  return text(parse(await read(world, "item", `/v1/items/${itemOf(world, name).id}`)));
}

Then(re(`the count for PBI (\\d{3}) is (\\d+) of (\\d+)`), long, async function (ext: string, n: string, of: string) {
  const counts = (await lineRows(this)).flatMap((r) => [...r.text.matchAll(new RegExp(`Waits for data from #${ext}: (\\d+) of (\\d+)\\b`, "g"))].map((m) => `${m[1]} of ${m[2]}`));
  assert.ok(counts.length > 0, `no row of "Production Line" shows a count for #${ext}`);
  assert.deepEqual([...new Set(counts)], [`${n} of ${of}`], `the count for PBI ${ext}`);
});

const SHOWN = `"(Waits for data from #\\d+: [^"]+)"`;

function assertShows(page: string, where: string, shown: string): void {
  assert.ok(page.includes(shown), `${where} doesn't say "${shown}": ${page.slice(0, 600)}`);
}

/** Whether the page says that the item waits on issue `ext` as an open one, apart from what it says of data. */
function saysOpen(page: string, ext: string): boolean {
  const rest = page.replace(/Waits for data from #\d+: \d+ of \d+ (?:finished items|days|[a-z-]+ attempts)/g, ". ");
  return new RegExp(`\\bwaits on [^.]*#${ext}(?!\\d)[^.]*\\bstill open\\b`, "i").test(rest);
}

Then(re(`Floor's "Production Line" shows item "([A-Z])" with ${SHOWN}`), long, async function (letter: string, shown: string) {
  assertShows(await floorRow(this, letter), `item "${letter}"'s row`, shown);
});

Then(re(`item "([A-Z])"'s Run detail shows ${SHOWN}`), long, async function (letter: string, shown: string) {
  assertShows(await runDetail(this, letter), `item "${letter}"'s Run detail`, shown);
});

Then(re(`Floor's "Production Line" says that item "([A-Z])" waits on #(\\d{3}), which is still open`), long, async function (letter: string, ext: string) {
  const row = await floorRow(this, letter);
  assert.ok(saysOpen(row, ext), `item "${letter}"'s row doesn't say that it waits on #${ext}: ${row}`);
});

Then(re(`item "([A-Z])"'s Run detail says that it waits on #(\\d{3}), which is still open`), long, async function (letter: string, ext: string) {
  const page = await runDetail(this, letter);
  assert.ok(saysOpen(page, ext), `item "${letter}"'s Run detail doesn't say that it waits on #${ext}: ${page.slice(0, 600)}`);
});

Then(re(`Floor's "Production Line" doesn't say that #(\\d{3}) is still open`), long, async function (ext: string) {
  for (const r of await lineRows(this)) assert.ok(!saysOpen(r.text, ext), `a row says that #${ext} is still open: ${r.text}`);
});

Then(re(`item "([A-Z])"'s Run detail doesn't say that #(\\d{3}) is still open`), long, async function (letter: string, ext: string) {
  const page = await runDetail(this, letter);
  assert.ok(!saysOpen(page, ext), `item "${letter}"'s Run detail says that #${ext} is still open: ${page.slice(0, 600)}`);
});

Then(re(`Floor's "Production Line" doesn't say that item "([A-Z])" waits for data`), long, async function (letter: string) {
  const row = await floorRow(this, letter);
  assert.doesNotMatch(row, /waits for data/i);
});

Then(re(`item "([A-Z])"'s Run detail doesn't say that it waits for data`), long, async function (letter: string) {
  assert.doesNotMatch(await runDetail(this, letter), /waits for data/i);
});

const NO_AMOUNT = /\bno amount was read\b/i;

Then(re(`PBI (\\d{3})'s Run detail says that no amount was read`), long, async function (ext: string) {
  const page = await runDetail(this, ext);
  assert.match(page, NO_AMOUNT, `PBI ${ext}'s Run detail doesn't say that no amount was read: ${page.slice(0, 600)}`);
});

Then(re(`(?:PBI (\\d{3})|item "([A-Z])")'s Run detail doesn't say that no amount was read`), long, async function (ext?: string, letter?: string) {
  assert.doesNotMatch(await runDetail(this, (ext ?? letter)!), NO_AMOUNT);
});

// ---- the Retro ----

/** The writer's reply. It names the missing fact, with its next amount. */
function reply(c: Ctx): string {
  const enough = c.amounts[Math.min(c.replies++, c.amounts.length - 1)];
  const missingFact: MissingFact = {
    fact: FACT, where: "the stage attempt's record", decision: "whether Red may ask for a change", ...(enough === null ? {} : { enough }),
  };
  return JSON.stringify({
    title: "Ask for a change only when someone can judge it", body: "Red asked for a change that no one could judge. Change what it asks.",
    acceptanceCriteria: ["Given Red asks for a change, the request says how to judge it."], missingFact,
  });
}

/** Records a Retro on a PBI of another repo, closed since, whose one improvement is a process problem. */
async function retro(world: object): Promise<void> {
  const c = ctx(world);
  later(world, MINUTE);
  await seedItem(world, RETRO_ITEM, { title: "Checkout redesign", repo: ITEM_REPO });
  const item = await hold(world, RETRO_ITEM, RETRO_ITEM, "Accepted", ITEM_REPO);
  await pool().query(
    "insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at) select id, 'green', 1, 'passed', $2, $2 from run where item_id = $1", [item, now(world)]);
  await move(world, item, "dod_verified");
  await closeAs(world, RETRO_ITEM, "completed");
  const body: Retro = {
    wentWell: [{ text: "Specify covered every criterion first time" }],
    canBeImproved: [{ text: PROBLEM, kind: "mistake", stage: "Green", record: "Green attempt 1 transcript", about: "process" }],
  };
  // Closing the item queued its Retro. This one is that Retro, recorded.
  await pool().query("delete from retro where item_id = $1", [item]);
  c.retroId = (await pool().query<{ id: string }>(
    "insert into retro (item_id, queued_at, due_at, tries, body, recorded_at) values ($1, $2, $2, 1, $3, $2) returning id", [item, now(world), JSON.stringify(body)],
  )).rows[0].id;
}

Given("a Retro finds a process problem whose fix depends on a fact that no record holds", long, async function () {
  await retro(this);
});

Given(re(`a Retro finds a process problem whose fix depends on the fact PBI (\\d{3}) collects`), long, async function (ext: string) {
  filingCtx(this).coveringFact = async (_fact, candidates) => candidates.filter((i) => i.number === Number(ext)).map((i) => i.number);
  await retro(this);
});

Given("no data collection PBI in {string} covers that fact", function (name: string) {
  assert.equal(name, REPO);
  filingCtx(this).coveringFact = async () => [];
});

Given(re(`the writer says that enough data is "([^"]*)"`), function (amount: string) {
  ctx(this).amounts = [amount];
});

Given(re(`the writer's first reply says that enough data is "([^"]*)"`), function (amount: string) {
  ctx(this).amounts = [amount];
});

Given("the writer's first reply names the missing fact and gives no amount", function () {
  ctx(this).amounts = [null];
});

Given(re(`each later reply of the writer says that enough data is "([^"]*)"`), function (amount: string) {
  ctx(this).amounts.push(amount);
});

Given("{string} refuses the first blocker the factory tries to add", function (name: string) {
  let refused = false;
  filingCtx(this).refuseBlocker = (i) => i.repo === name && !refused && (refused = true);
});

/** One sweep of the filing, over the repo's issues as the board has them now. */
async function file(world: object): Promise<void> {
  const b = board(world).adapter;
  for (const ext of ctx(world).issues) {
    const fi = await b.getItem(ext);
    assert.ok(fi, `the board has no issue ${ext}`);
    const { closedAs } = await b.readIssue!(ext, fi.repo);
    seedIssue(world, REPO, Number(ext), fi.title, !fi.closed, fi.labels);
    Object.assign(trackerRepo(world, REPO).issues.get(Number(ext))!, { body: fi.body, ...(closedAs ? { closedAs } : {}) });
  }
  later(world, MINUTE);
  await fileDueRetros(filingDeps(world));
}

When("the factory files what the Retro found", long, async function () {
  await file(this);
});

When("the factory files what the Retro found, trying again until it is done", long, async function () {
  for (let n = 0; n < MAX_TRIES; n++) {
    await file(this);
    const r = (await pool().query<{ filed_at: Date | null }>("select filed_at from retro where id = $1", [ctx(this).retroId])).rows[0];
    if (r.filed_at) return;
    later(this, DAY);
  }
});

const isData = (i: Issue) => i.labels.includes(DATA_COLLECTION_LABEL);

/** The one PBI filed for the problem. */
function filedForProblem(world: object): Issue {
  const marker = filingMarker(ctx(world).retroId!, 0);
  const found = filedIn(world, REPO).filter((i) => i.body.includes(marker));
  assert.equal(found.length, 1, `${found.length} PBIs are filed for the problem; ${summary(world)}`);
  return found[0];
}

Then(re(`its "## Enough data" section holds the one line "([^"]*)"`), function (amount: string) {
  const data = filedIn(this, REPO).filter(isData);
  assert.equal(data.length, 1, `${data.length} data collection PBIs are filed; ${summary(this)}`);
  const sections = data[0].body.split(/^(?=## )/m).filter((s) => /^## Enough data[ \t]*$/m.test(s));
  assert.equal(sections.length, 1, `the data collection PBI holds ${sections.length} "${HEADING}" sections:\n${data[0].body}`);
  const lines = sections[0].split("\n").slice(1).map((l) => l.trim()).filter(Boolean);
  assert.deepEqual(lines, [amount], `the "${HEADING}" section's lines`);
});

Then("no second data collection PBI is filed in {string}", function (name: string) {
  assert.equal(filedIn(this, name).filter(isData).length, 0, `a data collection PBI is filed in ${name}; ${summary(this)}`);
});

Then("one PBI is filed for the problem", function () {
  filedForProblem(this);
});

Then(re(`the PBI for the problem links to issue (\\d{3}) and is blocked by (it and nothing else|nothing)`), function (ext: string, by: string) {
  const i = filedForProblem(this);
  assertLinks(i.body, REPO, Number(ext), "the PBI for the problem");
  assert.deepEqual(blocksOf(this, String(i.number)), by === "nothing" ? [] : [ext], "the blockers of the PBI for the problem");
});

When("the readiness gate has queued the PBI for the problem", long, async function () {
  const i = filedForProblem(this);
  const ext = String(i.number);
  assert.ok(filingCtx(this).onBoard.has(`${REPO}#${ext}`), "the PBI for the problem isn't on the board");
  await seedItem(this, ext, { title: i.title, body: i.body, labels: i.labels });
  await poll(this);
  const r = (await pool().query<{ id: string; state: string }>("select id, state from item where source_id = $1 and external_id = $2", [sourceId(this), ext])).rows[0];
  assert.equal(r?.state, "Queued", "the readiness gate didn't queue the PBI for the problem");
  ctx(this).items.set(FILED, { id: r.id, ext });
});

/** The paragraphs of the request to the writer, which holds a short spec here in place of the real one. */
function request(world: object): string[] {
  const asked = filingCtx(world).writes[0];
  assert.ok(asked, "no request was made to the writer");
  return asked.prompt.split(/\n\s*\n/);
}

Then("the request to the writer asks how much data is enough when a fact is missing", function () {
  const ps = request(this);
  assert.ok(ps.some((p) => /\bmissing ?fact\b/i.test(p) && /\bhow much\b[^.\n]*\benough\b/i.test(p) && /"enough"/.test(p)),
    `no paragraph of the request asks how much data is enough, as "enough" of "missingFact":\n${ps.join("\n\n")}`);
});

Then("that request gives the three forms: attempts of a stage, finished items and days", function () {
  const all = request(this).join("\n\n");
  for (const form of [/\b\d+ (?:understand|specify|red|green|self-review|open-pr|pr-review|address) attempts\b/, /\b\d+ finished items\b/, /\b\d+ days\b/]) {
    assert.match(all, form, "the request leaves out one of the three forms");
  }
});

// ---- the spec ----

When(re(`a person reads the design spec's "Data model" section on collected data`), function () {
  const html = readFileSync(new URL(`../../${SPEC_PATH}`, import.meta.url), "utf8");
  const body = /<section id="data">[\s\S]*?<\/section>/.exec(html)?.[0];
  assert.ok(body && /<h2>[^\n]*Data model<\/h2>/.test(body), `${SPEC_PATH} has no "Data model" section`);
  // The passage is each paragraph, list entry or table row that names collected data.
  ctx(this).passage = [...body.matchAll(/<(p|li|tr)\b[^>]*>[\s\S]*?<\/\1>/g)].map((m) => text(parse(m[0]))).filter((t) => /\bcollected data\b/i.test(t));
});

function specSays(world: object, what: string, parts: RegExp[]): void {
  const passage = ctx(world).passage;
  assert.ok(passage?.length, `the "Data model" section says nothing of collected data, so not ${what}`);
  const sentences = passage.flatMap((p) => p.split(/(?<=[.!?])\s+/));
  assert.ok(sentences.some((s) => parts.every((p) => p.test(s))), `no sentence of the passage on collected data says ${what}:\n${passage.join("\n")}`);
}

Then("it says that collected data is kept in the factory's database, where a query reads it", function () {
  specSays(this, "that it is kept in the factory's database, where a query reads it", [/\bdatabase\b/i, /\bquer(?:y|ies)\b/i]);
});

Then("it says that long text goes to blob storage, with a database row pointing to it", function () {
  specSays(this, "that long text goes to blob storage, with a database row pointing to it", [/\btext\b/i, /\bblob storage\b/i, /\brow\b/i, /\bpoint(?:s|ing|er)?\b/i]);
});

Then("it says that an issue holds the conclusion and the query behind it, never the only copy of the data", function () {
  specSays(this, "that an issue holds the conclusion and the query behind it, never the only copy of the data",
    [/\bissue\b/i, /\bconclusion\b/i, /\bquery\b/i, /\b(?:never|not|isn't)\b[^.]*\bonly copy\b/i]);
});
