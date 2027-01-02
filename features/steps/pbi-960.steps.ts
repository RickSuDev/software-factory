// Step definitions for features/pbi-960-done-needs-live-evidence.feature.
//
// Four harnesses, one per part of the feature:
//
// - This repo's Definition of Done (@ac-1) is the checked-in `.factory/dod.md`. A line is one of its `- [ ]` items. It
//   requires the PR body's "Live evidence" section when it names the PR body and a "Live evidence" section. It asks
//   the section to name a log line or an API answer that proves the change in the running factory when it names a log
//   line, an API route or answer, proving, and the running factory.
//
// - The cell (@ac-2) is PBI 18's engine harness: a run for item 482 whose scenarios were signed off runs from Red. Its
//   Definition of Done is a `run: true` line and the live evidence line below. "The PR body the cell will open" is what
//   the open-pr agent writes, starting with "## Problem" as the PR body must. A "Live evidence" section is a
//   `## Live evidence` heading, naming the log line in backticks. "The cell checks the Definition of Done before the PR
//   opens" is the cell running on to open the PR. The line's verdict is the one the cell stored for it at open-pr, and
//   the stage's findings are what open-pr's attempts reported, its next attempts were told and its last transition
//   said. A Definition of Done check at open-pr checks the line against the PR body: either its verdict's reason
//   speaks of the "Live evidence" section, or the judge asked about the line was handed the section.
//
// - The running factory (@ac-3 to @ac-7) runs on PBI 4's test database with a fake board and a fake repo host. The repo
//   is "acme/widgets", with main's commits "0ld0001", "m3rge01" and "n3wer01", oldest first, each one's first parent the
//   one before it. Item 482 is issue 482 on the board, Accepted, its open run recording PR 57 merged as "m3rge01". The
//   fake repo host holds PR 57 with its body. A PR body's "Live evidence" section is a `## Live evidence` heading, then
//   a sentence naming either the worker log line, in backticks, or the route, as `GET <route>` in backticks, and what
//   its answer holds, in backticks.
//   "CI passed on main" sets CI's checks on the commit to success and runs the factory's CI check on merged items,
//   pollMergedCi, at that time. "The factory checks item 482's live evidence" runs pollMergedCi, then
//   src/scheduler/live-evidence.ts's checkLiveEvidence, with the fake running factory this file keeps: the commit it
//   runs and since when, its worker's start and output, and its API's answers. "CI passes on main" (@ac-7) runs the same.
//   Time is a fake clock, "2026-12-19T12:00:00Z" unless "the time is" (PBI 132's step) sets it. A commit the factory
//   "runs" with no time named it began running at "2026-12-19T09:00:00Z". The current worker started when the factory
//   began running its commit, and a line with no time named was printed an hour after that.
//   An item "moves to Done" on the check: PBI 168's "the factory holds item <n> in state "Done"" reads it Done, and it
//   was still Accepted when the When began. A comment "quoting live evidence" is one on item 482's issue that says
//   "live evidence", or holds the named line or route. Floor is the API's answer at GET /v1/floor, read at the clock's
//   time. A row of its "Waiting on you" is for item 482 when its `id` is the item's. What a row names is read from all
//   of its text values together.
//
// - The readiness check (@ac-8) is PBI 399's: its "the factory checks the repo's readiness for item <n>" and "the
//   readiness check reports the repo's config as invalid" hand over to this file. The config is valid but for
//   `live_evidence_hours`. A config parseRepoConfig turns down is invalid, and the gate hears its ConfigError's message.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fakeBacklog, fakeRepoHost } from "../../src/adapters/fake.ts";
import { apiApp } from "../../src/api/main.ts";
import { ConfigError, parseRepoConfig } from "../../src/config/repo-config.ts";
import { gate } from "../../src/gate/readiness.ts";
import { loadPolicy } from "../../src/policy/policy.ts";
import { checkLiveEvidence, type OutputLine, parseLiveEvidence, type RunningFactory } from "../../src/scheduler/live-evidence.ts";
import { pollMergedCi } from "../../src/scheduler/scheduler.ts";
import { withTx } from "../../src/store/db.ts";
import { appendEvent } from "../../src/store/events.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";
import { onTimeSet } from "./pbi-132.steps.ts";
import { pbi964 } from "./pbi-964.steps.ts";
import { runTheCell, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { pbi1065 } from "./pbi-1065.steps.ts";
import { keepNoRecord } from "../support/gate-records.ts";

const REPO = "acme/widgets";
const REPO_URL = `https://github.com/${REPO}`;
const MAIN = ["0ld0001", "m3rge01", "n3wer01"];
export const MERGE = "m3rge01";
const PR = 57;
const ISSUER = "https://issuer.pbi-960.test";
const OPERATOR = "olga-960";
const NOW = "2026-12-19T12:00:00Z";
const RUNS_SINCE = "2026-12-19T09:00:00Z";
const HOUR = 3_600_000;

const LIVE_LINE = `The PR body's "Live evidence" section names a log line the worker prints, or an API route and what its answer holds, that proves the change in the running factory.`;
const PROBLEM = "## Problem\n\nItem 482 asked for it.\n\n## Solution\n\nThe change does what it asked.";

const pool = () => need().pool;

// ---- the running factory's world ----

type Factory = {
  /** The commits the factory ran, oldest first. The last with no `until` is the one it runs. */
  ran: { sha: string; since: Date; until: Date | null }[];
  workerStarted: Date | null;
  lines: OutputLine[];
  routes: Map<string, string>;
};

type Ctx = {
  now: Date;
  sourceId: string;
  fake: ReturnType<typeof fakeBacklog>;
  host: ReturnType<typeof fakeRepoHost>;
  repoId: string;
  itemId?: string;
  /** The item's number, its issue's: 482 unless PBI 1034's scenarios name another. */
  n?: number;
  /**
   * Set by PBI 1034's harness, whose items leave Waiting on you by moving to Done: Floor not listing such an item then
   * needn't find it still Accepted.
   */
  doneLeavesWaiting?: boolean;
  factory: Factory;
  /** The item's state when the scenario's When began. */
  before?: string;
  /** The live evidence comment a Then last found. */
  comment?: string;
  /** The Waiting on you row a Then last found, as its text values. */
  row?: string;
  /** The merged PR's body. */
  body?: string;
};

type World = { pbi960?: Ctx; pbi960Cell?: CellWorld; pbi960Config?: ConfigWorld; holdsItemIn?: (n: number, state: string) => Promise<void> };

export function mine(world: object): Ctx {
  const w = world as World;
  assert.ok(w.pbi960, "the running factory's harness isn't set up");
  return w.pbi960;
}

// PBI 1034's scenarios run on this same running factory's harness.
// Its items leave Waiting on you by moving to Done.
Before({ tags: "(@pbi-960 and not @ac-1 and not @ac-2 and not @ac-8) or @pbi-1034", ...long }, async function ({ pickle }) {
  await setUpRunningFactory(this);
  if (pickle.tags.some((t) => t.name === "@pbi-1034")) mine(this).doneLeavesWaiting = true;
});

/**
 * Sets up the running factory's harness on `world`: the test database emptied, a fake board and repo host, main's
 * commits and a running factory that runs nothing yet. PBI 1012's steps set it up through here too.
 */
export async function setUpRunningFactory(world: object): Promise<void> {
  const d = await testDb();
  assert.ok(d, "the test database isn't available");
  await d.pool.query('truncate item, event, backlog_source, repo, "user", override cascade');
  await d.pool.query(
    `update wip_policy set mode = 'fixed', wip_min = 1, wip_max = 1, current_wip = 1, review_capacity = 3, usage_reserve_at = 0.7,
       usage_paused_until = null, daily_budget = null`,
  );
  const fake = fakeBacklog();
  const host = fakeRepoHost();
  const sourceId = (await d.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'pbi-960') returning id")).rows[0].id;
  const repoId = (await d.pool.query<{ id: string }>("insert into repo (host_adapter, url) values ('fake', $1) returning id", [REPO_URL])).rows[0].id;
  // Main's commits, each one's first parent the one before it, and a valid config at each.
  host.branches.set(`${REPO}@main`, [...MAIN]);
  MAIN.forEach((sha, i) => {
    if (i > 0) host.parents.set(`${REPO}@${sha}`, MAIN[i - 1]!);
    host.files.set(`${REPO}@${sha}:.factory/config.yml`, baseConfig().join("\n") + "\n");
  });
  host.heads.set(REPO, MAIN.at(-1)!);
  const m: Ctx = { now: new Date(NOW), sourceId, fake, host, repoId, factory: { ran: [], workerStarted: null, lines: [], routes: new Map() } };
  const w = world as World;
  w.pbi960 = m;
  w.holdsItemIn = (n, state) => holdsItemIn(world, n, state);
}

onTimeSet.push(async (world, at) => {
  const m = (world as World).pbi960;
  if (m) m.now = at;
});

function runningFactory(m: Ctx): RunningFactory {
  const f = m.factory;
  return {
    repo: REPO,
    async commit() {
      const current = f.ran.filter((r) => r.until === null).at(-1);
      return current ? { sha: current.sha, since: current.since } : null;
    },
    async workerOutput() {
      return { startedAt: f.workerStarted ?? f.ran.at(-1)?.since ?? m.now, lines: f.lines.map((l) => ({ ...l })) };
    },
    async answer(route: string) {
      const body = f.routes.get(route);
      return body === undefined ? { status: 404, body: JSON.stringify({ error: "not found" }) } : { status: 200, body };
    },
  };
}

const deps = (m: Ctx, at = m.now) => ({ pool: pool(), repoHost: m.host, backlogFor: () => m.fake.adapter, now: at, factory: runningFactory(m) });

async function stateNow(m: Ctx): Promise<string | undefined> {
  assert.ok(m.itemId, "item 482 isn't in place");
  return (await pool().query<{ state: string }>("select state from item where id = $1", [m.itemId])).rows[0]?.state;
}

/** The factory's pass over merged items: its CI check, then its live evidence check. */
async function factoryPass(m: Ctx): Promise<void> {
  await pollMergedCi(deps(m));
  await checkLiveEvidence(deps(m));
}

// ---- the item and its PR ----

/** Item 482, Accepted, its open run recording PR 57 merged into main as "m3rge01", with `body` as the PR's body. */
export async function acceptedItem(world: object, n: number, body: string): Promise<void> {
  const m = mine(world);
  m.n = n;
  const ext = String(n);
  m.body = body;
  await m.fake.seed({ externalId: ext, title: `Item ${n}`, labels: ["factory"], repo: REPO, acceptanceCriteria: ["It works"] });
  m.itemId = (await pool().query<{ id: string }>(
    "insert into item (source_id, external_id, title, state, repo) values ($1, $2, $3, 'Accepted', $4) returning id",
    [m.sourceId, ext, `Item ${n}`, REPO],
  )).rows[0].id;
  const branch = `factory/pbi-${n}-r1`;
  m.host.prs.push({
    number: PR, repo: REPO, branch, base: "main", title: `Item ${n}`, body, headSha: `head-${n}`, open: false, merged: true,
    mergeSha: MERGE, mergeable: true, reviewers: [], comments: [], reviews: [],
  });
  await pool().query(
    `insert into run (item_id, repo_id, run_number, next_stage, branch, pr_number, pr_url, merge_sha, config_sha)
     values ($1, $2, 1, 'open-pr', $3, $4, $5, $6, 'c1')`,
    [m.itemId, m.repoId, branch, PR, `${REPO_URL}/pull/${PR}`, MERGE],
  );
  await withTx(pool(), (tx) => appendEvent(tx, {
    actor: "system", actorId: "poller", itemId: m.itemId!, kind: "transition", payload: { from: "InReview", to: "Accepted", event: "merged" },
    at: new Date(m.now.getTime() - 4 * HOUR),
  }));
}

const prBody = (evidence: string | null) =>
  `${PROBLEM}\n\nRefs #482${evidence === null ? "" : `\n\n## Live evidence\n\n${evidence}`}`;

Given("item {int} is Accepted and its PR's {string} section names the worker log line {string}", long, async function (n: number, section: string, line: string) {
  assert.equal(section, "Live evidence");
  await acceptedItem(this, n, prBody(`Once the factory runs this change, the worker prints the log line \`${line}\`.`));
});

Given("item {int} is Accepted and its PR's {string} section names the route {string} and says its answer holds {string}", long, async function (n: number, section: string, route: string, holds: string) {
  assert.equal(section, "Live evidence");
  await acceptedItem(this, n, prBody(`Once the factory runs this change, \`GET ${route}\` answers with a body that holds \`${holds}\`.`));
});

Given("item {int} is Accepted and its PR body has no {string} section", long, async function (n: number, section: string) {
  assert.equal(section, "Live evidence");
  await acceptedItem(this, n, prBody(null));
});

// ---- CI on main ----

export function ciPassed(m: Ctx, sha: string): void {
  assert.ok(MAIN.includes(sha), `commit "${sha}" isn't on main`);
  m.host.runs.set(`${REPO}@${sha}`, ["test", "bdd", "lint", "build"].map((name, i) => ({ name, status: "success" as const, url: `${REPO_URL}/runs/${900 + i}` })));
  m.host.checks.set(`${REPO}@${sha}`, "success");
}

Given("CI passed on main at commit {string}", long, async function (sha: string) {
  const m = mine(this);
  ciPassed(m, sha);
  await pollMergedCi(deps(m));
});

Given("CI passed on main at commit {string} at {string}", long, async function (sha: string, at: string) {
  const m = mine(this);
  ciPassed(m, sha);
  await pollMergedCi(deps(m, new Date(at)));
});

When("CI passes on main at commit {string}", long, async function (sha: string) {
  const m = mine(this);
  m.before = await stateNow(m);
  ciPassed(m, sha);
  await factoryPass(m);
});

// ---- the running factory ----

function runs(m: Ctx, sha: string, since: Date, until: Date | null = null): void {
  assert.ok(MAIN.includes(sha), `commit "${sha}" isn't on main`);
  m.factory.ran.push({ sha, since, until });
  if (until === null) m.factory.workerStarted = since;
}

Given("the running factory runs commit {string}", function (sha: string) {
  runs(mine(this), sha, new Date(RUNS_SINCE));
});

Given("the running factory began running commit {string} at {string}", function (sha: string, at: string) {
  runs(mine(this), sha, new Date(at));
});

Given("the running factory ran commit {string} until {string}", function (sha: string, until: string) {
  const end = new Date(until);
  runs(mine(this), sha, new Date(end.getTime() - 48 * HOUR), end);
});

function workerStart(m: Ctx): Date {
  assert.ok(m.factory.workerStarted, "the running factory runs no commit yet");
  return m.factory.workerStarted;
}

/** The worker's own lines since it started, around any line a step names. */
function routineOutput(m: Ctx): void {
  const start = workerStart(m).getTime();
  if (m.factory.lines.some((l) => l.text === "worker started")) return;
  m.factory.lines.push({ at: new Date(start), text: "worker started" }, { at: new Date(start + 60_000), text: "scheduler: tick took 12ms" });
}

Given("the worker's output since it started holds the line {string}", function (line: string) {
  const m = mine(this);
  routineOutput(m);
  m.factory.lines.push({ at: new Date(workerStart(m).getTime() + HOUR), text: line });
});

Given("the worker's output since it started holds the line {string} at {string}", function (line: string, at: string) {
  const m = mine(this);
  routineOutput(m);
  assert.ok(new Date(at) >= workerStart(m), `${at} is before the worker started`);
  m.factory.lines.push({ at: new Date(at), text: line });
});

Given("the worker's output since it started doesn't hold the line {string}", function (line: string) {
  const m = mine(this);
  routineOutput(m);
  assert.ok(!m.factory.lines.some((l) => l.text.includes(line)), `the worker's output holds "${line}"`);
});

Given("the line {string} was printed only by an earlier worker, before the current worker started", function (line: string) {
  const m = mine(this);
  routineOutput(m);
  m.factory.lines.unshift({ at: new Date(workerStart(m).getTime() - HOUR), text: line });
});

const unescape = (s: string) => s.replace(/\\"/g, '"');

Given("the running factory's {string} answers with a body holding {string}", function (route: string, holds: string) {
  mine(this).factory.routes.set(route, JSON.stringify({ waitingOnYou: [], [holds]: [{ item: "482" }] }));
});

Given("the running factory's {string} answers with a body that doesn't hold {string}", function (route: string, holds: string) {
  const body = JSON.stringify({ waitingOnYou: [], productionLine: [] });
  assert.ok(!body.includes(holds));
  mine(this).factory.routes.set(route, body);
});

Given("the running factory's {string} answers with the body {string}", function (route: string, body: string) {
  mine(this).factory.routes.set(route, unescape(body));
});

// ---- the check ----

When("the factory checks item {int}'s live evidence", long, async function (_n: number) {
  const m = mine(this);
  m.before = await stateNow(m);
  await factoryPass(m);
});

When("the factory checks item {int}'s live evidence twice", long, async function (_n: number) {
  const m = mine(this);
  m.before = await stateNow(m);
  await factoryPass(m);
  await factoryPass(m);
});

// PBI 168's "the factory holds item <n> in state" hands over here.
async function holdsItemIn(world: object, n: number, state: string): Promise<void> {
  const m = mine(world);
  assert.equal(n, m.n ?? 482, `the scenario holds item ${m.n ?? 482}, not ${n}`);
  const now = await stateNow(m);
  assert.equal(now, state, `item ${n} is ${now}, not ${state}`);
  if (state === "Done") {
    assert.equal(m.before, "Accepted", `item ${n} was already ${m.before} when the scenario's When began, so the When didn't move it to Done`);
  }
}

// ---- the issue's comments ----

const quotesEvidence = (body: string) => /live evidence/i.test(body) || body.includes("outbox drained 0 rows") || body.includes("/api/floor");

async function evidenceComments(m: Ctx): Promise<string[]> {
  return (await m.fake.comments(String(m.n ?? 482))).filter(quotesEvidence);
}

Then("item {int}'s issue has no comment quoting live evidence", long, async function (_n: number) {
  const found = await evidenceComments(mine(this));
  assert.deepEqual(found, [], `item 482's issue has a comment quoting live evidence:\n${found.join("\n---\n")}`);
});

Then("item {int}'s issue has exactly one comment quoting live evidence", long, async function (_n: number) {
  const m = mine(this);
  const found = await evidenceComments(m);
  assert.equal(found.length, 1, `item 482's issue has ${found.length} comments quoting live evidence:\n${found.join("\n---\n")}`);
  m.comment = found[0];
});

function theComment(world: object): string {
  const c = mine(world).comment;
  assert.ok(c !== undefined, "no live evidence comment was found");
  return c;
}

Then("that comment quotes the line {string}", function (line: string) {
  assert.ok(theComment(this).includes(line), `the comment doesn't quote "${line}":\n${theComment(this)}`);
});

/** `iso` as the comment may write it: whole, with milliseconds, or as "YYYY-MM-DD HH:MM" in UTC. */
function timeRe(iso: string): RegExp {
  const d = new Date(iso);
  const day = d.toISOString().slice(0, 10);
  const hm = d.toISOString().slice(11, 16);
  const s = d.toISOString().slice(16, 19);
  return new RegExp(`${day}[T ]${hm}(?:${s}(?:\\.000)?)?(?:Z| UTC)?`);
}

Then("that comment gives the time {string}", function (at: string) {
  assert.match(theComment(this), timeRe(at), `the comment doesn't give the time ${at}:\n${theComment(this)}`);
});

Then("that comment names the commit {string}", function (sha: string) {
  // #1065's comment is one the factory made on a flaky issue, and its commit is a label.
  if (pbi1065.active(this)) return pbi1065.thatCommentNamesCommit(this, sha);
  assert.ok(theComment(this).includes(sha), `the comment doesn't name the commit ${sha}:\n${theComment(this)}`);
});

Then("that comment quotes the answer from {string}, holding {string}", function (route: string, holds: string) {
  const c = theComment(this);
  assert.ok(c.includes(route), `the comment doesn't name ${route}:\n${c}`);
  const answer = mine(this).factory.routes.get(route);
  assert.ok(answer, `${route} has no answer`);
  assert.ok(c.includes(holds), `the comment doesn't quote an answer holding "${holds}":\n${c}`);
  assert.ok(c.includes(answer) || c.includes(JSON.stringify(JSON.parse(answer), null, 2)), `the comment doesn't quote ${route}'s answer ${answer}:\n${c}`);
});

// ---- Floor ----

/** Every string a value holds, depth first. */
function strings(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(strings);
  if (v && typeof v === "object") return Object.values(v).flatMap(strings);
  return [];
}

async function floorWaiting(m: Ctx): Promise<Record<string, unknown>[]> {
  const subject = (await pool().query<{ subject: string }>(
    `insert into "user" (issuer, subject, github_login, role) values ($1, $2, $2, 'operator')
     on conflict (issuer, subject) do update set role = excluded.role returning subject`,
    [ISSUER, OPERATOR],
  )).rows[0].subject;
  const { app, close } = apiApp({
    pool: pool(), issuer: ISSUER, audience: "pbi-960", webhookSecret: "unused", readBlob: async () => null, env: {},
    repoHost: m.host, now: () => m.now, verify: async (h) => (h ? { issuer: ISSUER, subject } : null),
  });
  try {
    const r = await app.request("/v1/floor", { headers: { authorization: "Bearer pbi-960" } });
    const body = await r.json() as { waitingOnYou?: Record<string, unknown>[] };
    assert.equal(r.status, 200, `GET /v1/floor answered ${r.status}: ${JSON.stringify(body).slice(0, 300)}`);
    return body.waitingOnYou ?? [];
  } finally {
    await close();
  }
}

async function waitingRow(world: object): Promise<Record<string, unknown> | undefined> {
  const m = mine(world);
  return (await floorWaiting(m)).find((r) => r.id === m.itemId);
}

Then("Floor lists item {int} under Waiting on you", long, async function (_n: number) {
  // #964 reads its own item's row, on its own control plane.
  if (pbi964.db(this)) return pbi964.floorLists(this, _n, true);
  assert.ok(await waitingRow(this), "Floor doesn't list item 482 under Waiting on you");
});

Then("Floor doesn't list item {int} under Waiting on you", long, async function (_n: number) {
  if (pbi964.db(this)) return pbi964.floorLists(this, _n, false);
  const m = mine(this);
  // An item that left Accepted waits on no evidence, so its absence there would show nothing. One whose PR names no
  // live evidence (PBI 1012) is Done once CI passes on main, and Floor must not list it either. PBI 1034's items leave
  // Waiting on you by moving to Done, which its scenarios check first.
  if (!m.doneLeavesWaiting) {
    const expected = m.body !== undefined && parseLiveEvidence(m.body) === null ? "Done" : "Accepted";
    assert.equal(await stateNow(m), expected, `item 482 isn't ${expected === "Done" ? "Done" : "held Accepted for its live evidence"}`);
  }
  const row = await waitingRow(this);
  assert.equal(row, undefined, `Floor lists item 482 under Waiting on you: ${JSON.stringify(row)}`);
});

export async function entry(world: object): Promise<string> {
  const row = await waitingRow(world);
  assert.ok(row, "Floor doesn't list item 482 under Waiting on you");
  const text = strings(row).join("\n");
  mine(world).row = text;
  return text;
}

function lastEntry(world: object): string {
  const t = mine(world).row;
  assert.ok(t !== undefined, "no Waiting on you entry was read");
  return t;
}

Then("Floor's Waiting on you entry for item {int} names the check for the worker log line {string}", long, async function (_n: number, line: string) {
  const t = await entry(this);
  assert.ok(t.includes(line) && /log line|worker/i.test(t), `the entry doesn't name the check for the worker log line "${line}":\n${t}`);
});

Then("Floor's Waiting on you entry for item {int} names the check for the route {string} holding {string}", long, async function (_n: number, route: string, holds: string) {
  const t = await entry(this);
  assert.ok(t.includes(route) && t.includes(holds), `the entry doesn't name the check for ${route} holding "${holds}":\n${t}`);
});

Then("it says the factory found no such line in the worker's output", function () {
  const t = lastEntry(this);
  assert.ok(/worker/i.test(t) && /\bno\b[^\n]*\bline\b|not found|didn't find|did not find|found no/i.test(t),
    `the entry doesn't say the factory found no such line in the worker's output:\n${t}`);
});

Then("it quotes the answer the factory found, {string}", function (body: string) {
  const t = lastEntry(this);
  assert.ok(t.includes(unescape(body)), `the entry doesn't quote the answer ${unescape(body)}:\n${t}`);
});

Then("it names the commit {string}", function (sha: string) {
  const t = lastEntry(this);
  assert.ok(t.includes(sha), `the entry doesn't name the commit ${sha}:\n${t}`);
});

// ---- this repo's Definition of Done (@ac-1) ----

type DodWorld = { lines: string[]; line?: string };

When("a test reads this repo's {string}", function (path: string) {
  const text = readFileSync(path, "utf8");
  (this as { pbi960Dod?: DodWorld }).pbi960Dod = { lines: text.split("\n").filter((l) => /^\s*- \[[ x]\]/.test(l)) };
});

function dodRead(world: object): DodWorld {
  const d = (world as { pbi960Dod?: DodWorld }).pbi960Dod;
  assert.ok(d, "no test read the Definition of Done");
  return d;
}

Then("it has a line requiring the PR body's {string} section", function (section: string) {
  const d = dodRead(this);
  d.line = d.lines.find((l) => /PR body/i.test(l) && l.includes(section) && /section/i.test(l));
  assert.ok(d.line, `no line of the Definition of Done requires the PR body's "${section}" section:\n${d.lines.join("\n")}`);
});

Then("that line asks the section to name a log line or an API answer that proves the change in the running factory", function () {
  const l = dodRead(this).line;
  assert.ok(l, "no live evidence line was found");
  // #1487: the log line it asks for is the item's own start line, which the worker prints.
  assert.match(l, /\blog line\b|\bstart line\b.*\bthe worker prints\b/i, `the line doesn't ask for a log line: ${l}`);
  assert.match(l, /API (?:route|answer)|route/i, `the line doesn't ask for an API answer: ${l}`);
  assert.match(l, /prov(?:es|e|ing)/i, `the line doesn't ask that it prove the change: ${l}`);
  assert.match(l, /running factory/i, `the line doesn't name the running factory: ${l}`);
});

// ---- the cell's Definition of Done check (@ac-2) ----

type CellWorld = { body: string; line: string };

/** PBI 18's run, which "a run for item <n> whose scenarios were signed off" set up. */
function cellCtx(world: object): CellCtx {
  const c = (world as { pbi18?: CellCtx }).pbi18;
  assert.ok(c, "no run was set up");
  return c;
}

function cellWorld(world: object): CellWorld {
  const w = world as World;
  w.pbi960Cell ??= { body: prBody(null), line: LIVE_LINE };
  return w.pbi960Cell;
}

Given("the repo's Definition of Done has a line requiring the PR body's {string} section", function (section: string) {
  assert.equal(section, "Live evidence");
  const c = cellCtx(this);
  c.dod = `- [ ] Typecheck passes. \`run: true\`\n- [ ] ${cellWorld(this).line}\n`;
});

Given("the PR body the cell will open has no {string} section", function (section: string) {
  assert.equal(section, "Live evidence");
  cellWorld(this).body = prBody(null);
});

Given("the PR body the cell will open has a {string} section naming the worker log line {string}", function (section: string, line: string) {
  assert.equal(section, "Live evidence");
  cellWorld(this).body = prBody(`Once the factory runs this change, the worker prints the log line \`${line}\`.`);
});

const JUDGED = /^\{"index":\d+,"criterion":/m;

When("the cell checks the Definition of Done before the PR opens", { timeout: 120_000 }, async function () {
  const c = cellCtx(this);
  const w = cellWorld(this);
  // The open-pr agent writes the PR body. Its other calls, the Definition of Done judge and the risk classifier, answer as PBI 18's do.
  c.agent = async (a: { prompt: string; mode: string; agent?: string }, base) => {
    const r = await base(a);
    if (c.stage !== "open-pr" || a.mode === "judge" || a.agent || JUDGED.test(a.prompt)) return r;
    return { ...r, text: w.body };
  };
  await runTheCell(this);
});

type V = { index: number; criterion: string; status: string; reason: string };

/** The verdicts the cell stored for the live evidence line at open-pr, oldest first. */
function openPrVerdicts(c: CellCtx, line: string): V[] {
  return [...(c.earlierCalls ?? []), ...c.calls]
    .filter((x) => x.route === "/policy-results" && x.body.file === "dod" && x.body.stageId === "open-pr")
    .flatMap((x) => (x.body.verdicts as V[]).filter((v) => v.criterion === line));
}

const saysMissing = (text: string) =>
  /Live evidence/i.test(text) && (/missing/i.test(text) || /\bno\s+["“`]?Live evidence["”`]?\s+section/i.test(text) || /\b(?:lacks|without)\b/i.test(text));

function lastVerdict(world: object): V {
  const c = cellCtx(world);
  const all = openPrVerdicts(c, cellWorld(world).line);
  assert.ok(all.length, `the cell checked no Definition of Done line requiring live evidence before the PR opened${c.error ? ` (the cell failed: ${String(c.error)})` : ""}`);
  return all.at(-1)!;
}

Then("the Definition of Done line requiring live evidence fails", function () {
  const v = lastVerdict(this);
  assert.equal(v.status, "failed", `the line ${v.status}: ${v.reason}`);
});

Then("its reason names the missing {string} section", function (section: string) {
  const v = lastVerdict(this);
  assert.ok(v.reason.includes(section) && saysMissing(v.reason), `the line's reason doesn't name the missing "${section}" section: ${v.reason}`);
});

Then("the stage's findings name the missing {string} section", function (section: string) {
  const c = cellCtx(this);
  const calls = [...(c.earlierCalls ?? []), ...c.calls];
  const texts = [
    ...calls.filter((x) => (x.route === "/stage" && x.body.stageId === "open-pr") || x.route === "/transition").map((x) => strings(x.body).join("\n")),
    ...c.agentCalls.filter((a) => a.stage === "open-pr" && !JUDGED.test(a.prompt)).map((a) => a.prompt),
  ];
  assert.ok(texts.some((t) => t.split("\n").some((l) => l.includes(section) && saysMissing(l))),
    `no finding of open-pr names the missing "${section}" section${c.error ? ` (the cell failed: ${String(c.error)})` : ""}`);
});

Then("no PR is opened for item {int}", function (_n: number) {
  const c = cellCtx(this);
  assert.deepEqual(c.prBodies, [], `the cell opened a PR:\n${c.prBodies.join("\n---\n")}`);
});

Then("no reason for the Definition of Done line requiring live evidence says the {string} section is missing", function (section: string) {
  const c = cellCtx(this);
  const w = cellWorld(this);
  const all = openPrVerdicts(c, w.line);
  assert.ok(all.length, `the cell checked no Definition of Done line requiring live evidence before the PR opened${c.error ? ` (the cell failed: ${String(c.error)})` : ""}`);
  const missing = all.filter((v) => saysMissing(v.reason));
  assert.deepEqual(missing, [], `a reason says the "${section}" section is missing`);
  // The check read the PR body: the line's reason speaks of its section, or the judge asked about the line was handed it.
  const named = /`([^`]+)`/.exec(w.body.split(`## ${section}`)[1] ?? "")?.[1] ?? "";
  const judgedWithBody = c.agentCalls.some((a) => a.stage === "open-pr" && JUDGED.test(a.prompt) && a.prompt.includes(w.line) && a.prompt.includes(named));
  assert.ok(all.some((v) => v.reason.includes(section)) || judgedWithBody,
    `the line was checked without the PR body's "${section}" section: ${JSON.stringify(all.map((v) => v.reason))}`);
});

// ---- the readiness check (@ac-8) ----

type ConfigWorld = { value: string; readiness?: { ready: boolean; results: { reason: string }[] } };

function baseConfig(): string[] {
  return [
    "reviewers:", "  - owner",
    "bdd:", '  parse: "npm run bdd -- --dry-run"', '  run: "npm run bdd"', "  report: reports/bdd.ndjson",
    "commands:", '  test: "npm test"', '  lint: "npm run lint"',
  ];
}

Given(/^the repo's "\.factory\/config\.yml" sets `live_evidence_hours` to (.+)$/, function (value: string) {
  (this as World).pbi960Config = { value };
});

function configWorld(world: object): ConfigWorld {
  const c = (world as World).pbi960Config;
  assert.ok(c, "no step set the repo's live_evidence_hours");
  return c;
}

/** PBI 399's readiness steps hand over here in this feature's scenarios. */
export const pbi960 = {
  active: (world: object) => (world as World).pbi960Config !== undefined,
  async checkReadiness(world: object, item: number): Promise<void> {
    const c = configWorld(world);
    const yaml = [...baseConfig(), `live_evidence_hours: ${c.value}`].join("\n") + "\n";
    let configValid = true;
    let configError: string | undefined;
    try {
      parseRepoConfig(yaml);
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e;
      configValid = false;
      configError = e.message;
    }
    const backlog = fakeBacklog();
    const id = await backlog.seed({ externalId: String(item), title: `Item ${item}`, acceptanceCriteria: ["Totals add up"] });
    const found = await backlog.adapter.getItem(id);
    assert.ok(found, `the fake backlog has no item ${item}`);
    const dor = await loadPolicy(async () => null, "dor");
    const judge = async (_i: unknown, d: { criteria: { index: number }[] }) =>
      [...d.criteria.map((cr) => JSON.stringify({ index: cr.index, status: "passed", reason: "ok" })), JSON.stringify({ flags: [] })].join("\n");
    c.readiness = await gate(found, {
      readinessSha: "pbi-960", dor, dodExists: true, configValid, ...(configError ? { configError } : {}), repoKnown: true, saveRecord: keepNoRecord, judge, adapter: backlog.adapter,
    });
  },
  readiness(world: object): ConfigWorld["readiness"] {
    return configWorld(world).readiness;
  },
};

Then("the report names `live_evidence_hours`", function () {
  const r = configWorld(this).readiness;
  assert.ok(r, "the readiness check didn't run");
  assert.ok(r.results.some((v) => v.reason.includes("live_evidence_hours")),
    `no line of the readiness report names live_evidence_hours: ${JSON.stringify(r.results.map((v) => v.reason))}`);
});

After({ tags: "@pbi-960" }, function () {
  const w = this as World;
  delete w.holdsItemIn;
});
