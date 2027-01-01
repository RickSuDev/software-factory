// Step definitions for features/pbi-1623-not-ready-items-on-hold-leave-waiting-on-you.feature.
//
// Every scenario runs PBI 89's control plane, its real handlers on a free port, on PBI 4's test database, with a fake
// board and a fake repo host, signed in as PBI 265's operator. PBI 430's items and its way of reading "Waiting on you",
// PBI 265's hold and release, PBI 89's tick and PBI 140's "the operator opens Floor" are reused. An item the feature
// names by number is that issue on the board: item 45 is issue #45.
//
// The contract these steps set up, which the code reads:
// - The on-hold line is one paragraph, a <p>, on the SPA's Floor. Its text starts "1 Not ready item is on hold" or
//   "N Not ready items are on hold", and it holds one link to the Run detail, /runs/{id}, of each item it counts and
//   of no other item, so it shows no "part of" link. It's no list item or table row, so it's never a row of a list.
// - With no Not ready item on hold, that wording is nowhere on Floor.
// - Floor is drawn from GET /v1/floor's answer, read through the BFF.
import { After, Before, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { inState } from "./pbi-265.steps.ts";
import { all, text, type El } from "./pbi-279.steps.ts";
import { ctx as p430, floorOf, listed, nameOf, RUN_LINK, runLinks } from "./pbi-430.steps.ts";
import { ctx as p89 } from "./pbi-89.steps.ts";
import { long, testDb } from "./pbi-8.steps.ts";

const WAITING = "Waiting on you";
const ON_HOLD_LINE = /^(\d+) Not ready (?:item is|items are) on hold\b/;
const ON_HOLD_WORDS = /\bNot ready items? (?:is|are) on hold\b/i;

const re = (s: string) => new RegExp(`^${s}$`);
const nums = (list: string) => [...list.matchAll(/\d+/g)].map((m) => m[0]);

Before({ tags: "@pbi-1623", ...long }, async function () {
  const d = await testDb();
  if (!d) return;
  await d.pool.query(`truncate item, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 1, review_capacity = 10, usage_paused_until = null");
  const w = this as Record<string, unknown>;
  p430(this).start = Date.now();
  p89(this).runTick = async (once) => {
    await once();
  };
  w.itemIs = (name: string, state: string) => inState(this, name, state);
  w.extByName = true;
  w.floorTree = () => floorOf(this).root;
  w.controlEnv = { ...process.env };
  p17(this).ticked = true;
  p17(this).now = new Date();
});

After({ tags: "@pbi-1623", ...long }, async function () {
  const c = p89(this);
  await c.close?.();
  if (c.server) {
    c.server.closeAllConnections();
    await new Promise<void>((resolve) => c.server!.close(() => resolve()));
  }
});

/** Floor's on-hold line, which it shows once. */
function onHoldLine(world: object): El {
  const found = all(floorOf(world).root).filter((e) => e.tag === "p" && ON_HOLD_LINE.test(text(e).trim()));
  assert.equal(found.length, 1, `Floor shows ${found.length} on-hold lines, not 1`);
  return found[0];
}

Then(re(`"Waiting on you" lists item ([0-9]+), and no other item`), function (n: string) {
  const got = listed(this, WAITING);
  assert.deepEqual(got, [n], `"${WAITING}" lists ${got.join(", ") || "nothing"}`);
});

Then(re(`Floor's on-hold line counts ([0-9]+) Not ready items?`), function (n: string) {
  const line = text(onHoldLine(this)).trim();
  assert.equal(ON_HOLD_LINE.exec(line)![1], n, `the on-hold line counts another number: ${line}`);
  assert.ok(line.startsWith(n === "1" ? "1 Not ready item is " : `${n} Not ready items are `), `the on-hold line is worded for another number: ${line}`);
});

Then(re(`Floor's on-hold line links to items? ([0-9]+(?:(?:, | and )[0-9]+)*), and to no other item`), function (list: string) {
  const got = runLinks(onHoldLine(this)).map((a) => nameOf(this, RUN_LINK.exec(a.attrs.href)![1]));
  assert.deepEqual(got.sort(), nums(list).sort(), `the on-hold line links to ${got.join(", ") || "no item"}`);
});

Then("Floor shows no on-hold line", function () {
  listed(this, WAITING); // Fails unless the page open is a Floor that shows its lists.
  const page = text(floorOf(this).root);
  assert.doesNotMatch(page, ON_HOLD_WORDS, "Floor still shows an on-hold line");
});
