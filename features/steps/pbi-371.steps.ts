// Step definitions for features/pbi-371-comment-commands-by-polling.feature.
//
// The @db scenarios run on PBI 156's two fake boards and PBI 8's database, with PBI 218's and PBI 219's items, people
// and Thens, and PBI 353's for scenarios sent back. The fake boards hold the comments people post (fakeBacklog's postComment). "The worker polls every board
// once" runs src/watcher/poller.ts's pollOnce on each board, then src/worker/outbox.ts's workOutbox once. One scenario
// runs the whole worker in place of that, with no interval set, as `aspire run` sets none, on a fake clock. Another
// gives pollOnce the real GitHub adapter, over a stand-in for GitHub that answers the REST and GraphQL calls it makes.
//
// The contract these steps set up, which the code reads:
// - pollOnce reads comments through the board adapter's `issueComments` (src/adapters/types.ts), for each item in its
//   own repo. A read that throws is that item's own failure: other items and boards go on, and the next poll reads again.
// - A comment carries the same id from a poll and from a webhook delivery, and that id is what makes it count once.
// - A comment's own `postedAt` says which question it may answer, and not when the factory read it.
// - GitHub gives a comment's time in whole seconds. A comment posted during a poll can so carry a time a little before
//   the poll's start, and the next poll must still read it.
// - pollOnce takes its time from `clock`, and that's the time the API's GET /v1/floor gives as `commentsReadAt`, an ISO
//   time: of all the boards, the one read longest ago, or null when one was never read. The SPA's Floor shows it, aged
//   against the floor's `at` as the worker's heartbeat is.
//
// Times: nothing here waits for a second to pass. The question or request an item starts out with is moved ten minutes
// into the past before the first comment on it. A comment's time is the second it's posted in, or the first whole second
// after the question it follows, when that is later.
//
// "The item is queued again" claims the item in a transaction that's rolled back, since an answered item in NeedsInput
// is claimed from there, and only one that was Abandoned or in FeatureChangeRequest moves to Queued first.
//
// The Floor scenarios run on PBI 279's and PBI 280's harness: the SPA on a stubbed API and a fake clock.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { githubBacklog, parseGitHubWebhook, type FieldMap } from "../../src/adapters/github/backlog.ts";
import type { BacklogAdapter, PersonComment } from "../../src/adapters/types.ts";
import { apiApp } from "../../src/api/main.ts";
import { fakeClock } from "../../src/clock.ts";
import { decide } from "../../src/control/decisions.ts";
import { withTx } from "../../src/store/db.ts";
import { requestFeatureChange } from "../../src/store/feature-change.ts";
import { claimNext } from "../../src/store/items.ts";
import { pollOnce, POLL_INTERVAL_MS, type PollDeps } from "../../src/watcher/poller.ts";
import { handleWebhook } from "../../src/watcher/webhook.ts";
import { workOutbox } from "../../src/worker/outbox.ts";
import { callApi, TEST_AUDIENCE, TEST_ISSUER, testBearer } from "../support/split-services.ts";
import { clocksOf, pass as passClocks, passUntil, workerClock } from "../support/worker-clocks.ts";
import { ctx as p156, startWorker, type Board } from "./pbi-156.steps.ts";
import { freshDb } from "./pbi-17.steps.ts";
import { item, newItem, REPO } from "./pbi-218.steps.ts";
import { boardHolding, boardNamed, ctx as p219, host, repoId, workerDeps } from "./pbi-219.steps.ts";
import { ctx as pbi279, floorRoot, text } from "./pbi-279.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const UNIT: Record<string, number> = { second: SECOND, minute: MINUTE, hour: 60 * MINUTE };
const WEBHOOK_SECRET = "pbi-371-webhook-secret";
const VIEWER = "vera";
/** The day "at 10:00" falls on, in UTC. */
const DAY = "2026-11-06";

type Posted = PersonComment & { issue: string; repo: string };
type Ctx = {
  /** Every comment people posted, in order. */
  posted: Posted[];
  /** When the question or request each item last waited on was asked, by item id. */
  asked: Map<string, Date>;
  /** The boards, by name, whose next read of comments GitHub fails, and whether one has failed in the poll under way. */
  failNext: Set<string>;
  failed: boolean;
  /** What happens just after the next read of this issue's comments. */
  afterRead?: { issue: string; then: () => Promise<void> };
  /** The adapters the worker holds, by board name. A restarted worker builds new ones. */
  adapters: Map<string, BacklogAdapter>;
  api?: ReturnType<typeof apiApp>;
  /** The floor the API gave when a scenario asked for it before its Then. */
  floor?: Record<string, unknown>;
  /** The board on the stand-in for GitHub. */
  github?: GitHub;
};

function ctx(world: object): Ctx {
  const w = world as { pbi371?: Ctx };
  w.pbi371 ??= { posted: [], asked: new Map(), failNext: new Set(), failed: false, adapters: new Map() };
  return w.pbi371;
}

// The shared database keeps the boards of earlier scenarios, and the API's floor goes by every board the factory has.
Before({ tags: "@pbi-371 and @db", ...long }, async function () {
  await (await testDb())?.pool.query("truncate backlog_source cascade");
});

After({ tags: "@pbi-371", ...long }, async function () {
  await (this as { pbi371?: Ctx }).pbi371?.api?.close();
});

const pool = () => need().pool;
const num = (issue: string) => issue.replace(/^#/, "");
const held = async (world: object, issue: string) => item(world, issue, await boardHolding(world, issue));

// ---- when things were asked and posted ----

/** The time now, by the database's clock or the running worker's, whichever is later. */
async function nowMs(world: object): Promise<number> {
  const db = (await pool().query<{ now: Date }>("select now() as now")).rows[0].now.getTime();
  return Math.max(db, ...clocksOf(world).map((c) => c.now().getTime()));
}

const wholeSecond = (ms: number) => Math.floor(ms / SECOND) * SECOND;

/** When what the item waits on was asked. The first time, it's moved ten minutes into the past. */
async function askedAt(world: object, itemId: string): Promise<Date> {
  const c = ctx(world);
  const known = c.asked.get(itemId);
  if (known) return known;
  const at = new Date(wholeSecond(await nowMs(world)) - 10 * MINUTE);
  const q = await pool().query("update question set asked_at = $2 where item_id = $1 and answer is null and closed_at is null", [itemId, at]);
  const r = await pool().query("update event set at = $2 where item_id = $1 and payload->>'event' = 'feature_change_requested'", [itemId, at]);
  assert.equal((q.rowCount ?? 0) + (r.rowCount ?? 0), 1, "the item doesn't wait on exactly one question or request");
  c.asked.set(itemId, at);
  return at;
}

async function post(world: object, login: string, body: string, issue: string, o: { repo?: string; before?: boolean } = {}): Promise<void> {
  const board = boardNamed(world, await boardHolding(world, issue));
  const asked = (await askedAt(world, await item(world, issue, board.name))).getTime();
  const at = o.before ? asked - MINUTE : Math.max(wholeSecond(await nowMs(world)), Math.ceil(asked / SECOND) * SECOND);
  const repo = o.repo ?? (await board.fake.adapter.getItem(num(issue)))?.repo;
  assert.ok(repo, `item ${issue} on the board names no repo`);
  const c = board.fake.postComment({ externalId: num(issue), repo, login, body, postedAt: new Date(at).toISOString().replace(".000Z", "Z") });
  ctx(world).posted.push({ ...c, issue, repo });
}

Given("{string} has posted the comment {string} on issue {string} in the item's own repo", long, async function (login: string, body: string, issue: string) {
  await post(this, login, body, issue);
});

Given("{string} has then posted the comment {string} on issue {string} in the item's own repo", long, async function (login: string, body: string, issue: string) {
  await post(this, login, body, issue);
});

Given("{string} has posted the comment {string} on issue {string} in the repo {string}", long, async function (login: string, body: string, issue: string, repo: string) {
  await post(this, login, body, issue, { repo });
});

Given("{string} had posted the comment {string} on issue {string} before that question was asked", long, async function (login: string, body: string, issue: string) {
  await post(this, login, body, issue, { before: true });
});

Given("{string} had posted the comment {string} on issue {string} before that request was made", long, async function (login: string, body: string, issue: string) {
  await post(this, login, body, issue, { before: true });
});

Given("{string} posts the comment {string} on issue {string} just after a poll has read that issue's comments and before that poll ends", long, async function (login: string, body: string, issue: string) {
  const c = ctx(this);
  c.afterRead = { issue: num(issue), then: () => post(this, login, body, issue) };
  await pollAll(this);
  // A factory whose poll reads no comments never comes to that moment, so the comment is posted as the poll ends.
  const left = c.afterRead;
  c.afterRead = undefined;
  await left?.then();
});

Given("GitHub fails the next read of comments on board {string}", function (name: string) {
  boardNamed(this, name);
  ctx(this).failNext.add(name);
});

// ---- items ----

Given("item {string} on board {string} is waiting for a decision on its feature change request", long, async function (issue: string, boardName: string) {
  const path = `features/pbi-${num(issue)}-orders.feature`;
  const branch = `factory/pbi-${num(issue)}-r1`;
  const before = "Feature: Orders\n";
  host(this).branches.set(`${REPO}@${branch}`, ["5c3a1f0"]);
  host(this).files.set(`${REPO}@5c3a1f0:${path}`, before);
  const id = await newItem(this, issue, boardName, "InProgress");
  const run = (await pool().query<{ id: string }>(
    `insert into run (item_id, run_number, next_stage, scenarios_sha, features_lock_sha, locked_files, branch, repo_id)
     values ($1, 1, 'green', '5c3a1f0', '5c3a1f0', $2, $3, $4) returning id`, [id, [path], branch, await repoId(REPO)])).rows[0].id;
  await pool().query("insert into stage_run (run_id, stage_id, attempt, status, ended_at) values ($1, 'green', 1, 'failed', now())", [run]);
  await withTx(pool(), (c) => requestFeatureChange(c, run, [{ path, reason: "An empty order is held", before, after: "Feature: Orders, held when empty\n" }]));
});

Given("that question is answered on the dashboard before any poll reads the comment", long, async function () {
  const last = ctx(this).posted.at(-1);
  assert.ok(last, "no comment was posted");
  const itemId = await held(this, last.issue);
  const userId = (await pool().query<{ id: string }>(`select id from "user" where product_owner limit 1`)).rows[0].id;
  const outcome = await withTx(pool(), (c) => decide(c, { itemId, userId, kind: "answer", text: "Use dollars", via: "dashboard" }));
  assert.equal(outcome, "applied");
});

When("the factory asks a new question on item {string}, {string}", long, async function (issue: string, question: string) {
  const id = await held(this, issue);
  const posted = ctx(this).posted.map((p) => Date.parse(p.postedAt));
  // Later than every comment so far, which a comment's whole second could otherwise reach.
  const at = new Date(Math.max(await nowMs(this), ...posted.map((ms) => ms + 1)));
  await pool().query("update item set state = 'NeedsInput' where id = $1", [id]);
  await pool().query("insert into question (item_id, kind, body, asked_at) values ($1, 'needs_input', $2, $3)", [id, question, at]);
  ctx(this).asked.set(id, at);
});

Given("no item waits for a decision", long, async function () {
  assert.equal((await pool().query("select from item where state in ('SignOff', 'NeedsInput', 'FeatureChangeRequest')")).rowCount, 0);
});

// ---- the worker's poll ----

/** The board as the worker reaches it, failing the read a scenario says fails. */
function adapterOf(world: object, b: Board): BacklogAdapter {
  const c = ctx(world);
  const known = c.adapters.get(b.name);
  if (known) return known;
  const made = new Proxy(b.adapter, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);
      if (prop !== "issueComments" || typeof v !== "function") return v;
      return async (...args: unknown[]) => {
        if (c.failNext.delete(b.name)) {
          c.failed = true;
          throw Object.assign(new Error(`GitHub fails this read of the comments on issue ${String(args[0])}: 502 Bad Gateway`), { status: 502 });
        }
        const read = await v.apply(target, args);
        const after = c.afterRead;
        if (after && after.issue === args[0]) {
          c.afterRead = undefined;
          await after.then();
        }
        return read;
      };
    },
  });
  c.adapters.set(b.name, made);
  return made;
}

const judge: PollDeps["judge"] = async () => {
  throw new Error("no item in these scenarios waits for the readiness check");
};

/** One poll of each board, then one pass through the outbox. */
async function pollAll(world: object, at?: Date): Promise<void> {
  const c = ctx(world);
  for (const b of p156(world).boards) {
    c.failed = false;
    try {
      await pollOnce({ pool: pool(), adapter: adapterOf(world, b), repoHost: host(world), judge, sourceId: b.id, ...(at ? { clock: fakeClock(at) } : {}) });
    } catch (e) {
      // The worker logs a board's failed poll and goes on with the next board. Only the failure a scenario set up counts.
      if (!c.failed) throw e;
    }
  }
  await workOutbox(workerDeps(world));
}

const clockTime = (h: number, m: number) => new Date(`${DAY}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`);

When("the worker polls every board once", long, async function () {
  await pollAll(this);
});

When("the worker restarts, and polls every board once", long, async function () {
  ctx(this).adapters.clear();
  await pollAll(this);
});

When(/^the worker polls every board once at (\d\d):(\d\d)$/, long, async function (h: string, m: string) {
  await pollAll(this, clockTime(Number(h), Number(m)));
});

When("GitHub's webhook delivers that same comment, and the worker handles the delivery", long, async function () {
  const c = ctx(this).posted.at(-1);
  assert.ok(c, "no comment was posted");
  const raw = Buffer.from(JSON.stringify({
    action: "created", issue: { number: Number(num(c.issue)) }, repository: { full_name: c.repo },
    comment: { id: Number(c.id), body: c.body, created_at: c.postedAt, user: { login: c.login, type: "User" } },
  }));
  const r = await handleWebhook({ pool: pool(), secret: WEBHOOK_SECRET, parse: parseGitHubWebhook }, {
    headers: {
      "x-github-delivery": randomUUID(), "x-github-event": "issue_comment", "content-type": "application/json",
      "x-hub-signature-256": `sha256=${createHmac("sha256", WEBHOOK_SECRET).update(raw).digest("hex")}`,
    },
    rawBody: raw,
  });
  assert.equal(r.status, 204);
  await workOutbox(workerDeps(this));
});

// ---- the whole worker, as `aspire run` starts it ----

const runsOf = (world: object, job: string) => p156(world).worker?.runs.get(job) ?? 0;
const OUTBOX = "working through the outbox";

Given("the worker is running with the settings `aspire run` gives it, on a fake clock, and has finished its first poll", long, async function () {
  const c = p156(this);
  // The app host sets no interval, and GitHub's webhook can't reach the worker's machine, so nothing delivers one here.
  c.deps = { clock: workerClock(this), tickMs: undefined, outboxMs: undefined, pollMs: undefined };
  // It returns once each board was polled, and then the scheduler ticked and the outbox was worked through.
  await startWorker(this, 1);
  assert.equal(c.missing, undefined);
  assert.equal(c.workerError, undefined, `the worker failed to start: ${String(c.workerError)}`);
});

When("the worker's clock moves on by one poll interval and that poll finishes", long, async function () {
  const polls = p156(this).boards.map((b) => ({ job: `polling source ${b.id}`, before: runsOf(this, `polling source ${b.id}`) }));
  await passClocks(this, POLL_INTERVAL_MS);
  await passUntil(this, "the worker polls each board again", () => polls.every((p) => runsOf(this, p.job) > p.before));
  // The pass under way as the poll ended may have started before it, so it doesn't count.
  const passes = runsOf(this, OUTBOX);
  await passUntil(this, "the worker works through the outbox", () => runsOf(this, OUTBOX) >= passes + 2);
});

// ---- the factory's own GitHub adapter, on a stand-in for GitHub ----

type GitHubComment = { id: number; body: string; created_at: string; updated_at: string; user: { login: string; type: string } };
type GitHub = { sourceId: string; itemId: string; comments: GitHubComment[]; pageSize: number; asked: number };
const ORG = "acme";
const NUMBER = 7;
const ISSUE = 11;
const OWNER_LOGIN = "pat";
const fieldMap: FieldMap = {
  acceptanceCriteriaHeading: "Acceptance criteria", statusField: "Status", optInLabel: "factory", sprintField: null, readinessFields: [],
  statusFor: {} as FieldMap["statusFor"],
};

function standIn(g: GitHub) {
  const at = new Date(g.asked).toISOString();
  return {
    async graphql(query: string) {
      if (query.includes("projectV2(number")) return { organization: { projectV2: { id: "PVT_1", fields: { nodes: [{ id: "F_status", name: "Status", options: [] }] } } } };
      if (query.includes("items(first: 100")) {
        const content = { number: ISSUE, title: "Orders", body: "", state: "OPEN", createdAt: at, updatedAt: at, repository: { nameWithOwner: REPO }, labels: { nodes: [{ name: "factory" }] } };
        return { node: { items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ id: "PVTI_1", updatedAt: at, fieldValues: { nodes: [] }, content }] } } };
      }
      throw new Error(`the stand-in for GitHub doesn't answer the query ${query.slice(0, 80)}`);
    },
    async request(route: string, p: Record<string, any> = {}) {
      if (route === "GET /repos/{owner}/{repo}/issues/{issue_number}/comments") {
        if (`${p.owner}/${p.repo}` !== REPO || Number(p.issue_number) !== ISSUE) throw Object.assign(new Error("Not Found"), { status: 404 });
        // GitHub gives 30 to a page unless asked for more, never over its limit, and `since` goes by the last edit.
        const size = Math.min(Number(p.per_page ?? 30), g.pageSize);
        const page = Number(p.page ?? 1);
        const list = g.comments.filter((c) => !p.since || Date.parse(c.updated_at) >= Date.parse(p.since));
        const more = page * size < list.length;
        const url = `https://api.github.com/repos/${REPO}/issues/${ISSUE}/comments?per_page=${size}&page=${page + 1}`;
        return { status: 200, url, headers: more ? { link: `<${url}>; rel="next"` } : {}, data: structuredClone(list.slice((page - 1) * size, page * size)) };
      }
      if (route === "POST /repos/{owner}/{repo}/issues/{issue_number}/comments") {
        const now = new Date().toISOString();
        const made = { id: 9_000 + g.comments.length, body: String(p.body), created_at: now, updated_at: now, user: { login: "factory[bot]", type: "Bot" } };
        g.comments.push(made);
        return { status: 201, headers: {}, data: made };
      }
      if (route === "GET /repos/{owner}/{repo}/issues/{issue_number}/events") return { status: 200, headers: {}, data: [] };
      throw new Error(`the stand-in for GitHub doesn't answer ${route}`);
    },
  };
}

const github = (world: object): GitHub => {
  const g = ctx(world).github;
  assert.ok(g, "no stand-in for GitHub was set up");
  return g;
};

Given("GitHub lists an issue's comments {int} to a page, oldest first", long, async function (pageSize: number) {
  await freshDb(this, 0);
  ctx(this).github = { sourceId: "", itemId: "", comments: [], pageSize, asked: 0 };
});

Given("an item waits for its scenarios to be signed off, and its issue already has {int} comments with no command", long, async function (n: number) {
  const g = github(this);
  // One comment a minute since the question, so reading only what came after the question still takes several pages.
  g.asked = wholeSecond(await nowMs(this)) - (n + 10) * MINUTE;
  g.sourceId = (await pool().query<{ id: string }>(
    "insert into backlog_source (adapter, url) values ('github', $1) returning id", [`https://github.com/orgs/${ORG}/projects/${NUMBER}?${randomUUID()}`])).rows[0].id;
  await pool().query(
    `insert into "user" (issuer, subject, github_login, role, product_owner) values ('https://unsigned.test/dev', $1, $1, 'viewer', true)`, [OWNER_LOGIN]);
  g.itemId = (await pool().query<{ id: string }>(
    "insert into item (source_id, external_id, title, state, repo) values ($1, $2, 'Orders', 'SignOff', $3) returning id", [g.sourceId, String(ISSUE), REPO])).rows[0].id;
  await pool().query("insert into run (item_id, next_stage, scenarios_sha, repo_id) values ($1, 'specify', 'abc123', $2)", [g.itemId, await repoId(REPO)]);
  await pool().query("insert into question (item_id, kind, body, asked_at) values ($1, 'sign_off', 'Please sign off the scenarios.', $2)", [g.itemId, new Date(g.asked)]);
  for (let i = 1; i <= n; i++) say(g, "sam", `Thought ${i} on these scenarios.`, g.asked + i * MINUTE);
});

function say(g: GitHub, login: string, body: string, at: number): void {
  const time = new Date(at).toISOString().replace(".000Z", "Z");
  g.comments.push({ id: 5_000 + g.comments.length, body, created_at: time, updated_at: time, user: { login, type: "User" } });
}

Given("its product owner has then posted the comment {string} on that issue", long, async function (body: string) {
  say(github(this), OWNER_LOGIN, body, wholeSecond(await nowMs(this)));
});

When("the worker polls that board once through the factory's own GitHub adapter", long, async function () {
  const g = github(this);
  const gh = standIn(g);
  const adapter = githubBacklog({
    app: { octokit: gh, getInstallationOctokit: async () => gh } as never, installationId: 1,
    owner: { type: "org", login: ORG }, projectToken: null, projectNumber: NUMBER, fieldMap,
  });
  await pollOnce({ pool: pool(), adapter, repoHost: host(this), judge, sourceId: g.sourceId });
  await workOutbox({ pool: pool(), backlogFor: () => adapter, repoHost: host(this) });
});

Then("that item's scenarios are signed off by its product owner", long, async function () {
  const r = (await pool().query<{ login: string | null }>(
    `select u.github_login as login from run r left join "user" u on u.id = r.signed_off_by where r.item_id = $1`, [github(this).itemId])).rows;
  assert.deepEqual(r.map((x) => x.login), [OWNER_LOGIN], "the item's scenarios aren't signed off by its product owner");
});

// ---- what a comment did ----

type Question = { body: string; kind: string; answer: string | null; decision: string | null; answered_by: string | null; closed_at: Date | null };

const questions = async (itemId: string) => (await pool().query<Question>(
  "select body, kind, answer, decision, answered_by, closed_at from question where item_id = $1 order by asked_at", [itemId])).rows;

const decisions = async (itemId: string) => (await pool().query<{ kind: string; about: string | null; actor_id: string }>(
  "select payload->>'kind' as kind, payload->>'about' as about, actor_id from event where item_id = $1 and kind = 'decision' order by at", [itemId])).rows;

/** The id of a person PBI 219's steps made, by the name the scenario gives them. */
function personId(world: object, name: string): string {
  const id = p219(world).users.get(name);
  assert.ok(id, `no one is called "${name}"`);
  return id;
}

class Undo extends Error {}

/** Whether the scheduler's next claim takes the item. The claim is rolled back. */
async function claimed(itemId: string): Promise<boolean> {
  let took = false;
  await withTx(pool(), async (c) => {
    took = (await claimNext(c, "pbi-371", new Date()))?.itemId === itemId;
    throw new Undo();
  }).catch((e) => {
    if (!(e instanceof Undo)) throw e;
  });
  return took;
}

const stateOf = async (itemId: string) => (await pool().query<{ state: string }>("select state from item where id = $1", [itemId])).rows[0].state;

Then("the question of item {string} is answered with {string} by {string}, and the item is queued again", long, async function (issue: string, answer: string, name: string) {
  const id = await held(this, issue);
  const last = (await questions(id)).at(-1);
  assert.deepEqual({ answer: last?.answer, by: last?.answered_by }, { answer, by: personId(this, name) }, `item ${issue}'s question isn't answered so`);
  assert.ok(await claimed(id), `item ${issue} is in ${await stateOf(id)}, and the scheduler's next claim doesn't take it`);
});

Then("the feature change request of item {string} is approved by {string}, and the item is queued again", long, async function (issue: string, name: string) {
  const id = await held(this, issue);
  assert.deepEqual(await decisions(id), [{ kind: "approve", about: "feature_change", actor_id: personId(this, name) }], `item ${issue}'s decisions aren't one approval of its request`);
  const lock = (await pool().query<{ sha: string }>("select features_lock_sha as sha from run where item_id = $1", [id])).rows[0].sha;
  assert.equal(lock, host(this).branches.get(`${REPO}@factory/pbi-${num(issue)}-r1`)?.at(-1), "the lock isn't the head of the item's branch");
  assert.notEqual(lock, "5c3a1f0", "the proposed feature files weren't committed");
  assert.equal(await stateOf(id), "Queued");
  assert.ok(await claimed(id), `the scheduler's next claim doesn't take item ${issue}`);
});

Then("item {string} still waits for a decision on its feature change request", long, async function (issue: string) {
  const id = await held(this, issue);
  assert.equal(await stateOf(id), "FeatureChangeRequest");
  assert.deepEqual(await decisions(id), []);
});

Then("item {string} has exactly one decision recorded", long, async function (issue: string) {
  const all = await decisions(await held(this, issue));
  assert.equal(all.length, 1, `item ${issue} has ${all.length} decisions recorded: ${JSON.stringify(all)}`);
});

Then("the question {string} of item {string} is still open, with no answer recorded", long, async function (body: string, issue: string) {
  const id = await held(this, issue);
  const found = (await questions(id)).filter((q) => q.body === body);
  assert.deepEqual(found, [{ body, kind: "needs_input", answer: null, decision: null, answered_by: null, closed_at: null }]);
  assert.equal(await stateOf(id), "NeedsInput");
});

// ---- the API's floor ----

async function readFloor(world: object): Promise<Record<string, unknown>> {
  const c = ctx(world);
  if (!c.api) {
    c.api = apiApp({
      pool: pool(), issuer: TEST_ISSUER, audience: TEST_AUDIENCE, webhookSecret: WEBHOOK_SECRET, repoHost: host(world),
      readBlob: async () => null, env: {}, verify: testBearer,
    });
    await pool().query(`insert into "user" (issuer, subject, github_login, role) values ($1, $2, $2, 'viewer')`, [TEST_ISSUER, VIEWER]);
  }
  const a = await callApi(c.api.app, pool(), VIEWER, "GET", "/v1/floor");
  assert.equal(a.status, 200, `the API answered its floor with ${a.status}: ${a.text}`);
  return a.json as Record<string, unknown>;
}

When("the API is asked for the floor before the worker's first poll", long, async function () {
  ctx(this).floor = await readFloor(this);
});

Then(/^the API's floor says comments were last read at (\d\d):(\d\d)$/, long, async function (h: string, m: string) {
  assert.equal((await readFloor(this)).commentsReadAt, clockTime(Number(h), Number(m)).toISOString());
});

Then("the API's floor says comments were never read", function () {
  // An API that gives no such time says nothing about it, so null and absent aren't the same.
  assert.equal(ctx(this).floor?.commentsReadAt, null);
});

// ---- Floor in the SPA ----

Given(/^the factory last read comments (\d+) (second|minute|hour)s? before the SPA's clock$/, function (n: string, unit: string) {
  const p = pbi279(this);
  p.floor.commentsReadAt = new Date(p.clock!().getTime() - Number(n) * UNIT[unit]).toISOString();
});

Given("the factory has never read comments", function () {
  pbi279(this).floor.commentsReadAt = null;
});

Given("the factory, asked for the floor again, has just read comments", function () {
  const p = pbi279(this);
  const serve = p.serveFloor;
  p.serveFloor = (f) => ({ ...(serve ? serve(f) : f), commentsReadAt: p.clock!().toISOString() });
});

Then("Floor says when comments were read: {string}", function (line: string) {
  const shown = text(floorRoot(this));
  assert.ok(shown.includes(line), `Floor doesn't say "${line}". It reads: ${shown}`);
});
