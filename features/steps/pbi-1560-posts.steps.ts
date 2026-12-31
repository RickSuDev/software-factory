// Step definitions for features/pbi-1560-posts-mention-only-on-purpose.feature.
//
// The contract these steps read:
// - The factory posts through its own GitHub adapters: githubRepoHost (src/adapters/github/repo-host.ts), githubBacklog
//   and its splitBoard (backlog.ts), and githubRetroTracker (retro-tracker.ts). The stand-in GitHub is the client they
//   are given. It keeps each text exactly as it was sent, and answers the reads they make from what it holds.
// - "The factory posts a text as <kind>" posts it once through every adapter method that posts that kind, and "the text
//   of <kind>" is what each of those posts holds, so a method that skips the step fails the scenario:
//   - an issue comment: the backlog's comment and the retro tracker's comment;
//   - a PR comment: commentOnPr and closePr's closing comment;
//   - a new issue's body: the split board's createIssue, the backlog's fileItem and the retro tracker's fileIssue;
//   - a thread reply: replyToThread; a review comment on a line: postReview; a PR's description: openOrUpdatePr.
// - The factory's own hidden marker line, `<!-- factory:<key> -->`, is left out when a text opens with it.
// - "Bare" is outside a fenced block, a code span and an HTML comment, as `bare` reads it.
// - "The factory posts the round's review and links its findings" makes the engine's calls in the engine's order:
//   postReview, linkFindings over the threads it answers with, then editReview with the linked body.
// - An answer, an approval and an accepted rewrite run on PBI 4's shared test database, through applyComment, the
//   worker's runRowEffects for the item's outbox rows, and acceptProposedRewrite, with the GitHub backlog as the board.
import { Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { githubBacklog, type GitHubBacklog } from "../../src/adapters/github/backlog.ts";
import { githubRepoHost, type GitHubClient } from "../../src/adapters/github/repo-host.ts";
import { githubRetroTracker } from "../../src/adapters/github/retro-tracker.ts";
import type { LineComment } from "../../src/adapters/types.ts";
import { linkFindings, reviewBody, type ListedFinding } from "../../src/cell/review-summary.ts";
import { applyComment } from "../../src/control/decisions.ts";
import { acceptProposedRewrite, type RewriteAccepted } from "../../src/control/rewrite-acceptance.ts";
import type { Consumer } from "../../src/store/outbox.ts";
import { keepRewrite, proposedRewrites } from "../../src/store/rewrites.ts";
import { fakeRepoHost } from "../../src/adapters/fake.ts";
import { runRowEffects } from "../../src/worker/outbox.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const REPO = "acme/widgets";
const ISSUE = 7;
const PR = 57;
const HEAD = "1560c0ffee1560c0ffee1560c0ffee1560c0ffee";
const BOT = { login: "factory[bot]", type: "Bot" };

// ---- the stand-in GitHub ----

type Issue = { number: number; title: string; body: string; user: { login: string; type: string } };
type Comment = { number: number; body: string; user: { login: string; type: string } };
type LineNote = { path: string; line: number; body: string; url: string };
type PostedReview = { id: number; body: string; comments: LineNote[] };
type Pull = { number: number; head: string; body: string; open: boolean };

class StandInGitHub {
  issues = new Map<number, Issue>();
  comments: Comment[] = [];
  pulls = new Map<number, Pull>();
  reviews: PostedReview[] = [];
  replies: { thread: string; body: string }[] = [];
  private next = 1000;

  private issue(n: unknown): Issue {
    const i = this.issues.get(Number(n));
    if (!i) throw Object.assign(new Error(`the stand-in GitHub has no issue ${String(n)}`), { status: 404 });
    return i;
  }

  private rest(i: Issue) {
    return { ...i, id: i.number, node_id: `I_${i.number}`, html_url: `https://github.com/${REPO}/issues/${i.number}`, state: "open", labels: [] };
  }

  private answer(route: string, p: Record<string, any>): unknown {
    switch (route) {
      case "GET /app":
        return { slug: "factory" };
      case "GET /repos/{owner}/{repo}/issues":
        return [...this.issues.values()].map((i) => this.rest(i));
      case "POST /repos/{owner}/{repo}/issues": {
        const made: Issue = { number: this.next++, title: p.title, body: p.body, user: BOT };
        this.issues.set(made.number, made);
        return this.rest(made);
      }
      case "GET /repos/{owner}/{repo}/issues/{issue_number}":
        return this.rest(this.issue(p.issue_number));
      case "PATCH /repos/{owner}/{repo}/issues/{issue_number}": {
        const i = this.issue(p.issue_number);
        if (typeof p.body === "string") i.body = p.body;
        return this.rest(i);
      }
      case "GET /repos/{owner}/{repo}/issues/{issue_number}/comments":
        return this.comments.filter((c) => c.number === Number(p.issue_number));
      case "POST /repos/{owner}/{repo}/issues/{issue_number}/comments":
        this.comments.push({ number: Number(p.issue_number), body: p.body, user: BOT });
        return { id: this.next++ };
      case "GET /repos/{owner}/{repo}/pulls":
        return [...this.pulls.values()].filter((x) => x.open && `acme:${x.head}` === p.head)
          .map((x) => ({ number: x.number, html_url: `https://github.com/${REPO}/pull/${x.number}` }));
      case "POST /repos/{owner}/{repo}/pulls": {
        const made: Pull = { number: this.next++, head: p.head, body: p.body, open: true };
        this.pulls.set(made.number, made);
        return { number: made.number, html_url: `https://github.com/${REPO}/pull/${made.number}` };
      }
      case "PATCH /repos/{owner}/{repo}/pulls/{pull_number}": {
        const pull = this.pulls.get(Number(p.pull_number));
        if (!pull) throw Object.assign(new Error(`the stand-in GitHub has no PR ${String(p.pull_number)}`), { status: 404 });
        if (typeof p.body === "string") pull.body = p.body;
        if (p.state === "closed") pull.open = false;
        return {};
      }
      case "POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews": {
        const id = this.next++;
        const comments = (p.comments as LineComment[]).map((c) => ({
          path: c.path, line: c.line, body: c.body, url: `https://github.com/${REPO}/pull/${PR}#discussion_r${this.next++}`,
        }));
        this.reviews.push({ id, body: p.body, comments });
        return { id };
      }
      case "PUT /repos/{owner}/{repo}/pulls/{pull_number}/reviews/{review_id}": {
        const r = this.reviews.find((x) => x.id === p.review_id);
        if (!r) throw Object.assign(new Error(`the stand-in GitHub has no review ${String(p.review_id)}`), { status: 404 });
        r.body = p.body;
        return { id: r.id };
      }
      default:
        throw new Error(`the stand-in GitHub has no answer for ${route}`);
    }
  }

  private graph(query: string, v: Record<string, any>): unknown {
    if (query.includes("addPullRequestReviewThreadReply")) {
      this.replies.push({ thread: v.thread, body: v.body });
      return { addPullRequestReviewThreadReply: { comment: { id: "C_1" } } };
    }
    if (query.includes("addProjectV2ItemById")) return { addProjectV2ItemById: { item: { id: `P_${v.content}` } } };
    if (query.includes("updateProjectV2ItemFieldValue")) return { updateProjectV2ItemFieldValue: { projectV2Item: { id: v.item } } };
    if (query.includes("projectV2(number:")) {
      return { organization: { projectV2: { id: "P", fields: { nodes: [{ id: "F", name: "Status", options: [{ id: "O", name: "Ready" }] }] } } } };
    }
    if (query.includes("... on ProjectV2 { items(")) {
      return { node: { items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [...this.issues.values()].map((i) => ({
        id: `P_I_${i.number}`, updatedAt: "2026-12-30T10:00:00Z", fieldValues: { nodes: [] },
        content: { number: i.number, title: i.title, body: i.body, state: "OPEN", repository: { nameWithOwner: REPO }, labels: { nodes: [{ name: "factory" }] } },
      })) } } };
    }
    if (query.includes("reviewThreads")) {
      return { repository: { pullRequest: { reviewThreads: { nodes: this.reviews.flatMap((r) => r.comments.map((c) => ({
        id: `T_${c.url}`, path: c.path, line: c.line, comments: { nodes: [{ body: c.body, url: c.url, pullRequestReview: { databaseId: r.id } }] },
      }))) } } } };
    }
    throw new Error(`the stand-in GitHub has no answer for the query ${query}`);
  }

  client: GitHubClient = {
    request: async (route, params = {}) => ({ data: structuredClone(this.answer(route, params)) }),
    graphql: async <T>(query: string, vars: Record<string, unknown> = {}) => structuredClone(this.graph(query, vars)) as T,
  };
}

// ---- the scenario's factory ----

type Mine = {
  github: StandInGitHub;
  host: ReturnType<typeof githubRepoHost>;
  backlog: GitHubBacklog;
  tracker: ReturnType<typeof githubRetroTracker>;
  posts: number;
  /** Reads back every text posted as each kind, as it stands on the stand-in GitHub. */
  posted: Map<Kind, (() => string)[]>;
  reviewId?: string;
  finding?: LineComment;
  block?: string;
  sourceId?: string;
  itemId?: string;
  rewriteId?: string;
  why?: string;
  accepted?: RewriteAccepted;
};

function mine(world: object): Mine {
  const w = world as { pbi1560?: Mine };
  if (!w.pbi1560) {
    const github = new StandInGitHub();
    github.issues.set(ISSUE, { number: ISSUE, title: "Add VAT", body: "Totals leave VAT out.", user: { login: "pat", type: "User" } });
    github.pulls.set(PR, { number: PR, head: "factory/pbi-7-r1", body: "", open: true });
    const app = { octokit: { request: github.client.request }, getInstallationOctokit: async () => github.client };
    w.pbi1560 = {
      github, posts: 0, posted: new Map(),
      host: githubRepoHost(app, 1),
      backlog: githubBacklog({
        app, installationId: 1, owner: { type: "org", login: "acme" }, projectToken: null, projectNumber: 1,
        fieldMap: {
          acceptanceCriteriaHeading: "Acceptance criteria", statusField: "Status", optInLabel: "factory", sprintField: null, readinessFields: [],
          statusFor: { Eligible: "Ready" } as Parameters<typeof githubBacklog>[0]["fieldMap"]["statusFor"],
        },
      }),
      tracker: githubRetroTracker(async () => github.client),
    };
  }
  return w.pbi1560;
}

// ---- reading what was posted ----

/** The text without the factory's own hidden marker line at its start. */
const withoutMarker = (text: string) => text.replace(/^<!-- factory:[^\n]*? -->\n/, "");

/** The text with its HTML comments, fenced blocks and code spans taken out. */
function bare(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[`~]*[ \t]*$/gm, " ")
    .replace(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, " ");
}

function holdsBare(text: string, mention: string): boolean {
  return new RegExp(`(?<![\\w@/.])${mention.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(bare(text));
}

const KINDS = [
  "an issue comment", "a PR comment", "a thread reply", "a review comment on a line", "a new PR's description", "an open PR's description", "a new issue's body",
] as const;
type Kind = (typeof KINDS)[number];

/** Posts `text` through every adapter method that posts `kind`. */
async function post(m: Mine, kind: Kind, text: string): Promise<void> {
  const { github: g, host, backlog, tracker } = m;
  const key = `pbi-1560:${++m.posts}`;
  const reads: (() => string)[] = [];
  /** Runs one post that adds to `list`, and reads back the entry it added. */
  const adds = async <T extends { body: string }>(list: () => T[], send: () => Promise<unknown>) => {
    const at = list().length;
    await send();
    assert.equal(list().length, at + 1, `posting ${kind} put ${list().length - at} texts on the stand-in GitHub, not one`);
    const made = list()[at]!;
    reads.push(() => made.body);
  };
  const comments = () => g.comments;
  const issues = () => [...g.issues.values()];
  const pulls = () => [...g.pulls.values()];
  switch (kind) {
    case "an issue comment":
      await adds(comments, () => backlog.comment(String(ISSUE), text, key, REPO));
      await adds(comments, () => tracker.comment(REPO, ISSUE, text));
      break;
    case "a PR comment":
      await adds(comments, () => host.commentOnPr(REPO, PR, text));
      await adds(comments, () => host.closePr!(REPO, PR, text));
      break;
    case "a thread reply":
      await adds(() => g.replies, () => host.replyToThread(REPO, "T_1", text));
      break;
    case "a review comment on a line":
      await adds(() => g.reviews.flatMap((r) => r.comments), () => host.postReview!({
        repo: REPO, prNumber: PR, commitSha: HEAD, body: "One finding.", comments: [{ path: "src/totals.ts", line: 3, body: text }],
      }));
      break;
    case "a new PR's description":
      await adds(pulls, () => host.openOrUpdatePr({ repo: REPO, branch: "factory/pbi-8-r1", base: "main", title: "Add VAT", body: text }));
      break;
    case "an open PR's description":
      await host.openOrUpdatePr({ repo: REPO, branch: "factory/pbi-7-r1", base: "main", title: "Add VAT", body: text });
      reads.push(() => g.pulls.get(PR)!.body);
      break;
    case "a new issue's body":
      await adds(issues, () => backlog.splitBoard.createIssue(REPO, "Add VAT", text));
      await adds(issues, () => backlog.fileItem!({ title: "Add VAT", body: text, labels: [], repo: REPO }, key));
      await adds(issues, () => tracker.fileIssue(REPO, { title: "Add VAT", body: text, labels: [] }));
      break;
  }
  m.posted.set(kind, reads);
}

/** Every text posted as `kind`, without the factory's marker line. */
function textsOf(world: object, kind: Kind): string[] {
  const reads = mine(world).posted.get(kind);
  assert.ok(reads?.length, `the factory posted no text as ${kind}`);
  return reads.map((r) => withoutMarker(r()));
}

function assertEach(world: object, kind: Kind, text: string): void {
  for (const t of textsOf(world, kind)) assert.equal(t, text);
}

// ---- a review's summary ----

async function postSummary(world: object, body: string): Promise<void> {
  const m = mine(world);
  m.reviewId = (await m.host.postReview!({ repo: REPO, prNumber: PR, commitSha: HEAD, body, comments: [] })).reviewId;
}

function theReview(world: object): PostedReview {
  const { reviews } = mine(world).github;
  assert.equal(reviews.length, 1, `the stand-in GitHub holds ${reviews.length} reviews, not one`);
  return reviews[0]!;
}

When("the factory posts a PR review with this summary:", async function (summary: string) {
  await postSummary(this, summary);
});

Given("the factory posted a PR review with the summary {string}", async function (summary: string) {
  await postSummary(this, summary);
});

When("the factory edits that review's summary to {string}", async function (body: string) {
  const m = mine(this);
  await m.host.editReview!({ repo: REPO, prNumber: PR, reviewId: m.reviewId!, body });
});

Then("the review's summary on the stand-in GitHub is:", function (text: string) {
  assert.equal(withoutMarker(theReview(this).body), text);
});

Given("the PR reviewer reports one finding on a line of the PR's diff, whose text is {string}", function (body: string) {
  mine(this).finding = { path: "src/totals.ts", line: 3, body };
});

When("the factory posts the round's review and links its findings", async function () {
  const m = mine(this);
  const placed = [m.finding!];
  const bodyOf = (findings: ListedFinding[]) => reviewBody({ repo: REPO, round: 1, head: HEAD, findings, held: [], checked: [], why: "diff" });
  const at = { repo: REPO, prNumber: PR };
  const { threads, reviewId } = await m.host.postReview!({ ...at, commitSha: HEAD, comments: placed, body: bodyOf(placed) });
  const linked = linkFindings(placed, threads);
  if (linked.some((f) => f.url)) await m.host.editReview!({ ...at, reviewId: reviewId!, body: bodyOf(linked) });
});

Then("the finding's comment on the stand-in GitHub reads {string}", function (text: string) {
  assert.deepEqual(theReview(this).comments.map((c) => c.body), [text]);
});

Then("the review's summary on the stand-in GitHub links to that comment's page", function () {
  const r = theReview(this);
  assert.ok(r.body.includes(`](${r.comments[0]!.url})`), `the summary holds no link to ${r.comments[0]!.url}:\n${r.body}`);
});

// ---- any text ----

When(/^the factory posts "([^"]*)" as (an issue comment|a PR comment|a thread reply|a review comment on a line|a new PR's description|an open PR's description|a new issue's body)$/,
  async function (text: string, kind: Kind) {
    await post(mine(this), kind, text);
  });

When("the factory posts this text as an issue comment:", async function (text: string) {
  await post(mine(this), "an issue comment", text);
});

Given("the factory posted this text as an issue comment:", async function (text: string) {
  await post(mine(this), "an issue comment", text);
});

Then(/^the text of (an issue comment|a PR comment|a thread reply|a review comment on a line|a new PR's description|an open PR's description|a new issue's body) on the stand-in GitHub is:$/,
  function (kind: Kind, text: string) {
    assertEach(this, kind, text);
  });

const FENCES: Record<string, string> = { "three backticks": "```", "four backticks": "````", "three tildes": "~~~" };

When(/^the factory posts a text as an issue comment that holds the line "([^"]*)" in a block fenced with (three backticks|four backticks|three tildes), then the line "([^"]*)"$/,
  async function (inside: string, fence: string, after: string) {
    const m = mine(this);
    m.block = [FENCES[fence], inside, FENCES[fence]].join("\n");
    await post(m, "an issue comment", `${m.block}\n${after}`);
  });

Then("the fenced block on the stand-in GitHub is as it was in the text", function () {
  const { block } = mine(this);
  for (const t of textsOf(this, "an issue comment")) assert.ok(t.startsWith(`${block}\n`), `the comment doesn't open with the block as it was:\n${t}`);
});

Then("the last line of the issue comment on the stand-in GitHub is {string}", function (line: string) {
  for (const t of textsOf(this, "an issue comment")) assert.equal(t.split("\n").at(-1), line);
});

When("the factory posts that comment's text, as it stands on the stand-in GitHub, as a PR comment", async function () {
  const m = mine(this);
  await post(m, "a PR comment", m.posted.get("an issue comment")![0]!());
});

Then("both comments on the stand-in GitHub read:", function (text: string) {
  assertEach(this, "an issue comment", text);
  assertEach(this, "a PR comment", text);
});

// ---- the item, on the database ----

const pool = () => need().pool;

Before({ tags: "@pbi-1560 and (@ac-5 or @ac-6 or @ac-7)", ...long }, async function () {
  const d = await testDb();
  assert.ok(d, "src/store/test-db.ts doesn't exist");
  await d.pool.query('truncate item, event, backlog_source, repo, "user", override cascade');
});

async function newItem(world: object, state: string): Promise<Mine> {
  const m = mine(world);
  m.sourceId = (await pool().query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'pbi-1560:' || gen_random_uuid()) returning id")).rows[0]!.id;
  m.itemId = (await pool().query<{ id: string }>(
    "insert into item (source_id, external_id, title, state) values ($1, $2, 'Add VAT', $3) returning id", [m.sourceId, String(ISSUE), state])).rows[0]!.id;
  return m;
}

const ask = (m: Mine, kind: "needs_input" | "sign_off", body: string) =>
  pool().query("insert into question (item_id, kind, body, asked_at) values ($1, $2, $3, now() - interval '1 hour')", [m.itemId, kind, body]);

async function person(login: string, role: "operator" | "owner", productOwner: boolean): Promise<string> {
  return (await pool().query<{ id: string }>(
    `insert into "user" (issuer, subject, role, product_owner, github_login) values ('https://pbi-1560.test', $1, $2, $3, $1) returning id`,
    [login, role, productOwner])).rows[0]!.id;
}

const reply = (m: Mine, login: string, body: string) => applyComment(
  { pool: pool(), adapter: m.backlog, sourceId: m.sourceId! },
  { externalId: String(ISSUE), repo: REPO, login, body, commentId: "c1560" },
);

/** The one comment the factory posted on the item's issue. */
function theComment(world: object): string {
  const own = mine(world).github.comments.filter((c) => c.number === ISSUE);
  assert.equal(own.length, 1, `the factory posted ${own.length} comments on the item's issue, not one`);
  return withoutMarker(own[0]!.body);
}

Given("an item waits for an answer to the factory's question", long, async function () {
  const m = await newItem(this, "NeedsInput");
  await pool().query("insert into run (item_id, run_number, next_stage) values ($1, 1, 'red')", [m.itemId]);
  await ask(m, "needs_input", "Which limit holds?");
});

Given("{string} may answer the factory", long, async function (login: string) {
  await person(login, "operator", false);
});

When("{string} gives this answer on the item's issue:", long, async function (login: string, text: string) {
  await reply(mine(this), login, `/answer ${text}`);
});

When("the worker posts the comment that announces the answer", long, async function () {
  const m = mine(this);
  const rows = (await pool().query<{ seq: string; consumer: Consumer; event_id: string; item_id: string }>(
    "select seq, consumer, event_id, item_id from outbox where item_id = $1 order by seq", [m.itemId])).rows;
  for (const r of rows) {
    await runRowEffects({ pool: pool(), backlogFor: () => m.backlog, repoHost: fakeRepoHost() },
      { seq: r.seq, consumer: r.consumer, eventId: r.event_id, itemId: r.item_id });
  }
});

Then("that comment on the stand-in GitHub quotes {string}", function (line: string) {
  const text = theComment(this);
  assert.ok(text.split("\n").includes(`> ${line}`), `the comment doesn't quote "${line}":\n${text}`);
});

Then("that comment on the stand-in GitHub holds no bare {string}", function (mention: string) {
  const text = theComment(this);
  assert.ok(!holdsBare(text, mention), `the comment holds a bare ${mention}:\n${text}`);
});

Given(/^an item waits for the Product Owner's answer on (its scenarios|a feature change request)$/, long, async function (waiting: string) {
  const change = waiting === "a feature change request";
  const m = await newItem(this, change ? "FeatureChangeRequest" : "SignOff");
  const files = [{ path: "features/totals.feature", before: "Feature: Totals\n", after: "Feature: Totals with VAT\n", reason: "VAT was left out." }];
  await pool().query("insert into run (item_id, run_number, next_stage, feature_change) values ($1, 1, $2, $3::jsonb)",
    [m.itemId, change ? "green" : "sign-off", change ? JSON.stringify(files) : null]);
  if (!change) await ask(m, "sign_off", "Please sign off the scenarios");
});

Given("{string} isn't a product owner", long, async function (login: string) {
  await person(login, "operator", false);
});

When("{string} replies {string} on the item's issue", long, async function (login: string, body: string) {
  await reply(mine(this), login, body);
});

Then("the factory's answer on the stand-in GitHub holds a bare {string}", function (mention: string) {
  const text = theComment(this);
  assert.ok(holdsBare(text, mention), `the factory's answer holds no bare ${mention}:\n${text}`);
});

Then("the factory's answer says only a product owner can do that", function () {
  assert.match(theComment(this), /Only a product owner can /);
});

// ---- the issue's body ----

/** The text under the `## <name>` heading of an issue's body. */
function section(body: string, name: string): string {
  const part = body.split(/^## /m).find((s) => s.startsWith(`${name}\n`));
  assert.ok(part, `the issue's body has no "${name}" section:\n${body}`);
  return part.slice(name.length).trim();
}

const theIssue = (world: object) => mine(world).github.issues.get(ISSUE)!;

Given("a person wrote an issue whose {string} section says {string}", long, async function (name: string, text: string) {
  await newItem(this, "NotReady");
  theIssue(this).body = `## Why\n\nTotals are wrong.\n\n## ${name}\n\n${text}\n`;
});

Given("the factory proposed a rewrite that changes only the issue's {string} section", long, async function (name: string) {
  const m = mine(this);
  const { body: current } = theIssue(this);
  m.why = "Shoppers see a total without VAT, so they pay more than the page says.";
  const body = current.replace(section(current, name), m.why);
  await keepRewrite(pool(), { itemId: m.itemId!, textHash: "pbi-1560", body, current });
  m.rewriteId = (await proposedRewrites(pool(), m.itemId!))[0]!.id;
});

When("the owner accepts the rewrite", long, async function () {
  const m = mine(this);
  const userId = await person("olive", "owner", true);
  m.accepted = await acceptProposedRewrite(pool(), {
    readBody: async (externalId) => (await m.backlog.getItem(externalId))?.body ?? null,
    editBody: (externalId, body) => m.backlog.splitBoard.editBody!(externalId, body),
    recheck: async () => {},
  }, { itemId: m.itemId!, rewriteId: m.rewriteId!, userId, login: "olive", at: new Date() });
});

Then("the issue's {string} section on the stand-in GitHub is the rewritten one", function (name: string) {
  const m = mine(this);
  assert.deepEqual(m.accepted, { outcome: "accepted" });
  assert.equal(section(theIssue(this).body, name), m.why);
});

Then("the issue's {string} section on the stand-in GitHub still says {string}", function (name: string, text: string) {
  assert.equal(section(theIssue(this).body, name), text);
});
