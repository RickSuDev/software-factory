// Step definitions for features/pbi-717-floor-names-item-with-its-pr.feature.
//
// Every scenario runs PBI 89's control plane on PBI 4's test database, with a fake board and a fake repo host, signed in
// as PBI 265's operator. PBI 430's items and its way of reading a Floor's lists are reused, and so are PBI 140's "the
// operator opens Floor", PBI 515's "says it is waiting on CI" and PBI 337's title step for "Failed". The items are in
// acme/widgets, which PBI 265's and PBI 430's steps read from the world's `itemRepo`, and PBI 515's from `ciRepo`.
//
// The contract these steps set up, which the code reads:
// - A row "reads" the text it starts with. PBI 329's "reads" step for "Waiting on you" and "Production Line" checks that
//   here, through the world's `rowReads`.
// - A row's name is what comes before the end of its first link to a Run detail, which is its title. "#N" and "PR #M"
//   are each a link of their own there, before the title. A PR link elsewhere in the row doesn't count as naming it.
// - An item's PR is on its runs: `run.pr_number` and `run.pr_url`. A run is ended once `ended_at` is set, and an item's
//   runs are numbered in the order they started. A run holding a number but no address has a null `pr_url`.
import { After, Before, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { newItem, openRun, repoFor } from "./pbi-265.steps.ts";
import { all, text, type El } from "./pbi-279.steps.ts";
import { stages } from "./pbi-320.steps.ts";
import { ctx as p430, idOf, moved, nameOf, openRunId, rowFor, RUN_LINK, runLinks, titled } from "./pbi-430.steps.ts";
import { BEFORE, ciRunning } from "./pbi-515-db.steps.ts";
import { ctx as p89 } from "./pbi-89.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const REPO = "acme/widgets";
const HOUR = 3_600_000;
const HEAD = "7e57c0de7e57c0de7e57c0de7e57c0de7e57c0de";
const MERGE_SHA = "e3a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3";
const LIST = `"(Waiting on you|Production Line|Failed)"`;

const pool = () => need().pool;
const re = (s: string) => new RegExp(`^${s}$`);
const prUrl = (n: number) => `https://github.com/${REPO}/pull/${n}`;

Before({ tags: "@pbi-717", ...long }, async function () {
  const d = await testDb();
  if (!d) return;
  await d.pool.query(`truncate item, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 1, review_capacity = 10, usage_paused_until = null");
  const w = this as Record<string, unknown>;
  w.extByName = true;
  w.itemRepo = REPO;
  w.ciRepo = REPO;
  w.controlEnv = {};
  w.rowReads = (n: string, list: string, what: string) => reads(this, n, list, what);
  p430(this).start = Date.now();
  p17(this).ticked = true;
});

After({ tags: "@pbi-717", ...long }, async function () {
  const c = p89(this);
  await c.close?.();
  if (c.server) {
    c.server.closeAllConnections();
    await new Promise<void>((resolve) => c.server!.close(() => resolve()));
  }
});

// ---- the items' runs and their PRs ----

/** Puts PR `number` on the fake repo host, on the item's branch. */
function onHost(world: object, n: string, number: number, state: "open" | "closed" | "merged", headSha: string | null = null): void {
  const host = p89(world).host;
  assert.ok(host, "the control plane isn't running");
  host.prs.push({
    number, repo: repoFor(world), branch: `factory/pbi-${n}-r${number}`, base: "main", title: `PR ${number}`, body: "", headSha,
    open: state === "open", merged: state === "merged", mergeSha: state === "merged" ? MERGE_SHA : null, mergeable: null,
    reviewers: [], comments: [], reviews: [],
  });
}

/** Gives the item's open run PR `number`, open on the repo host, at `url`. */
async function openRunHolds(world: object, n: string, number: number, url: string | null, headSha: string | null = null): Promise<string> {
  const run = await openRunId(idOf(world, n));
  onHost(world, n, number, "open", headSha);
  await pool().query("update run set pr_number = $2, pr_url = $3 where id = $1", [run, number, url]);
  return run;
}

/** Adds a run of the item's that has ended, holding `pr` or none, as run `number`, from `from` to `to` hours ago. */
async function endedRun(world: object, n: string, number: number, from: number, to: number, pr: { number: number; state: "closed" | "merged" } | null): Promise<void> {
  const start = p430(world).start;
  if (pr) onHost(world, n, pr.number, pr.state);
  await pool().query(
    `insert into run (item_id, run_number, started_at, ended_at, outcome, next_stage, pr_number, pr_url, merge_sha)
     values ($1, $2, $3, $4, 'failed', 'green', $5, $6, $7)`,
    [idOf(world, n), number, new Date(start - from * HOUR), new Date(start - to * HOUR),
      pr?.number ?? null, pr ? prUrl(pr.number) : null, pr?.state === "merged" ? MERGE_SHA : null],
  );
}

Given(re(`item ([0-9]+)'s open run holds PR ([0-9]+)`), async function (n: string, pr: string) {
  await openRunHolds(this, n, Number(pr), prUrl(Number(pr)));
});

Given(re(`item ([0-9]+)'s open run holds PR ([0-9]+) with no address`), async function (n: string, pr: string) {
  await openRunHolds(this, n, Number(pr), null);
});

Given(re(`item ([0-9]+)'s open run holds no PR`), async function (n: string) {
  const run = await openRunId(idOf(this, n));
  const r = (await pool().query("select pr_number, pr_url from run where id = $1", [run])).rows[0];
  assert.deepEqual(r, { pr_number: null, pr_url: null }, `item ${n}'s open run holds a PR`);
});

// The item's other runs, if a step before set any up, all came after this one, so each moves up a number.
Given(re(`item ([0-9]+) had an earlier run, now ended, holding PR ([0-9]+), which is closed`), async function (n: string, pr: string) {
  await pool().query("update run set run_number = run_number + 1 where item_id = $1", [idOf(this, n)]);
  await endedRun(this, n, 1, 72, 48, { number: Number(pr), state: "closed" });
});

Given(re(`item ([0-9]+)'s newest run has ended, holding (?:no PR|PR ([0-9]+), which is (closed|merged))`), async function (n: string, pr?: string, state?: "closed" | "merged") {
  const last = (await pool().query<{ n: number }>("select coalesce(max(run_number), 0)::int as n from run where item_id = $1", [idOf(this, n)])).rows[0].n;
  await endedRun(this, n, last + 1, 24, 1, pr ? { number: Number(pr), state: state! } : null);
});

// As PBI 515's items wait: open-pr ended its claim while CI on the head it pushed still ran, five minutes ago.
Given(re(`item ([0-9]+) "([^"]+)" is Queued, waiting on CI on the head of its PR ([0-9]+)`), async function (n: string, title: string, pr: string) {
  const id = await newItem(this, n, "Queued");
  await titled(this, n, title);
  await openRun(id, "open-pr");
  const run = await openRunHolds(this, n, Number(pr), prUrl(Number(pr)), HEAD);
  await pool().query("update run set repo_id = (select id from repo where url = $2) where id = $1", [run, `https://github.com/${REPO}`]);
  await stages(run, BEFORE["open-pr"]);
  const since = new Date(p430(this).start - 300_000);
  await pool().query("insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at) values ($1, 'open-pr', 1, 'stopped', $2, $2)", [run, since]);
  await moved(id, "InProgress", "Queued", "ci_pending", since);
  await pool().query("update event set payload = payload || $2::jsonb where item_id = $1 and payload->>'event' = 'ci_pending'",
    [id, JSON.stringify({ stageId: "open-pr", attempt: 1, sha: HEAD, since: since.toISOString() })]);
  ciRunning(this, HEAD);
});

// ---- what a row reads ----

function reads(world: object, n: string, list: string, what: string): void {
  const r = rowFor(world, list, n);
  assert.ok(r.text === what || r.text.startsWith(`${what} `), `item ${n}'s row in "${list}" doesn't start with "${what}": ${r.text}`);
}

// PBI 329's step reads the other two lists.
Then(re(`item ([0-9]+)'s row in "(Failed)" reads "([^"]+)"`), function (n: string, list: string, what: string) {
  reads(this, n, list, what);
});

/** The links in the row's name, which come before its title. */
function nameLinks(row: El): El[] {
  const links = all(row).filter((e) => e.tag === "a");
  return links.slice(0, links.indexOf(runLinks(row)[0]));
}

Then(re(`in item ([0-9]+)'s row in ${LIST}, "([^"]+)" links to "([^"]+)"`), function (n: string, list: string, what: string, url: string) {
  const r = rowFor(this, list, n);
  const own = nameLinks(r.el).filter((e) => text(e) === what);
  assert.equal(own.length, 1, `item ${n}'s row in "${list}" has ${own.length} links that hold just "${what}" before its title: ${r.text}`);
  assert.equal(own[0].attrs.href, url, `"${what}" in item ${n}'s row in "${list}" links elsewhere`);
});

Then(re(`item ([0-9]+)'s row in ${LIST} has no PR link`), function (n: string, list: string) {
  const r = rowFor(this, list, n);
  const got = all(r.el).filter((e) => e.tag === "a" && (/\bPR\b/.test(text(e)) || /\/pull\//.test(e.attrs.href ?? ""))).map((e) => e.attrs.href);
  assert.deepEqual(got, [], `item ${n}'s row in "${list}" has a PR link: ${r.text}`);
});

Then(re(`item ([0-9]+)'s row in ${LIST} doesn't name PR ([0-9]+)`), function (n: string, list: string, pr: string) {
  const r = rowFor(this, list, n);
  assert.doesNotMatch(r.text, new RegExp(`#${pr}\\b`), `item ${n}'s row in "${list}" names PR ${pr}`);
  assert.ok(!all(r.el).some((e) => e.attrs.href === prUrl(Number(pr))), `item ${n}'s row in "${list}" links to PR ${pr}`);
});

// PBI 337's step reads "Failed".
Then(re(`the title "([^"]+)" in item ([0-9]+)'s row in "(Waiting on you|Production Line)" opens item ([0-9]+)'s Run detail`),
  function (title: string, n: string, list: string, opens: string) {
    const r = rowFor(this, list, n);
    const link = all(r.el).find((e) => e.tag === "a" && text(e) === title);
    assert.ok(link, `item ${n}'s row in "${list}" has no link "${title}": ${r.text}`);
    const m = RUN_LINK.exec(link.attrs.href ?? "");
    assert.ok(m, `"${title}" links to ${link.attrs.href}, not to a Run detail`);
    assert.equal(nameOf(this, m[1]), opens, `"${title}" opens another item's Run detail`);
  });
