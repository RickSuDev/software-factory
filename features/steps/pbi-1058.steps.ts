// Step definitions for features/pbi-1058-cleared-break-bug-item-stays-open.feature.
//
// Every scenario runs on PBI 562's harness, whose hooks also run for @pbi-1058: PBI 89's control plane on PBI 4's test
// database, with a fake board and a fake repo host, PBI 17's scheduler tick, PBI 265's items on PBI 89's board, and
// PBI 562's item 480 merged into main as "m3rg001" and its standing break, whose bug item "BUG" a later step sets up.
// Main's commits and CI are PBI 255's: the fake repo host's "acme/widgets@main" line, oldest first, with each commit's
// first parent in `parents`, its check runs in `runs` and its overall status in `checks`.
//
// The contract these steps set up, which the code reads:
// - "The factory reads CI" is the scheduler's CI check on merged items, pollMergedCi, as PBI 562's poll runs it, with no
//   board poll around it. Reading CI on a merge commit that has no break recorded yet reads it as the CI of an Accepted
//   item's merge: PBI 562's background leaves item 480 Failed, so the step first puts it back to Accepted.
// - A re-run of a commit that passes replaces that commit's check runs with passing ones. A commit pushed onto main goes
//   after main's head, its first parent, and contains every commit before it. Its push cancels CI on the head before it,
//   as main's CI does with `cancel-in-progress`, when that CI hasn't reported.
// - "BUG" is the break's bug item through main_break.bug_item_id. It carries no "bug" label on the board or in
//   item.bug_label. A change of an item is a commit recorded as its run's merge_sha.
// - A bug item's acceptance criteria are the lines of its body under its "## Acceptance criteria" heading, up to the
//   next heading; each criterion is one list item (`- ` or `* `). A criterion asks for a test or a check to pass on
//   every run when it names it and says "every run". One is met by CI passing on main alone when it asks for CI to pass
//   on `main` and says nothing of every run.
// - A comment from the factory is a comment on the issue on the fake board, which takes comments only from the factory.
//   A comment names the commit main is green at as "green at <sha>", the sha whole or shortened, in backticks or not,
//   optionally after "commit". It says the cause still stands when it says "still stands" and names `main`.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { CheckRun } from "../../src/adapters/types.ts";
import { withTx } from "../../src/store/db.ts";
import { appendEvent } from "../../src/store/events.ts";
import { ctx as pollCtx } from "./pbi-12.steps.ts";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { specLog } from "./pbi-255.steps.ts";
import { scope } from "./pbi-131.steps.ts";
import { ctx as dashCtx, text } from "./pbi-175.steps.ts";
import { itemOf, newItem } from "./pbi-265.steps.ts";
import { ctx as p89 } from "./pbi-89.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

const REPO = "acme/widgets";
const REPO_URL = `https://github.com/${REPO}`;
const MAIN = "main";
const EVERY_CHECK = ["test", "bdd", "lint", "build"];
const pool = () => need().pool;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type Ctx = {
  /** The comment the last "exactly one comment" step found. */
  comment?: string;
};

function ctx(world: object): Ctx {
  const w = world as { pbi1058?: Ctx };
  w.pbi1058 ??= {};
  return w.pbi1058;
}

const host = (world: object) => {
  const h = p89(world).host;
  assert.ok(h, "the control plane isn't running");
  return h;
};
const board = (world: object) => {
  const f = p89(world).fake;
  assert.ok(f, "the control plane isn't running");
  return f;
};

function mainLine(world: object): string[] {
  const key = `${REPO}@${MAIN}`;
  const line = host(world).branches.get(key) ?? [];
  host(world).branches.set(key, line);
  return line;
}

/** Sets the named checks on `sha`, replacing the ones it had, and its overall status from them. */
function ci(world: object, sha: string, runs: { name: string; status: CheckRun["status"] }[]): void {
  const key = `${REPO}@${sha}`;
  host(world).runs.set(key, runs.map((r, i) => ({ ...r, url: `${REPO_URL}/runs/${960 + i}` })));
  const status = runs.some((r) => r.status === "failure") ? "failure"
    : runs.some((r) => r.status === "pending") ? "pending"
    : runs.some((r) => r.status === "cancelled") ? "cancelled" : "success";
  host(world).checks.set(key, status as never);
}

const passing = () => EVERY_CHECK.map((name) => ({ name, status: "success" as const }));
const failing = (check: string) => [{ name: check, status: "failure" as const }, ...EVERY_CHECK.filter((n) => n !== check).map((name) => ({ name, status: "success" as const }))];

/** Pushes `sha` onto main after its head. CI on the head before it that hasn't reported is cancelled by the push. */
function push(world: object, sha: string): void {
  const line = mainLine(world);
  const head = line.at(-1);
  if (head) {
    host(world).parents.set(`${REPO}@${sha}`, head);
    if (!host(world).checks.has(`${REPO}@${head}`)) ci(world, head, EVERY_CHECK.map((name) => ({ name, status: "cancelled" as const })));
  }
  line.push(sha);
  host(world).heads.set(REPO, sha);
}

/** The scheduler's CI check on merged items, as PBI 562's poll runs it, with no board poll. */
async function readCi(world: object): Promise<void> {
  const poll = pollCtx(world);
  assert.ok(poll.afterPoll, "PBI 562's harness didn't wire the CI check");
  await poll.afterPoll();
  (poll as { ranOther?: boolean }).ranOther = true;
}

const breakRow = async () =>
  (await pool().query<{ id: string; cleared_at: Date | null; cleared_sha: string | null; bug_item_id: string | null }>(
    `select b.id, b.cleared_at, b.cleared_sha, b.bug_item_id from main_break b join repo on repo.id = b.repo_id
     where repo.url = $1 and b.branch = $2 and b.item_id is not null order by b.at desc limit 1`, [REPO_URL, MAIN])).rows[0];

const issueOf = (world: object, name: string) => itemOf(world, name).ext;
const commentsOn = async (world: object, name: string) => board(world).comments(issueOf(world, name));

// ---- main and CI ----

Given("the check {string} failed on commit {string}", function (check: string, sha: string) {
  ci(this, sha, failing(check));
});

Given("the log of the check {string} on commit {string} names the failing test {string}", function (check: string, sha: string, test: string) {
  // #1185's scenarios run on PBI 255's harness, whose fake repo host is the poller's, with no control plane.
  const h = p89(this).host ?? pollCtx(this).host;
  assert.ok(h, "the fake repo host isn't set up");
  h.logs.set(`${REPO}@${sha}:${check}`, specLog(["loads the policy"], [test]));
});

When("CI passes every check on a re-run of commit {string}", function (sha: string) {
  assert.ok(mainLine(this).includes(sha), `commit ${sha} isn't on ${MAIN}`);
  assert.ok(host(this).runs.has(`${REPO}@${sha}`), `CI never ran on commit ${sha}, so there's nothing to re-run`);
  ci(this, sha, passing());
});

Given("commit {string} on {string} contains commit {string} and isn't a change of item {string}", long, async function (sha: string, branch: string, contained: string, name: string) {
  assert.equal(branch, MAIN);
  assert.ok(mainLine(this).includes(contained), `commit ${contained} isn't on ${MAIN}`);
  push(this, sha);
  const r = await pool().query("select 1 from run where item_id = $1 and merge_sha = $2", [p17(this).items[name], sha]);
  assert.equal(r.rowCount, 0, `commit ${sha} is a change of item ${name}`);
});

Given("commit {string} on {string} contains commit {string}", function (sha: string, branch: string, contained: string) {
  assert.equal(branch, MAIN);
  assert.ok(mainLine(this).includes(contained), `commit ${contained} isn't on ${MAIN}`);
  push(this, sha);
});

When("the factory reads CI on commit {string}", long, async function (sha: string) {
  const known = await pool().query("select 1 from main_break where merge_sha = $1", [sha]);
  if (!known.rowCount) {
    // PBI 562's background leaves the merge's item Failed; its CI is read here as an Accepted item's merge's is.
    await pool().query(
      "update item set state = 'Accepted' where id in (select item_id from run where merge_sha = $1 and ended_at is null) and state = 'Failed'", [sha]);
  }
  await readCi(this);
});

When(/^the factory reads CI on "([^"]+)"(?: again)?$/, long, async function (branch: string) {
  assert.equal(branch, MAIN);
  await readCi(this);
});

Given("the break on {string} cleared when CI passed on a re-run of commit {string}", long, async function (branch: string, sha: string) {
  assert.equal(branch, MAIN);
  ci(this, sha, passing());
  await readCi(this);
  const b = await breakRow();
  assert.ok(b?.cleared_at, "the break on main didn't clear");
  assert.ok(b.bug_item_id, "the break has no bug item");
});

// ---- items ----

Given("item {string} has no merged change", long, async function (name: string) {
  const r = await pool().query("select 1 from run where item_id = $1 and merge_sha is not null", [p17(this).items[name]]);
  assert.equal(r.rowCount, 0, `item ${name} has a merged change`);
});

Given("item {string} is running in cell {string} with a live lease and an open PR that hasn't merged", long, async function (name: string, cell: string) {
  const id = await newItem(this, name, "InProgress");
  const now = p17(this).now ?? new Date();
  await pool().query("update item set lease_generation = 1, lease_owner = $2, lease_expires = $3 where id = $1", [id, cell, new Date(now.getTime() + 4 * 60_000)]);
  const branch = `factory/pbi-${name}-r1`;
  const number = 59;
  await pool().query(
    `insert into run (item_id, run_number, next_stage, execution_name, branch, pr_number, pr_url, repo_id, config_sha, sop_version)
     values ($1, 1, 'pr-review', $2, $3, $4, $5, (select id from repo where url = $6), 'c0ffee0', '0.1.0')`,
    [id, cell, branch, number, `${REPO_URL}/pull/${number}`, REPO_URL]);
  host(this).prs.push({
    number, repo: REPO, branch, base: MAIN, title: `item ${name}`, body: "", headSha: "h3ad059", open: true, merged: false,
    mergeSha: null, mergeable: true, reviewers: [], comments: [], reviews: [],
  });
});

Given("item {string} is Accepted after its PR merged into {string} as commit {string}, which contains commit {string}", long, async function (name: string, branch: string, sha: string, contained: string) {
  assert.equal(branch, MAIN);
  assert.ok(mainLine(this).includes(contained), `commit ${contained} isn't on ${MAIN}`);
  push(this, sha);
  const id = await newItem(this, name, "Accepted");
  const number = 58;
  await pool().query(
    `insert into run (item_id, run_number, next_stage, branch, pr_number, pr_url, merge_sha, repo_id, config_sha)
     values ($1, 1, 'open-pr', $2, $3, $4, $5, (select id from repo where url = $6), 'c1')`,
    [id, `factory/pbi-${name}-r1`, number, `${REPO_URL}/pull/${number}`, sha, REPO_URL]);
  await withTx(pool(), (tx) =>
    appendEvent(tx, { actor: "system", actorId: "poller", itemId: id, kind: "transition", payload: { from: "InReview", to: "Accepted", event: "merged" } }));
});

// ---- Thens: the break and the bug item's issue ----

Then("the break on {string} is cleared", long, async function (branch: string) {
  assert.equal(branch, MAIN);
  const b = await breakRow();
  assert.ok(b, "no break on main was recorded");
  assert.ok(b.cleared_at, "the break on main still stands");
});

Then("item {string}'s issue is open", long, async function (name: string) {
  const issue = await board(this).adapter.readIssue!(issueOf(this, name), "octo/repo");
  assert.equal(issue.closed, false, `item ${name}'s issue is closed`);
});

Then("item {string}'s issue has exactly one comment from the factory", long, async function (name: string) {
  const comments = await commentsOn(this, name);
  assert.equal(comments.length, 1, `item ${name}'s issue has ${comments.length} comments from the factory: ${JSON.stringify(comments)}`);
  ctx(this).comment = comments[0];
});

/** The commit the comment names as the one main is green at, or null when it names none. */
function greenAt(comment: string): string | null {
  const m = /green at (?:commit )?`?([0-9a-z]{7,40})`?/i.exec(comment);
  return m ? m[1] : null;
}

const named = (at: string | null, sha: string) => at !== null && (at.startsWith(sha) || sha.startsWith(at));

Then("that comment names commit {string} as the commit {string} is green at", function (sha: string, branch: string) {
  const comment = ctx(this).comment;
  assert.ok(comment !== undefined, "no comment was read");
  assert.match(comment, new RegExp(`\\b${escapeRe(branch)}\\b`), `the comment doesn't name ${branch}: ${comment}`);
  assert.ok(named(greenAt(comment), sha), `the comment doesn't name commit ${sha} as the commit ${branch} is green at: ${comment}`);
});

Then("that comment doesn't name commit {string} as the commit {string} is green at", function (sha: string, branch: string) {
  const comment = ctx(this).comment;
  assert.ok(comment !== undefined, "no comment was read");
  assert.ok(!named(greenAt(comment), sha), `the comment names commit ${sha} as the commit ${branch} is green at: ${comment}`);
});

const saysStillStands = (comment: string, branch: string) => /still stands/i.test(comment) && new RegExp(`\\b${escapeRe(branch)}\\b`).test(comment);

Then("that comment says the cause that broke {string} still stands", function (branch: string) {
  const comment = ctx(this).comment;
  assert.ok(comment !== undefined, "no comment was read");
  assert.ok(saysStillStands(comment, branch), `the comment doesn't say the cause that broke ${branch} still stands: ${comment}`);
});

Then("item {string}'s issue has no comment saying the cause that broke {string} still stands", long, async function (name: string, branch: string) {
  const comments = await commentsOn(this, name);
  const says = comments.filter((c) => saysStillStands(c, branch));
  assert.deepEqual(says, [], `item ${name}'s issue has a comment saying the cause still stands`);
});

// ---- Thens: the bug item's acceptance criteria ----

/** The filed bug item's acceptance criteria section: its lines under "## Acceptance criteria", up to the next heading. */
function criteriaSection(body: string): string[] {
  const lines = body.split("\n");
  const at = lines.findIndex((l) => /^#+\s*acceptance criteria\s*$/i.test(l.trim()));
  assert.ok(at >= 0, `the bug item has no "Acceptance criteria" section:\n${body}`);
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((l) => /^\s*#/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).filter((l) => l.trim() !== "");
}

const criteriaOf = (section: string[]) => section.filter((l) => /^\s*[-*]\s+\S/.test(l)).map((l) => l.replace(/^\s*[-*]\s+/, "").trim());

async function filedBody(world: object): Promise<string> {
  const ids = board(world).filed;
  assert.equal(ids.length, 1, `the factory has filed ${ids.length} bug items`);
  const item = await board(world).adapter.getItem(ids[0]);
  assert.ok(item, `the filed item ${ids[0]} isn't on the board`);
  return item.body;
}

const EVERY_RUN = /\bevery run\b/i;

async function asksEveryRun(world: object, what: string): Promise<void> {
  const criteria = criteriaOf(criteriaSection(await filedBody(world)));
  assert.ok(criteria.some((c) => c.includes(what) && EVERY_RUN.test(c)),
    `no acceptance criterion asks for "${what}" to pass on every run: ${JSON.stringify(criteria)}`);
}

Then("the bug item's acceptance criteria ask for the failing test {string} to pass on every run", long, async function (test: string) {
  await asksEveryRun(this, test);
});

Then("the bug item's acceptance criteria ask for the failed check {string} to pass on every run", long, async function (check: string) {
  await asksEveryRun(this, check);
});

Then("the bug item's acceptance criteria say this is so the same cause can't break {string} again", long, async function (branch: string) {
  const section = criteriaSection(await filedBody(this));
  const re = new RegExp(`(?:can't|cannot|can not|won't|doesn't|does not)\\s+break\\s+\`?${escapeRe(branch)}\`?\\s+again`, "i");
  assert.ok(section.some((l) => re.test(l)), `the acceptance criteria don't say the same cause can't break ${branch} again:\n${section.join("\n")}`);
});

Then("the bug item's acceptance criteria say that a CI run passing on a re-run doesn't meet them", long, async function () {
  const section = criteriaSection(await filedBody(this));
  const ok = section.some((l) => /\bre-?run\b/i.test(l) && /(?:doesn't|does not|don't|do not|never|isn't|is not)\s+(?:meet|count|satisf)/i.test(l));
  assert.ok(ok, `the acceptance criteria don't say a CI run passing on a re-run doesn't meet them:\n${section.join("\n")}`);
});

Then("the bug item has more than one acceptance criterion", long, async function () {
  const criteria = criteriaOf(criteriaSection(await filedBody(this)));
  assert.ok(criteria.length > 1, `the bug item has ${criteria.length} acceptance criteria: ${JSON.stringify(criteria)}`);
});

Then("no acceptance criterion of the bug item is met by CI passing on {string} alone", long, async function (branch: string) {
  const criteria = criteriaOf(criteriaSection(await filedBody(this)));
  const onBranch = new RegExp(`\\b${escapeRe(branch)}\\b`);
  const alone = criteria.filter((c) => /\bpass/i.test(c) && onBranch.test(c) && !EVERY_RUN.test(c));
  assert.deepEqual(alone, [], `these acceptance criteria are met by CI passing on ${branch} alone`);
});

// ---- the Floor ----

/**
 * The items Floor's "Production Line" lists to claim, in order, as PBI 215's "opens the Floor" drew the page: its rows
 * past the InProgress ones (PBI 430), each named by "#" and its issue number, as Floor names any item.
 */
function toClaim(world: object): string[] {
  const c = dashCtx(world);
  assert.equal(c.status, 200, `the Floor answered ${c.status}: ${String(c.page).slice(0, 300)}`);
  const section = scope(c.page!, '"Production Line"');
  // The SPA's table rows and cells carry their classes, and a body row starts with a <td>, the header row with <th>.
  return [...section.matchAll(/<tr\b[^>]*>(<td\b[\s\S]*?)<\/tr>/gi)].map((m) => m[1]).filter((r) => !/<td\b[^>]*>InProgress<\/td>/.test(r)).map(text);
}

Then("the Floor's {string} lists the items to claim in the order {string}, {string}, {string}", function (section: string, a: string, b: string, c: string) {
  assert.equal(section, "Production Line");
  const rows = toClaim(this);
  const at = (name: string) => rows.findIndex((r) => new RegExp(`#${escapeRe(issueOf(this, name))}\\b`).test(r));
  const order = [a, b, c];
  for (const name of order) assert.ok(at(name) >= 0, `Floor's "Production Line" doesn't list item ${name} to claim: ${JSON.stringify(rows)}`);
  const shown = [...order].sort((x, y) => at(x) - at(y));
  assert.deepEqual(shown, order, `Floor's "Production Line" lists them in the order ${shown.join(", ")}`);
});
