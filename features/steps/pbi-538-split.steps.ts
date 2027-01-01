// Step definitions for features/pbi-538-split-child-rules-section-checked-before-readiness.feature, and the two
// Background steps it shares with features/pbi-538-proposed-rewrite-rules-section-goes-back.feature.
//
// The board, the parent, its split and the poll are PBI 144's harness, with the factory's repo as PBI 395 serves it. On
// top of it:
// - The coding model answers a request that carries a child, as features/support/pbi-538-drafts.ts reads it, with
//   {"body": ...}, and any other request with the Background's split, each child's body as the scenario has it written.
// - A child "went back" each time a request carried it with a body the scenario wrote with a fault.
// - The readiness judge passes every line, but where a scenario says it fails one, and names the rules a scenario says
//   it finds. A readiness round is one time it was asked, kept with the body it was asked about.
import { DataTable, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { FactoryItem } from "../../src/adapters/types.ts";
import type { AgentArgs, AgentResult } from "../../src/agent/run.ts";
import { SPLIT_HEADING, type SplitChild } from "../../src/gate/split.ts";
import { parseCriteria, type Policy } from "../../src/policy/policy.ts";
import {
  assertEntries, assertNoSection, assertReason, carried, COUNTS_CHILDREN, entryFor, faultyEntry, GREEN_RULE, holds, listsWhatAStageDoes,
  names, ownText, quotedEntry, RULES_CRITERION, saysCountingIsARule, saysImplementsNothing, saysNotARule, withRules, type Rule,
} from "../support/pbi-538-drafts.ts";
import { ctx as ctx144, poll, polled, replaceItem } from "./pbi-144.steps.ts";
import { ctx as ruleCtx, factoryRepo, rulesAt, WAITS } from "./pbi-395.steps.ts";
import { namesBefore } from "./pbi-444.steps.ts";

type Script = {
  change: Rule[];
  takes: (own: string, r: Rule) => boolean;
  /** The body the child is first written with, or a filed child's first rewrite, when it has a fault. */
  faulty?: string;
  /** The body the coding model answers with when the faulty one goes back. */
  corrected?: string;
  /** The fault is in the rewrite of the filed child, not in the child as the split proposes it. */
  inRewrite: boolean;
  /** The rules the judge finds the child changes. */
  found: string[];
  /** The dor.md line the judge fails the filed child on, the next time it's asked. */
  failNext?: string;
};
type Ctx = { scripts: Map<string, Script>; asks: { title: string; externalId: string; body: string }[] };

function ctx(world: object): Ctx {
  const w = world as { pbi538Split?: Ctx };
  w.pbi538Split ??= { scripts: new Map(), asks: [] };
  return w.pbi538Split;
}

function script(world: object, title: string): Script {
  const c = ctx(world);
  let s = c.scripts.get(title);
  if (!s) c.scripts.set(title, (s = { change: [], takes: () => true, inRewrite: false, found: [] }));
  return s;
}

/** The one child a scenario's change is to. */
function changed(world: object): Script {
  const s = [...ctx(world).scripts.values()].filter((x) => x.change.length > 0);
  assert.equal(s.length, 1, "no one child changes a rule");
  return s[0];
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---- the Background, shared with the proposed rewrite's ----

Given("{string} is the factory's own repo, and its Definition of Ready has these criteria:", function (name: string, table: DataTable) {
  const md = `# Definition of Ready\n\n${table.hashes().map((r) => `- [ ] ${r.text}`).join("\n")}\n`;
  const rules = ruleCtx(this);
  if ((this as { pbi144?: unknown }).pbi144) {
    const c = ctx144(this);
    assert.equal(name, c.repo);
    c.dor = md;
    const main = factoryRepo(rules);
    c.gateExtras = { ...c.gateExtras, factoryRules: (path: string) => main.readFile("main", path) };
    return;
  }
  // PBI 395's board gives the item's repo this dor.md, kept where PBI 348's step keeps it.
  rules.repo = name;
  (this as { pbi348?: { dor: Policy } }).pbi348 = { dor: { name: "dor", source: "repo", sha: "pbi-538-dor", text: md, criteria: parseCriteria(md) } };
});

Given("on main, the spec holds these rules:", function (table: DataTable) {
  const main = rulesAt(ruleCtx(this), "main");
  for (const r of table.hashes()) main.set(r.section, `${main.get(r.section) ?? ""}<p>${escapeHtml(r.rule)}</p>\n`);
});

// ---- the readiness judge ----

Given("the readiness judge passes every child it is asked about on every line", function () {
  const c = ctx144(this);
  const k = ctx(this);
  c.judgeOverride = async (item: FactoryItem, dor: Policy) => {
    k.asks.push({ title: item.title, externalId: item.externalId, body: item.body });
    const s = k.scripts.get(item.title);
    const failed = c.filed.some((i) => i.externalId === item.externalId) ? s?.failNext : undefined;
    if (s && failed) s.failNext = undefined;
    const verdicts = dor.criteria.map((cr) => JSON.stringify(cr.text === failed
      ? { index: cr.index, status: "failed", reason: "It changes spec §6 and has no such section." } : { index: cr.index, status: "passed", reason: "ok" }));
    return [...verdicts, JSON.stringify({ flags: [], oversized: c.oversized && item.externalId === c.parentId, rules: s?.found ?? [] })].join("\n");
  };
});

Given("the readiness judge finds that child {string} changes spec sections {string} and {string}", function (title: string, a: string, b: string) {
  script(this, title).found = [a, b];
});

Given("the readiness judge now fails child {string} once, on {string}", function (title: string, line: string) {
  assert.equal(line, RULES_CRITERION);
  const s = script(this, title);
  s.failNext = line;
  s.found = ["§6"];
});

// ---- the coding model ----

function proposed(world: object): SplitChild[] {
  return (JSON.parse(ctx144(world).reply) as { children: SplitChild[] }).children;
}

function proposedBody(world: object, title: string): string {
  const child = proposed(world).find((ch) => ch.title === title);
  assert.ok(child, `the split has no child "${title}"`);
  return child.body;
}

/** The body the coding model writes for child `title`, going by what `prompt` tells it. */
function written(world: object, title: string, prompt: string): string {
  const s = ctx(world).scripts.get(title);
  const own = ownText(prompt);
  return withRules(proposedBody(world, title), (s?.change ?? []).filter((r) => s!.takes(own, r)).map((r) => quotedEntry(prompt, r)));
}

function answer(world: object, prompt: string): string {
  const of = carried(prompt);
  const s = of && ctx(world).scripts.get(of.title);
  if (of && proposed(world).some((ch) => ch.title === of.title)) {
    const wentBack = s?.faulty !== undefined && holds(of.body, s.faulty);
    return JSON.stringify({ body: wentBack ? s.corrected ?? s.faulty : s?.faulty ?? written(world, of.title, prompt) });
  }
  const children = proposed(world).map((ch) => {
    const k = ctx(world).scripts.get(ch.title);
    return { ...ch, body: k?.faulty !== undefined && !k.inRewrite ? k.faulty : written(world, ch.title, prompt) };
  });
  return JSON.stringify({ children });
}

Given("the coding model quotes a Before only from the rule's text its request gives it", function () {
  const c = ctx144(this);
  c.agentOverride = async (a: AgentArgs): Promise<AgentResult> => {
    c.requests.push(a);
    return { ok: true, text: answer(this, a.prompt), costUsd: 0, tokensIn: 0, tokensOut: 0, model: a.model, limit: null, usage: null, transcript: "" };
  };
});

Given("child {string} changes how a split parent counts its children as Done", function (title: string) {
  script(this, title).change = COUNTS_CHILDREN;
});

Given("child {string} changes what the Green stage does in the spec's stage table", function (title: string) {
  script(this, title).change = [GREEN_RULE];
});

Given("child {string} changes the rule {string} in spec section {string}", function (title: string, rule: string, section: string) {
  script(this, title).change = [{ heading: `Spec ${section}`, rule }];
});

Given("the coding model takes that for a change to the factory's rules only when its request says it is one", function () {
  changed(this).takes = saysCountingIsARule;
});

Given("the coding model takes that for a change to the factory's rules only when its request lists what a stage does as one", function () {
  changed(this).takes = listsWhatAStageDoes;
});

Given("the coding model adds an entry for it unless its request says a change to spec section {string} changes none of the factory's rules", function (section: string) {
  const s = changed(this);
  assert.deepEqual(s.change.map((r) => r.heading), [`Spec ${section}`]);
  s.takes = (own) => !saysNotARule(own, section);
});

const firstLead = (world: object, title: string) => `${title} at once, for ${ctx144(world).parentTitle}. Implements spec §6.`;

Given(/^child "([^"]*)" is first written with (an? .+)$/, function (title: string, fault: string) {
  script(this, title).faulty = withRules(firstLead(this, title), [faultyEntry(fault)]);
});

Given("child {string} is first written naming only its parent issue, and no plan task or spec section", function (title: string) {
  const c = ctx144(this);
  script(this, title).faulty = `${title} at once, for #${c.parentId}, ${c.parentTitle}.`;
});

Given("the coding model's rewrite of child {string} has a Before for {string} that isn't on main", function (title: string, heading: string) {
  const s = script(this, title);
  s.faulty = withRules(firstLead(this, title), [faultyEntry(`a Before for "${heading}" that isn't on main`)]);
  s.inRewrite = true;
});

function correct(world: object, s: Script, title: string): void {
  assert.ok(s.faulty, `child "${title}" has no fault to correct`);
  const lead = `${title} once their children are Done, for ${ctx144(world).parentTitle}. Implements spec §6.`;
  s.corrected = withRules(lead, s.faulty.includes("###") ? [entryFor(GREEN_RULE)] : []);
}

Given("the coding model corrects child {string} when it goes back", function (title: string) {
  correct(this, script(this, title), title);
});

Given("the coding model corrects that rewrite when it goes back", function () {
  const found = [...ctx(this).scripts].filter(([, s]) => s.inRewrite);
  assert.equal(found.length, 1, "no one child's rewrite has a fault");
  correct(this, found[0][1], found[0][0]);
});

Given("the coding model leaves child {string} as it was when it goes back", function (title: string) {
  assert.ok(script(this, title).faulty, `child "${title}" has no fault to leave`);
  script(this, title).corrected = undefined;
});

// ---- between polls ----

Given("the factory has polled the backlog once and filed both children", async function () {
  const c = ctx144(this);
  await poll(c);
  assert.deepEqual(c.errors, [], "the poll raised an error");
  assert.equal(c.filed.length, 2, "the split wasn't filed");
});

When("the owner adds the label {string} to child {string}, if it was filed", async function (label: string, title: string) {
  const c = ctx144(this);
  for (const i of c.filed.filter((f) => f.title === title)) {
    await replaceItem(c, i.externalId, (fi) => ({ labels: fi.labels.includes(label) ? fi.labels : [...fi.labels, label] }));
  }
});

// ---- what went back ----

/** Each request that carried child `title` with the body its scenario wrote with a fault. */
function backs(world: object, title: string): string[] {
  const c = ctx144(world);
  polled(c);
  const { faulty } = script(world, title);
  assert.ok(faulty, `no step wrote child "${title}" with a fault`);
  return c.requests.map((a) => a.prompt).filter((p) => {
    const of = carried(p);
    return of?.title === title && holds(of.body, faulty);
  });
}

function wentBackOnce(world: object, title: string, what: string, test: (reason: string) => boolean): void {
  const all = backs(world, title);
  assert.equal(all.length, 1, `child "${title}" went back to the coding model ${all.length} times`);
  assertReason(all[0], what, test);
}

Then("child {string} went back to the coding model once, with a reason that names {string}", function (title: string, heading: string) {
  wentBackOnce(this, title, `names ${heading}`, (r) => names(r, heading));
});

Then("the rewrite of child {string} went back to the coding model once, with a reason that names {string}", function (title: string, heading: string) {
  wentBackOnce(this, title, `names ${heading}`, (r) => names(r, heading));
});

Then("child {string} went back to the coding model once, with a reason that says the item names nothing it implements", function (title: string) {
  wentBackOnce(this, title, "says the item names nothing it implements", saysImplementsNothing);
});

Then("child {string} never went back to the coding model", function (title: string) {
  const c = ctx144(this);
  polled(c);
  assert.equal(c.requests.filter((a) => carried(a.prompt)?.title === title).length, 0, `the coding model was asked about child "${title}" again`);
});

// ---- the readiness rounds ----

function roundsOn(world: object, title: string, which: "faulty" | "corrected"): number {
  polled(ctx144(world));
  const body = script(world, title)[which];
  assert.ok(body, `child "${title}" has no ${which} body`);
  return ctx(world).asks.filter((a) => a.title === title && holds(a.body, body)).length;
}

Then("no readiness round is recorded for child {string} as first written", function (title: string) {
  assert.equal(roundsOn(this, title, "faulty"), 0, `the readiness rounds on child "${title}" as first written`);
});

Then("exactly one readiness round is recorded for child {string} as corrected", function (title: string) {
  assert.equal(roundsOn(this, title, "corrected"), 1, `the readiness rounds on child "${title}" as corrected`);
});

Then("no readiness round is recorded for the rewrite that failed the check", function () {
  const [title] = [...ctx(this).scripts].find(([, s]) => s.inRewrite) ?? [];
  assert.ok(title, "no child's rewrite has a fault");
  assert.equal(roundsOn(this, title, "faulty"), 0, `the readiness rounds on the first rewrite of child "${title}"`);
});

// ---- the filed children ----

async function filed(world: object, title: string): Promise<FactoryItem> {
  const c = ctx144(world);
  polled(c);
  const found = c.filed.filter((i) => i.title === title);
  assert.equal(found.length, 1, `child "${title}" was filed ${found.length} times`);
  const item = await c.fake.adapter.getItem(found[0].externalId);
  assert.ok(item);
  return item;
}

Then("the rules section of filed child {string} has exactly these entries, each with an After:", async function (title: string, table: DataTable) {
  assertEntries((await filed(this, title)).body, table.hashes() as { heading: string; before: string }[]);
});

Then("filed child {string} has no {string} section", async function (title: string, heading: string) {
  assertNoSection((await filed(this, title)).body, heading);
});

async function holdsCorrected(world: object, title: string): Promise<void> {
  const { corrected } = script(world, title);
  assert.ok(corrected, `child "${title}" has no corrected text`);
  const { body } = await filed(world, title);
  assert.ok(holds(body, corrected), `child "${title}"'s issue doesn't hold the corrected text:\n${body}`);
}

Then("filed child {string} holds the corrected text", async function (title: string) {
  await holdsCorrected(this, title);
});

Then("the issue of child {string} was edited once, to the corrected text", async function (title: string) {
  const { externalId } = await filed(this, title);
  assert.equal(ctx144(this).edits.filter((e) => e.externalId === externalId).length, 1, `the edits of child "${title}"'s issue`);
  await holdsCorrected(this, title);
});

Then("exactly one readiness round is recorded for filed child {string}", async function (title: string) {
  const { externalId } = await filed(this, title);
  assert.equal(ctx(this).asks.filter((a) => a.externalId === externalId).length, 1, `the readiness rounds on filed child "${title}"`);
});

Then("filed child {string} waits only for the owner to approve its change to {string} and {string}", async function (title: string, a: string, b: string) {
  const { externalId } = await filed(this, title);
  const c = ctx144(this);
  assert.equal(c.states.get(externalId)?.state, "NotReady");
  const comments = (await c.fake.comments(externalId)).filter((x) => !x.startsWith(SPLIT_HEADING));
  assert.equal(comments.length, 1, `child "${title}" has ${comments.length} readiness comments:\n${comments.join("\n---\n")}`);
  const failed = comments[0].split("\n").filter((l) => l.startsWith("- "));
  assert.equal(failed.length, 1, `the readiness comment lists more than the wait:\n${comments[0]}`);
  assert.ok(WAITS.test(failed[0]) && names(failed[0], a) && names(failed[0], b), `the readiness comment doesn't say it waits for the owner over ${a} and ${b}:\n${comments[0]}`);
});

Then("the parent issue's split proposal comment says child {string} fails because its Before for {string} isn't on main", async function (title: string, heading: string) {
  await namesBefore(this, title, heading.replace(/^Spec /, ""));
});
