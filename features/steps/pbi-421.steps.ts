// Step definitions for features/pbi-421-floor-usage-pause-notice.feature.
//
// Every scenario runs PBI 89's control plane, its real handlers on a free port, on PBI 4's test database, with a fake
// board and a fake repo host, signed in as PBI 265's operator. PBI 430's items, its way of reading "Production Line" and
// its "a client reads the API's Floor answer" are reused, and so are PBI 140's "the operator opens Floor", PBI 189's
// "the viewer's time zone is", PBI 364's `item {int} is InProgress` and PBI 712's clear of the usage pause, each through
// a hook on the world. An item the feature names by number is that issue on the board: item 61 is issue #61.
//
// The clock is a fake, at "2026-11-27 12:00" UTC until a step moves it. The API reads it as ApiDeps.now (through
// `apiNow`), the clear counts the pause as active by it, and the SPA's pages are rendered at it. So whether a pause is
// active is decided by the time handed in, never by the database's now() or the system clock.
//
// A usage pause is the WIP policy's `usage_paused_until`, as a cell's usage report sets it. Nothing sets it back to
// null when it runs out.
//
// The contract these steps set up, which the code reads:
// - GET /v1/floor's answer carries `usagePausedUntil`, as web/src/api.ts's FloorData has it: the time the pause ends as
//   an ISO time while that is later than the API's clock, and otherwise null. The key is always there.
// - The SPA's Floor draws the notice from that field alone, as one banner (role "alert" or "status"), before the
//   "Production Line" heading. Its text names the "usage pause" and says "No item starts until YYYY-MM-DD HH:MM", in the
//   viewer's time zone.
// - The banner holds an <a> to the Configuration page, PATHS.configuration.
// - With `usagePausedUntil` null, Floor says neither "usage pause" nor "no item starts" anywhere.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { PATHS } from "../../web/src/routes.ts";
import { renderPage } from "../support/split-services.ts";
import { ctx as itemCtx } from "./pbi-131.steps.ts";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { ctx as configCtx, settingRow } from "./pbi-175.steps.ts";
import { browserOf, openSpa, viaBff } from "./pbi-19.steps.ts";
import { newItem, inState } from "./pbi-265.steps.ts";
import { all, banners, parse, text, type El } from "./pbi-279.steps.ts";
import { ctx as p430, floorOf } from "./pbi-430.steps.ts";
import { ctx as p89 } from "./pbi-89.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";
import type { ItemState } from "../../src/core/states.ts";

const LINE = "Production Line";
const START = "2026-11-27 12:00";

const pool = () => need().pool;
const re = (s: string) => new RegExp(`^${s}$`);
const TIME = `"(\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d)"`;

/** A time the feature names in UTC, "2026-11-27 15:30". */
function utc(when: string): Date {
  const t = new Date(`${when.replace(" ", "T")}:00Z`);
  assert.ok(!Number.isNaN(t.getTime()), `"${when}" isn't a time`);
  return t;
}

type Ctx = { now: Date };

function ctx(world: object): Ctx {
  const w = world as { pbi421?: Ctx };
  w.pbi421 ??= { now: utc(START) };
  return w.pbi421;
}

const zoneOf = (world: object) => itemCtx(world).viewerZone ?? "UTC";

Before({ tags: "@pbi-421", ...long }, async function () {
  const d = await testDb();
  if (!d) return;
  await d.pool.query(`truncate item, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 1, review_capacity = 10, usage_paused_until = null");
  const w = this as Record<string, unknown>;
  w.apiNow = () => ctx(this).now;
  w.numberedIs = async (n: number, state: string) => {
    if (state === "InProgress") await inState(this, String(n), state);
    else await newItem(this, String(n), state as ItemState);
  };
  w.extByName = true;
  w.openFloor = () => openFloor(this);
  w.controlEnv = {};
  p17(this).ticked = true;
  p17(this).now = ctx(this).now;
});

After({ tags: "@pbi-421", ...long }, async function () {
  const c = p89(this);
  await c.close?.();
  if (!c.server) return;
  c.server.closeAllConnections();
  await new Promise<void>((resolve) => c.server!.close(() => resolve()));
  await pool().query("update wip_policy set usage_paused_until = null");
});

// ---- the clock and the pause ----

async function pauseUntil(when: string | null): Promise<void> {
  const r = await pool().query("update wip_policy set usage_paused_until = $1", [when === null ? null : utc(when)]);
  assert.equal(r.rowCount, 1, "the factory has no one WIP policy");
}

Given(re(`a usage pause that ends at ${TIME} UTC`), long, async function (when: string) {
  await pauseUntil(when);
});

Given("the factory has no usage pause", long, async function () {
  await pauseUntil(null);
});

When(re(`a usage pause begins that ends at ${TIME} UTC`), long, async function (when: string) {
  await pauseUntil(when);
});

When(re(`the usage pause's end moves to ${TIME} UTC`), long, async function (when: string) {
  await pauseUntil(when);
});

When(re(`the clock reaches ${TIME} UTC`), function (when: string) {
  const to = utc(when);
  assert.ok(to > ctx(this).now, `the clock is already past "${when}"`);
  ctx(this).now = to;
});

// ---- opening Floor ----

/** Opens the SPA's Floor as the signed-in operator, through the BFF, in the viewer's zone at the scenario's time. */
async function openFloor(world: object): Promise<void> {
  const c = p89(world);
  assert.ok(c.dash && c.login, "the operator isn't signed in through the BFF");
  const r = await viaBff(c.dash, await browserOf(c.dash, c.login), "GET", "/bff/v1/floor");
  assert.equal(r.status, 200, `Floor answered ${r.status}: ${r.body.slice(0, 300)}`);
  p430(world).spa = parse(await renderPage("floor", JSON.parse(r.body), { zone: zoneOf(world), now: ctx(world).now }));
}

When("the SPA's Floor is drawn from that answer", long, async function () {
  const answer = p430(this).answer;
  assert.ok(answer, "no client read the API's Floor answer");
  p430(this).spa = parse(await renderPage("floor", answer, { zone: zoneOf(this), now: ctx(this).now }));
});

// ---- the notice ----

const NOTICE = /\busage pause\b|\bno item starts\b/i;

/** Floor's usage pause notice, the one banner that speaks of it. */
function notice(world: object): El {
  const got = banners(floorOf(world).root);
  const found = got.filter((b) => NOTICE.test(text(b)));
  assert.equal(found.length, 1, `Floor shows ${found.length} usage pause notices. Its banners: ${JSON.stringify(got.map(text))}`);
  return found[0];
}

Then(re(`Floor shows a usage pause notice saying no item starts until ${TIME}`), function (when: string) {
  const t = text(notice(this));
  assert.match(t, /\busage pause\b/i, `the notice doesn't name the usage pause: ${t}`);
  assert.ok(t.toLowerCase().includes(`no item starts until ${when}`), `the notice doesn't say no item starts until ${when}: ${t}`);
});

Then("Floor shows no usage pause notice", function () {
  const t = text(floorOf(this).root);
  assert.ok(t.includes(LINE), `Floor didn't open: ${t.slice(0, 300)}`);
  const m = NOTICE.exec(t);
  assert.ok(!m, `Floor still speaks of a usage pause: ${t.slice(Math.max(0, (m?.index ?? 0) - 100), (m?.index ?? 0) + 200)}`);
});

Then(`the usage pause notice is above "${LINE}"`, function () {
  const n = notice(this);
  const page = all(floorOf(this).root);
  const heading = page.findIndex((e) => /^h[1-6]$/.test(e.tag) && text(e) === LINE);
  assert.ok(heading >= 0, `Floor has no "${LINE}" heading`);
  assert.ok(page.indexOf(n) < heading, `the usage pause notice comes after the "${LINE}" heading`);
});

// ---- the way to the Configuration page ----

const configurationLink = (n: El) => all(n).find((e) => e.tag === "a" && e.attrs.href === PATHS.configuration);

Then("the usage pause notice holds a link to the Configuration page", function () {
  const n = notice(this);
  const link = configurationLink(n);
  assert.ok(link, `the notice has no link to ${PATHS.configuration}: ${text(n)}`);
  assert.ok(text(link), "the notice's link to the Configuration page has no text");
});

When("the operator follows the usage pause notice's link", long, async function () {
  assert.ok(configurationLink(notice(this)), "the notice has no link to follow");
  const c = p89(this);
  const opened = await openSpa(c.dash!, await browserOf(c.dash!, c.login!), "configuration", "/bff/v1/configuration");
  const page = configCtx(this);
  page.status = opened.status;
  page.page = opened.page;
});

Then("the Configuration page they reach has a button to clear the usage pause", function () {
  const row = settingRow(configCtx(this), "runtime", "usage pause").html;
  const form = /<form\b[^>]*>([\s\S]*?)<\/form>/i.exec(row)?.[1];
  assert.ok(form, "the usage pause row has no form");
  assert.match(form, /\bvalue="usage_pause"/, "the usage pause row's form doesn't name the usage pause");
  const buttons = [...form.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gi)].map((m) => m[1]);
  assert.ok(buttons.some((b) => /\bclear\b/i.test(b)), `the usage pause row has no button to clear it: ${JSON.stringify(buttons)}`);
});

// ---- the API's answer ----

/** The answer's own `usagePausedUntil`, which must be there, null or not. */
function answered(world: object): unknown {
  const a = p430(world).answer;
  assert.ok(a, "no client read the API's Floor answer");
  assert.ok(Object.hasOwn(a, "usagePausedUntil"), `the answer carries no usagePausedUntil: its keys are ${Object.keys(a).join(", ")}`);
  return a.usagePausedUntil;
}

Then(re(`the answer gives ${TIME} UTC as the time the usage pause ends`), function (when: string) {
  assert.equal(answered(this), utc(when).toISOString(), "the answer gives another time the usage pause ends");
});

Then("the answer carries the time the usage pause ends as null", function () {
  assert.equal(answered(this), null, "the answer gives a time the usage pause ends");
});
