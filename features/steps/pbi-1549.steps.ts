// Step definitions for features/pbi-1549-accepted-review-not-posted-again.feature.
//
// Every scenario runs the engine through #18's harness, with #128's CI, scripted PR reviewer and scripted PR addresser,
// and the PR's diff #266's Background step gives. In place of #128's fake repo host stands the factory's own GitHub
// adapter, cellRepoHost, paced through a fake control plane, over a fake GitHub that answers its HTTP requests:
//
// - A review it accepts is on the PR at once, with one thread for each line comment, and answers with the review alone.
//   A review it refuses leaves nothing. A reply in a thread belongs to a review of its own with no text, as on GitHub.
//   "A review by the factory" is one it was asked to post, never such a reply's.
// - The PR's threads are kept in #128's host, as its scripted agents and the Thens it shares read them: a factory thread
//   is `FT-<n>`, a person's `PT-<n>`.
// - "The thread lookup" is a GraphQL query sent once the first attempt's review was accepted: the cell reads threads by
//   GraphQL alone, since REST gives none. "Fails once" fails the first of them, and "every thread lookup in that
//   attempt fails" each one until the first attempt ends. A person's thread opened "before the lookup answers" is on
//   the PR from the first of them.
// - A dropped connection and a timeout are what fetch throws for each. A rate-limit refusal is GraphQL's own, with a
//   reset 20 minutes on. The control plane keeps its hold, and the next claim starts once it's over, as the scheduler has it.
// - The clock is the test's: the engine and the adapter read it, and a sleep moves it on at once.
//
// "The PR review stage runs its first attempt and then its next one" runs two claims of the run. The second is a new
// cell in a fresh clone of the branch, at the stage the run resumes from, as the cell API moves it. It learns of the
// first claim only the attempts it made, so whatever it knows of the first attempt's review it reads on GitHub. #128's
// records of the agents' calls run on over both.
//
// "Each time it reviews the PR's first head" goes by the head, not by the count of reviews, so it holds whether or not
// the next attempt asks the PR reviewer about that head again. A finding it repeats there isn't fixed at that head, so
// a thread for it that its brief holds is held too.
//
// Whether the first attempt ended as its Given says, at the PR's first head, is checked in the Thens, before anything else.
import { Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { holdOf, type RateLimitAnswer, type RateLimitHold } from "../../src/adapters/github/rate-limit.ts";
import { cellRepoHost } from "../../src/adapters/github/repo-host.ts";
import { answerGraphql, connection, isMutation } from "../fixtures/pbi-1549-graphql.ts";
import { branchesOf } from "../support/starting-repo.ts";
import { resumeStage, runTheCell, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { briefEntries, ctx as pr128, done, newPass, raise, reviewerCall, stageReports, that, threadFor, type AgentRecord, type Ctx as PrCtx } from "./pbi-128.steps.ts";
import { ctx as pr266 } from "./pbi-266.steps.ts";

const REPO = "acme/app";
const PR = 57;
const KEY = `${REPO}#${PR}`;
const PR_URL = `https://github.com/${REPO}/pull/${PR}`;
const BRANCH = "factory/pbi-482-r1";
const BOT = "factory[bot]";
const PERSON = "owner";
const MINUTE = 60_000;
const LONG = { timeout: 180_000 };

type LineComment = { path: string; line: number; body: string };
type Review = { id: number; author: string; commitSha: string; body: string; comments: LineComment[]; at: string; /** A reply's own. */ reply?: true };
/** A comment as #128's host keeps it, with what GitHub adds. */
type Comment = { threadId: string; path: string | null; line: number | null; author: string; body: string; submittedAt?: string; resolved?: boolean; id: number; reviewId: number };
type First = { calls: CellCtx["calls"]; tip: string; reviews: Review[]; reviewerCalls: number; addresserCalls: number };
type Ctx = {
  c: PrCtx;
  run: CellCtx;
  now: Date;
  attempt: 1 | 2;
  reviews: Review[];
  /** The commit each review GitHub was asked to post is at. */
  asked: { attempt: 1 | 2; commitSha: string }[];
  seq: number;
  /** How the first attempt's thread lookups fail, and how many of them. */
  lookup: { failure: string; times: number } | null;
  /** The thread lookups the first attempt made after GitHub accepted its review. */
  lookups: number;
  /** The status GitHub refuses the first attempt's `n`th review post with, or null. */
  refuse: (n: number) => number | null;
  /** A person's thread to open at the first thread lookup, and one whose review is on the PR before the first review. */
  personAtLookup: LineComment | null;
  personBefore: LineComment | null;
  hold: RateLimitHold | null;
  /** The findings the PR reviewer reports each time it reviews the first head. */
  atFirstHead: LineComment[];
  end: "failed" | "stopped" | null;
  first: First | null;
  /** What "that review" means. */
  that: Review | null;
};

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function mine(world: object): Ctx {
  const w = world as { pbi1549?: Ctx };
  return (w.pbi1549 ??= install(world));
}

function install(world: object): Ctx {
  const c = pr128(world);
  const { pbi18: run } = world as { pbi18?: CellCtx };
  assert.ok(run, "no run was set up");
  const s: Ctx = {
    c, run, now: new Date("2026-12-30T09:00:00Z"), attempt: 1, reviews: [], asked: [], seq: 0, lookup: null, lookups: 0, refuse: () => null,
    personAtLookup: null, personBefore: null, hold: null, atFirstHead: [], end: null, first: null, that: null,
  };
  run.now = () => s.now;
  run.sleep = async (ms) => { s.now = new Date(s.now.getTime() + ms); };
  run.context = { ...run.context, trustedBot: BOT, trustedLogins: [PERSON] };
  run.repoHost = cellRepoHost(async () => "ghs_cell1549", { api: controlPlane(s), fetch: fakeGitHub(world, s), now: run.now, sleep: run.sleep, log: () => {} });

  // #128's reviewer reads its answer for review n from `reviews`, once that call is on record.
  const scripted = c.reviews.get.bind(c.reviews);
  c.reviews.get = (n: number) => {
    const head = c.reviewerCalls[n - 1]?.head;
    if (!s.atFirstHead.length || head === undefined || head !== firstHead(s)) return scripted(n);
    return { findings: s.atFirstHead, verdicts: new Map(s.atFirstHead.map((f) => [f.body, { settled: false, reason: "Not fixed at this head." }])), clean: false };
  };
  return s;
}

// ---- the fake control plane ----

/** What the adapter's pacing asks the cell API: the hold GitHub announced, kept from the cell's own report. */
function controlPlane(s: Ctx) {
  return {
    async rateLimitHold() {
      return s.hold && s.hold.until > s.now ? { until: s.hold.until.toISOString(), remaining: s.hold.remaining, limit: s.hold.limit } : null;
    },
    async reportRateLimit(answer: RateLimitAnswer) { s.hold = holdOf("1549", answer, s.now); },
    async lease() { return { stop: false }; },
  };
}

// ---- the fake GitHub ----

const comments = (s: Ctx) => (s.c.host.reviewComments.get(KEY) ?? []) as Comment[];
const tip = (s: Ctx) => branchesOf(s.run.origin, [BRANCH])[BRANCH]!;

/** Puts a review on the PR, with a thread for each of its line comments. */
function putReview(s: Ctx, author: string, commitSha: string, body: string, lines: LineComment[]): Review {
  const review: Review = { id: 9000 + ++s.seq, author, commitSha, body, comments: lines, at: s.now.toISOString() };
  s.reviews.push(review);
  const list = comments(s);
  for (const { path, line, body: text } of lines) {
    const thread = { threadId: `${author === BOT ? "FT" : "PT"}-${++s.seq}`, path, line, body: text };
    list.push({ ...thread, author, submittedAt: review.at, id: ++s.seq, reviewId: review.id });
    (author === BOT ? s.c.threads : s.c.personThreads).push(thread);
  }
  s.c.host.reviewComments.set(KEY, list);
  return review;
}

const personThread = (s: Ctx, f: LineComment) => putReview(s, PERSON, tip(s), "", [f]);

const actor = (login: string) => login.endsWith("[bot]") ? { __typename: "Bot", login: login.slice(0, -"[bot]".length) } : { __typename: "User", login };

function reviewNode(s: Ctx, r: Review): Record<string, unknown> {
  return {
    __typename: "PullRequestReview", id: `PRR_${r.id}`, databaseId: r.id, fullDatabaseId: String(r.id), state: "COMMENTED", body: r.body, submittedAt: r.at, createdAt: r.at,
    url: `${PR_URL}#pullrequestreview-${r.id}`, author: actor(r.author), commit: { __typename: "Commit", oid: r.commitSha },
    comments: connection(comments(s).filter((x) => x.reviewId === r.id).map((x) => commentNode(s, x))),
  };
}

function commentNode(s: Ctx, x: Comment): Record<string, unknown> {
  return {
    __typename: "PullRequestReviewComment", id: `PRRC_${x.id}`, databaseId: x.id, fullDatabaseId: String(x.id), body: x.body, path: x.path, line: x.line, originalLine: x.line,
    url: `${PR_URL}#discussion_r${x.id}`, createdAt: x.submittedAt, author: actor(x.author),
    pullRequestReview: () => reviewNode(s, s.reviews.find((r) => r.id === x.reviewId)!),
  };
}

function threadNodes(s: Ctx): Record<string, unknown>[] {
  const all = comments(s);
  return [...new Set(all.map((x) => x.threadId))].map((id) => {
    const own = all.filter((x) => x.threadId === id);
    return {
      __typename: "PullRequestReviewThread", id, isResolved: own.every((x) => x.resolved), isOutdated: false, path: own[0]!.path, line: own[0]!.line,
      originalLine: own[0]!.line, comments: connection(own.map((x) => commentNode(s, x))),
    };
  });
}

function graphRoots(s: Ctx) {
  const pullRequest = () => ({
    __typename: "PullRequest", number: PR, headRefOid: tip(s), reviewThreads: connection(threadNodes(s)), reviews: connection(s.reviews.map((r) => reviewNode(s, r))),
  });
  type Reply = { input: { pullRequestReviewThreadId: string; body: string } };
  return {
    query: {
      __typename: "Query", repository: () => ({ __typename: "Repository", pullRequest }),
      node: ({ id }: { id: string }) => [...threadNodes(s), ...s.reviews.map((r) => reviewNode(s, r))].find((x) => x.id === id) ?? null,
    },
    mutation: {
      __typename: "Mutation",
      addPullRequestReviewThreadReply: ({ input }: Reply) => {
        const list = comments(s);
        const thread = list.find((x) => x.threadId === input.pullRequestReviewThreadId);
        if (!thread) throw new Error(`Could not resolve to a node with the global id of '${input.pullRequestReviewThreadId}'`);
        const review: Review = { id: 9000 + ++s.seq, author: BOT, commitSha: tip(s), body: "", comments: [], at: s.now.toISOString(), reply: true };
        s.reviews.push(review);
        const reply: Comment = { threadId: thread.threadId, path: thread.path, line: thread.line, author: BOT, body: input.body, submittedAt: review.at, id: ++s.seq, reviewId: review.id };
        list.push(reply);
        return { comment: commentNode(s, reply) };
      },
      resolveReviewThread: ({ input }: { input: { threadId: string } }) => {
        // #128's host resolves it at once: its promise only wraps the answer.
        void s.c.host.resolveThread(REPO, input.threadId);
        return { thread: () => threadNodes(s).find((x) => x.id === input.threadId) ?? null };
      },
    },
  };
}

function fakeGitHub(world: object, s: Ctx): typeof fetch {
  const rateLimitHeaders = (remaining: number, minutes: number) => ({
    "x-ratelimit-limit": "5000", "x-ratelimit-remaining": String(remaining), "x-ratelimit-reset": String(Math.floor(s.now.getTime() / 1000) + minutes * 60),
  });
  const answer = (status: number, body: unknown, headers: Record<string, string> = rateLimitHeaders(4000, 60)) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const restReview = (r: Review) => ({
    id: r.id, node_id: `PRR_${r.id}`, user: { login: r.author, type: r.author === BOT ? "Bot" : "User" }, body: r.body, state: "COMMENTED", commit_id: r.commitSha,
    submitted_at: r.at, html_url: `${PR_URL}#pullrequestreview-${r.id}`,
  });
  const restPr = () => {
    const pr = s.c.host.prs.find((x) => x.repo === REPO && x.number === PR)!;
    return {
      number: PR, html_url: PR_URL, state: "open", merged: false, merge_commit_sha: null, mergeable: true, title: pr.title, body: pr.body,
      user: { login: BOT, type: "Bot" }, head: { sha: tip(s), ref: BRANCH }, base: { ref: "main" },
    };
  };
  const changed = () => pr266(world).every.map((r) => ({ filename: r.path, status: "modified", changes: r.to - r.from + 1, patch: `@@ -${r.from},0 +${r.from},${r.to - r.from + 1} @@` }));

  const failedLookup = (failure: string): Response => {
    if (failure === "a dropped connection") throw new TypeError("fetch failed", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) });
    if (failure === "a timeout") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    if (failure === "a refusal because its rate limit was reached") {
      return answer(200, { errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded for installation ID 1549." }] }, { ...rateLimitHeaders(0, 20), "x-ratelimit-resource": "graphql" });
    }
    assert.equal(failure, "a 502", `not a failure of the thread lookup: ${failure}`);
    return answer(502, { message: "Server Error" });
  };

  const graphql = (query: string, vars: Record<string, unknown>): Response => {
    const accepted = s.reviews.some((r) => r.author === BOT && !r.reply && r.comments.length > 0);
    if (!isMutation(query) && s.attempt === 1 && accepted) {
      s.lookups++;
      if (s.personAtLookup) {
        personThread(s, s.personAtLookup);
        s.personAtLookup = null;
      }
      if (s.lookup && s.lookups <= s.lookup.times) return failedLookup(s.lookup.failure);
    }
    return answer(200, answerGraphql(query, vars, graphRoots(s)));
  };

  const post = (p: { commit_id: string; body: string; comments?: LineComment[] }): Response => {
    s.asked.push({ attempt: s.attempt, commitSha: p.commit_id });
    const status = s.attempt === 1 ? s.refuse(s.asked.length) : null;
    if (status === 422) return answer(422, { message: "Unprocessable Entity", errors: ["Line could not be resolved"] });
    if (status !== null) return answer(status, { message: "Server Error" });
    return answer(200, restReview(putReview(s, BOT, p.commit_id, p.body, (p.comments ?? []).map(({ path, line, body }) => ({ path, line, body })))));
  };

  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const body = (init?.body ? JSON.parse(String(init.body)) : {}) as any;
    if (s.personBefore) {
      // The PR's first request comes from Open PR, once the branch holds the PR's first head.
      personThread(s, s.personBefore);
      s.personBefore = null;
    }
    if (url.pathname === "/graphql") return graphql(String(body.query), body.variables ?? {});
    const path = decodeURIComponent(url.pathname).replace(`/repos/${REPO}`, "");
    const pr = `/pulls/${PR}`;
    const edited = /^\/pulls\/57\/reviews\/(\d+)$/.exec(path);
    switch (`${method} ${edited ? `${pr}/reviews/#` : path.replace(/^\/(contents|compare)\/.*/, "/$1/*")}`) {
      case "GET /pulls": return answer(200, [restPr()]);
      case `GET ${pr}`: return answer(200, restPr());
      case `PATCH ${pr}`: {
        s.run.prBodies.push(body.body);
        Object.assign(s.c.host.prs.find((x) => x.repo === REPO && x.number === PR)!, { title: body.title, body: body.body });
        return answer(200, restPr());
      }
      case `GET ${pr}/files`: return answer(200, changed());
      case "GET /compare/*": return answer(200, { files: changed() });
      case "GET /contents/*": return answer(404, { message: "Not Found" });
      case `POST ${pr}/requested_reviewers`: return answer(201, restPr());
      case `POST /issues/${PR}/comments`: return answer(201, { id: ++s.seq });
      case `GET ${pr}/reviews`: return answer(200, s.reviews.map(restReview));
      case `POST ${pr}/reviews`: return post(body);
      case `GET ${pr}/reviews/#`:
      case `PUT ${pr}/reviews/#`: {
        const review = s.reviews.find((r) => r.id === Number(edited![1]));
        if (!review) return answer(404, { message: "Not Found" });
        if (method === "PUT") review.body = body.body;
        return answer(200, restReview(review));
      }
      default: return answer(501, { message: `the fake GitHub of #1549 has no ${method} ${path}` });
    }
  }) as typeof fetch;
}

// ---- Givens: GitHub ----

Given(/^GitHub accepts that review, and the thread lookup after it fails once with (a 502|a dropped connection|a timeout) and then answers$/, function (failure: string) {
  mine(this).lookup = { failure, times: 1 };
});

Given(/^GitHub accepts the first attempt's review, and every thread lookup in that attempt fails with (a 502|a refusal because its rate limit was reached)$/, function (failure: string) {
  mine(this).lookup = { failure, times: Infinity };
});

Given("GitHub accepts that review and answers the thread lookup after it", function () {
  mine(this).lookup = null;
});

Given("GitHub refuses the first review it is asked to post with a {int}, and accepts every later one", function (status: number) {
  mine(this).refuse = (n) => (n === 1 ? status : null);
});

Given("GitHub refuses every review it is asked to post in the first attempt with a {int}", function (status: number) {
  mine(this).refuse = () => status;
});

Given("GitHub refuses every later review it is asked to post in the first attempt with a {int}", function (status: number) {
  mine(this).refuse = (n) => (n > 1 ? status : null);
});

Given("GitHub answers every call in the next attempt", function () {
  // The fake GitHub fails calls in the first attempt alone.
  mine(this);
});

Given("a trusted person opens a thread {string} on line {int} of {string} before the lookup answers", function (body: string, line: number, path: string) {
  mine(this).personAtLookup = { path, line, body };
});

Given("a trusted person posted a review on the PR at its first head, with a thread {string} on line {int} of {string}", function (body: string, line: number, path: string) {
  mine(this).personBefore = { path, line, body };
});

// ---- Givens: the attempts and the agents ----

Given(/^the first attempt is (failed|stopped), with the PR still at its first head$/, function (end: "failed" | "stopped") {
  mine(this).end = end;
});

function eachTime(world: object, findings: LineComment[]) {
  const s = mine(world);
  s.atFirstHead = findings;
  for (const f of findings) raise(s.c, 1, f);
}

Given("the PR reviewer reports a finding {string} on line {int} of {string} each time it reviews the PR's first head", function (body: string, line: number, path: string) {
  eachTime(this, [{ path, line, body }]);
});

Given("the PR reviewer reports these findings each time it reviews the PR's first head:", function (table: DataTable) {
  eachTime(this, table.hashes().map((r) => ({ path: r.path!, line: Number(r.line), body: r.finding! })));
});

Given("the PR reviewer accepts that reply each time it reviews the PR's first head again, with no new finding", function () {
  // #128's reviewer settles every thread no step holds, and has a finding only for a review a step gave one.
  assert.ok(!mine(this).c.heldFrom.some((h) => h.body === that(pr128(this))));
});

Given(/^in the next attempt the PR addresser fixes (?:"([^"]*)"|both findings) with a new commit$/, function (_body: string | undefined) {
  // Without an action of its own, the pass fixes every thread its brief holds.
  newPass(mine(this).c);
});

Given(/^the PR reviewer finds (?:"([^"]*)"|both findings) fixed when it reviews that new commit, with no new finding$/, function (_body: string | undefined) {
  // The findings above are held at the first head alone, so #128's reviewer settles their threads at any other.
  assert.ok(mine(this).atFirstHead.length > 0, "no finding is reported at the first head");
});

// ---- When ----

When("the PR review stage runs its first attempt and then its next one", LONG, async function () {
  const s = mine(this);
  const { run, c } = s;
  await runTheCell(this);
  s.first = { calls: run.calls, tip: tip(s), reviews: [...s.reviews], reviewerCalls: c.reviewerCalls.length, addresserCalls: c.addresserCalls.length };
  // A first claim that never reached the PR review leaves nothing to go on from. The Thens say how it ended.
  if (!stageReports(run, "pr-review").length) return;

  const stageAttempts: Record<string, number> = {};
  for (const { route, body } of run.calls) {
    if (route === "/stage" && body.status === "started") stageAttempts[body.stageId] = Math.max(stageAttempts[body.stageId] ?? 0, Number(body.attempt));
  }
  const nextStage = resumeStage(run);
  const dir = join(run.root, "work-next");
  git(run.root, "clone", "-q", "-b", BRANCH, run.origin, dir);
  git(dir, "config", "user.email", "cell@example.com");
  git(dir, "config", "user.name", "cell");
  Object.assign(run, {
    dir, nextStage, prNumber: PR, startHead: git(dir, "rev-parse", "HEAD"), earlierCalls: run.calls, calls: [], leaseAnswers: [], agentCalls: [],
    stage: "", result: null, error: null, context: { ...run.context, stageAttempts },
  });
  s.attempt = 2;
  // The scheduler claims nothing while a hold stands.
  s.now = new Date(Math.max(s.now.getTime(), s.hold?.until.getTime() ?? 0) + MINUTE);
  await runTheCell(this);
});

// ---- Thens ----

/** The PR's head at the first review. */
const firstHead = (s: Ctx): string => reviewerCall(s.c, 1).head;

/** The scenario's state, once the first attempt is known to have ended as its Given says and the last cell to have ended well. */
function ended(world: object): Ctx {
  const s = mine(world);
  if (s.end) {
    assert.ok(s.first, "the first attempt never ran");
    const reports = s.first.calls.filter((x) => x.route === "/stage" && x.body.stageId === "pr-review").map((x) => x.body.status);
    assert.deepEqual(reports, ["started", s.end], "the first attempt didn't end as the scenario has it");
    assert.equal(s.first.tip, firstHead(s), "the PR had left its first head when the first attempt ended");
  }
  done(world);
  return s;
}

function ofNextAttempt(world: object): Ctx & { first: First } {
  const s = ended(world);
  assert.ok(s.first && s.attempt === 2, "the next attempt never ran");
  return s as Ctx & { first: First };
}

const byFactory = (reviews: Review[], head?: string) => reviews.filter((r) => r.author === BOT && !r.reply && (head === undefined || r.commitSha === head));

Then(/^GitHub was asked to post exactly (\d+) reviews? at the PR's first head(?:, over both attempts)?$/, function (n: string) {
  const s = ended(this);
  assert.equal(s.asked.filter((x) => x.commitSha === firstHead(s)).length, Number(n), `GitHub was asked to post these reviews: ${JSON.stringify(s.asked)}`);
});

Then(/^the PR holds exactly (\d+) reviews? by the factory at its first head$/, function (n: string) {
  const s = ended(this);
  const held = byFactory(s.reviews, firstHead(s));
  assert.equal(held.length, Number(n), `the factory's reviews at the first head are ${JSON.stringify(held)}`);
  s.that = held.length === 1 ? held[0]! : null;
});

Then(/^the PR held (no|exactly 1) review by the factory when the first attempt ended$/, function (count: string) {
  const s = ofNextAttempt(this);
  assert.equal(byFactory(s.first.reviews).length, count === "no" ? 0 : 1, `the factory's reviews were ${JSON.stringify(byFactory(s.first.reviews))}`);
});

function thatReview(world: object): Review {
  const s = ended(world);
  assert.ok(s.that, "no one review was named before this step");
  return s.that;
}

Then("that review on GitHub has no line comments, and its summary holds {string}", function (text: string) {
  const r = thatReview(this);
  assert.deepEqual(r.comments, []);
  assert.ok(r.body.includes(text), `the review's summary lacks "${text}":\n${r.body}`);
});

Then("that review on GitHub has a line comment {string} on line {int} of {string}", function (body: string, line: number, path: string) {
  assert.deepEqual(thatReview(this).comments, [{ path, line, body }]);
});

Then("the PR holds exactly 1 thread by the factory for {string}", function (body: string) {
  const s = ended(this);
  assert.equal(s.c.threads.filter((t) => t.body === body).length, 1, `the factory's threads are ${JSON.stringify(s.c.threads)}`);
});

Then("the thread {string} is still open on GitHub", function (body: string) {
  const s = ended(this);
  const t = s.c.personThreads.find((x) => x.body === body);
  assert.ok(t, `no person opened the thread "${body}"`);
  assert.ok(comments(s).filter((x) => x.threadId === t.threadId).every((x) => !x.resolved), `the thread "${body}" is resolved`);
});

Then("the factory resolved the thread {string} on GitHub", function (body: string) {
  const s = ended(this);
  const { threadId } = threadFor(s.c, body);
  assert.ok(s.c.host.resolvedThreads.some((r) => r.threadId === threadId), `the factory didn't resolve the thread "${body}"`);
});

Then("the PR review stage passed on its first attempt", function () {
  const s = ended(this);
  const reports = stageReports(s.run, "pr-review").map((x) => ({ attempt: x.body.attempt, status: x.body.status }));
  assert.deepEqual(reports, [{ attempt: 1, status: "started" }, { attempt: 1, status: "passed" }]);
});

/** The entries of an agent's brief for a finding, each of which must be the thread the first attempt's review opened. */
function heldOnce(s: Ctx & { first: First }, brief: AgentRecord, body: string, who: string) {
  const review = byFactory(s.first.reviews, firstHead(s))[0];
  assert.ok(review, "the first attempt left no review on the PR");
  const opened = comments(s).find((x) => x.reviewId === review.id && x.body === body);
  assert.ok(opened, `that review opened no thread for "${body}"`);
  const entries = briefEntries(brief.prompt).filter((x) => (x.finding ?? x.body) === body);
  assert.deepEqual(entries.map((x) => x.threadId), [opened.threadId], `${who} doesn't hold "${body}" once, as the thread ${opened.threadId}`);
}

Then("in the next attempt the PR addresser was handed the thread that review opened for {string}", function (body: string) {
  const s = ofNextAttempt(this);
  const call = s.c.addresserCalls[s.first.addresserCalls];
  assert.ok(call, "the PR addresser didn't run in the next attempt");
  heldOnce(s, call, body, "the PR addresser's brief");
});

Then("in the next attempt the PR reviewer's brief for the new commit holds {string} once, as one of its own threads to check", function (body: string) {
  const s = ofNextAttempt(this);
  const commit = s.c.addresserShas.at(-1);
  assert.ok(commit, "the PR addresser made no commit");
  const call = s.c.reviewerCalls.slice(s.first.reviewerCalls).find((r) => r.head === commit);
  assert.ok(call, "the PR reviewer didn't review the new commit in the next attempt");
  heldOnce(s, call, body, "the PR reviewer's brief");
});
