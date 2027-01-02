// Step definitions for features/pbi-1703-persons-open-thread-goes-to-address-before-pr-review.feature.
//
// The @db scenarios run one claim from end to end: the real scheduler tick claims the item, the real cell API over HTTP
// answers the claim's context and takes its reports, and the real engine runs in PBI 18's temporary git checkout. All
// three share PBI 128's fake repo host, whose PR #57 on acme/app is the item's, and the agents are PBI 128's scripted PR
// reviewer and PR addresser. So which part sends the claim to address is left to the code.
//
// - "Item 482 is Queued at PR review": an earlier claim's PR review pushed a fix, found CI on it still running and ended
//   its claim, as a cell reports that, and CI has passed since. "After a restart stopped its PR review" adds a second
//   claim, which started at PR review and was stopped by a restart that is over by now.
// - The control plane's clock and the cell's run CLOCK_BEHIND behind the real one, which the fake repo host reads. So a
//   comment left during the claim is newer than the claim, and has stood long enough to count when the poller polls
//   after it, with no wait. Comments left before the claim are older than both.
// - "Address replied ... and left it open" is a passed address attempt of the run, whose claim marked the reviews before
//   it seen, and the factory bot's comment in the thread.
// - "The first agent the claim starts" is the first agent call of the claim, whichever stage makes it.
// - "That thread" is the one the last step named, as in PBI 128's steps.
// - The item's transitions are its `transition` events, oldest first. "Since it was Queued" starts after those the
//   setup made. The claim's end with the cell, and the poller's come after.
//
// The spec scenario reads §6's words from "A person's thread is never one of the factory's." on. The start line scenario
// runs src/worker/main.ts through PBI 1083's fixture, as #1699's does.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fakeBacklog } from "../../src/adapters/fake.ts";
import { httpCellApi, type HttpCellApi } from "../../src/cell/api-client.ts";
import { loadSop, stageAfter } from "../../src/config/sop.ts";
import { cellApi } from "../../src/control/cell-api.ts";
import { tick } from "../../src/scheduler/scheduler.ts";
import { openHeld } from "../../src/testing/held-blobs.ts";
import { waitFor } from "../../src/testing/wait.ts";
import { pollOnce } from "../../src/watcher/poller.ts";
import { commitWork, runTheCell, setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { briefEntries, ctx as pr128, done, newPass, review, REVIEWER, type AgentRecord } from "./pbi-128.steps.ts";
import { user } from "./pbi-265.steps.ts";
import { earlierThread } from "./pbi-318.steps.ts";
import { keepLine } from "./pbi-1487.steps.ts";
import { need, testDb } from "./pbi-8.steps.ts";

const repo = process.cwd();
const LONG = { timeout: 300_000 };
const REPO = "acme/app";
const PR = 57;
const KEY = `${REPO}#${PR}`;
const BRANCH = "factory/pbi-482-r1";
const BOT = "factory[bot]";
const ADDRESSER = "factory-pr-addresser";
const SECRET = "pbi-1703-cell-secret";
const SPEC = "docs/superpowers/specs/2026-11-05-software-factory-design.html";
const START_WORKER = join(repo, "features", "fixtures", "pbi-1083", "start-worker.ts");
const MIN = 60_000;
const CLOCK_BEHIND = 10 * MIN;
const COSTS = { model: "claude-test", effort: "medium", tokensIn: 10, tokensOut: 5, costUsd: 0.5 } as const;

type Transition = { event: string; from: string; to: string; cause?: { kind?: string; author?: string; body?: string } };
type Mine = {
  server: Server; origin: string; itemId: string; runId: string; sourceId: string;
  board: ReturnType<typeof fakeBacklog>;
  /** How many minutes ago the next comment left before the claim was left. Each is later than the one before. */
  ago: number;
  /** What people do on the PR once the claim's first PR reviewer, or PR addresser, has started. */
  onReviewer: (() => void)[];
  onAddresser: (() => void)[];
  /** How many transitions the item had when the scenario's claim began, and when its cell had ended. */
  queuedAt?: number;
  claimEnd?: number;
  /** The PR's head when the claim began. */
  headBefore?: string;
};
type World = {
  pbi1703?: Mine; pbi18?: CellCtx; pbi1703spec?: string[]; pbi1703lines?: string[];
  workerStart?: () => Promise<void>; nextClaimRuns?: () => Promise<void>; itemIs?: (state: string) => Promise<void>; addresserRuns?: () => number;
};

const clock = () => new Date(Date.now() - CLOCK_BEHIND);
const pool = () => need().pool;
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function mine(world: object): Mine {
  const m = (world as World).pbi1703;
  assert.ok(m, "item 482 wasn't set up");
  return m;
}

function cell(world: object): CellCtx {
  const c = (world as World).pbi18;
  assert.ok(c, "no run was set up");
  return c;
}

const prHead = (c: CellCtx) => git(c.root, "--git-dir", c.origin, "rev-parse", BRANCH);

After(async function () {
  const m = (this as World).pbi1703;
  if (!m) return;
  m.server.closeAllConnections();
  await new Promise<void>((r) => m.server.close(() => r()));
});

Before({ tags: "@pbi-1703" }, function () {
  const w = this as World;
  w.workerStart = () => new Promise((resolve) => {
    execFile(process.execPath, [START_WORKER, join(repo, "src", "worker", "main.ts")],
      { cwd: repo, env: { PATH: process.env.PATH, HOME: process.env.HOME }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 240_000 },
      (_e, stdout) => {
        w.pbi1703lines = stdout.split("\n").filter((l) => l !== "");
        resolve();
      });
  });
  // PBI 158's "the item is ..." and #1074's "the PR addresser ran N times" read this file's item and claim.
  w.itemIs = async (state) => {
    done(this);
    const got = (await pool().query<{ state: string }>("select state from item where id = $1", [mine(this).itemId])).rows[0]?.state;
    assert.equal(got, state, `item 482 is ${got}`);
  };
  w.addresserRuns = () => done(this).c.addresserCalls.length;
});

// ---- the control plane ----

async function control(world: object): Promise<Mine> {
  const c = setUp(world, "pr-review", true);
  c.prNumber = PR;
  c.now = clock;
  const { host } = pr128(world);
  // The PR's head is its branch's on the origin, which also answers what the branch holds. CI passes on every commit.
  Object.defineProperty(host.prs.find((p) => p.repo === REPO && p.number === PR)!, "headSha", { get: () => prHead(c), enumerable: true });
  host.checksOnSha = async () => "success";
  host.onBranch = async (_repo, branch, sha) => {
    try {
      git(c.root, "--git-dir", c.origin, "merge-base", "--is-ancestor", sha, `refs/heads/${branch}`);
      return true;
    } catch {
      return false;
    }
  };
  host.heads.set(REPO, git(c.root, "--git-dir", c.origin, "rev-parse", "main"));

  await testDb();
  await pool().query('truncate item, event, backlog_source, repo, "user", webhook_delivery, override cascade');
  await pool().query("update wip_policy set mode = 'fixed', current_wip = 1, review_capacity = 3, usage_paused_until = null");
  const board = fakeBacklog();
  await board.seed({ externalId: "482", title: "Item 482", repo: REPO, acceptanceCriteria: Array.from({ length: c.criteria }, (_, i) => `Criterion ${i + 1} holds`) });
  const id = async (sql: string, values: unknown[] = []) => (await pool().query<{ id: string }>(sql, values)).rows[0]!.id;
  const sourceId = await id("insert into backlog_source (adapter, url, field_map) values ('fake', 'pbi-1703:' || gen_random_uuid(), $1) returning id",
    [JSON.stringify({ optInLabel: "factory" })]);
  const itemId = await id("insert into item (source_id, external_id, title, state, repo) values ($1, '482', 'Item 482', 'Queued', $2) returning id", [sourceId, REPO]);
  const repoId = await id("insert into repo (host_adapter, url, trusted_bot) values ('github', $1, $2) returning id", [`https://github.com/${REPO}`, BOT]);
  const runId = await id(
    `insert into run (item_id, run_number, next_stage, branch, repo_id, config_sha, sop_version, features_lock_sha, locked_files, pr_number, pr_url, reviews_seen_at, started_at)
     values ($1, 1, 'open-pr', $2, $3, 'c0ffee', '0.1.0', $4, $5, $6, $7, $8, $8) returning id`,
    [itemId, BRANCH, repoId, c.lockSha, c.lockedFiles, PR, `https://github.com/${REPO}/pull/${PR}`, new Date(Date.now() - 180 * MIN)]);

  const sop = loadSop(readFileSync(join(repo, "sop/default.yml"), "utf8"));
  const blobs = new Map<string, string>();
  let origin = "";
  const api = cellApi({
    pool: pool(), secret: SECRET, repoHost: host, backlogFor: () => board.adapter, stageAfter: (_v, s) => stageAfter(sop, s), now: clock,
    uploadUrl: async (path) => `${origin}/store/${path}`, openBlob: openHeld(blobs), killSwitch: () => false,
    gateway: { upstream: "http://127.0.0.1:1", ownerToken: () => "owner-secret" }, webToolsOf: () => [],
  });
  const server = createServer((req, res) => {
    void (async () => {
      if (req.method === "PUT" && req.url?.startsWith("/store/")) {
        const parts: Buffer[] = [];
        for await (const p of req) parts.push(p as Buffer);
        blobs.set(req.url.slice("/store/".length), Buffer.concat(parts).toString("utf8"));
        res.writeHead(201).end();
      } else if (!(await api(req, res)) && !res.headersSent) res.writeHead(404).end();
    })().catch((e: unknown) => { if (!res.headersSent) res.writeHead(500).end(String(e)); });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const m: Mine = { server, origin, itemId, runId, sourceId, board, ago: 90, onReviewer: [], onAddresser: [] };
  (world as World).pbi1703 = m;
  return m;
}

/** The scheduler claims the item, and its cell's client is answered. A tick may find the row locked, so it ticks again. */
async function claim(world: object): Promise<HttpCellApi> {
  const m = mine(world);
  let env: Record<string, string> | undefined;
  const launcher = { async start(e: Record<string, string>) { env = e; return "cell-482"; }, async stop() {} };
  await waitFor("the scheduler claims item 482", async () => {
    await tick({ pool: pool(), launcher, now: clock(), killFlag: false, repoHost: pr128(world).host, backlogFor: () => m.board.adapter,
      secret: SECRET, controlUrl: m.origin, sopVersion: "0.1.0" });
    return env !== undefined;
  });
  assert.ok(env, "the scheduler started no cell");
  assert.equal(env.ITEM_ID, m.itemId);
  return httpCellApi({ controlUrl: env.CONTROL_URL!, runId: env.RUN_ID!, runToken: env.RUN_TOKEN!, generation: Number(env.GENERATION) });
}

async function transitions(world: object): Promise<Transition[]> {
  return (await pool().query<{ payload: Transition }>(
    "select payload from event where item_id = $1 and kind = 'transition' order by at, id", [mine(world).itemId])).rows.map((r) => r.payload);
}

async function queuedAtPrReview(world: object): Promise<void> {
  const r = (await pool().query<{ state: string; next_stage: string }>(
    "select i.state, r.next_stage from item i join run r on r.item_id = i.id where i.id = $1", [mine(world).itemId])).rows[0];
  assert.deepEqual(r, { state: "Queued", next_stage: "pr-review" }, "item 482 isn't Queued at PR review");
}

// ---- Given: the item ----

Given("item 482 has an open factory PR and is Queued at PR review", LONG, async function () {
  await control(this);
  const c = cell(this);
  const http = await claim(this);
  await http.stage({ stageId: "pr-review", attempt: 1, status: "started", ...COSTS });
  writeFileSync(join(c.dir, "app.txt"), "foo\nfixed by PR review\n");
  commitWork(c.dir, "pr-review: review fixes");
  git(c.dir, "push", "-q", "origin", BRANCH);
  c.startHead = prHead(c);
  await http.stage({ stageId: "pr-review", attempt: 1, status: "stopped", reason: "CI pending", ...COSTS,
    ciPending: { sha: c.startHead, since: clock().toISOString() } });
  await queuedAtPrReview(this);
});

Given("the item was Queued at PR review after its PR review pushed a fix and CI has since passed on it", LONG, async function () {
  // The Background left it so.
  await queuedAtPrReview(this);
  assert.equal((await transitions(this)).at(-1)?.event, "ci_pending");
});

Given("the item was Queued at PR review after a restart stopped its PR review", LONG, async function () {
  const http = await claim(this);
  await http.stage({ stageId: "pr-review", attempt: 2, status: "started", ...COSTS });
  await pool().query("insert into override (scope, kind, reason, created_at) values ('factory', 'restart', 'a new version', $1)", [clock()]);
  await http.stage({ stageId: "pr-review", attempt: 2, status: "stopped", reason: "a restart is being prepared", ...COSTS });
  await pool().query("update override set cleared_at = $1 where kind = 'restart'", [clock()]);
  await queuedAtPrReview(this);
  assert.equal((await transitions(this)).at(-1)?.event, "lease_expired");
});

Given("{string} is a trusted person and {string} isn't", async function (trusted: string, other: string) {
  await user(trusted, "operator");
  const r = await pool().query('select from "user" where lower(github_login) = lower($1)', [other]);
  assert.equal(r.rowCount, 0, `"${other}" is on the allowlist`);
});

Given("the allowlist holds the login {string}", async function (login: string) {
  await user(login, "operator");
});

// ---- Given: the PR's threads ----

const comments = (world: object) => pr128(world).host.reviewComments.get(KEY) ?? [];

function add(world: object, x: ReturnType<typeof comments>[number]): void {
  pr128(world).host.reviewComments.set(KEY, [...comments(world), x]);
}

/** When the next comment left before the claim was left. */
function earlier(world: object): string {
  const m = mine(world);
  const at = new Date(Date.now() - m.ago * MIN).toISOString();
  m.ago -= 10;
  assert.ok(m.ago * MIN > CLOCK_BEHIND, "the scenario leaves more comments than fit before its claim");
  return at;
}

function open(world: object, author: string, body: string, submittedAt: string, resolved = false): void {
  const c = pr128(world);
  const threadId = `PT-${new Set(comments(world).map((x) => x.threadId)).size + 1}`;
  add(world, { threadId, path: "src/totals.ts", line: 3, author, body, submittedAt, ...(resolved ? { resolved } : {}) });
  c.personThreads.push({ threadId, body });
  c.last = body;
}

/** The id of the thread `body` opened. */
function threadOf(world: object, body: string): string {
  const first = comments(world).find((x) => x.body === body);
  assert.ok(first, `no thread opens with "${body}"`);
  return first.threadId;
}

function reply(world: object, author: string, body: string, thread: string, submittedAt: string): void {
  const threadId = threadOf(world, thread);
  const { path, line } = comments(world).find((x) => x.threadId === threadId)!;
  add(world, { threadId, path, line, author, body, submittedAt });
}

Given("{string} opened the thread {string} on the PR, and it is unresolved", function (author: string, body: string) {
  open(this, author, body, earlier(this));
});

Given("{string} opened the thread {string} on the PR, and it has been resolved", function (author: string, body: string) {
  open(this, author, body, earlier(this), true);
});

Given("the factory's PR reviewer left the thread {string} open on the PR", function (body: string) {
  earlierThread(this, "earlier", body, 12, "src/totals.ts", false);
});

Given(/^"([^"]*)" (?:then )?replied "([^"]*)" in the thread "([^"]*)"$/, function (author: string, body: string, thread: string) {
  reply(this, author, body, thread, earlier(this));
});

Given("{string} left a review on the PR that asks for changes with the summary {string} and no thread", function (author: string, body: string) {
  const p = pr128(this).host.prs.find((x) => x.repo === REPO && x.number === PR)!;
  p.reviews.push({ state: "changes_requested", submittedAt: earlier(this), author, body });
});

Given("address replied {string} in the thread {string} and left it open", async function (body: string, thread: string) {
  const at = earlier(this);
  const began = new Date(Date.parse(at) - MIN);
  const { runId } = mine(this);
  await pool().query(
    "insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at) values ($1, 'address', 1, 'passed', $2, $3)", [runId, began, at]);
  await pool().query("update run set reviews_seen_at = $2 where id = $1", [runId, began]);
  reply(this, BOT, body, thread, at);
});

// ---- Given: what happens in the claim ----

Given("{string} opens the thread {string} on the PR once the claim's first PR reviewer has started", function (author: string, body: string) {
  mine(this).onReviewer.push(() => open(this, author, body, clock().toISOString()));
});

Given("{string} comments {string} in that thread while the PR addresser works, so the factory leaves it open", function (author: string, body: string) {
  const thread = pr128(this).last;
  assert.ok(thread, "no thread was named before this step");
  mine(this).onAddresser.push(() => reply(this, author, body, thread, clock().toISOString()));
});

Given("the PR addresser fixes the thread {string} with a new commit", function (body: string) {
  threadOf(this, body);
  newPass(pr128(this)).actions.set(body, { kind: "fix", reported: true });
});

Given("the PR addresser answers the thread {string} with a reply and no new commit", function (body: string) {
  threadOf(this, body);
  newPass(pr128(this)).actions.set(body, { kind: "reply", body: "The tax table has no rate for this region." });
});

Given("the PR reviewer finds the thread {string} fixed on its first review, with no new finding", function (body: string) {
  threadOf(this, body);
  review(pr128(this), 1).verdicts.set(body, { settled: true, reason: "Fixed at this head." });
});

// ---- When ----

// #1763's scenarios run their own chain of claims, through the `nextClaimRuns` their hook sets.
When("the item's next claim runs", LONG, async function () {
  const other = (this as World).nextClaimRuns;
  if (other) return other();
  const m = mine(this);
  const c = cell(this);
  await queuedAtPrReview(this);
  m.queuedAt = (await transitions(this)).length;
  m.headBefore = prHead(c);
  const http = await claim(this);
  c.context = { ...await http.context() };
  // Every call goes to the real cell API, and is logged as PBI 18's own recording one logs it.
  c.api = new Proxy(http, {
    get: (target, key, receiver) => {
      const f = Reflect.get(target, key, receiver) as unknown;
      if (typeof f !== "function") return f;
      return async (...args: unknown[]) => {
        const b = args[0];
        const body = (b !== null && typeof b === "object" ? b : { value: b }) as Record<string, any>;
        c.calls.push({ route: `/${String(key)}`, body });
        if (key === "stage" && body.status === "started") c.stage = body.stageId;
        return (f as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  c.agent = async (a, base) => {
    // What people do as an agent works comes after its brief was made and before it ends.
    const during = a.agent === REVIEWER ? m.onReviewer : a.agent === ADDRESSER ? m.onAddresser : [];
    for (const act of during.splice(0)) act();
    return base(a);
  };
  await runTheCell(this);
  m.claimEnd = (await transitions(this)).length;
});

When("the poller then polls once", LONG, async function () {
  const m = mine(this);
  await pollOnce({
    pool: pool(), adapter: m.board.adapter, repoHost: pr128(this).host, sourceId: m.sourceId,
    judge: async () => { throw new Error("the judge isn't asked in this feature"); },
  });
});

// ---- Then: the agents ----

const AGENTS: Record<string, string> = { "PR addresser": ADDRESSER, "PR reviewer": REVIEWER };

Then(/^the first agent the claim starts is the (PR addresser|PR reviewer)$/, function (who: string) {
  const { c } = done(this);
  assert.ok(c.agentCalls.length > 0, "the claim started no agent");
  assert.equal(c.agentCalls[0]!.agent, AGENTS[who], `the claim's agents were, in order, ${c.agentCalls.map((a) => a.agent ?? a.stage).join(", ")}`);
});

function addresserBrief(world: object): AgentRecord {
  const { c } = done(world);
  const a = c.addresserCalls[0];
  assert.ok(a, "the PR addresser never ran");
  return a;
}

Then("the PR addresser's brief holds the thread {string}", function (body: string) {
  const { prompt } = addresserBrief(this);
  const threadId = threadOf(this, body);
  assert.ok(briefEntries(prompt).some((e) => e.threadId === threadId && e.body === body), `the PR addresser's brief lacks the thread "${body}":\n${prompt}`);
});

Then("the PR addresser's brief doesn't hold the thread {string}", function (body: string) {
  const { prompt } = addresserBrief(this);
  assert.ok(!prompt.includes(body) && !briefEntries(prompt).some((e) => e.threadId === threadOf(this, body)), `the PR addresser's brief holds the thread "${body}"`);
});

Then("no PR reviewer had started when the PR addresser started", function () {
  const { c } = done(this);
  const before = c.agentCalls.slice(0, c.agentCalls.indexOf(addresserBrief(this)));
  assert.deepEqual(before.filter((a) => a.agent === REVIEWER).map((a) => a.stage), [], "a PR reviewer had started");
});

Then("no agent's brief holds {string}", function (text: string) {
  const { c } = done(this);
  assert.ok(c.agentCalls.length > 0, "the claim started no agent");
  assert.deepEqual(c.agentCalls.filter((a) => a.prompt.includes(text)).map((a) => a.agent ?? a.stage), [], `these agents' briefs hold "${text}"`);
});

Then("the PR reviewer ran {int} time", function (n: number) {
  const { c } = done(this);
  assert.equal(c.reviewerCalls.length, n, `the PR reviewer ran ${c.reviewerCalls.length} times`);
});

// ---- Then: the PR ----

/** The commits the claim put on the PR, newest first. */
function pushed(world: object): string[] {
  const { run } = done(world);
  const before = mine(world).headBefore;
  assert.ok(before, "the claim never began");
  return git(run.root, "--git-dir", run.origin, "rev-list", `${before}..${BRANCH}`).split("\n").filter(Boolean);
}

Then("the claim pushed exactly {int} new commit to the PR", function (n: number) {
  assert.equal(pushed(this).length, n, `the claim pushed ${pushed(this).length} commits`);
});

Then("the PR reviewer ran {int} time, on that new commit", function (n: number) {
  const { c } = done(this);
  assert.deepEqual(c.reviewerCalls.map((r) => r.head), Array.from({ length: n }, () => pushed(this)[0]), "the commits the PR reviewer ran on");
});

// ---- Then: the item ----

const moves = (list: Transition[]) => list.map(({ event, from, to }) => ({ event, from, to }));

Then("the item's only transitions since it was Queued are {string}, from {string} to {string}, and {string}, from {string} to {string}",
  async function (e1: string, f1: string, t1: string, e2: string, f2: string, t2: string) {
    done(this);
    assert.deepEqual(moves((await transitions(this)).slice(mine(this).queuedAt)), [{ event: e1, from: f1, to: t1 }, { event: e2, from: f2, to: t2 }]);
  });

Then("the claim moved the item to {string}", async function (state: string) {
  done(this);
  const m = mine(this);
  const last = (await transitions(this)).slice(m.queuedAt, m.claimEnd).at(-1);
  assert.equal(last?.to, state, `the claim's last transition is ${JSON.stringify(last)}`);
});

Then("the poller moved the item from {string} to {string}, naming {string}'s comment {string} as the cause",
  async function (from: string, to: string, author: string, body: string) {
    const after = (await transitions(this)).slice(mine(this).claimEnd);
    assert.deepEqual(after.map((t) => ({ from: t.from, to: t.to, kind: t.cause?.kind, author: t.cause?.author, body: t.cause?.body })),
      [{ from, to, kind: "thread_comment", author, body }], "the poller's transitions");
  });

Then("the item's run resumes at address", async function () {
  const r = (await pool().query<{ next_stage: string }>("select next_stage from run where id = $1", [mine(this).runId])).rows[0];
  assert.equal(r?.next_stage, "address");
});

// ---- the spec ----

When("a reader reads what spec §6 of the design spec says about a person's thread at PR review", function () {
  const html = readFileSync(join(repo, SPEC), "utf8");
  const start = html.search(/<h2><span class="n">06<\/span>/);
  const end = html.search(/<h2><span class="n">07<\/span>/);
  assert.ok(start >= 0 && end > start, "the design spec has no section §6");
  const text = html.slice(start, end).replace(/<[^>]+>/g, " ").replace(/&#39;|&rsquo;|’/g, "'").replace(/\s+/g, " ");
  const at = text.indexOf("A person's thread is never one of the factory's");
  // The sentences right after it: what follows is about the threads the factory's reviewer opened.
  (this as World).pbi1703spec = at < 0 ? [] : text.slice(at).split(/(?<=[.!?])\s+/).slice(0, 6);
});

function specSays(world: object, what: string, ...needs: RegExp[]): void {
  const said = (world as World).pbi1703spec;
  assert.ok(said?.length, "spec §6 says nothing about a person's thread at PR review");
  assert.ok(said.some((s) => needs.every((n) => n.test(s))), `spec §6 doesn't say ${what}: ${said.join(" ")}`);
}

Then("it says a claim that starts at PR review while a thread a trusted person opened is unresolved goes to address first, before its reviewer starts", function () {
  specSays(this, "such a claim goes to address first", /\bclaim that starts at PR review\b/i, /\bthread a trusted person opened is unresolved\b/i,
    /\bgoes to address first\b/i, /\bbefore its reviewer starts\b/i);
});

Then("it says a thread whose newest comment is address's own reply doesn't count", function () {
  specSays(this, "an answered thread doesn't count", /\bthread whose newest comment is address's own reply\b/i, /\bdoesn't count\b/i);
});

// ---- the start line ----

Then("exactly one line it prints as it starts says that a claim at PR review takes a trusted person's open thread to address first", function () {
  const lines = (this as World).pbi1703lines;
  assert.ok(lines?.length, "the worker printed no line as it started");
  const saying = lines.filter((l) => /\bclaim\b/i.test(l) && /\bPR review\b/i.test(l) && /\btrusted person's open thread\b/i.test(l) && /\bto address first\b/i.test(l));
  assert.equal(saying.length, 1, `the worker printed ${saying.length} lines saying so:\n${lines.join("\n")}`);
  keepLine(this, saying[0]!);
});
