// Step definitions for features/pbi-921-lend-pr-slot-while-ci-runs-at-green-or-address-or-question-waits.feature.
//
// Every scenario runs on #711's harness, whose hooks also run for @pbi-921: PBI 89's control plane on PBI 4's test
// database, with a fake board and a fake repo host, the real scheduler ticking on the real clock with a launcher that
// records each cell it starts, and the cell API on that same control plane. #735's Before runs for @pbi-921 too. The
// other steps are #711's, #735's, #899's and PBI 515's, which set up the WIP policy, the items with an open factory PR
// waiting on CI at green or address, CI on a commit, new items and items part-way through their run, claim order, and
// read the items' states, the cells started and the renewals.
//
// The contract these steps set up, which the code reads:
// - "Works in the slot lent by item X" is #735's loan: the item's claim records X as its lender, `item.lent_by`.
// - An item with an open factory PR "in NeedsInput with its question unanswered" has its open run at address, every
//   stage before it passed, its PR open on the repo host and recorded on the run, and an open `needs_input` question
//   with no answer. PBI 265's `item "X" is in NeedsInput with its question unanswered`, said of an item already set
//   up, reads that the item is still so.
// - "P answers item X's question" is P's answer through `decide` (src/control/decisions.ts), as the dashboard sends
//   it. P is an operator.
// - An item with an open factory PR "in FeatureChangeRequest, waiting on the Product Owner's decision" is one whose
//   address stage asked to change a locked feature file, as PBI 364's cell API moves it (requestFeatureChange): its run
//   at address holds the request, and the item moved from InProgress to FeatureChangeRequest. Its PR's branch is on
//   the repo host, so an approval can commit the proposed file to it.
// - "P, the Product Owner, approves / turns down item X's feature change request" is P's decision through
//   `decideFeatureChange`, as the dashboard sends it. P is a product owner.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { decide, decideFeatureChange } from "../../src/control/decisions.ts";
import type { FeatureChangeFile } from "../../src/core/feature-change.ts";
import { withTx } from "../../src/store/db.ts";
import { requestFeatureChange } from "../../src/store/feature-change.ts";
import { itemOf, newItem, user } from "./pbi-265.steps.ts";
import { lease, openPr, run, SO_FAR, stages } from "./pbi-320.steps.ts";
import { ctx as p515, host, repo } from "./pbi-515-db.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

const REPO = "octo/repo";
const FEATURE = "features/pbi-921-example.feature";
const re = (s: string) => new RegExp(`^${s}$`);
const pool = () => need().pool;

/** An item with an open factory PR, its open run at address with every stage before it passed. */
async function prItemAtAddress(world: object, name: string, state: "NeedsInput" | "InProgress") {
  await repo(world);
  const id = await newItem(world, name, state);
  const runId = await run(id, "address");
  p515(world).runs.set(name, runId);
  await stages(runId, SO_FAR);
  const pr = await openPr(world, name, runId);
  return { id, runId, pr };
}

async function person(login: string, role: string, productOwner: boolean): Promise<string> {
  const id = await user(login, role);
  await pool().query(`update "user" set product_owner = $2 where id = $1`, [id, productOwner]);
  return id;
}

// ---- items waiting on a person ----

Given(re(`item "([^"]+)" has an open factory PR and is in NeedsInput with its question unanswered`), long, async function (name: string) {
  const { id } = await prItemAtAddress(this, name, "NeedsInput");
  await pool().query(
    "insert into question (item_id, kind, body, asked_at) values ($1, 'needs_input', 'Should the export keep the header row?', now() - interval '1 hour')", [id]);
});

Given(re(`item "([^"]+)" has an open factory PR and is in FeatureChangeRequest, waiting on the Product Owner's decision`), long, async function (name: string) {
  const { id, runId, pr } = await prItemAtAddress(this, name, "InProgress");
  await lease(id);
  await pool().query(
    "insert into stage_run (run_id, stage_id, attempt, status, ended_at, message) values ($1, 'address', 1, 'stopped', now(), 'Asked to change a locked feature file.')",
    [runId]);
  // The PR's branch, on the repo host, holds its head, so an approval commits the proposed file on top of it.
  pr.headSha = "fca0000000000000000000000000000000000001";
  host(this).branches.set(`${REPO}@${pr.branch}`, [pr.headSha]);
  const files: FeatureChangeFile[] = [{
    path: FEATURE, reason: "The scenario names the wrong stage.",
    before: "Feature: Example\n  Scenario: One\n    Given a stage\n", after: "Feature: Example\n  Scenario: One\n    Given the address stage\n",
  }];
  await withTx(pool(), (c) => requestFeatureChange(c, runId, files));
  const state = (await pool().query<{ state: string }>("select state from item where id = $1", [id])).rows[0].state;
  assert.equal(state, "FeatureChangeRequest", `item "${name}" didn't move to FeatureChangeRequest`);
});

// ---- the person decides ----

When(re(`"([^"]+)" answers item "([^"]+)"'s question with "([^"]+)"`), long, async function (login: string, name: string, text: string) {
  const userId = await person(login, "operator", false);
  const outcome = await withTx(pool(), (c) => decide(c, { itemId: itemOf(this, name).id, userId, kind: "answer", text, via: "dashboard" }));
  assert.equal(outcome, "applied", `${login}'s answer to item "${name}"'s question was ${outcome}`);
});

When(re(`"([^"]+)", the Product Owner, (approves|turns down) item "([^"]+)"'s feature change request`), long, async function (login: string, decision: string, name: string) {
  const userId = await person(login, "viewer", true);
  const kind = decision === "approves" ? "approve" : "changes";
  const text = kind === "approve" ? "" : "Keep the scenario as it is.";
  const outcome = await decideFeatureChange({ pool: pool(), repoHost: host(this) },
    { itemId: itemOf(this, name).id, userId, kind, text, via: "dashboard" });
  assert.equal(outcome, "applied", `${login}'s decision on item "${name}"'s feature change request was ${outcome}`);
});

// ---- what happens ----

Then(re(`item "([^"]+)" works in the slot lent by item "([^"]+)"`), long, async function (borrower: string, lender: string) {
  const r = (await pool().query<{ state: string; lent_by: string | null }>(
    "select state, lent_by from item where id = $1", [itemOf(this, borrower).id])).rows[0];
  assert.equal(r.state, "InProgress", `item "${borrower}" is ${r.state}, so it works in no slot`);
  const lenderId = itemOf(this, lender).id;
  const by = r.lent_by === null ? "a slot of its own" : r.lent_by === lenderId ? `item "${lender}"'s slot` : `a slot lent by item ${r.lent_by}`;
  assert.equal(r.lent_by, lenderId, `item "${borrower}" works in ${by}, not the slot lent by item "${lender}"`);
});

Then(re(`item "([^"]+)" is still in FeatureChangeRequest`), long, async function (name: string) {
  const r = (await pool().query<{ state: string }>("select state from item where id = $1", [itemOf(this, name).id])).rows[0];
  assert.equal(r.state, "FeatureChangeRequest", `item "${name}" is ${r.state}`);
});
