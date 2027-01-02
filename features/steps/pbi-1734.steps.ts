// Step definitions for features/pbi-1734-data-collection-items-claimed-after-bugs.feature.
//
// Every scenario runs PBI 89's control plane on PBI 4's test database, with a fake board and a fake repo host, set up
// as PBI 514's and #1733's scenarios set theirs up. PBI 265's items, polls, Move up, Start now and Production Line
// steps, PBI 320's priorities, final-stage items and dependencies, PBI 378's and #1733's labels and marks, PBI 491's
// bug item words and PBI 514's issue creation times are reused.
//
// The contract these steps set up, which the code reads:
// - The "data-collection" label reaches the factory in the board item's `labels`, and only a poll tells the factory, which
//   writes it to `item.data_collection_label` (#1733).
// - Items' issues were created in the order the scenario sets the items up, a minute apart, unless it says otherwise.
// - An item that reaches Done has its issue closed on the board, so the next poll no longer reads it as an open
//   dependency. One that reaches Failed keeps its issue open.
// - Where a page says that a data collection item comes right after the bugs, it has the words "right after the bugs", in
//   any letter case: on Floor in the item's row in "Production Line", and on the item's Run detail. No row or Run detail
//   of an item that the scenarios say doesn't come right after the bugs has those words.
import { After, AfterStep, Before, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { ctx as p89 } from "./pbi-89.steps.ts";
import { ctx as p265, inState, stateOf } from "./pbi-265.steps.ts";
import { runDetail } from "./pbi-378.steps.ts";
import { rowFor } from "./pbi-430.steps.ts";
import { dateNewItems } from "./pbi-514.steps.ts";
import { long, testDb } from "./pbi-8.steps.ts";

const re = (s: string) => new RegExp(`^${s}$`);

Before({ tags: "@pbi-1734", ...long }, async function () {
  const d = await testDb();
  if (!d) return;
  await d.pool.query(`truncate item, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 1, review_capacity = 3, usage_paused_until = null");
  // PBI 89's "the scheduler ticks once" keeps the WIP limit through here, so a free slot claims an item.
  p89(this).runTick = async (once) => {
    await once();
  };
  // PBI 105's `item "A" is Queued` sets up the item here instead.
  (this as { itemIs?: (name: string, state: string) => Promise<void> }).itemIs = (name, state) => inState(this, name, state);
  (this as { finishKeepsSlotFree?: boolean }).finishKeepsSlotFree = true;
  p17(this).ticked = true;
  p17(this).now = new Date();
});

After({ tags: "@pbi-1734", ...long }, async function () {
  const c = p89(this);
  await c.close?.();
  if (c.server) {
    c.server.closeAllConnections();
    await new Promise<void>((resolve) => c.server!.close(() => resolve()));
  }
});

AfterStep({ tags: "@pbi-1734" }, async function () {
  await dateNewItems(this);
  // PBI 320's poller step leaves the issues named here out of every item's open dependencies.
  const w = this as { closedOnBoard?: Set<string> };
  w.closedOnBoard ??= new Set();
  for (const name of p265(this).items.keys()) {
    if ((await stateOf(this, name)) === "Done") w.closedOnBoard.add(name);
  }
});

// ---- Floor and Run detail ----

const saysAfterBugs = (t: string) => /\bright after the bugs\b/i.test(t);

Then(re(`Floor says item "([^"]+)" comes right after the bugs`), function (name: string) {
  const row = rowFor(this, "Production Line", name).text;
  assert.ok(saysAfterBugs(row), `Floor doesn't say item "${name}" comes right after the bugs: ${row}`);
});

Then(re(`Floor doesn't say item "([^"]+)" comes right after the bugs`), function (name: string) {
  const row = rowFor(this, "Production Line", name).text;
  assert.ok(!saysAfterBugs(row), `Floor says item "${name}" comes right after the bugs: ${row}`);
});

Then(re(`Run detail says item "([^"]+)" comes right after the bugs`), function (name: string) {
  const t = runDetail(this, name);
  assert.ok(saysAfterBugs(t), `Run detail doesn't say item "${name}" comes right after the bugs: ${t.slice(0, 400)}`);
});

Then(re(`Run detail doesn't say item "([^"]+)" comes right after the bugs`), function (name: string) {
  const t = runDetail(this, name);
  assert.ok(!saysAfterBugs(t), `Run detail says item "${name}" comes right after the bugs: ${t.slice(0, 400)}`);
});
