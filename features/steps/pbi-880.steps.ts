// Step definitions for features/pbi-880-proposed-rewrite-rules-section-holds-against-main.feature.
//
// Everything runs on PBI 439's harness, itself on PBI 395's: item "512" a person wrote, the repo's dor.md, the fake
// board and repo host, the scripted readiness judge, the coding model as PBI 12's `split` agent, the API's item page and
// its rewrite acceptance. So PBI 439's "the readiness judge fails item ... on ... because ...", "item ... has (no)
// proposed rewrite", "... sends an acceptance of ...", "the acceptance is refused" and its acceptance on the item page,
// PBI 395's "on main, ..." rules, "the readiness check checks item ...", "... opens item ...'s item page" and its
// rule-change approval Thens, and PBI 149's "the board item has a new readiness comment saying ..." all read the same
// item. On top of it:
// - The coding model's rewrite is PBI 439's body naming "the checkout page", then a "## Changes the factory's rules"
//   section with the scenario's entries, each written as PBI 395's are: a "### Spec §N" or "### <path>" heading, then
//   "**Before**" and "**After**", each followed by its text as a "> " quote.
// - "On main, the file ... holds the rule it quotes" puts the entry's Before in that file on main, as PBI 395's factory
//   repo serves a policy file, so only the path decides whether the entry may stand.
//
// The contract these steps set up, which the code reads: the readiness check holds the proposed body's rules section to
// main with the same check it holds an item's own to, and keeps no proposal (proposedRewrites in src/store/rewrites.ts)
// when an entry fails it. The readiness comment for that check then doesn't say a rewrite is proposed.
import { DataTable, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { polled, ctx as pollCtx } from "./pbi-12.steps.ts";
import { text } from "./pbi-189.steps.ts";
import { html, item, named, rulesAt, ctx as ctx395 } from "./pbi-395.steps.ts";
import { fresh, REWRITE, saysProposed, willRewrite } from "./pbi-439.steps.ts";
import { long } from "./pbi-8.steps.ts";

const RULES_HEADING = "## Changes the factory's rules";
const NO_SCREEN = "No screen is named";
/** Each place's After when the scenario names none. */
const AFTERS: Record<string, string> = {
  spec: "A lease lasts five minutes and the worker renews it every thirty seconds.",
  policy: "The item fits half a Sprint.",
  file: "No Before is held to main.",
};
/** The Before an entry for another path quotes, when the scenario names none. */
const FILE_BEFORE = "Every Before is held to main.";

type Kind = keyof typeof AFTERS;
type Entry = { kind: Kind; place: string; before: string; after: string };

type Ctx = { entries: Entry[] };

function ctx(world: object): Ctx {
  const w = world as { pbi880?: Ctx };
  w.pbi880 ??= { entries: [] };
  return w.pbi880;
}

function heading(e: Entry): string {
  return e.kind === "spec" ? `### Spec ${e.place}` : `### ${e.place}`;
}

/** The rewrite: PBI 439's body naming the checkout page, then a rules section with `entries`. */
function rewriteWith(world: object, entries: Entry[]): void {
  ctx(world).entries = entries;
  const rules = entries.map((e) => `${heading(e)}\n\n**Before**\n> ${e.before}\n\n**After**\n> ${e.after}\n`).join("\n");
  willRewrite(world, `${REWRITE}\n\n${RULES_HEADING}\n\n${rules}`);
}

/** A table's `place` cell: `spec section "§6"`, `policy file "policy/dor.md"` or `file "src/gate/readiness.ts"`. */
function placeOf(cell: string): { kind: Kind; place: string } {
  const m = /^(spec section|policy file|file)\s+"([^"]+)"$/.exec(cell.trim());
  assert.ok(m, `the place "${cell}" names no spec section, policy file or file`);
  const kind: Kind = m[1] === "spec section" ? "spec" : m[1] === "policy file" ? "policy" : "file";
  return { kind, place: m[2] };
}

// ---- the coding model's rewrite ----

Given("the coding model will rewrite item {string}'s body with a rules section changing spec section {string} from the Before {string}", function (e: string, place: string, before: string) {
  named(this, e);
  rewriteWith(this, [{ kind: "spec", place, before, after: AFTERS.spec }]);
});

Given("the coding model will rewrite item {string}'s body with a rules section changing the policy file {string} from the Before {string}", function (e: string, path: string, before: string) {
  named(this, e);
  rewriteWith(this, [{ kind: "policy", place: path, before, after: AFTERS.policy }]);
});

Given("the coding model will rewrite item {string}'s body with a rules section changing the file {string}", function (e: string, path: string) {
  named(this, e);
  rewriteWith(this, [{ kind: "file", place: path, before: FILE_BEFORE, after: AFTERS.file }]);
});

Given("the coding model will rewrite item {string}'s body with a rules section with these entries:", function (e: string, table: DataTable) {
  named(this, e);
  rewriteWith(this, table.hashes().map((r) => ({ ...placeOf(r.place), before: r.before, after: r.after })));
});

Given("the coding model will rewrite item {string}'s body to name {string} with no {string} section", function (e: string, screen: string, h: string) {
  named(this, e);
  assert.equal(h, RULES_HEADING);
  assert.equal(screen, "the checkout page", "PBI 439's rewrite names the checkout page");
  ctx(this).entries = [];
  willRewrite(this, REWRITE);
});

Given("on main, the file {string} holds the rule it quotes as its Before word for word", function (path: string) {
  const entry = ctx(this).entries.find((x) => x.place === path);
  assert.ok(entry, `the rewrite's rules section has no entry for ${path}`);
  rulesAt(ctx395(this), "main").set(path, entry.before);
});

// ---- the readiness comment ----

async function readinessComments(world: object): Promise<string[]> {
  polled(pollCtx(world));
  const all = await fresh(world);
  assert.ok(all.length > 0, `item ${item(world).ext} has no new readiness comment`);
  return all;
}

Then("the board item has a new readiness comment that doesn't say a rewrite is proposed for the owner to accept", long, async function () {
  const all = await readinessComments(this);
  const offering = all.filter(saysProposed);
  assert.equal(offering.length, 0, `a new readiness comment says a rewrite is proposed for the owner to accept:\n${offering.join("\n---\n")}`);
});

Then("that readiness comment doesn't say a rewrite is proposed for the owner to accept", long, async function () {
  const all = (await readinessComments(this)).filter((c) => c.includes(NO_SCREEN));
  assert.ok(all.length > 0, `no new readiness comment says "${NO_SCREEN}"`);
  const offering = all.filter(saysProposed);
  assert.equal(offering.length, 0, `the readiness comment says a rewrite is proposed for the owner to accept:\n${offering.join("\n---\n")}`);
});

// ---- the item page ----

Then("the item page shows no proposed rewrite", function () {
  const page = ctx395(this).page;
  assert.ok(page, "no item page was opened");
  assert.equal(page.status, 200, `the item page answered ${page.status}: ${page.html.slice(0, 200)}`);
  const headings = [...html(this).matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].map((m) => text(m[1]));
  assert.ok(!headings.includes("Proposed rewrite"), `the item page shows a "Proposed rewrite" section: ${text(html(this)).slice(0, 600)}`);
});
