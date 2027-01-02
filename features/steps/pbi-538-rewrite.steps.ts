// Step definitions for features/pbi-538-proposed-rewrite-rules-section-goes-back.feature.
//
// Everything runs on PBI 439's harness, itself on PBI 395's: the item "dana" wrote, the fake board and repo host, the
// readiness judge scripted per version of the item's text, and the real poller on the test database. PBI 439's "item ...
// has (no) proposed rewrite" and PBI 880's readiness comment step read the same item, and the Background's repo and
// rules on main are set by pbi-538-split.steps.ts, whose feature shares them. On top of it:
// - The coding model answers a request that carries the item, as features/support/pbi-538-drafts.ts reads it, with
//   {"body": ...}. The rewrite "went back" each time a request carried the item with a body the scenario gave a fault.
// - A readiness round is one time PBI 439's judge was asked.
import { Before, BeforeStep, DataTable, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { AgentArgs, AgentResult } from "../../src/agent/run.ts";
import { proposedRewrites } from "../../src/store/rewrites.ts";
import {
  assertEntries, assertReason, carried, COUNTS_CHILDREN, entryFor, faultyEntry, GREEN_RULE, holds, names, quotedEntry, RULES_CRITERION,
  saysImplementsNothing, TODO, withRules, type Rule,
} from "../support/pbi-538-drafts.ts";
import { ctx as pollCtx, polled } from "./pbi-12.steps.ts";
import { ctx as ctx395, item, named } from "./pbi-395.steps.ts";
import { ctx as ctx439 } from "./pbi-439.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

type Ctx = { change: Rule[]; faulty?: string; corrected?: string };

function ctx(world: object): Ctx {
  const w = world as { pbi538Rewrite?: Ctx };
  w.pbi538Rewrite ??= { change: [] };
  return w.pbi538Rewrite;
}

const FEATURE = "pbi-538-proposed-rewrite-rules-section-goes-back.feature";
const LEAD = "A split parent closes by itself once its work is finished. It implements spec §6.";

Before({ tags: "@pbi-538", ...long }, async function ({ pickle }) {
  if (!pickle.uri.endsWith(FEATURE)) return;
  const d = await testDb();
  assert.ok(d, "src/store/test-db.ts doesn't exist");
  await d.pool.query('truncate item, event, backlog_source, repo, "user", override cascade');
});

// PBI 439's "item ... has a proposed rewrite" is both a Given and a Then, and asks which it is.
BeforeStep({ tags: "@pbi-538" }, function ({ pickleStep }) {
  const k = (this as { pbi439?: { stepType?: string } }).pbi439;
  if (k) k.stepType = pickleStep.type;
});

// ---- the item and the judge ----

Given("item {string} changes how a split parent counts its children as Done", function (e: string) {
  named(this, e);
  ctx395(this).lead = "A split parent should count a child closed by hand as Done, so it doesn't stay open.\n";
  ctx(this).change = COUNTS_CHILDREN;
});

Given("item {string} changes what the Green stage does in the spec's stage table", function (e: string) {
  named(this, e);
  ctx395(this).lead = "Green should also clear the lint errors its code leaves.\n";
  ctx(this).change = [GREEN_RULE];
});

function failsRules(world: object, e: string, sections: string[]): void {
  named(world, e);
  ctx439(world).scripts.original = {
    fails: [{ line: RULES_CRITERION, reason: `The item changes ${sections.join(" and ")} and has no section saying so.` }], credential: false, rules: sections,
  };
}

Given("the readiness judge fails item {string} on its missing rules section, naming spec sections {string} and {string}", function (e: string, a: string, b: string) {
  failsRules(this, e, [a, b]);
});

Given("the readiness judge fails item {string} on its missing rules section, naming spec section {string}", function (e: string, a: string) {
  failsRules(this, e, [a]);
});

// ---- the coding model ----

function rewrite(world: object, prompt: string): string {
  const c = ctx(world);
  const of = carried(prompt);
  if (of?.title !== item(world).title) return JSON.stringify({ children: [] });
  const wentBack = c.faulty !== undefined && holds(of.body, c.faulty);
  return JSON.stringify({ body: wentBack ? c.corrected ?? c.faulty : c.faulty ?? withRules(LEAD, c.change.map((r) => quotedEntry(prompt, r))) });
}

Given("the coding model writes {string} for a Before whose rule's text its request doesn't give it", function (placeholder: string) {
  assert.equal(placeholder, TODO);
  const k = ctx439(this);
  const split = pollCtx(this).split;
  assert.ok(split, "PBI 439's coding model isn't installed");
  split.agent = async (a: AgentArgs): Promise<AgentResult> => {
    k.requests.push(a);
    return { ok: true, text: rewrite(this, a.prompt), costUsd: 0, tokensIn: 0, tokensOut: 0, model: a.model, limit: null, usage: null, transcript: "" };
  };
});

Given(/^the coding model's first rewrite of item "([^"]*)" has (an? .+)$/, function (e: string, fault: string) {
  named(this, e);
  ctx(this).faulty = withRules(LEAD, [faultyEntry(fault)]);
});

Given("the coding model's first rewrite of item {string} names only an issue, and no plan task or spec section", function (e: string) {
  named(this, e);
  ctx(this).faulty = "A split parent closes by itself once its work is finished, as #426 asks.";
});

Given("the coding model corrects the rewrite of item {string} when it goes back", function (e: string) {
  named(this, e);
  const c = ctx(this);
  assert.ok(c.faulty, "the first rewrite has no fault to correct");
  const lead = "A split parent closes by itself after its last child does. It implements spec §6.";
  c.corrected = withRules(lead, c.faulty.includes("###") ? [entryFor(GREEN_RULE)] : []);
});

Given("the coding model leaves the rewrite of item {string} as it was when it goes back", function (e: string) {
  named(this, e);
  assert.ok(ctx(this).faulty, "the first rewrite has no fault to leave");
  ctx(this).corrected = undefined;
});

// ---- what went back, and what is proposed ----

function wentBackOnce(world: object, e: string, what: string, test: (reason: string) => boolean): void {
  const it = named(world, e);
  polled(pollCtx(world));
  const { faulty } = ctx(world);
  assert.ok(faulty, "the first rewrite has no fault");
  const backs = ctx439(world).requests.map((a) => a.prompt).filter((p) => {
    const of = carried(p);
    return of?.title === it.title && holds(of.body, faulty);
  });
  assert.equal(backs.length, 1, `the rewrite of item ${e} went back to the coding model ${backs.length} times`);
  assertReason(backs[0], what, test);
}

Then("the rewrite of item {string} went back to the coding model once, with a reason that names {string}", function (e: string, heading: string) {
  wentBackOnce(this, e, `names ${heading}`, (r) => names(r, heading));
});

Then("the rewrite of item {string} went back to the coding model once, with a reason that says the item names nothing it implements", function (e: string) {
  wentBackOnce(this, e, "says the item names nothing it implements", saysImplementsNothing);
});

async function proposal(world: object): Promise<string> {
  polled(pollCtx(world));
  const all = await proposedRewrites(need().pool, item(world).id);
  assert.equal(all.length, 1, `item ${item(world).ext} has ${all.length} proposed rewrites`);
  return all[0].body;
}

Then("that rewrite's rules section has exactly these entries, each with an After:", long, async function (table: DataTable) {
  assertEntries(await proposal(this), table.hashes() as { heading: string; before: string }[]);
});

Then("item {string}'s proposed rewrite is the corrected one", long, async function (e: string) {
  named(this, e);
  const { corrected } = ctx(this);
  assert.ok(corrected, "no corrected rewrite was written");
  const body = await proposal(this);
  assert.ok(holds(body, corrected), `the proposed rewrite isn't the corrected one:\n${body}`);
});

Then("exactly one readiness round is recorded for item {string}, on the text {string} wrote", function (e: string, who: string) {
  named(this, e);
  polled(pollCtx(this));
  const k = ctx439(this);
  assert.equal(k.author, who);
  assert.deepEqual(k.asks.map((a) => a.version), ["original"], "the versions of the item's text the readiness judge was asked about");
});
