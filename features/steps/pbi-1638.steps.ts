// Step definitions for features/pbi-1638-ask-reviewer-to-look-again.feature.
//
// Every scenario runs the engine through PBI 18's harness, with PBI 130's run in review and its person's thread, PBI
// 128's fake repo host, PR reviewer and PR addresser, PBI 292's CI by commit, and PBI 515's clock and next claims. On
// top of them:
//
// - The trusted people are the cell context's `trustedLogins`, as the cell API hands them over. PBI 130's thread is by
//   "owner", so the step that makes it part of "octo"'s review makes "octo" its author.
// - People's reviews are the fake PR's, which `prReviews` answers oldest first. Each has an empty summary, as a review
//   whose text sits in its threads does, so none adds a summary for address to answer.
// - A review request is a login the engine asked the repo host for: each one `requestReviewFrom` was given, and each
//   one `requestReviewers` answered, which for the fake host is the repo's own list. Each request notes, as it's made,
//   how many reviews the PR reviewer had given, whether the last of them passed, and whether the item had moved to
//   InReview.
// - The PR review "passed" when the PR reviewer's last review answered APPROVED. The stage's own passed report isn't
//   read: open-pr's first hand-over asks its reviewers inside the pr-review attempt, before that report.
import { BeforeStep, Given, Then } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { loginKey } from "../../src/adapters/types.ts";
import { ctx as pr128, newPass } from "./pbi-128.steps.ts";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";
import { ctx as ci292, settled } from "./pbi-292.steps.ts";
import { beginNextClaim, prepare } from "./pbi-515.steps.ts";

const PR_KEY = "acme/app#57";
const BOT = "factory[bot]";
const MIN = 60_000;

type Request = { login: string; reviews: number; passed: boolean; inReview: boolean };
type Mine = { requests: Request[]; /** The person the last request step named, whom "that review" means. */ last: string | null };

function mine(world: object): Mine {
  const w = world as { pbi1638?: Mine };
  w.pbi1638 ??= { requests: [], last: null };
  return w.pbi1638;
}

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

BeforeStep({ tags: "@pbi-1638" }, function ({ pickleStep }) {
  if (pickleStep.text === "the cell runs") prepare(this);
  else if (pickleStep.text.startsWith("the next claim's cell runs from")) beginNextClaim(this);
});

// ---- people and their reviews ----

Given("{string} and {string} are trusted people, and {string} isn't", function (a: string, b: string, _stranger: string) {
  const run = cell(this);
  run.context = { ...run.context, trustedLogins: [a, b], trustedBot: BOT };
});

Given("the repo's own list of reviewers names only {string}", function (login: string) {
  cell(this).editConfig = (config) => { config.reviewers = [login]; };
});

const STATES = { "asks for changes": "changes_requested", approves: "approved", "only comments": "commented" } as const;

function stateOf(words: string) {
  assert.ok(Object.hasOwn(STATES, words), `not a review: ${words}`);
  return STATES[words as keyof typeof STATES];
}

/** Adds a review to the PR, a minute after the newest one a step added before it. */
function addReview(world: object, author: string, words: string) {
  const reviews = pr128(world).host.prs[0].reviews;
  const last = reviews.at(-1);
  assert.ok(last, "the review that sent the item back wasn't set up");
  reviews.push({ state: stateOf(words), submittedAt: new Date(Date.parse(last.submittedAt) + MIN).toISOString(), author, body: "" });
}

Given("that thread is part of a review by {string} that asks for changes", function (login: string) {
  const run = cell(this);
  const c = pr128(this);
  const thread = c.personThreads.at(-1);
  assert.ok(thread, "no person's thread was set up");
  const comment = c.host.reviewComments.get(PR_KEY)?.find((x) => x.threadId === thread.threadId);
  assert.ok(comment?.submittedAt, `the thread ${thread.threadId} isn't on the PR`);
  comment.author = login;
  const trusted = (run.context?.trustedComments ?? []) as { threadId: string; author: string }[];
  run.context = { ...run.context, trustedComments: trusted.map((x) => (x.threadId === thread.threadId ? { ...x, author: login } : x)) };
  c.host.prs[0].reviews.push({ state: "changes_requested", submittedAt: comment.submittedAt, author: login, body: "" });
  recordRequests(this);
});

Given(/^"([^"]+)" has (?:also|since) left a review on the PR that (asks for changes|approves it|only comments)$/, function (login: string, words: string) {
  addReview(this, login, words === "approves it" ? "approves" : words);
});

Given("{string} has left these reviews on the PR, oldest first:", function (login: string, table: DataTable) {
  for (const r of table.hashes()) addReview(this, login, r.review);
});

Given("address dealt with the changes in an earlier claim", function () {
  const c = pr128(this);
  const thread = c.personThreads[0];
  assert.ok(thread, "no person's thread was set up");
  newPass(c).actions.set(thread.body, { kind: "fix" });
  // CI ran on the PR's first head before the person reviewed it, so the commit the PR review's fix makes is the first
  // fix after that head, as PBI 515's step for it expects.
  ci292(this).shas.set("head", cell(this).startHead);
});

// ---- the review requests ----

/** Puts a record of each review request in front of the run's repo host. */
function recordRequests(world: object) {
  const run = cell(world);
  const c = pr128(world);
  const note = (logins: string[]) => {
    const inReview = [...(run.earlierCalls ?? []), ...run.calls].some((x) => x.route === "/transition" && x.body.event === "pr_opened");
    for (const login of logins) {
      mine(world).requests.push({ login, reviews: c.reviewerCalls.length, passed: /^APPROVED$/m.test(c.answers.at(-1) ?? ""), inReview });
    }
  };
  const host = run.repoHost as Record<string, unknown>;
  run.repoHost = new Proxy(host, {
    get(target, key, receiver) {
      if (key === "requestReviewFrom") return async (_repo: string, _pr: number, logins: string[]) => note(logins);
      const value: unknown = Reflect.get(target, key, receiver);
      if (key !== "requestReviewers") return value;
      return async (...args: unknown[]) => {
        const asked = await (value as (...a: unknown[]) => Promise<string[]>)(...args);
        note(asked);
        return asked;
      };
    },
  });
}

function requestsOf(world: object, login: string): Request[] {
  settled(cell(world));
  return mine(world).requests.filter((r) => loginKey(r.login) === loginKey(login));
}

const named = (world: object) => mine(world).requests.map((r) => r.login).join(", ") || "nobody";

/** The review that passed is the PR reviewer's last: a request before it came while the PR review still had work. */
function assertAfterPass(world: object, r: Request) {
  const all = pr128(world).reviewerCalls.length;
  assert.ok(r.passed && r.reviews === all, `the factory requested a review from "${r.login}" after ${r.reviews} of the PR reviewer's ${all} reviews, before the PR review passed`);
}

Then(/^the factory requested a review from "([^"]+)" (\d+) times?$/, function (login: string, n: string) {
  mine(this).last = login;
  assert.equal(requestsOf(this, login).length, Number(n), `how often the factory requested a review from "${login}": it asked ${named(this)}`);
});

Then("the factory requested no review from {string}", function (login: string) {
  assert.equal(requestsOf(this, login).length, 0, `the factory requested a review from "${login}"`);
});

Then("the factory requested that review after the PR review passed and before the item moved to InReview", function () {
  const login = mine(this).last;
  assert.ok(login, "no review request was named before this step");
  const requests = requestsOf(this, login);
  assert.ok(requests.length > 0, `the factory never requested a review from "${login}"`);
  for (const r of requests) {
    assertAfterPass(this, r);
    assert.ok(!r.inReview, `the item had moved to InReview before the factory requested a review from "${login}"`);
  }
  assert.ok(cell(this).calls.some((x) => x.route === "/transition" && x.body.event === "pr_opened"), "the item never moved to InReview");
});

Then("the factory requested no review from anyone before the PR review passed", function () {
  settled(cell(this));
  assert.ok(pr128(this).reviewerCalls.length > 0, "the PR reviewer never ran");
  for (const r of mine(this).requests) assertAfterPass(this, r);
});
