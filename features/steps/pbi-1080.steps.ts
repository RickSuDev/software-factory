// Step definitions for features/pbi-1080-start-now-reaches-dependencies.feature.
//
// Every scenario runs PBI 89's control plane on PBI 4's test database, with a fake board and a fake repo host, and
// builds on the harnesses of the features it reuses steps from, as PBI 712's scenarios do:
// - Items, pages, Production Line, Start now, Hold, release, Done and the readiness gate are PBI 265's, on PBI 89's
//   board, and PBI 105's `item "A" is Queued` sets one up here through `itemIs`. Priorities, dependencies and the
//   poller are PBI 320's, the "bug" label PBI 378's, and running items, cells and items in flight PBI 712's.
// - "The scheduler ticks once" is PBI 89's, keeping the WIP limit, so the one free slot claims an item. "The scheduler
//   ticks" is PBI 17's, on the scenario's clock, with its recording launcher and PBI 177's "ticks again". Its board and
//   repo host are PBI 89's.
//
// The contract these steps set up, which the code reads:
// - An item "marked Start now" has an active item override of kind `start_now`, with a reason, set by the operator.
//   An item that an item marked Start now depends on, directly or through other open items, counts as Start now, but
//   gets no override of its own.
// - An item "in flight" is one in InProgress. Current WIP is the WIP policy's `current_wip`.
// - An open dependency is an item the board says the item depends on that isn't Done, followed down the chain.
// - Floor's "Production Line" row for an item that counts as Start now because of others, the list entry or table row
//   that links to its page, says `Start now from #A`, naming each item marked Start now it comes from by issue number:
//   `Start now from #A1 and #A2`. A row for an item that doesn't count as Start now doesn't say "Start now".
// - An item's page, once it's marked Start now with open dependencies, has a section headed "Open dependencies". It
//   lists each one in a list entry or table row that links to that item's page and says what happens to it next:
//   "starts now", "is running now", "waits for its hold to be released", "waits for the readiness gate", "waits for a
//   person to re-queue it", "waits for its question to be answered", or "waits for #C", naming the item it waits on.
// - Floor and Run detail mark a bug item with the word "bug", as PBI 378 has it. An item ordered among the bug items
//   only because a bug item depends on it has no word "bug" on either page.
import { After, AfterStep, Before, BeforeStep, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { clearItemOverrides } from "../../src/store/overrides.ts";
import { runPath } from "../../web/src/routes.ts";
import { text } from "./pbi-175.steps.ts";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { ctx as p265, fetchPage, inState, pageStep, itemOf, newItem, nextUpNames, press, tickWithoutSlot } from "./pbi-265.steps.ts";
import { ctx as p89 } from "./pbi-89.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const pool = () => need().pool;
const names = (list: string) => [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const LIST = `((?:"[^"]+"(?:, | and )?)+)`;
const re = (s: string) => new RegExp(`^${s}$`);
const ref = (world: object, name: string) => `#${itemOf(world, name).ext}`;

// ---- hooks ----

Before({ tags: "@pbi-1080", ...long }, async function () {
  const d = await testDb();
  if (!d) return;
  await d.pool.query(`truncate item, event, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 1, review_capacity = 3, usage_paused_until = null");
  // One clock for PBI 17's scheduler and the leases it sets: the real one, as the scenario starts.
  p17(this).now = new Date();
  // PBI 89's "the scheduler ticks once" keeps the WIP limit through here, so a free slot claims an item.
  p89(this).runTick = async (once) => {
    await once();
  };
  // PBI 105's `item "A" is Queued` sets the item up on PBI 89's board, as PBI 265's scenarios do.
  (this as { itemIs?: (name: string, state: string) => Promise<void> }).itemIs = (name, state) => inState(this, name, state);
  // An item that reaches Done leaves the slot it ran in to the next claim, as PBI 320's do.
  (this as { finishKeepsSlotFree?: boolean }).finishKeepsSlotFree = true;
  // Once the board drops an item's dependency, the item depends on nothing else, so it's claimable in its own place.
  (this as { removalFreesDependent?: boolean }).removalFreesDependent = true;
  p17(this).ticked = true;
});

// PBI 17's scheduler runs on PBI 89's board and repo host, and its overrides are the signed-in operator's.
BeforeStep({ tags: "@pbi-1080" }, async function () {
  const control = p89(this);
  const s = p17(this);
  if (control.fake && !s.backlog) s.backlog = control.fake as never;
  if (control.host && !s.repoHost) s.repoHost = control.host as never;
  if (!s.operator && p265(this).operator) s.operator = p265(this).operator;
});

// An item that is Done has its issue closed on the board, so the next poll no longer reads it as an open dependency of
// the items that depend on it. PBI 320's poller step reads the names from `closedOnBoard`.
AfterStep({ tags: "@pbi-1080" }, async function () {
  const items = p265(this).items;
  if (!items.size) return;
  const done = (await pool().query<{ id: string }>("select id from item where state = 'Done' and id = any($1)", [[...items.values()].map((i) => i.id)])).rows;
  const byId = new Map([...items.entries()].map(([n, it]) => [it.id, n]));
  const w = this as { closedOnBoard?: Set<string> };
  w.closedOnBoard ??= new Set();
  for (const r of done) w.closedOnBoard.add(byId.get(r.id)!);
});

After({ tags: "@pbi-1080", ...long }, async function () {
  // PBI 89 closes its control plane only in its own scenarios.
  const c = p89(this);
  await c.close?.();
  if (c.server) {
    c.server.closeAllConnections();
    await new Promise<void>((resolve) => c.server!.close(() => resolve()));
  }
});

// ---- items ----

Given(re(`items ${LIST} are Queued`), long, async function (list: string) {
  for (const name of names(list)) await newItem(this, name, "Queued");
});

/** Holds the item through the operator's Hold, which the next tick applies, as PBI 265's "is on Hold" does. */
async function hold(world: object, name: string): Promise<void> {
  await press(world, "hold", name, "on hold for the scenario");
  assert.equal(p89(world).status, 201, `the hold was turned down with ${p89(world).status}`);
  await tickWithoutSlot(world);
  const held = (await pool().query<{ held: boolean }>("select held from item where id = $1", [itemOf(world, name).id])).rows[0].held;
  assert.equal(held, true, "the hold didn't take effect");
}

Given(re(`item "([^"]+)" is Queued and on Hold`), long, async function (name: string) {
  await newItem(this, name, "Queued");
  await hold(this, name);
});

Given(re(`item "([^"]+)" is in Needs input with an open question`), long, async function (name: string) {
  await inState(this, name, "in NeedsInput with its question unanswered");
});

When(re(`item "([^"]+)"'s Start now override is cleared`), long, async function (name: string) {
  const id = itemOf(this, name).id;
  await clearItemOverrides(pool(), id, ["start_now"]);
  const active = await pool().query(
    "select 1 from override where scope = 'item' and target_id = $1 and kind::text = 'start_now' and cleared_at is null",
    [id],
  );
  assert.equal(active.rowCount, 0, `item "${name}" still has an active Start now override`);
});

// ---- cells and items in flight ----

Then(re(`no cell started for items ${LIST} or "([^"]+)"`), long, async function (list: string, last: string) {
  const s = p17(this);
  assert.ok(s.ticked, "the scheduler never ticked");
  for (const name of [...names(list), last]) {
    const id = s.items[name];
    assert.ok(id, `no item ${name}`);
    assert.ok(!s.started.some((e) => e.ITEM_ID === id), `a cell started for item "${name}"`);
    const cells = (await pool().query("select 1 from run where item_id = $1 and execution_name is not null", [id])).rowCount;
    assert.equal(cells, 0, `item "${name}"'s run names a cell`);
  }
});

Then("1 item is in flight", long, async function () {
  const flying = (await pool().query<{ id: string }>("select id from item where state = 'InProgress'")).rows.map((r) => r.id);
  const byId = new Map(Object.entries(p17(this).items).map(([n, id]) => [id, n]));
  assert.equal(flying.length, 1, `${flying.length} items are in flight, not 1: ${flying.map((id) => byId.get(id) ?? id).join(", ")}`);
});

// ---- Floor ----

// The item is first because an item marked Start now depends on it, so its row says so as well: an item listed first
// only because nothing else is free to claim wouldn't be claimed over the WIP limit, as an item that counts as Start
// now is.
Then(re(`Floor's "Production Line" lists "([^"]+)" to claim first`), pageStep, async function (name: string) {
  const listed = await nextUpNames(this);
  assert.equal(listed[0], name, `Floor's Production Line lists ${listed.join(", ") || "nothing"} to claim`);
  const row = await lineRow(this, name);
  assert.ok(startNowFrom(row), `Floor's Production Line lists item "${name}" first, but not as Start now: ${row}`);
});

/** The page's section under the heading `title`, from its heading to the next one. */
function section(page: string, title: string): string {
  const m = new RegExp(`<h2\\b[^>]*>${title}</h2>`).exec(page);
  if (!m) return "";
  const end = page.indexOf("<h2", m.index + 1);
  return page.slice(m.index, end < 0 ? undefined : end);
}

/** The text of each list entry and table row in `html` that links to the item's page. */
function entries(world: object, html: string, name: string): string[] {
  const link = `href="${runPath(itemOf(world, name).id)}"`;
  return [...html.matchAll(/<(li|tr)\b[^>]*>([\s\S]*?)<\/\1>/gi)].filter((m) => m[2].includes(link)).map((m) => text(m[2]));
}

/** The text of the item's row on Floor's Production Line, as the operator sees it now. */
async function lineRow(world: object, name: string): Promise<string> {
  const line = section(await fetchPage(world, "/", p89(world).login!), "Production Line");
  assert.ok(line, "Floor has no Production Line");
  const rows = entries(world, line, name);
  assert.equal(rows.length, 1, `Floor's Production Line has ${rows.length} rows for item "${name}", not one`);
  return rows[0];
}

/** The issue references the row's "Start now from …" names, or null when it says no such thing. */
function startNowFrom(row: string): string[] | null {
  const m = /\bStart now from ((?:#\d+(?:, | and )?)+)/i.exec(row);
  return m ? [...m[1].matchAll(/#\d+/g)].map((r) => r[0]) : null;
}

async function startNowComesFrom(world: object, name: string, from: string[]): Promise<void> {
  const row = await lineRow(world, name);
  const said = startNowFrom(row);
  assert.ok(said, `Floor's Production Line row for item "${name}" doesn't say where its Start now comes from: ${row}`);
  assert.deepEqual([...said].sort(), from.map((n) => ref(world, n)).sort(), `Floor's Production Line row for item "${name}": ${row}`);
}

Then(re(`Floor's "Production Line" row for item "([^"]+)" says its Start now comes from item "([^"]+)"`), pageStep, async function (name: string, from: string) {
  await startNowComesFrom(this, name, [from]);
});

Then(re(`Floor's "Production Line" row for item "([^"]+)" says its Start now comes from items ${LIST}`), pageStep, async function (name: string, list: string) {
  await startNowComesFrom(this, name, names(list));
});

Then(re(`Floor's "Production Line" row for item "([^"]+)" doesn't mention Start now`), pageStep, async function (name: string) {
  const row = await lineRow(this, name);
  assert.ok(!/\bstart now\b/i.test(row), `Floor's Production Line row for item "${name}" mentions Start now: ${row}`);
});

const marksBug = (t: string) => /\bbug\b/i.test(t);

Then(re(`Floor doesn't show item "([^"]+)" as a bug item`), function (name: string) {
  const c = p89(this);
  assert.equal(c.status, 200, "Floor didn't open");
  const found = entries(this, c.html!, name);
  assert.ok(found.length > 0, `Floor doesn't list item "${name}"`);
  assert.ok(!found.some(marksBug), `Floor shows item "${name}" as a bug item: ${found.join(" | ")}`);
});

// ---- Run detail ----

/** The item's page the operator last opened, which must be the item's own. */
function itemPage(world: object, name: string): string {
  const m = p265(world);
  const page = m.pages.get(name);
  assert.ok(page && page === m.page, `the page last opened isn't item "${name}"'s`);
  return page;
}

Then(re(`the page doesn't show item "([^"]+)" as a bug item`), function (name: string) {
  const t = text(itemPage(this, name));
  assert.ok(!marksBug(t), `item "${name}"'s page shows it as a bug item: ${t.slice(0, 400)}`);
});

Then(re(`the page doesn't show the "bug" label on item "([^"]+)"`), function (name: string) {
  const page = itemPage(this, name);
  assert.ok(!/>\s*bug\s*</i.test(page) && !marksBug(text(page)), `item "${name}"'s page shows the "bug" label`);
});

/** The open dependency entries on the page last opened, which must be `of`'s, for the item `name`. */
function dependencyEntries(world: object, name: string): string[] {
  const page = p265(world).page;
  assert.ok(page, "no page was opened");
  return entries(world, section(page, "Open dependencies"), name);
}

function namesDependency(world: object, name: string, of: string): void {
  itemOf(world, of);
  const found = dependencyEntries(world, name);
  assert.ok(found.length > 0, `the page doesn't name item "${name}" as an open dependency of item "${of}": ${text(section(p265(world).page!, "Open dependencies")) || "(no Open dependencies)"}`);
}

Then(re(`the page names item "([^"]+)" as an open dependency of item "([^"]+)"`), function (name: string, of: string) {
  namesDependency(this, name, of);
});

Then(re(`the page names items ${LIST} as open dependencies of item "([^"]+)"`), function (list: string, of: string) {
  for (const name of names(list)) namesDependency(this, name, of);
});

Then(re(`the page doesn't name item "([^"]+)" as an open dependency of item "([^"]+)"`), function (name: string, of: string) {
  itemOf(this, of);
  const found = dependencyEntries(this, name);
  assert.equal(found.length, 0, `the page names item "${name}" as an open dependency of item "${of}": ${found.join(" | ")}`);
});

function says(world: object, name: string, what: string): void {
  const found = dependencyEntries(world, name);
  assert.ok(found.length > 0, `the page doesn't name item "${name}" as an open dependency`);
  assert.ok(found.some((t) => t.toLowerCase().includes(what.toLowerCase())), `the page doesn't say item "${name}" ${what}: ${found.join(" | ")}`);
}

Then(re(`the page says item "([^"]+)" starts now`), function (name: string) {
  says(this, name, "starts now");
});

Then(re(`the page says item "([^"]+)" is running now`), function (name: string) {
  says(this, name, "is running now");
});

Then(re(`the page says item "([^"]+)" waits for item "([^"]+)"`), function (name: string, on: string) {
  says(this, name, `waits for ${ref(this, on)}`);
});

Then(re(`the page says item "([^"]+)" waits for (its hold to be released|the readiness gate|a person to re-queue it|its question to be answered)`), function (name: string, wait: string) {
  says(this, name, `waits for ${wait}`);
});

Then(re(`the page doesn't say item "([^"]+)" starts now`), function (name: string) {
  const found = dependencyEntries(this, name);
  assert.ok(!found.some((t) => /\bstarts now\b/i.test(t)), `the page says item "${name}" starts now: ${found.join(" | ")}`);
});
