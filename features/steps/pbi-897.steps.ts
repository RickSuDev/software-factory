// Step definitions for features/pbi-897-lend-pr-slot-while-review-waits.feature.
//
// Every scenario runs on #711's harness, whose hooks also run for @pbi-897: PBI 89's control plane on PBI 4's test
// database, with a fake board and a fake repo host, the real scheduler ticking on the real clock with a launcher that
// records each cell it starts, and the cell API on that same control plane. The other steps are #711's, #735's, #712's
// and PBI 515's, which set up the WIP policy, the items with an open factory PR waiting on a reviewer or on CI, new
// items and items part-way through their run, items marked Start now, the reviewer requesting changes, and read the
// items' states, the cells started and the renewals.
//
// The contract these steps set up, which the code reads:
// - An item "InReview, waiting on a reviewer" is #711's: InReview, with an open factory PR, its run resuming at address.
// - An item "marked Start now" is #712's, its override set by the operator "octo".
// - An item with "priority N" has `item.board_priority` N and that Priority on the board, as PBI 320's have.
// - The scheduler lends the slot kept for such an item, as it lends one kept for a PR item waiting on CI (#735):
//   the claim into it records the PR item as its lender, and the reviewer sending the item back recalls the loan.
import { Before, Given } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { inState, itemOf, user } from "./pbi-265.steps.ts";
import { finalStage, setPriority } from "./pbi-320.steps.ts";
import { repo } from "./pbi-515-db.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const re = (s: string) => new RegExp(`^${s}$`);

// Runs after #711's Before, which empties the database, as this file loads after #711's.
Before({ tags: "@pbi-897", ...long }, async function () {
  // PBI 105's `item "X" is Queued` sets up the item on PBI 89's board, as PBI 265's scenarios do.
  (this as { itemIs?: (name: string, state: string) => Promise<void> }).itemIs = (name, state) => inState(this, name, state);
  // #712's "marked Start now" is an override an operator set; here that operator is "octo", who needn't sign in.
  if (!(await testDb())) return;
  (this as { pbi712?: { operator?: string } }).pbi712 = { operator: await user("octo", "operator") };
});

Given(re(`item "([^"]+)" has an open factory PR, is InReview waiting on a reviewer, and has priority (\\d+)`), long, async function (name: string, p: string) {
  await repo(this);
  await finalStage(this, name, "InReview");
  await setPriority(this, name, Number(p));
  const row = (await need().pool.query<{ state: string; board_priority: number | null; next_stage: string | null; pr_number: number | null }>(
    `select i.state, i.board_priority, r.next_stage, r.pr_number from item i
     left join run r on r.item_id = i.id and r.ended_at is null where i.id = $1`, [itemOf(this, name).id])).rows[0];
  assert.ok(row, `no item "${name}" was set up`);
  assert.equal(row.state, "InReview", `item "${name}" isn't InReview`);
  assert.equal(row.board_priority, Number(p), `item "${name}" hasn't priority ${p}`);
  assert.ok(row.pr_number !== null, `item "${name}" has no open factory PR`);
  assert.equal(row.next_stage, "address", `item "${name}"'s run doesn't resume at address, waiting on a reviewer`);
});
