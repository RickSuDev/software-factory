// Step definitions for features/pbi-596-no-address-or-review-on-merged-pr.feature.
//
// Its hooks also run for #1340's scenarios (features/steps/pbi-1340.steps.ts), which build on these steps.
//
// Every scenario runs on PBI 711's harness, whose hooks also run for @pbi-596: PBI 89's control plane on PBI 4's test
// database, with a fake board and a fake repo host, and the real scheduler on the real clock with a launcher that
// records each cell it starts (PBI 515's `started`, and each cell's environment in PBI 17's). Reused as they are:
// PBI 711's "the factory has current WIP ... and a review capacity of ...", `item "A" is new and Queued` and "exactly one
// cell has started, for item"; PBI 735's "in that claim order"; PBI 89's "the scheduler ticks once"; PBI 17's `item "A"
// is "InProgress"`; PBI 784's `is not "InProgress"`; PBI 515's "no cell has started for item".
//
// Four steps from other harnesses are pointed at this one:
// - PBI 194's "PR N is still open" checks the PR on this feature's repo host, through its `prStillOpen`.
// - PBI 366's "the scheduler ticks three times" ticks PBI 17's scheduler, here on PBI 89's board and repo host.
// - PBI 12's "the poller runs once" polls PBI 89's board and repo host, as PBI 474's scenarios do.
// - PBI 395's "the factory holds item ... in state ..." reads the item this feature names, through PBI 131's items.
//
// The contract these steps set up, which the code reads:
// - "Was InReview with PR N open when <cause> sent it back, so it is Queued at address" is an item whose open run
//   resumes at address, having passed every stage up to pr-review, with PR N open on the repo host on its factory
//   branch and recorded on the run, and the item's `changes_requested` transition, InReview to Queued. For a trusted
//   review the PR holds a trusted reviewer's changes-requested review; for CI, CI on the PR's head finished with a
//   failed check, and PBI 235's `sendBackForCi` made the move with that failure as its cause.
// - "Has PR N open and is Queued at pr-review" is PBI 515's item whose stage ended its claim at pr-review while CI on
//   its PR's head ran (`ci_pending`); "CI has passed on the head of PR N" is CI on that head finished with every check
//   passed, so the scheduler doesn't pass it over to wait on CI.
// - "A person has since merged PR N" is the PR merged on the repo host only: `prState` answers `merged: true` with its
//   merge commit, and the factory's database doesn't know. "Closed without merging" answers neither open nor merged.
// - "GitHub fails every read of PR N's state" is the repo host's `prState` throwing for PR N.
// - An attempt is a `stage_run` row on one of the item's runs. "No attempt is recorded since" compares against the
//   item's attempts when the Given put it at its stage.
// - "No cell has ever started for item X since" is no cell started by the launcher for X, no cell recorded on its
//   runs, and no `claimed` transition for it since the Given put it at its stage.
// - "The cell for item X runs the stage S" is the cell the launcher started for X with RESUME_FROM set to S.
import { Before, BeforeStep, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { withTx } from "../../src/store/db.ts";
import { transitionItem } from "../../src/store/items.ts";
import { sendBackForCi } from "../../src/watcher/ci-head.ts";
import { ctx as pollCtx } from "./pbi-12.steps.ts";
import { ctx as p131 } from "./pbi-131.steps.ts";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { itemOf, user } from "./pbi-265.steps.ts";
import { finalStage } from "./pbi-320.steps.ts";
import { host, ctx as p515, repo, waitingOnCi } from "./pbi-515-db.steps.ts";
import { ctx as p89 } from "./pbi-89.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

const REPO = "octo/repo";
const MIN = 60_000;
const re = (s: string) => new RegExp(`^${s}$`);
const pool = () => need().pool;
const TRUSTED = "rita-reviewer";

type Mark = { since: Date; attempts: number };
type Ctx = { marks: Map<string, Mark> };

function ctx(world: object): Ctx {
  const w = world as { pbi596?: Ctx };
  w.pbi596 ??= { marks: new Map() };
  return w.pbi596;
}

// ---- other harnesses' steps, on this one ----

// PBI 194's "PR N is still open" checks this feature's PR through here, as PBI 358's does.
Before({ tags: "@pbi-596 or @pbi-1340" }, function () {
  (this as { prStillOpen?: (n: number) => Promise<void> }).prStillOpen = async (n) => {
    const pr = prNumbered(this, n);
    assert.equal(pr.open, true, `PR ${n} isn't open`);
    assert.equal(pr.merged, false, `PR ${n} has merged`);
  };
});

BeforeStep({ tags: "@pbi-596 or @pbi-1340" }, async function ({ pickleStep }) {
  const control = p89(this);
  if (pickleStep.text === "the scheduler ticks three times") {
    const s = p17(this);
    s.backlog = control.fake as never;
    s.repoHost = control.host as never;
  }
  if (pickleStep.text === "the poller runs once") {
    const poll = pollCtx(this);
    poll.fake = control.fake as never;
    poll.host = control.host as never;
    poll.sourceId = control.sourceId;
  }
  const held = /^the factory holds item "([^"]+)" in state "[^"]+"$/.exec(pickleStep.text);
  if (held) {
    const it = itemOf(this, held[1]);
    const items = p131(this).items;
    if (items.at(-1)?.ext !== held[1]) {
      items.push({ id: it.id, ext: held[1], title: `Item ${held[1]}`, sourceId: control.sourceId!, repoId: null });
    }
  }
});

// ---- items and their PRs ----

async function attemptsOf(id: string): Promise<number> {
  return (await pool().query<{ n: number }>(
    "select count(*)::int as n from stage_run s join run r on r.id = s.run_id where r.item_id = $1", [id],
  )).rows[0].n;
}

export async function mark(world: object, name: string): Promise<void> {
  const id = itemOf(world, name).id;
  ctx(world).marks.set(name, { since: new Date(), attempts: await attemptsOf(id) });
}

function markOf(world: object, name: string): Mark {
  const m = ctx(world).marks.get(name);
  assert.ok(m, `item "${name}" wasn't put at its stage by this feature's steps`);
  return m;
}

async function openRunId(name: string, id: string): Promise<string> {
  const r = await pool().query<{ id: string }>("select id from run where item_id = $1 and ended_at is null order by started_at desc limit 1", [id]);
  assert.ok(r.rows[0], `item "${name}" has no open run`);
  return r.rows[0].id;
}

/** The item's PR, which the repo host numbered on its own, renumbered to `n` on the host and on the run. */
export async function renumber(world: object, name: string, n: number) {
  const it = itemOf(world, name);
  const h = host(world);
  const pr = h.prs.find((p) => p.repo === REPO && p.branch === `factory/pbi-${it.ext}-r1`);
  assert.ok(pr, `item "${name}" has no PR`);
  assert.ok(!h.prs.some((p) => p !== pr && p.repo === REPO && p.number === n), `PR ${n} is already another item's`);
  pr.number = n;
  const runId = await openRunId(name, it.id);
  await pool().query("update run set pr_number = $2, pr_url = $3 where id = $1", [runId, n, `https://github.com/${REPO}/pull/${n}`]);
  return pr;
}

function prNumbered(world: object, n: number) {
  const pr = host(world).prs.find((p) => p.repo === REPO && p.number === n);
  assert.ok(pr, `there's no PR ${n}`);
  return pr;
}

Given(re(`item "([^"]+)" was InReview with PR (\\d+) open when (a trusted review asking for changes|CI failing on its PR's head) sent it back, so it is Queued at address`), long, async function (name: string, n: string, cause: string) {
  await repo(this);
  // A trusted reviewer is a user the factory knows by their GitHub login (Run contract 10).
  await user(TRUSTED, "viewer");
  await finalStage(this, name, "InReview");
  const pr = await renumber(this, name, Number(n));
  const it = itemOf(this, name);
  if (cause === "CI failing on its PR's head") {
    // CI on the PR's head finished with a failed check, and PBI 235's send-back moved the item, as the poller does.
    // The fake host opens a PR with no head, so the PR is given the commit its branch was pushed at.
    pr.headSha ??= "c1".padEnd(40, String(Number(n) % 10));
    const h = host(this);
    const key = `${REPO}@${pr.headSha}`;
    const url = "https://github.com/acme/widgets/actions/runs/7202";
    h.pendingChecks.set(key, []);
    h.ciChecks.set(key, [{ name: "ci", conclusion: "failure", url, completedAt: new Date().toISOString() }]);
    h.checks.set(key, "failure");
    const runId = await openRunId(name, it.id);
    const moved = await sendBackForCi(pool(), { itemId: it.id, runId, externalId: it.ext },
      { sha: pr.headSha, checks: [{ name: "ci", url, failingTests: [] }] }, { actor: "system", actorId: "pbi-596" });
    assert.ok(moved, `item "${name}" wasn't sent back to address for CI`);
  } else {
    const at = new Date(Date.now() - 10 * MIN).toISOString();
    pr.reviews.push({ state: "changes_requested", submittedAt: at, author: TRUSTED, body: "Please handle the empty list." });
    await withTx(pool(), async (c) => {
      await transitionItem(c, it.id, "changes_requested", { actor: "system", actorId: "pbi-596" });
      await c.query("update run set next_stage = 'address' where item_id = $1 and ended_at is null", [it.id]);
    });
  }
  const r = (await pool().query<{ state: string; next_stage: string }>(
    "select i.state, r.next_stage from item i join run r on r.item_id = i.id and r.ended_at is null where i.id = $1", [it.id],
  )).rows[0];
  assert.deepEqual(r, { state: "Queued", next_stage: "address" }, `item "${name}" isn't Queued at address`);
  await mark(this, name);
});

Given(re(`item "([^"]+)" has PR (\\d+) open and is Queued at pr-review`), long, async function (name: string, n: string) {
  const sha = `${name.toLowerCase().charCodeAt(0).toString(16)}`.padEnd(40, "5");
  await waitingOnCi(this, name, sha, "pr-review", new Date(Date.now() - 5 * MIN));
  await renumber(this, name, Number(n));
  await mark(this, name);
});

Given(re(`CI has passed on the head of PR (\\d+)`), function (n: string) {
  const pr = prNumbered(this, Number(n));
  assert.ok(pr.headSha, `PR ${n} has no head`);
  const h = host(this);
  const key = `${REPO}@${pr.headSha}`;
  h.pendingChecks.set(key, []);
  h.ciChecks.set(key, [{ name: "ci", conclusion: "success", url: "https://github.com/acme/widgets/actions/runs/7201", completedAt: new Date().toISOString() }]);
  h.checks.set(key, "success");
});

function merge(world: object, n: number, sha: string): void {
  const pr = prNumbered(world, n);
  pr.open = false;
  pr.merged = true;
  pr.mergeSha = sha;
}

Given(re(`a person has since merged PR (\\d+)`), function (n: string) {
  merge(this, Number(n), `5eed${String(n).padStart(36, "0")}`);
});

Given(re(`a person has since merged PR (\\d+) as commit "([^"]+)"`), function (n: string, sha: string) {
  merge(this, Number(n), sha);
});

Given(re(`a person has since closed PR (\\d+) without merging it`), function (n: string) {
  const pr = prNumbered(this, Number(n));
  pr.open = false;
  pr.merged = false;
  pr.mergeSha = null;
});

Given(re(`GitHub fails every read of PR (\\d+)'s state`), async function (n: string) {
  // The failing read stands in for a PR the factory knows: the item's run records it.
  prNumbered(this, Number(n));
  const recorded = (await pool().query("select 1 from run where pr_number = $1 and ended_at is null", [Number(n)])).rowCount;
  assert.equal(recorded, 1, `no open run records PR ${n}`);
  const h = host(this);
  const read = h.prState.bind(h);
  h.prState = async (repoName, number, ...rest) => {
    if (repoName === REPO && number === Number(n)) throw new Error(`GitHub answered 502 reading PR ${n}`);
    return read(repoName, number, ...rest);
  };
  await assert.rejects(h.prState(REPO, Number(n), []), /502/, `reading PR ${n}'s state doesn't fail`);
});

Given(re(`the scheduler has ticked once`), long, async function () {
  const c = p89(this);
  assert.ok(c.runTick, "the scheduler harness isn't set up");
  await c.runTick(async () => undefined);
});

// ---- what the Thens read ----

export async function noAttemptSince(world: object, name: string): Promise<void> {
  const id = itemOf(world, name).id;
  const before = markOf(world, name).attempts;
  const now = await attemptsOf(id);
  assert.equal(now, before, `item "${name}" has ${now - before} attempt(s) recorded since it was put at its stage`);
}

Then(re(`no attempt is recorded for item "([^"]+)" since it went back to address`), long, async function (name: string) {
  await noAttemptSince(this, name);
});

Then(re(`no attempt is recorded for item "([^"]+)" since it was Queued at pr-review`), long, async function (name: string) {
  await noAttemptSince(this, name);
});

async function noCellEver(world: object, name: string): Promise<void> {
  const id = itemOf(world, name).id;
  const { since } = markOf(world, name);
  assert.ok(!p515(world).started.includes(id), `a cell started for item "${name}"`);
  const s = p17(world);
  assert.ok(!s.started.some((env) => env.ITEM_ID === id), `a cell started for item "${name}"`);
  const cells = (await pool().query<{ execution_name: string }>(
    "select execution_name from run where item_id = $1 and execution_name is not null", [id],
  )).rows.map((r) => r.execution_name);
  assert.deepEqual(cells, [], `item "${name}"'s run records a cell`);
  const claims = (await pool().query(
    "select 1 from event where item_id = $1 and kind = 'transition' and payload->>'event' = 'claimed' and at >= $2", [id, since],
  )).rowCount;
  assert.equal(claims, 0, `item "${name}" was claimed ${claims} time(s) since it was put at its stage`);
}

Then(re(`no cell has ever started for item "([^"]+)" since it went back to address`), long, async function (name: string) {
  await noCellEver(this, name);
});

Then(re(`no cell has ever started for item "([^"]+)" since it was Queued at pr-review`), long, async function (name: string) {
  await noCellEver(this, name);
});

Then(re(`item "([^"]+)"'s run records commit "([^"]+)" as its merge`), long, async function (name: string, sha: string) {
  const id = itemOf(this, name).id;
  const r = (await pool().query<{ merge_sha: string | null }>(
    "select merge_sha from run where item_id = $1 order by started_at desc limit 1", [id],
  )).rows[0];
  assert.ok(r, `item "${name}" has no run`);
  assert.equal(r.merge_sha, sha, `item "${name}"'s run records ${r.merge_sha ?? "no commit"} as its merge`);
});

Then(re(`the cell for item "([^"]+)" runs the stage "([^"]+)"`), function (name: string, stage: string) {
  const id = itemOf(this, name).id;
  const cells = p17(this).started.filter((env) => env.ITEM_ID === id);
  assert.equal(cells.length, 1, `${cells.length} cells started for item "${name}"`);
  assert.equal(cells[0].RESUME_FROM, stage, `the cell for item "${name}" runs the stage "${cells[0].RESUME_FROM}"`);
});
