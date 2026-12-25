// Step definitions for features/pbi-826-github-rate-limit-pacing.feature. Its hooks also run for #1165's scenarios,
// features/steps/pbi-1165.steps.ts, which build on this harness. There the scheduler's tick names the owner's board
// token's key too, once a step says the board's calls go on it.
//
// Each scenario has one rate-limit tracker, src/adapters/github/rate-limit.ts's GitHubRateLimits, on the scenario's
// clock, with its log lines kept. "GitHub's last answer for installation X reported ..." and "GitHub answered a request
// for installation X with ..." are answers the tracker records for X, at the scenario's time, or as many seconds before
// it as the step says: GitHub's x-ratelimit-limit, x-ratelimit-remaining and x-ratelimit-reset (epoch seconds) headers,
// a refusal's status, its retry-after header, and the secondary rate limit's message. The time is 14:00 UTC on
// 2026-12-24 until a step names another; "14:10" is that day's 14:10 UTC.
//
// The board poll, the poller's CI read, the scheduler and the cell API run with `rateLimits: { limits, installation }`,
// the tracker and the installation their GitHub calls go to. Every call to an installation's backlog adapter or repo
// host is a request that reaches GitHub, recorded with who made it: the board poll and the poller run src/watcher's
// pollOnce, the scheduler src/scheduler's tick, and the cell API is the service's own. "No request reaches GitHub" means
// none was recorded since the scenario's last When began, and "no request for installation X" none for X.
//
// - The @db poll and scheduler scenarios run PBI 89's fake board and fake repo host as installation "acme", with PBI
//   265's items, PBI 320's runs, stages and PRs, and PBI 515's repo, items waiting on CI and CI on a commit. Another
//   installation, "globex", has a board and repo host of its own. PBI 711's "the factory has current WIP ... and a
//   review capacity of ..." sets the WIP policy, PBI 89's "the scheduler ticks once" runs the tick here on the
//   scenario's clock, with a launcher that records each cell it starts, and PBI 515's "no cell has started" reads that
//   record. PBI 17's `item "A" is "InReview"` and PBI 177's `items "W1" and "W2" are "Queued"` read the database.
// - "Queued at green, waiting on CI" is PBI 515's item whose stage ended its claim while CI on its PR's head ran, begun
//   5 minutes before the scenario's time; CI on each head is still running, unless a step says it passed.
// - The board poll "logs a line" through the tracker's log. "Same states as before" are the states the items were in
//   when the scenario's first When began. "No item was withdrawn" means no transition by `withdrawn` was logged. "No
//   item was charged" means no stage attempt, cell death or question was added or changed since the first When began.
// - The cell API scenarios run PBI 222's claimed item and PBI 259's open PR with a commit whose CI passed, and PBI 259's
//   "the cell makes the call ... with its token" to the cell API service, given the tracker through PBI 222's deps.
//   Every call to the cell API's repo host is the cell's request reaching GitHub. "GitHub's answer" is the status the
//   repo host gives the commit's checks, success.
// - The @ac-6 scenario asks through the real GitHub repo host, githubRepoHost, on the Octokit githubOctokit builds for
//   the installation, over a fake GitHub on a clock the test moves. The tracker's hold moves the clock on by the time it
//   holds the request, and GitHub answering moves it on by the time it takes. The 30-second limit's signal is on the
//   same clock, so it fires once 30 seconds have passed on it since the limit began. "The question gets GitHub's answer"
//   when it answers what GitHub said, and the request reached GitHub only after the tracker's hold.
// - §10's "Network blips to GitHub" is the design spec's item of §10 that starts with that name, read as text.
//
// Given and When only set up and record. Every assertion is in a Then.
import { After, Before, BeforeStep, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fakeBacklog, fakeRepoHost } from "../../src/adapters/fake.ts";
import { githubFailed } from "../../src/adapters/github/errors.ts";
import { GitHubRateLimits, githubOctokit, type RateLimitAnswer } from "../../src/adapters/github/rate-limit.ts";
import { githubRepoHost } from "../../src/adapters/github/repo-host.ts";
import { tick } from "../../src/scheduler/scheduler.ts";
import { pollOnce } from "../../src/watcher/poller.ts";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { claimedFresh, ctx as p222 } from "./pbi-222.steps.ts";
import { cellCall, ctx as p259, prWithCommit } from "./pbi-259.steps.ts";
import { newItem } from "./pbi-265.steps.ts";
import { finalStage, lease, run, stages } from "./pbi-320.steps.ts";
import { BEFORE, ciRunning, ctx as p515, repo, waitingOnCi } from "./pbi-515-db.steps.ts";
import { CELL_SECRET, ctx as p89 } from "./pbi-89.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const DAY = "2026-12-24";
const REPO = "octo/repo";
const SPEC = "docs/superpowers/specs/2026-11-05-software-factory-design.html";
const SECONDARY = "You have exceeded a secondary rate limit. Please wait a few minutes before you try again.";
const PRIMARY = "API rate limit exceeded for installation ID 826.";
const re = (s: string) => new RegExp(`^${s}$`);
const pool = () => need().pool;
export const at = (hhmm: string) => new Date(`${DAY}T${hhmm}:00Z`);
export const epoch = (d: Date) => String(Math.floor(d.getTime() / 1000));
const MIN = 60_000;

type By = "poll" | "poller" | "scheduler" | "cell";
type Call = { inst: string; by: By; method: string; args: unknown[] };
type Board = { sourceId: string; fake: ReturnType<typeof fakeBacklog>; host: ReturnType<typeof fakeRepoHost> };
type Ctx = {
  now: Date;
  limits: GitHubRateLimits;
  logs: string[];
  calls: Call[];
  /** Where the calls of the scenario's last When begin. */
  mark: number;
  boards: Map<string, Board>;
  /** When the last refusal the scenario names was answered. */
  answeredAt: Date | null;
  /** What each item's state was, and what had been charged, when the first When began. */
  before: { states: Map<string, string>; charged: string } | null;
  errors: unknown[];
  /** #1165: the key of the owner's board token the board's calls go on, when a step says so. */
  board?: string;
  /** The @ac-6 scenario's fake GitHub, on its own clock. */
  gh: {
    t: number;
    holdMs: number;
    answerMs: number;
    arrivals: { url: string; at: number }[];
    deadlines: { at: number; ctl: AbortController }[];
    result?: unknown;
    error?: unknown;
  };
};

export function ctx(world: object): Ctx {
  const w = world as { pbi826?: Ctx };
  assert.ok(w.pbi826, "this isn't a #826 scenario");
  return w.pbi826;
}

Before({ tags: "@pbi-826 or @pbi-1165" }, function () {
  const w = this as { pbi826?: Ctx; cellApiDeps?: object };
  const c: Ctx = {
    now: at("14:00"), logs: [], calls: [], mark: 0, boards: new Map(), answeredAt: null, before: null, errors: [],
    gh: { t: 0, holdMs: 0, answerMs: 0, arrivals: [], deadlines: [] },
  } as unknown as Ctx;
  c.limits = new GitHubRateLimits({ now: () => c.now, log: (line) => c.logs.push(line) });
  w.pbi826 = c;
  // The cell API service PBI 259's steps start gets the tracker through PBI 222's deps.
  w.cellApiDeps = { rateLimits: { limits: c.limits, installation: "acme" } };
});

Before({ tags: "(@pbi-826 or @pbi-1165) and @db", ...long }, async function () {
  const d = await testDb();
  if (!d) return;
  await d.pool.query(`truncate item, event, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 1, review_capacity = 3, usage_paused_until = null");
  const c = ctx(this);
  const p = p89(this);
  p.fake = fakeBacklog();
  p.host = fakeRepoHost();
  p.sourceId = (await d.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'pbi-826:acme') returning id")).rows[0].id;
  c.boards.set("acme", { sourceId: p.sourceId, fake: p.fake, host: p.host });
  // PBI 515's items wait on CI from the scenario's time, and PBI 89's "the scheduler ticks once" runs the tick on it.
  p515(this).clock = c.now;
  p89(this).runTick = async () => {
    await schedulerTick(this);
  };
  p17(this).ticked = true;
});

After({ tags: "@pbi-826 or @pbi-1165" }, function () {
  delete (this as { cellApiDeps?: object }).cellApiDeps;
});

// Each When starts the calls its Thens read. The first one notes the items' states and what was charged.
BeforeStep({ tags: "@pbi-826 or @pbi-1165" }, async function ({ pickleStep }) {
  if (pickleStep.type !== "Action") return;
  const c = ctx(this);
  c.mark = c.calls.length;
  if (c.before || !(await testDb())) return;
  const states = new Map((await pool().query<{ id: string; state: string }>("select id, state from item")).rows.map((r) => [r.id, r.state]));
  c.before = { states, charged: await charged() };
});

// ---- the clock ----

function setTime(world: object, when: Date): void {
  const c = ctx(world);
  c.now = when;
  if ((world as { pbi515db?: unknown }).pbi515db) p515(world).clock = when;
}

/**
 * #1167 says "the time is 14:20" too, on clocks of its own. Each entry answers whether the scenario is its own and sets
 * that scenario's clock; a scenario none of them claims is this feature's.
 */
export const timeOfDay: { owns: (world: object) => boolean; set: (world: object, hhmm: string) => void | Promise<void> }[] = [];

Given(re(`the time is (\\d\\d:\\d\\d)`), async function (hhmm: string) {
  const other = timeOfDay.find((t) => t.owns(this));
  if (other) return other.set(this, hhmm);
  setTime(this, at(hhmm));
});

// ---- what GitHub answered ----

/** The tracker records `answer` for `inst` as of `secondsAgo` before the scenario's time. */
function answered(world: object, inst: string, answer: RateLimitAnswer, secondsAgo = 0): void {
  const c = ctx(world);
  const now = c.now;
  c.now = new Date(now.getTime() - secondsAgo * 1000);
  try {
    c.limits.record(inst, answer);
  } finally {
    c.answeredAt = c.now;
    c.now = now;
  }
}

export function budget(world: object, inst: string, limit: number, remaining: number, reset: Date): void {
  answered(world, inst, {
    status: 200,
    headers: { "x-ratelimit-limit": String(limit), "x-ratelimit-remaining": String(remaining), "x-ratelimit-reset": epoch(reset), "x-ratelimit-resource": "core" },
  });
}

Given(re(`GitHub's last answer for installation "([^"]+)" reported a limit of (\\d+), (\\d+) remaining and a reset at (\\d\\d:\\d\\d)`), long, async function (inst: string, limit: string, remaining: string, reset: string) {
  await boardOf(this, inst);
  budget(this, inst, Number(limit), Number(remaining), at(reset));
});

Given(re(`GitHub's last answer for installation "([^"]+)" reported a limit of (\\d+), (\\d+) remaining and a reset (\\d+) minutes away`), function (inst: string, limit: string, remaining: string, minutes: string) {
  budget(this, inst, Number(limit), Number(remaining), new Date(ctx(this).now.getTime() + Number(minutes) * MIN));
});

Given(re(`GitHub answered a request for installation "([^"]+)" with 403, x-ratelimit-remaining 0 and a reset at (\\d\\d:\\d\\d)`), function (inst: string, reset: string) {
  answered(this, inst, {
    status: 403,
    headers: { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "0", "x-ratelimit-reset": epoch(at(reset)), "x-ratelimit-resource": "core" },
    message: PRIMARY,
  });
});

function tooMany(world: object, inst: string, seconds: number, ago: number): void {
  answered(world, inst, { status: 429, headers: { "retry-after": String(seconds) }, message: PRIMARY }, ago);
}

Given(re(`GitHub answered a request for installation "([^"]+)" with 429 and retry-after (\\d+) seconds, (\\d+) seconds ago`), function (inst: string, s: string, ago: string) {
  tooMany(this, inst, Number(s), Number(ago));
});

Given(re(`GitHub answered a request for installation "([^"]+)" with 429 and retry-after (\\d+) seconds`), function (inst: string, s: string) {
  tooMany(this, inst, Number(s), 0);
});

function secondary(world: object, inst: string, seconds: number, ago: number): void {
  // GitHub's secondary rate limit answers 403 with budget left, a retry-after, and its message.
  answered(world, inst, {
    status: 403,
    headers: { "retry-after": String(seconds), "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "4200", "x-ratelimit-reset": epoch(new Date(ctx(world).now.getTime() + 40 * MIN)) },
    message: SECONDARY,
  }, ago);
}

Given(re(`GitHub answered a request for installation "([^"]+)" with its secondary rate limit message and retry-after (\\d+) seconds, (\\d+) seconds ago`), function (inst: string, s: string, ago: string) {
  secondary(this, inst, Number(s), Number(ago));
});

Given(re(`GitHub answered a request for installation "([^"]+)" with its secondary rate limit message and retry-after (\\d+) seconds`), function (inst: string, s: string) {
  secondary(this, inst, Number(s), 0);
});

// ---- the fake GitHub: each installation's board and repo host, every call recorded ----

/** `target`, with every call to it recorded as a request that reached GitHub for `inst`, made by `by`. */
function watched<T extends object>(world: object, target: T, inst: string, by: By): T {
  const c = ctx(world);
  return new Proxy(target, {
    get(t, k) {
      const v = Reflect.get(t, k);
      if (typeof v !== "function") return v;
      return (...args: unknown[]) => {
        c.calls.push({ inst, by, method: String(k), args });
        return (v as (...a: unknown[]) => unknown).apply(t, args);
      };
    },
  });
}

/** Installation `inst`'s board and repo host; "acme" is PBI 89's, and any other gets its own. */
async function boardOf(world: object, inst: string): Promise<Board> {
  const c = ctx(world);
  const have = c.boards.get(inst);
  if (have) return have;
  if (!(await testDb())) return { sourceId: "", fake: fakeBacklog(), host: fakeRepoHost() };
  const sourceId = (await pool().query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', $1) returning id", [`pbi-826:${inst}`])).rows[0].id;
  const b: Board = { sourceId, fake: fakeBacklog(), host: fakeRepoHost() };
  c.boards.set(inst, b);
  return b;
}

const sinceMark = (c: Ctx) => c.calls.slice(c.mark);
const listCalls = (calls: Call[]) => calls.map((x) => `${x.by} ${x.inst} ${x.method}(${x.args.map((a) => JSON.stringify(a)).join(", ")})`).join("; ");
const errorsOf = (c: Ctx) => (c.errors.length ? ` The factory failed: ${c.errors.map((e) => (e instanceof Error ? e.stack ?? e.message : String(e))).join("\n")}` : "");

// ---- items ----

Given(re(`installation "acme" has items "([^"]+)" Queued, "([^"]+)" InProgress and "([^"]+)" InReview on the board`), long, async function (a: string, b: string, cc: string) {
  await repo(this);
  await newItem(this, a, "Queued");
  const id = await newItem(this, b, "InProgress");
  const runId = await run(id, "green");
  await stages(runId, BEFORE.green, "green");
  await lease(id);
  await finalStage(this, cc, "InReview");
});

const PR_HEAD = "57c0ffee57c0ffee57c0ffee57c0ffee57c0ffee";

Given(re(`item "([^"]+)" of installation "acme" is InReview with open PR (\\d+)`), long, async function (name: string, n: string) {
  await repo(this);
  await finalStage(this, name, "InReview");
  const host = p89(this).host!;
  const pr = host.prs.at(-1)!;
  pr.number = Number(n);
  pr.headSha = PR_HEAD;
  pr.mergeable = true;
  await pool().query("update run set pr_number = $2 where item_id = $1 and ended_at is null", [p17(this).items[name], Number(n)]);
  // CI on its head passed, so a read of it leaves the item In review.
  host.checks.set(`${REPO}@${PR_HEAD}`, "success");
  host.ciChecks.set(`${REPO}@${PR_HEAD}`, [{ name: "ci", conclusion: "success", url: "https://github.com/octo/repo/actions/runs/57" }]);
});

const heads = new Map([["W1", "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"], ["W2", "b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2"]]);

Given(re(`items "([^"]+)" and "([^"]+)" of installation "acme" have open factory PRs and are Queued at green, waiting on CI`), long, async function (a: string, b: string) {
  for (const name of [a, b]) {
    const sha = heads.get(name) ?? `${name}`.padEnd(40, "0");
    await waitingOnCi(this, name, sha, "green", new Date(ctx(this).now.getTime() - 5 * MIN));
    ciRunning(this, sha);
  }
});

Given(re(`item "([^"]+)" of installation "acme" has an open factory PR whose head is "([^"]+)", and is Queued at green`), long, async function (name: string, sha: string) {
  await waitingOnCi(this, name, sha, "green", new Date(ctx(this).now.getTime() - 5 * MIN));
});

Given(re(`item "([^"]+)" of installation "acme" was claimed, so its run is in progress with open PR (\\d+)`), long, async function (name: string, n: string) {
  await claimedFresh(this, name, 1);
  await prWithCommit(this, Number(n));
  // The cell API's repo host is installation "acme"'s GitHub: every call to it is the cell's request reaching GitHub.
  const c = ctx(this);
  const host = p222(this).repoHost as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(host)) {
    if (typeof v !== "function") continue;
    host[k] = (...args: unknown[]) => {
      c.calls.push({ inst: "acme", by: "cell", method: k, args });
      return (v as (...a: unknown[]) => unknown).apply(host, args);
    };
  }
});

// ---- the board poll and the poller ----

async function poll(world: object, inst: string, by: "poll" | "poller"): Promise<void> {
  const c = ctx(world);
  const b = await boardOf(world, inst);
  try {
    await pollOnce({
      pool: pool(), adapter: watched(world, b.fake.adapter, inst, by), repoHost: watched(world, b.host, inst, by), sourceId: b.sourceId,
      judge: async () => {
        throw new Error("the judge isn't asked in this feature");
      },
      clock: { now: () => c.now, setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout) },
      rateLimits: { limits: c.limits, installation: inst },
    });
  } catch (e) {
    c.errors.push(e);
  }
}

When(re(`the board poll runs for installation "([^"]+)"`), long, async function (inst: string) {
  await poll(this, inst, "poll");
});

When(re(`the board poll runs for installation "([^"]+)" three times before (\\d\\d:\\d\\d)`), long, async function (inst: string, before: string) {
  const end = at(before).getTime();
  const start = ctx(this).now.getTime();
  assert.ok(start < end, `the time is already past ${before}`);
  for (let i = 0; i < 3; i++) {
    setTime(this, new Date(start + ((end - start) * i) / 3));
    await poll(this, inst, "poll");
  }
});

When(re(`the board poll runs for installation "([^"]+)" at (\\d\\d:\\d\\d)`), long, async function (inst: string, hhmm: string) {
  setTime(this, at(hhmm));
  await poll(this, inst, "poll");
});

When(re(`the board poll runs for both installations`), long, async function () {
  for (const inst of ctx(this).boards.keys()) await poll(this, inst, "poll");
});

When(re(`the poller reads CI on PR (\\d+)`), long, async function (_n: string) {
  await poll(this, "acme", "poller");
});

When(re(`the poller reads CI on PR (\\d+) at (\\d\\d:\\d\\d)`), long, async function (_n: string, hhmm: string) {
  setTime(this, at(hhmm));
  await poll(this, "acme", "poller");
});

When(re(`the poller reads CI on PR (\\d+) (\\d+) seconds after the 429`), long, async function (_n: string, s: string) {
  const c = ctx(this);
  assert.ok(c.answeredAt, "GitHub answered no 429");
  setTime(this, new Date(c.answeredAt.getTime() + Number(s) * 1000));
  await poll(this, "acme", "poller");
});

// ---- the scheduler ----

async function schedulerTick(world: object): Promise<void> {
  const c = ctx(world);
  const m = p515(world);
  const b = await boardOf(world, "acme");
  try {
    await tick({
      pool: pool(), now: c.now, killFlag: false, repoHost: watched(world, b.host, "acme", "scheduler"),
      backlogFor: () => watched(world, b.fake.adapter, "acme", "scheduler"),
      secret: CELL_SECRET, controlUrl: "http://control.test", sopVersion: "0.1.0",
      rateLimits: { limits: c.limits, installation: "acme", ...(c.board ? { board: c.board } : {}) },
      launcher: {
        async start(env) {
          m.started.push(env.ITEM_ID);
          return `cell-${m.started.length}`;
        },
        async stop() {},
      },
    });
  } catch (e) {
    c.errors.push(e);
  }
}

When(re(`the scheduler ticks once at (\\d\\d:\\d\\d)`), long, async function (hhmm: string) {
  setTime(this, at(hhmm));
  await schedulerTick(this);
});

When(re(`the scheduler ticks once, (\\d+) seconds after that answer`), long, async function (s: string) {
  const c = ctx(this);
  assert.ok(c.answeredAt, "GitHub gave no answer");
  setTime(this, new Date(c.answeredAt.getTime() + Number(s) * 1000));
  await schedulerTick(this);
});

// ---- the cell API ----

When(re(`the cell makes the call "([^"]+)" with its token at (\\d\\d:\\d\\d)`), long, async function (call: string, hhmm: string) {
  setTime(this, at(hhmm));
  await cellCall(this, call);
});

// ---- @ac-6: a request the tracker holds ----

async function advance(c: Ctx, ms: number): Promise<void> {
  c.gh.t += ms;
  for (const d of c.gh.deadlines) {
    if (!d.ctl.signal.aborted && d.at <= c.gh.t) d.ctl.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
  }
  await new Promise((r) => setImmediate(r));
}

Given(re(`the rate-limit tracker holds the next request for installation "([^"]+)" for (\\d+) seconds`), function (inst: string, s: string) {
  const c = ctx(this);
  c.gh.holdMs = Number(s) * 1000;
  const own = c.limits.hold.bind(c.limits);
  c.limits.hold = async (i: string) => {
    await own(i);
    if (i !== inst || c.gh.holdMs === 0) return;
    const ms = c.gh.holdMs;
    c.gh.holdMs = 0;
    await advance(c, ms);
  };
});

Given(re(`GitHub answers that request (\\d+) seconds after it arrives`), function (s: string) {
  ctx(this).gh.answerMs = Number(s) * 1000;
});

const CHECKED = "8260c0ffee8260c0ffee8260c0ffee8260c0ffee";

When(re(`the factory asks GitHub about the checks on a commit for installation "([^"]+)"`), async function (inst: string) {
  const c = ctx(this);
  const fakeGitHub = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    c.gh.arrivals.push({ url: url.pathname, at: c.gh.t });
    await advance(c, c.gh.answerMs);
    if (init?.signal?.aborted) throw init.signal.reason;
    const headers = { "content-type": "application/json", "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "4100", "x-ratelimit-reset": epoch(new Date(c.now.getTime() + 30 * MIN)) };
    if (url.pathname === `/repos/acme/app/commits/${CHECKED}/check-runs`) {
      const run = { id: 826, name: "ci", head_sha: CHECKED, status: "completed", conclusion: "success", html_url: "https://github.com/acme/app/runs/826", details_url: "https://github.com/acme/app/runs/826", completed_at: c.now.toISOString(), app: { slug: "actions" } };
      return new Response(JSON.stringify({ total_count: 1, check_runs: [run] }), { status: 200, headers });
    }
    // #1175: every suite has completed, so the check run alone decides.
    if (url.pathname === `/repos/acme/app/commits/${CHECKED}/check-suites`) {
      return new Response(JSON.stringify({ total_count: 0, check_suites: [] }), { status: 200, headers });
    }
    return new Response(JSON.stringify({ message: "Not Found" }), { status: 404, headers });
  }) as typeof fetch;
  const timeout = (ms: number) => {
    const ctl = new AbortController();
    c.gh.deadlines.push({ at: c.gh.t + ms, ctl });
    return ctl.signal;
  };
  const Kit = githubOctokit({ limits: c.limits, installation: inst, fetch: fakeGitHub, timeout });
  const kit = new Kit({ auth: "ghs_pbi826" });
  const host = githubRepoHost({ octokit: kit as never, getInstallationOctokit: async () => kit }, 826);
  try {
    c.gh.result = await host.checksOnSha("acme/app", CHECKED);
  } catch (e) {
    c.gh.error = e;
  }
});

// ---- the design spec ----

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', mdash: "-", ndash: "-", sect: "§", hellip: "..." };

function textOf(html: string): string {
  return html.replace(/<[^>]+>/g, " ")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, " ").trim()
    .replace(/ ([.,;:!?])/g, "$1");
}

When(re(`a reader reads the "([^"]+)" part of spec §(\\d+) of the design spec`), function (title: string, n: string) {
  const html = readFileSync(SPEC, "utf8");
  const section = html.split(/(?=<h2\b)/).find((p) => {
    const m = /^<h2\b[^>]*>\s*<span class="n">(\d+)<\/span>/.exec(p);
    return m !== null && Number(m[1]) === Number(n);
  }) ?? "";
  const items = [...section.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => textOf(m[1]));
  (this as { pbi826spec?: string | null }).pbi826spec = items.find((t) => t.startsWith(title)) ?? null;
});

function passage(world: object): string {
  const t = (world as { pbi826spec?: string | null }).pbi826spec;
  assert.ok(t, `spec §10 has no "Network blips to GitHub" item`);
  return t;
}

/** The sentences of the passage, split where a sentence ends. */
const sentences = (t: string) => t.split(/(?<=[.!?])\s+(?=[A-Z])/);

Then(re(`it says the factory tracks each installation's GitHub rate limit from the headers on GitHub's answers`), function () {
  const t = passage(this);
  const s = sentences(t).find((x) => /rate[- ]limit/i.test(x) && /installation/i.test(x) && /(header|x-ratelimit)/i.test(x));
  assert.ok(s, `no sentence says the factory tracks each installation's rate limit from GitHub's headers: ${t}`);
});

Then(re(`it says background reads, the board poll and the CI reads, are deferred while an installation is near or at its limit, and change no item`), function () {
  const t = passage(this);
  assert.match(t, /board poll/i, `it doesn't name the board poll: ${t}`);
  assert.match(t, /CI reads?/i, `it doesn't name the CI reads: ${t}`);
  assert.match(t, /(defer|hold(s)? back|holds? off|wait(s)? (out|for|until))/i, `it doesn't say the background reads are deferred: ${t}`);
  assert.match(t, /(10 ?%|near)/i, `it doesn't say when an installation is near its limit: ${t}`);
  assert.match(t, /(change(s)? no item|no item('s state)? changes|leaves? (every|each) item)/i, `it doesn't say a deferred read changes no item: ${t}`);
});

Then(re(`it says the cell API answers 503 naming the reset time when GitHub's rate limit is reached`), function () {
  const t = passage(this);
  const s = sentences(t).find((x) => /\b503\b/.test(x) && /reset/i.test(x) && /(rate[- ]limit|limit is reached)/i.test(x));
  assert.ok(s, `no sentence says the cell API answers 503 naming the reset time once GitHub's rate limit is reached: ${t}`);
});

// ---- Thens ----

async function charged(): Promise<string> {
  const rows = async (sql: string) => (await pool().query(sql)).rows;
  return JSON.stringify([
    await rows("select id, status, attempt from stage_run order by id"),
    await rows("select id, cell_deaths from run order by id"),
    await rows("select id, answer from question order by id"),
  ]);
}

Then(re(`no request for installation "([^"]+)" reaches GitHub`), function (inst: string) {
  const c = ctx(this);
  const sent = sinceMark(c).filter((x) => x.inst === inst);
  assert.deepEqual(sent.map((x) => x.method), [], `requests for installation "${inst}" reached GitHub: ${listCalls(sent)}.${errorsOf(c)}`);
});

Then(re(`no request reaches GitHub`), function () {
  const c = ctx(this);
  const sent = sinceMark(c);
  assert.deepEqual(sent.map((x) => x.method), [], `requests reached GitHub: ${listCalls(sent)}.${errorsOf(c)}`);
});

Then(re(`the factory logs exactly one line, naming installation "([^"]+)", (\\d+) remaining and the reset at (\\d\\d:\\d\\d)`), function (inst: string, remaining: string, reset: string) {
  const c = ctx(this);
  assert.equal(c.logs.length, 1, `the factory logged ${c.logs.length} lines: ${JSON.stringify(c.logs)}`);
  const line = c.logs[0];
  assert.ok(line.includes(inst), `the line doesn't name installation "${inst}": ${line}`);
  assert.match(line, new RegExp(`\\b${remaining}\\b`), `the line doesn't name ${remaining} remaining: ${line}`);
  assert.ok(line.includes(reset) || line.includes(at(reset).toISOString()), `the line doesn't name the reset at ${reset}: ${line}`);
});

Then(re(`the factory has logged exactly one line about installation "([^"]+)"'s rate limit`), function (inst: string) {
  const c = ctx(this);
  const about = c.logs.filter((l) => l.includes(inst));
  assert.equal(about.length, 1, `the factory logged ${about.length} lines about installation "${inst}": ${JSON.stringify(c.logs)}`);
});

Then(re(`items "([^"]+)", "([^"]+)" and "([^"]+)" are in the same states as before`), long, async function (a: string, b: string, cc: string) {
  const c = ctx(this);
  assert.ok(c.before, "no When ran");
  for (const name of [a, b, cc]) {
    const id = p17(this).items[name];
    assert.ok(id, `no item "${name}" was set up`);
    const now = (await pool().query<{ state: string }>("select state from item where id = $1", [id])).rows[0].state;
    assert.equal(now, c.before.states.get(id), `item "${name}" was ${c.before.states.get(id)} and is ${now}.${errorsOf(c)}`);
  }
});

Then(re(`no item was withdrawn`), long, async function () {
  const r = await pool().query("select item_id from event where kind = 'transition' and payload->>'event' = 'withdrawn'");
  assert.equal(r.rowCount, 0, `${r.rowCount} item(s) were withdrawn`);
});

Then(re(`no item was charged`), long, async function () {
  const c = ctx(this);
  assert.ok(c.before, "no When ran");
  assert.equal(await charged(), c.before.charged, "a stage attempt, a cell death or a question was added or changed");
});

Then(re(`the board poll's request for installation "([^"]+)" reaches GitHub`), function (inst: string) {
  const c = ctx(this);
  const sent = sinceMark(c).filter((x) => x.inst === inst && x.by === "poll");
  assert.ok(sent.length > 0, `no request of the board poll for installation "${inst}" reached GitHub.${errorsOf(c)}`);
});

Then(re(`the poller's request for CI on PR (\\d+) reaches GitHub`), function (n: string) {
  const c = ctx(this);
  const sent = sinceMark(c).filter((x) => x.by === "poller" && (x.args.includes(Number(n)) || x.args.includes(PR_HEAD)));
  assert.ok(sent.length > 0, `no request of the poller for PR ${n} reached GitHub; it sent ${listCalls(sinceMark(c)) || "nothing"}.${errorsOf(c)}`);
});

Then(re(`the scheduler's request for CI on "([^"]+)" reaches GitHub`), function (sha: string) {
  const c = ctx(this);
  const sent = sinceMark(c).filter((x) => x.by === "scheduler" && /check/i.test(x.method) && x.args.includes(sha));
  assert.ok(sent.length > 0, `no request of the scheduler for CI on ${sha} reached GitHub; it sent ${listCalls(sinceMark(c)) || "nothing"}.${errorsOf(c)}`);
});

Then(re(`the cell's request reaches GitHub`), function () {
  const c = ctx(this);
  const sent = sinceMark(c).filter((x) => x.by === "cell");
  assert.ok(sent.length > 0, "the cell's request didn't reach GitHub");
});

function lastAnswer(world: object): { status: number | undefined; body: string } {
  const d = p259(world).db;
  return { status: d?.statuses.at(-1), body: d?.bodies.at(-1) ?? "" };
}

Then(re(`the cell API answers 200 with GitHub's answer`), function () {
  const { status, body } = lastAnswer(this);
  assert.equal(status, 200, `the cell API answered ${status}: ${body}`);
  let parsed: { status?: unknown } = {};
  try {
    parsed = JSON.parse(body);
  } catch {
    assert.fail(`the cell API's answer isn't JSON: ${body}`);
  }
  assert.equal(parsed.status, "success", `the answer isn't GitHub's: ${body}`);
});

Then(re(`the answer says GitHub's rate limit was reached and names the reset time (\\d\\d:\\d\\d)`), function (reset: string) {
  const { body } = lastAnswer(this);
  assert.match(body, /GitHub/, `the answer doesn't name GitHub: ${body}`);
  assert.match(body, /rate[- ]limit/i, `the answer doesn't say the rate limit was reached: ${body}`);
  assert.ok(body.includes(at(reset).toISOString()) || body.includes(`${DAY}T${reset}`) || body.includes(reset), `the answer doesn't name the reset time ${reset}: ${body}`);
});

Then(re(`the question gets GitHub's answer`), function () {
  const c = ctx(this);
  assert.equal(c.gh.error, undefined, `the question failed: ${c.gh.error instanceof Error ? c.gh.error.stack : String(c.gh.error)}`);
  assert.equal(c.gh.result, "success", `the question got ${JSON.stringify(c.gh.result)}, not GitHub's answer`);
  const first = c.gh.arrivals[0];
  assert.ok(first, "no request reached GitHub");
  assert.ok(first.at >= 45_000, `the tracker didn't hold the request: it reached GitHub ${first.at / 1000} seconds after the factory asked`);
});

Then(re(`the factory doesn't count the request as GitHub failing on its 30-second limit`), function () {
  const c = ctx(this);
  assert.ok(!githubFailed(c.gh.error), `the request was counted as GitHub failing: ${String(c.gh.error)}`);
  assert.equal(c.gh.error, undefined, `the request failed: ${String(c.gh.error)}`);
  const fired = c.gh.deadlines.filter((d) => d.ctl.signal.aborted);
  assert.equal(fired.length, 0, `${fired.length} request(s) ran past the 30-second limit`);
});
