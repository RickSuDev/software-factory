// Step definitions for features/pbi-1165-scheduler-claims-nothing-under-rate-limit-hold.feature.
//
// Every scenario builds on #826's harness, features/steps/pbi-826.steps.ts, whose hooks run for this feature too:
// - One rate-limit tracker per scenario, on the scenario's clock, with its log lines kept. #826's "GitHub's last answer
//   for installation X reported ...", "GitHub answered a request ... with 403 ..." and "the time is ..." are its steps,
//   and the time is 14:00 UTC on 2026-12-24 until a step names another.
// - The scheduler is src/scheduler's tick, through PBI 89's "the scheduler ticks once" and #826's "the scheduler ticks
//   once at ...", with `rateLimits: { limits, installation: "acme" }` and a launcher that records each cell it starts.
//   Once "the board's calls go on owner X's board token", the scope also names `board: boardKey(X)`, the tracker's key
//   for that token, and "GitHub's last answer for owner X's board token reported ..." is an answer the tracker records
//   under that key.
// - "The cell API recorded a hold" is a hold the cell API's process shared through the hold store, src/store/rate-holds'
//   pgHoldStore, on the test database. The scenario's tracker reads that store, as the worker's does.
// - "The factory logs" a line through the tracker's log, where the factory's rate-limit lines go. A line "about the
//   hold" is any line the tracker's log was given while the scenario ran; exactly one is wanted, naming the reset.
// - Items are PBI 265's, on PBI 89's board, in PBI 515's repo "octo/repo". "Start now set" is an active item override of
//   kind `start_now`. PBI 17's and PBI 177's Thens read an item's state, and PBI 515's "no cell has started" reads the
//   launcher's record.
// - A red main is a standing main_break on the repo, charged to an item "M" that merged and failed, whose bug item is
//   the item the scenario names. The break is linked once the bug item is set up.
// - "No item was charged" is #826's.
//
// Given and When only set up and record. Every assertion is in a Then.
import { Before, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { boardKey, GitHubRateLimits } from "../../src/adapters/github/rate-limit.ts";
import { pgHoldStore } from "../../src/store/rate-holds.ts";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { itemOf, newItem } from "./pbi-265.steps.ts";
import { ctx as p515, repo } from "./pbi-515-db.steps.ts";
import { at, budget, ctx as p826 } from "./pbi-826.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const REPO_URL = "https://github.com/octo/repo";
const re = (s: string) => new RegExp(`^${s}$`);
const pool = () => need().pool;

type Ctx = { break?: { sha: string; bug: string } };

function ctx(world: object): Ctx {
  const w = world as { pbi1165?: Ctx };
  w.pbi1165 ??= {};
  return w.pbi1165;
}

Before({ tags: "@pbi-1165", ...long }, async function () {
  ctx(this);
  (this as { brokeMain?: (sha: string, branch: string, name: string) => Promise<void> }).brokeMain = async (sha, branch, name) => {
    assert.equal(branch, "main");
    ctx(this).break = { sha, bug: name };
  };
  const d = await testDb();
  if (d) await d.pool.query("delete from github_rate_hold");
});

// ---- items ----

async function queued(world: object, name: string): Promise<string> {
  await repo(world);
  return newItem(world, name, "Queued");
}

Given(re(`item "([^"]+)" of installation "acme" is Queued`), long, async function (name: string) {
  const id = await queued(this, name);
  const b = ctx(this).break;
  if (b?.bug !== name) return;
  // The break's bug item: the factory filed it, and the break that stands names it.
  await pool().query("update item set bug_label = true where id = $1", [id]);
  const charged = await newItem(this, "M", "Failed");
  const repoId = (await pool().query<{ id: string }>("select id from repo where url = $1", [REPO_URL])).rows[0].id;
  await pool().query(
    `insert into main_break (repo_id, branch, merge_sha, item_id, pr_number, failed_checks, bug_external_id, bug_item_id, at)
     values ($1, 'main', $2, $3, 57, $4, (select external_id from item where id = $5), $5, $6)`,
    [repoId, b.sha, charged, JSON.stringify([{ name: "test", url: `${REPO_URL}/runs/900`, tests: [] }]), id, p826(this).now],
  );
});

Given(re(`item "([^"]+)" of installation "acme" is Queued with Start now set`), long, async function (name: string) {
  const id = await queued(this, name);
  await pool().query(
    "insert into override (scope, target_id, kind, reason, created_at) values ('item', $1, 'start_now', 'it blocks the next release', $2)",
    [id, p826(this).now],
  );
});

// ---- the owner's board token and the shared holds ----

Given(re(`the board's calls go on owner "([^"]+)"'s board token`), function (login: string) {
  p826(this).board = boardKey(login);
});

Given(re(`GitHub's last answer for owner "([^"]+)"'s board token reported a limit of (\\d+), (\\d+) remaining and a reset at (\\d\\d:\\d\\d)`), function (login: string, limit: string, remaining: string, reset: string) {
  budget(this, boardKey(login), Number(limit), Number(remaining), at(reset));
});

Given(re(`the cell API recorded a hold for installation "([^"]+)" with (\\d+) of (\\d+) remaining until (\\d\\d:\\d\\d)`), long, async function (inst: string, remaining: string, limit: string, until: string) {
  const store = pgHoldStore(pool());
  await store.save({ installation: inst, until: at(until), remaining: Number(remaining), limit: Number(limit) });
  // The scenario's tracker reads the hold store, as the worker's does. Nothing was recorded on it before this step.
  const c = p826(this);
  c.limits = new GitHubRateLimits({ now: () => c.now, log: (line) => c.logs.push(line), store });
});

// ---- Thens ----

const errorsOf = (world: object) => {
  const e = p826(world).errors;
  return e.length ? ` The factory failed: ${e.map((x) => (x instanceof Error ? x.stack ?? x.message : String(x))).join("\n")}` : "";
};

const startedNames = (world: object) => {
  const names = new Map(Object.entries(p17(world).items).map(([n, id]) => [id, n]));
  return p515(world).started.map((id) => names.get(id) ?? id);
};

Then(re(`item "([^"]+)" still has Start now set`), long, async function (name: string) {
  const r = await pool().query(
    "select 1 from override where scope = 'item' and target_id = $1 and kind = 'start_now' and cleared_at is null",
    [itemOf(this, name).id],
  );
  assert.equal(r.rowCount, 1, `item "${name}"'s Start now was cleared.${errorsOf(this)}`);
});

Then(re(`the factory logs exactly one line about the hold, naming the reset at (\\d\\d:\\d\\d)`), function (reset: string) {
  const logs = p826(this).logs;
  assert.equal(logs.length, 1, `the factory logged ${logs.length} lines about the hold: ${JSON.stringify(logs)}`);
  const line = logs[0];
  assert.ok(line.includes(at(reset).toISOString()) || new RegExp(`\\b${reset}\\b`).test(line), `the line doesn't name the reset at ${reset}: ${line}`);
});

Then(re(`one cell has started, for item "([^"]+)"`), function (name: string) {
  assert.deepEqual(startedNames(this), [name], `cells started for ${JSON.stringify(startedNames(this))}.${errorsOf(this)}`);
});

Then(re(`item "([^"]+)" was claimed before item "([^"]+)"`), function (first: string, second: string) {
  const started = startedNames(this);
  const a = started.indexOf(first);
  const b = started.indexOf(second);
  assert.ok(a >= 0 && b >= 0, `cells started for ${JSON.stringify(started)}, not for both "${first}" and "${second}".${errorsOf(this)}`);
  assert.ok(a < b, `item "${second}" was claimed before item "${first}": ${JSON.stringify(started)}`);
});
