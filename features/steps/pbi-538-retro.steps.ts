// Step definitions for features/pbi-538-retro-pbi-rules-section-checked-before-filing.feature.
//
// The factory, its close path, fake repos, fake Retro agent and filing sweep are PBI 451's and PBI 452's, with their
// steps. On top of them:
// - The PBI writer is PBI 452's `write`. A draft is one reply it gives, kept with the request it answers and the problem
//   that request is about, told by the improvement's text, which a request that sends a draft back still holds.
// - Each draft's body names what it implements, then any rules section. Each draft's text is its own, so a filed body
//   tells which draft it is.
// - How a fake writer reads its request, and how a draft's reasons are read, is features/support/pbi-538-drafts.ts's.
// - "The readiness judge checks the filed retro PBI" runs the real readiness gate on each retro PBI filed in the
//   factory's repo, with main read through PBI 452's fake tracker. The judge passes every line and names the rules a
//   scenario says it finds. A readiness round is one judge call the gate recorded.
import { DataTable, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { fakeBacklog } from "../../src/adapters/fake.ts";
import { acceptanceCriteria } from "../../src/adapters/github/backlog.ts";
import type { FactoryItem } from "../../src/adapters/types.ts";
import { gate, type GateResult } from "../../src/gate/readiness.ts";
import { SPEC_PATH } from "../../src/gate/rule-changes.ts";
import { loadPolicy } from "../../src/policy/policy.ts";
import { APPROVAL_CRITERION } from "../../src/store/rule-changes.ts";
import {
  assertEntries, assertNoSection, assertReason, COUNTS_CHILDREN, entryFor, entryWithout, GREEN_RULE, holds, listsPolicyFormat,
  listsWhatAStageDoes, names, ownText, quotedEntry, reasonsIn, saysCountingIsARule, saysImplementsNothing, saysMissing, saysNotAPlace,
  saysNotARule, saysNotOnMain, unlistedKinds, withRules, type Entry, type Rule,
} from "../support/pbi-538-drafts.ts";
import { ctx as retroCtx } from "./pbi-451.steps.ts";
import { allIssues, ctx as filingCtx, filedIn, repo, that, tracker } from "./pbi-452.steps.ts";
import { keepNoRecord } from "../support/gate-records.ts";

type Draft = { problem: string; prompt: string; body: string };
type Round = { body: string; result: GateResult };
type Ctx = {
  drafts: Draft[];
  /** Each rule the writer's fix changes. */
  change: Rule[];
  /** Whether the writer, going by its request's own text, takes the change to a rule for one of the factory's rules. */
  takes: (own: string, r: Rule) => boolean;
  /** The entries of the first draft, of the second and of every one, when a scenario writes them out. */
  first?: Entry[];
  second?: Entry[];
  every?: Entry[];
  /** What a problem's first draft names as what it implements, by problem, or for every problem under "". */
  implements: Map<string, string>;
  /** The spec section a draft names when a scenario says nothing else of it. */
  section: string;
  /** The rules the readiness judge finds the retro PBI changes. */
  found: string[];
  rounds: Round[];
};

function ctx(world: object): Ctx {
  const w = world as { pbi538Retro?: Ctx };
  w.pbi538Retro ??= { drafts: [], change: [], takes: () => true, implements: new Map(), section: "§6", found: [], rounds: [] };
  return w.pbi538Retro;
}

const LEASE = "A lease lasts ten minutes and the worker renews it every minute.";
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---- main of the factory's repo ----

Given("the Definition of Ready of {string} has these criteria:", function (name: string, table: DataTable) {
  repo(this, name).dor = table.hashes().map((r) => r.text);
});

Given("on main of {string}, the spec holds these rules:", function (name: string, table: DataTable) {
  const sections = new Map<string, string[]>();
  for (const r of table.hashes()) sections.set(r.section, [...(sections.get(r.section) ?? []), r.rule]);
  const html = [...sections].map(([section, rules]) => {
    const n = section.replace("§", "");
    return `<section id="s${n}">\n  <h2><span class="n">${n.padStart(2, "0")}</span> Section ${n}</h2>\n${rules.map((r) => `  <p>${escapeHtml(r)}</p>`).join("\n")}\n</section>`;
  });
  repo(this, name).files.set(SPEC_PATH, `<!doctype html>\n<html><body>\n${html.join("\n")}\n</body></html>\n`);
});

Given("on main of {string}, the policy file {string} holds the rule {string}", function (name: string, path: string, rule: string) {
  repo(this, name).files.set(path, `- [ ] ${rule}\n`);
});

Given("{string} isn't a file on main of {string}", function (path: string, name: string) {
  repo(this, name).files.set(path, null);
});

// ---- the PBI writer ----

/** The text that names what a draft implements, for each thing a scenario says it names. */
const NAMED: Record<string, string> = {
  nothing: "",
  "only an issue": "It implements what #426 asks for.",
  "only a feature file": "It implements features/pbi-426-child-closed-by-hand-counts-as-done.feature.",
  "a plan task": "It implements Task 9 of docs/superpowers/plans/2026-11-05-phase-0-walking-skeleton.md.",
  "a spec section": "It implements spec §6.",
};

const problems = (world: object): string[] =>
  retroCtx(world).replies.flatMap((r) => (r.kind === "retro" ? r.rows.filter((x) => x.section === "What can be improved").map((x) => x.text) : []));

function write(world: object, prompt: string): string {
  const c = ctx(world);
  const problem = problems(world).find((p) => prompt.includes(p)) ?? "";
  const n = c.drafts.filter((d) => d.problem === problem).length + 1;
  const own = ownText(prompt, problems(world));
  const entries = c.every ?? (n === 1 ? c.first : c.second) ?? c.change.filter((r) => c.takes(own, r)).map((r) => quotedEntry(prompt, r));
  const named = n === 1 ? (c.implements.get(problem) ?? c.implements.get("")) : undefined;
  const implementing = named === undefined ? `It implements spec ${c.section}.` : NAMED[named];
  assert.ok(implementing !== undefined, `these steps don't know how a draft names "${named}"`);
  const lead = `This is the writer's ${n === 1 ? "first" : n === 2 ? "second" : `${n}th`} draft. The stage has to stop making the mistake the Retro found. ${implementing}`.trim();
  const body = withRules(lead, entries);
  c.drafts.push({ problem, prompt, body });
  return JSON.stringify({
    title: "Stop the problem the Retro found from happening again", body,
    acceptanceCriteria: ["Given the stage runs again on a like PBI, the problem doesn't happen."],
  });
}

Given("unless a scenario says otherwise, each draft of the PBI writer names the spec section it implements", function () {
  assert.equal(ctx(this).implements.size, 0);
});

Given("the PBI writer quotes a Before only from the rule's text its request gives it", function () {
  filingCtx(this).write = (prompt) => write(this, prompt);
});

Given("the PBI writer's fix changes how a split parent counts its children as Done", function () {
  ctx(this).change = COUNTS_CHILDREN;
});

Given("the PBI writer's fix changes the format of the policy file {string}, where it holds the rule {string}", function (path: string, rule: string) {
  ctx(this).change = [{ heading: path, rule }];
});

Given("the PBI writer's fix changes what the Green stage does in the spec's stage table", function () {
  ctx(this).change = [GREEN_RULE];
});

Given("the PBI writer's fix changes the rule {string} in spec section {string}", function (rule: string, section: string) {
  const c = ctx(this);
  c.change = [{ heading: `Spec ${section}`, rule }];
  c.section = section;
});

Given("the PBI writer's fix changes these rules:", function (table: DataTable) {
  ctx(this).change = table.hashes().map((r) => ({ heading: `Spec ${r.section}`, rule: r.rule }));
});

Given("the PBI writer takes that for a change to the factory's rules only when its request says it is one", function () {
  ctx(this).takes = saysCountingIsARule;
});

Given("the PBI writer takes that for a change to the factory's rules only when its request lists the policy file format as one", function () {
  ctx(this).takes = listsPolicyFormat;
});

Given("the PBI writer takes that for a change to the factory's rules only when its request lists what a stage does as one", function () {
  ctx(this).takes = listsWhatAStageDoes;
});

const unlessNotARule = (own: string, r: Rule) => !saysNotARule(own, r.heading.replace("Spec ", ""));

Given("the PBI writer adds an entry for it unless its request says a change to spec section {string} changes none of the factory's rules", function (section: string) {
  const c = ctx(this);
  assert.deepEqual(c.change.map((r) => r.heading), [`Spec ${section}`]);
  c.takes = unlessNotARule;
});

Given("the PBI writer adds an entry for each unless its request says a change to that section changes none of the factory's rules", function () {
  ctx(this).takes = unlessNotARule;
});

Given("the PBI writer's first draft has a rules section with these entries:", function (table: DataTable) {
  ctx(this).first = table.hashes().map((r) => ({ heading: r.heading, before: r.before, after: r.after }));
});

Given(/^the PBI writer's first draft has an entry "([^"]+)" with no (Before|After)$/, function (heading: string, missing: string) {
  ctx(this).first = [entryWithout(heading, missing, LEASE)];
});

Given("the PBI writer's second draft quotes the rule {string} under {string}", function (rule: string, heading: string) {
  ctx(this).second = [entryFor({ heading, rule })];
});

Given("every draft of the PBI writer quotes the Before {string} under {string}", function (before: string, heading: string) {
  ctx(this).every = [entryFor({ heading, rule: before })];
});

Given(/^the PBI writer's first draft has no rules section and names (nothing|only an issue|only a feature file) as what it implements$/, function (named: string) {
  const c = ctx(this);
  c.first = [];
  c.implements.set("", named);
});

Given("the PBI writer's second draft names spec section {string} as what it implements", function (section: string) {
  const c = ctx(this);
  c.second = [];
  c.section = section;
});

Given("the PBI writer's first draft for each problem names this as what it implements:", function (table: DataTable) {
  for (const r of table.hashes()) ctx(this).implements.set(r.problem, r.implements);
});

// ---- the readiness check of what was filed ----

Given("the readiness judge finds that the retro PBI changes spec sections {string} and {string}", function (a: string, b: string) {
  ctx(this).found = [a, b];
});

When("the readiness judge checks the filed retro PBI", async function () {
  const c = ctx(this);
  const name = filingCtx(this).factoryRepo;
  const t = tracker(this);
  const dor = await loadPolicy((path) => t.readFile(name, path), "dor");
  for (const i of filedIn(this, name)) {
    const fake = fakeBacklog();
    const ext = await fake.seed({ title: i.title, body: i.body, acceptanceCriteria: acceptanceCriteria(i.body, "Acceptance criteria"), labels: i.labels, repo: name });
    const item = await fake.adapter.getItem(ext);
    assert.ok(item);
    const judged: string[] = [];
    const result = await gate(item, {
      readinessSha: "policy-1", dor, dodExists: true, configValid: true, repoKnown: true, saveRecord: keepNoRecord, adapter: fake.adapter,
      factoryRules: (path) => t.readFile(name, path),
      judge: async (fi: FactoryItem, d, spent) => {
        spent?.({ model: "judge-model", effort: "medium", tokensIn: 1, tokensOut: 1, costUsd: 0 });
        return [...d.criteria.map((k) => JSON.stringify({ index: k.index, status: "passed", reason: "ok" })), JSON.stringify({ flags: [], rules: c.found })].join("\n");
      },
      recordCheck: async (fi, check) => {
        if (check.kind === "judge") judged.push(fi.body);
      },
    });
    for (const body of judged) c.rounds.push({ body, result });
  }
});

// ---- the drafts ----

function drafts(world: object): Draft[] {
  const all = ctx(world).drafts;
  assert.ok(all.length > 0, "the PBI writer was never asked for a draft");
  return all;
}

/** The request the first draft went back in: the second one about the scenario's one problem. */
function backWith(world: object): string {
  const all = drafts(world);
  assert.equal(new Set(all.map((d) => d.problem)).size, 1, "the scenario has more than one problem");
  assert.ok(all.length > 1, `the first draft never went back to the PBI writer:\n${all[0].body}`);
  return all[1].prompt;
}

Then("the PBI writer wrote {int} drafts", function (n: number) {
  assert.equal(drafts(this).length, n, "the drafts the PBI writer wrote");
});

Then("the PBI writer wrote this many drafts for each problem:", function (table: DataTable) {
  const all = drafts(this);
  const got = table.hashes().map((r) => ({ problem: r.problem, drafts: String(all.filter((d) => d.problem === r.problem).length) }));
  assert.deepEqual(got, table.hashes());
});

Then("the first draft went back to the PBI writer with a reason that names {string} as quoting a Before that isn't on main", function (heading: string) {
  assertReason(backWith(this), `names ${heading} as quoting a Before that isn't on main`, (r) => names(r, heading) && saysNotOnMain(r));
});

Then(/^the first draft went back to the PBI writer with a reason that names "([^"]+)" as having no (Before|After)$/, function (heading: string, missing: string) {
  assertReason(backWith(this), `names ${heading} as having no ${missing}`, (r) => names(r, heading) && saysMissing(r, missing));
});

Then("the first draft went back to the PBI writer with a reason that names {string} as neither a spec section nor an existing policy file", function (heading: string) {
  assertReason(backWith(this), `names ${heading} as neither a spec section nor an existing policy file`, (r) => names(r, heading) && saysNotAPlace(r));
});

Then("the first draft went back to the PBI writer with a reason that says the item names nothing it implements", function () {
  assertReason(backWith(this), "says the item names nothing it implements", saysImplementsNothing);
});

Then("that reason doesn't name {string}", function (heading: string) {
  const naming = reasonsIn(backWith(this)).filter((r) => names(r, heading));
  assert.deepEqual(naming, [], `the reasons the draft went back with name ${heading}`);
});

Then("the reason the first draft went back with names {string}, {string} and {string}", function (a: string, b: string, d: string) {
  for (const heading of [a, b, d]) assertReason(backWith(this), `names ${heading}`, (r) => names(r, heading));
});

Then("the request to write that retro PBI lists each of these as one of the factory's rules:", function (table: DataTable) {
  const prompt = drafts(this)[0].prompt;
  const missing = unlistedKinds(ownText(prompt, problems(this)), table.hashes().map((r) => r.rule));
  assert.deepEqual(missing, [], "the kinds of factory rule the request to write the retro PBI doesn't list");
});

// ---- the retro PBI filed ----

Then("that retro PBI's rules section has exactly these entries, each with an After:", function (table: DataTable) {
  assertEntries(that(this).body, table.hashes() as { heading: string; before: string }[]);
});

Then("that retro PBI has no {string} section", function (heading: string) {
  assertNoSection(that(this).body, heading);
});

Then("that retro PBI is the PBI writer's second draft", function () {
  const second = drafts(this)[1];
  assert.ok(second, "the PBI writer wrote no second draft");
  assert.ok(holds(that(this).body, second.body), `the retro PBI filed isn't the second draft:\n${that(this).body}`);
});

Then("{string} never held an issue with the first draft's text", function (name: string) {
  const first = drafts(this)[0].body;
  const found = allIssues(this).filter((i) => i.repo === name && holds(i.body, first));
  assert.deepEqual(found.map((i) => `${i.repo}#${i.number}`), [], "the issues that hold the first draft");
});

// ---- its readiness rounds ----

function oneRound(world: object): Round {
  const rounds = ctx(world).rounds;
  assert.equal(rounds.length, 1, `${rounds.length} readiness rounds are recorded`);
  return rounds[0];
}

Then("exactly one readiness round is recorded for that retro PBI", function () {
  oneRound(this);
});

Then("exactly one readiness round is recorded for that retro PBI, and it is on the second draft", function () {
  const second = drafts(this)[1];
  assert.ok(second, "the PBI writer wrote no second draft");
  assert.ok(holds(oneRound(this).body, second.body), "the readiness round isn't on the second draft");
});

Then("that round passes the criterion {string}", function (criterion: string) {
  const { results } = oneRound(this).result;
  const line = results.find((r) => r.criterion === criterion);
  assert.ok(line, `the round has no result for "${criterion}"`);
  assert.equal(line.status, "passed", line.reason);
});

Then("that retro PBI waits only for the owner to approve its change to {string} and {string}", function (a: string, b: string) {
  const failed = oneRound(this).result.results.filter((r) => r.status !== "passed");
  assert.deepEqual(failed.map((r) => r.criterion), [APPROVAL_CRITERION], failed.map((r) => r.reason).join("\n"));
  for (const section of [a, b]) assert.ok(names(failed[0].reason, section), `the wait doesn't name ${section}: ${failed[0].reason}`);
});

Then("the readiness check fails that retro PBI because its Before for {string} isn't on main", function (heading: string) {
  const { ready, results } = oneRound(this).result;
  assert.equal(ready, false);
  const failed = results.filter((r) => r.status !== "passed").map((r) => r.reason);
  assert.ok(failed.some((r) => names(r, heading) && saysNotOnMain(r)), `no failure says the Before for ${heading} isn't on main: ${JSON.stringify(failed)}`);
});
