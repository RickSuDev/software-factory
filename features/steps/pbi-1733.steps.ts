// Step definitions for features/pbi-1733-data-collection-label-read-and-marked.feature.
//
// Every scenario runs PBI 89's control plane on PBI 4's test database, with a fake board and a fake repo host, set up
// as PBI 378's scenarios set theirs up. PBI 378's label, item and bug mark steps, PBI 265's items, PBI 320's
// dependencies and poll, and PBI 140's "the operator opens Floor" and "the operator opens item {string}'s Run detail"
// are reused.
//
// The contract these steps set up, which the code reads:
// - The "data-collection" label reaches the factory in the board item's `labels`, in whatever letter case the board has
//   it. The steps here change only the board's labels, never the factory's own row, so only a poll can tell the factory.
// - The poller writes whether the item carries the label to `item.data_collection_label` on every poll, as it writes
//   `bug_label`.
// - An item's row in Floor's "Production Line", and its Run detail, say "data collection" (or "data-collection"), in any
//   letter case, where they mark it. Neither has those words for an item without the label.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { ctx as p89 } from "./pbi-89.steps.ts";
import { ctx as p265, inState, itemOf, repoFor, seedBoard } from "./pbi-265.steps.ts";
import { boardLabel, runDetail } from "./pbi-378.steps.ts";
import { rowFor } from "./pbi-430.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const pool = () => need().pool;
const re = (s: string) => new RegExp(`^${s}$`);
/** The label as the feature writes it, in any letter case. The "bug" label's own steps are PBI 378's. */
const LABEL = `"([Dd][Aa][Tt][Aa]-[Cc][Oo][Ll][Ll][Ee][Cc][Tt][Ii][Oo][Nn])"`;
/** The external id of the issue the factory has never seen, clear of those PBI 265's items take. */
const UNSEEN_EXT = "900";

Before({ tags: "@pbi-1733", ...long }, async function () {
  const d = await testDb();
  if (!d) return;
  await d.pool.query(`truncate item, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 1, review_capacity = 3, usage_paused_until = null");
  // PBI 105's `item "A" is Queued` sets up the item here instead.
  (this as { itemIs?: (name: string, state: string) => Promise<void> }).itemIs = (name, state) => inState(this, name, state);
  p17(this).ticked = true;
  p17(this).now = new Date();
});

After({ tags: "@pbi-1733", ...long }, async function () {
  const c = p89(this);
  await c.close?.();
  if (c.server) {
    c.server.closeAllConnections();
    await new Promise<void>((resolve) => c.server!.close(() => resolve()));
  }
});

// ---- the board's labels ----

When(re(`someone adds the ${LABEL} label to item "([^"]+)" on the board`), async function (label: string, name: string) {
  await boardLabel(this, name, label, true);
});

When(re(`someone removes the ${LABEL} label from item "([^"]+)" on the board`), async function (label: string, name: string) {
  const fi = await p89(this).fake!.adapter.getItem(itemOf(this, name).ext);
  assert.ok(fi?.labels.includes(label), `item "${name}" doesn't carry the "${label}" label on the board`);
  await boardLabel(this, name, label, false);
});

Given(re(`the board holds an issue "([^"]+)" that the factory has never seen, carrying the ${LABEL} label`), long, async function (name: string, label: string) {
  const c = p89(this);
  const held = async () => (await pool().query<{ id: string }>(
    "select id from item where source_id = $1 and external_id = $2", [c.sourceId, UNSEEN_EXT])).rows[0];
  await seedBoard(this, name, UNSEEN_EXT, 1);
  const fi = await c.fake!.adapter.getItem(UNSEEN_EXT);
  assert.ok(fi, `the board has no issue "${name}"`);
  await c.fake!.seed({ ...fi, repo: repoFor(this), labels: [...fi.labels, label] });
  assert.equal(await held(), undefined, `the factory already holds issue "${name}"`);
  // PBI 320's "the poller reads the board" calls this after the poll: the issue is the factory's item now, known by its name.
  (this as { afterPoll?: () => Promise<void> }).afterPoll = async () => {
    const row = await held();
    assert.ok(row, `the poll didn't read the new issue "${name}"`);
    p265(this).items.set(name, { id: row.id, ext: UNSEEN_EXT, rank: 1 });
    p17(this).items[name] = row.id;
  };
});

// ---- what the factory holds ----

async function dataCollection(world: object, name: string): Promise<boolean> {
  const r = (await pool().query<{ data_collection_label: boolean }>(
    "select data_collection_label from item where id = $1", [itemOf(world, name).id])).rows[0];
  assert.ok(r, `the factory has no item "${name}"`);
  return r.data_collection_label;
}

Then(re(`the factory holds item "([^"]+)" as a data collection item`), async function (name: string) {
  assert.equal(await dataCollection(this, name), true, `the factory doesn't hold item "${name}" as a data collection item`);
});

Then(re(`the factory doesn't hold item "([^"]+)" as a data collection item`), async function (name: string) {
  assert.equal(await dataCollection(this, name), false, `the factory holds item "${name}" as a data collection item`);
});

// ---- Floor and Run detail ----

const marksDataCollection = (t: string) => /\bdata[- ]collection\b/i.test(t);

Then(re(`Floor's "Production Line" lists item "([^"]+)" (with|without) the data collection mark`), function (name: string, which: string) {
  const row = rowFor(this, "Production Line", name).text;
  assert.equal(marksDataCollection(row), which === "with", `item "${name}"'s row in "Production Line" should be ${which} the data collection mark: ${row}`);
});

Then(re(`Run detail marks item "([^"]+)" as a data collection item`), function (name: string) {
  const t = runDetail(this, name);
  assert.ok(marksDataCollection(t), `Run detail doesn't mark item "${name}" as a data collection item: ${t.slice(0, 400)}`);
});

Then(re(`Run detail doesn't mark item "([^"]+)" as a data collection item`), function (name: string) {
  const t = runDetail(this, name);
  assert.ok(!marksDataCollection(t), `Run detail marks item "${name}" as a data collection item: ${t.slice(0, 400)}`);
});
