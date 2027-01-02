// Step definitions for features/pbi-755-item-page-priority-picker.feature.
//
// Every scenario runs PBI 89's control plane on PBI 4's test database, with a fake board and a fake repo host, set up as
// PBI 265's and PBI 320's scenarios set theirs up. Their items, priorities, dependencies, polls, ticks, Floor and
// Production Line steps are reused, and so are PBI 378's "bug" items, PBI 17's `item "A" is "Queued"`, and PBI 395's and
// PBI 105's `... is signed in`. Everyone here opens pages and sends changes through the BFF, as the SPA does.
//
// The contract these steps set up, which the code reads:
// - The board is the adapter's `priorityOptions()`, the options its Priority field has, and `setPriority(externalId,
//   priority)`, which sets the field and throws when the board doesn't take the change. The API reaches it through
//   ApiDeps.backlogFor. This file gives the fake board both, with the failures a scenario names.
// - The item's page has the priority picker as a `<select name="priority">`. Each `<option>` is one of the board's
//   options, in the board's order, and the one selected is the item's own priority. No one but the owner gets it.
// - Picking calls web/src/forms.ts's submitPriority(call, item, priority), which posts `{ priority: 1 }`, a number, to
//   /bff/v1/items/{id}/priority and reads the item again once the board has taken it. The page then draws what the
//   handler did as App.tsx's useRead does: new data and no message when accepted, and the old data with the message
//   otherwise. A change the board doesn't take has a message that says the priority didn't change.
// - The API answers anyone but the owner 403, saying "only an owner can change an item's priority".
// - A change is one event of kind "priority", which GET /v1/activity answers with its `from` and `to`, and the person's
//   GitHub login as its `actor`. The Activity page's row for it names them: who, and "from 3 to 1".
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { fakeBacklog } from "../../src/adapters/fake.ts";
import { readItem, type ActivityData, type Call, type ItemData } from "../../web/src/api.ts";
import { submitPriority } from "../../web/src/forms.ts";
import { renderPage } from "../support/split-services.ts";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { browserOf, signIn, viaBff } from "./pbi-19.steps.ts";
import { ctx as p89 } from "./pbi-89.steps.ts";
import { text } from "./pbi-175.steps.ts";
import { ctx as p265, fetchPage, inState, itemOf } from "./pbi-265.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const REPO = "octo/repo";

type Ctx = {
  /** The options the board's Priority field has, in its order. */
  options: number[];
  /** How the board fails a change to a Priority field, and how many more changes it fails. */
  failure?: { how: string; left: number };
  /** The item page open in the browser: whose item, who opened it, and the data and message it shows. */
  shown?: { name: string; login: string; data: ItemData; message: string | null };
  /** What was wrong with the picker when someone picked in it, if anything. A Then reports it. */
  cantPick?: string;
  /** What the dashboard answered a change sent without the picker. */
  answer?: { status: number; body: string };
};

function ctx(world: object): Ctx {
  const w = world as { pbi755?: Ctx };
  w.pbi755 ??= { options: [1, 2, 3, 4, 5] };
  return w.pbi755;
}

const pool = () => need().pool;
// Cucumber hands a step a `(\d+)` as a number.
const re = (s: string) => new RegExp(`^${s}$`);
const numbers = (list: string) => [...list.matchAll(/\d+/g)].map((m) => Number(m[0]));
const NUMS = `(\\d+(?:(?:, | and )\\d+)*)`;

// ---- the board ----

type Fake = ReturnType<typeof fakeBacklog>;

/** Gives the fake board a Priority field whose options the factory can read and set, failing as the scenario says. */
function boardWithPriorities(world: object, fake: Fake): void {
  const c = ctx(world);
  fake.adapter.priorityOptions = async () => [...c.options];
  fake.adapter.setPriority = async (externalId, priority) => {
    if (c.failure && c.failure.left > 0) {
      c.failure.left--;
      // Octokit throws GitHub's refusal as an error with its message, and fetch a TypeError when nothing answers.
      throw c.failure.how === "can't be reached" ? new TypeError("fetch failed") : new Error("Resource not accessible by personal access token");
    }
    if (!c.options.includes(priority)) throw new Error(`the board's Priority field has no option "${priority}"`);
    const fi = await fake.adapter.getItem(externalId);
    if (!fi) throw new Error(`no item ${externalId}`);
    await fake.seed({ ...fi, fields: { ...fi.fields, Priority: String(priority) }, updatedAt: new Date().toISOString() });
  };
}

Before({ tags: "@pbi-755", ...long }, async function () {
  const d = await testDb();
  if (!d) return;
  await d.pool.query(`truncate item, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 1, review_capacity = 3, usage_paused_until = null");
  p89(this).runTick = async (once) => {
    await once();
  };
  const w = this as { itemIs?: (name: string, state: string) => Promise<void>; onFakeBoard?: (fake: Fake) => void; apiReachesBoard?: boolean; signInAs?: (login: string, role: string) => Promise<void> };
  w.itemIs = (name, state) => inState(this, name, state);
  w.onFakeBoard = (fake) => boardWithPriorities(this, fake);
  w.apiReachesBoard = true;
  w.signInAs = (login, role) => signInAs(this, login, role);
  p17(this).ticked = true;
  p17(this).now = new Date();
});

After({ tags: "@pbi-755", ...long }, async function () {
  const c = p89(this);
  await c.close?.();
  if (c.server) {
    c.server.closeAllConnections();
    await new Promise<void>((resolve) => c.server!.close(() => resolve()));
  }
});

Given(re(`the board's Priority field has only the options ${NUMS}`), function (list: string) {
  ctx(this).options = numbers(list);
});

Given(re(`the board (refuses the change|can't be reached) when the factory sets a Priority field`), function (how: string) {
  ctx(this).failure = { how, left: Infinity };
});

Given(re(`the board refuses the change the first time the factory sets a Priority field, and takes it after that`), function () {
  ctx(this).failure = { how: "refuses the change", left: 1 };
});

Then(re(`item "([^"]+)"'s Priority field on the board reads (\\d+)`), async function (name: string, p: number) {
  couldPick(this);
  const fi = await p89(this).fake!.adapter.getItem(itemOf(this, name).ext);
  assert.ok(fi, `the board has no item "${name}"`);
  assert.equal(fi.fields.Priority, String(p), `item "${name}"'s Priority field on the board`);
});

// ---- people ----

// `"olive", the owner, is signed in` and `"pat", an operator, is signed in` are PBI 395's step, which adds the person and
// signs them in here. `"pat", a viewer, is signed in` is PBI 105's, which only adds them: browserOf signs them in when
// they first open a page.
async function signInAs(world: object, login: string, role: string): Promise<void> {
  const c = p89(world);
  assert.ok(c.dash && c.host, "the control plane isn't running");
  await signIn(c.dash, login);
  if (role !== "owner") return;
  c.login = login;
  // Claims pin the repo, so it's configured and has a default branch head.
  await pool().query("insert into repo (host_adapter, url) values ('fake', $1) on conflict (url) do nothing", [`https://github.com/${REPO}`]);
  c.host.heads.set(REPO, "0123456789abcdef0123456789abcdef01234567");
}

// ---- the item's page ----

/** The SPA's own call, made through the BFF from `login`'s signed-in browser. */
async function callAs(world: object, login: string): Promise<Call> {
  const dash = p89(world).dash;
  assert.ok(dash, "the control plane isn't running");
  const b = await browserOf(dash, login);
  return (async (path: string, init?: RequestInit) => {
    const sent = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const s = await viaBff(dash, b, init?.method ?? "GET", path, sent);
    return new Response(s.status === 204 ? null : s.body, { status: s.status, headers: s.headers });
  }) as Call;
}

/** Draws the page from what it holds, and keeps it where PBI 320's steps read the page last opened. */
async function draw(world: object, shown: NonNullable<Ctx["shown"]>): Promise<void> {
  ctx(world).shown = shown;
  const page = await renderPage("item", shown.data, { message: shown.message });
  const m = p265(world);
  m.pages.set(shown.name, page);
  m.page = page;
}

async function openAs(world: object, login: string, name: string): Promise<void> {
  const data = await readItem(await callAs(world, login), itemOf(world, name).id);
  await draw(world, { name, login, data, message: null });
}

When(re(`"([^"]+)" opens item "([^"]+)"'s page`), long, async function (login: string, name: string) {
  await openAs(this, login, name);
});

function lastPage(world: object): string {
  const page = p265(world).page;
  assert.ok(page, "no item page was opened");
  return page;
}

/** The page's priority picker: its options, and the one it shows. Null when the page has none. */
function picker(page: string): { options: string[]; shows: string | null } | null {
  const found = [...page.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)].filter((m) => /\bname="priority"/i.test(m[1]));
  assert.ok(found.length <= 1, `the page has ${found.length} priority pickers`);
  if (!found.length) return null;
  const options = [...found[0][2].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map((m) => ({ label: text(m[2]), selected: /\bselected\b/i.test(m[1]) }));
  const selected = options.filter((o) => o.selected);
  assert.ok(selected.length <= 1, `the picker has ${selected.length} options selected`);
  return { options: options.map((o) => o.label), shows: selected[0]?.label ?? null };
}

function pickerOnPage(world: object): NonNullable<ReturnType<typeof picker>> {
  const p = picker(lastPage(world));
  assert.ok(p, "the page has no priority picker");
  return p;
}

// The owner picks on the page they have open, or opens the item's page first. What a missing picker would have stopped
// is kept for the Thens to report, so a pick no browser could make never counts as made.
When(re(`"([^"]+)" picks (\\d+) in the priority picker on item "([^"]+)"'s page`), long, async function (login: string, p: number, name: string) {
  const c = ctx(this);
  if (c.shown?.name !== name || c.shown.login !== login) await openAs(this, login, name);
  const shown = c.shown!;
  const found = picker(lastPage(this));
  if (!found) c.cantPick ??= `"${login}" couldn't pick ${p}: item "${name}"'s page has no priority picker`;
  else if (!found.options.includes(String(p))) c.cantPick ??= `"${login}" couldn't pick ${p}: the priority picker lists ${found.options.join(", ")}`;
  const r = await submitPriority(await callAs(this, login), shown.data, String(p));
  // As App.tsx's useRead takes what a submit handler did.
  await draw(this, r.outcome === "accepted" ? { ...shown, data: r.data, message: null }
    : { ...shown, message: r.outcome === "failed" ? r.message : `${r.field} can't be empty.` });
});

function couldPick(world: object): void {
  const why = ctx(world).cantPick;
  if (why) assert.fail(why);
}

Then(re(`the page's priority picker shows (\\d+)`), function (p: number) {
  couldPick(this);
  assert.equal(pickerOnPage(this).shows, String(p), "the priority picker shows");
});

Then(re(`the priority picker lists the options ${NUMS}, in that order`), function (list: string) {
  assert.deepEqual(pickerOnPage(this).options, numbers(list).map(String), "the priority picker's options");
});

Then(re(`the page has no priority picker`), function () {
  assert.equal(picker(lastPage(this)), null, "the page has a priority picker");
});

Then(re(`the page shows item "([^"]+)" with priority (\\d+)`), function (name: string, p: number) {
  const t = text(lastPage(this));
  assert.ok(t.includes(`Item ${name}`), `the page isn't item "${name}"'s: ${t.slice(0, 300)}`);
  assert.match(t, new RegExp(`\\bpriority:?\\s+${p}\\b`, "i"), `the page doesn't show priority ${p}`);
});

const saysUnchanged = (world: object) => /\bpriority didn['’]t change\b/i.test(text(lastPage(world)));

Then(re(`the page says the priority didn't change`), function () {
  couldPick(this);
  assert.ok(saysUnchanged(this), `the page doesn't say the priority didn't change. It says: ${ctx(this).shown?.message ?? "nothing"}`);
});

Then(re(`the page no longer says the priority didn't change`), function () {
  couldPick(this);
  assert.ok(!saysUnchanged(this), "the page still says the priority didn't change");
});

// ---- a change sent without the picker ----

When(re(`"([^"]+)" sends the dashboard a change of item "([^"]+)"'s priority to (\\d+)`), long, async function (login: string, name: string, p: number) {
  const dash = p89(this).dash!;
  const r = await viaBff(dash, await browserOf(dash, login), "POST", `/bff/v1/items/${itemOf(this, name).id}/priority`, { priority: p });
  ctx(this).answer = { status: r.status, body: r.body };
});

Then(re(`the dashboard refuses the change, saying only the owner can change an item's priority`), function () {
  const a = ctx(this).answer;
  assert.ok(a, "no change was sent");
  assert.equal(a.status, 403, `the dashboard answered ${a.status}: ${a.body.slice(0, 300)}`);
  assert.match(String((JSON.parse(a.body) as { error?: unknown }).error), /\bonly (the|an) owner can change an item's priority\b/i);
});

// ---- the item's activity ----

type Change = { from: string | null; to: string | null; by: string | null };

/** The item's priority changes in the activity log, oldest first, each one also on the Activity page. */
async function priorityChanges(world: object, name: string): Promise<Change[]> {
  const c = p89(world);
  const r = await viaBff(c.dash!, await browserOf(c.dash!, c.login!), "GET", "/bff/v1/activity");
  assert.equal(r.status, 200, `the activity log answered ${r.status}: ${r.body.slice(0, 300)}`);
  const data = JSON.parse(r.body) as ActivityData;
  const events = data.events.filter((e) => e.external_id === itemOf(world, name).ext && e.kind === "priority");
  const page = await renderPage("activity", data);
  const rows = [...page.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => text(m[1]!)).filter((t) => t.includes(`Item ${name} priority`));
  assert.equal(rows.length, events.length, "the Activity page's rows for the item's priority changes");
  for (const [i, e] of events.entries()) {
    assert.ok(rows[i].includes(`from ${e.from} to ${e.to}`) && rows[i].includes(String(e.actor)), `the Activity page doesn't say who changed the priority from ${e.from} to ${e.to}: ${rows[i]}`);
  }
  return events.map((e) => ({ from: e.from, to: e.to, by: e.actor ?? null })).reverse();
}

Then(re(`item "([^"]+)"'s activity records one priority change, from (\\d+) to (\\d+) by "([^"]+)"`), long, async function (name: string, from: number, to: number, by: string) {
  couldPick(this);
  assert.deepEqual(await priorityChanges(this, name), [{ from: String(from), to: String(to), by }], `item "${name}"'s priority changes`);
});

Then(re(`item "([^"]+)"'s activity records these priority changes, oldest first:`), long, async function (name: string, table: { hashes(): Record<string, string>[] }) {
  couldPick(this);
  assert.deepEqual(await priorityChanges(this, name), table.hashes().map(({ from, to, by }) => ({ from, to, by })), `item "${name}"'s priority changes`);
});

Then(re(`item "([^"]+)"'s activity records no priority change`), long, async function (name: string) {
  assert.deepEqual(await priorityChanges(this, name), [], `item "${name}"'s priority changes`);
});

// ---- Floor ----

When(re(`"([^"]+)" opens Floor before the poller reads the board again`), long, async function (login: string) {
  const c = p89(this);
  await browserOf(c.dash!, login);
  c.login = login;
  c.html = await fetchPage(this, "/", login);
  c.status = 200;
});
