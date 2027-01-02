// Step definitions for features/pbi-1735-retro-files-data-collection-pbi.feature.
//
// The contract these steps read (src/control/retro-filing.ts):
// - The factory, its fake repos, fake board, fake Retro agent and clock are PBI 451's and PBI 452's, with their steps and
//   PBI 547's and 1028's. The steps here add what the writer says of a missing fact, which data collection issues cover
//   one, the blockers and the board, and what the scenarios check of both PBIs.
// - The writer's JSON reply holds "missingFact" beside the title, body and acceptance criteria: {"fact", "where",
//   "decision", "enough"}, or null when the fix depends on no missing fact. `fact` is what to record. A scenario that gives no
//   `where` or `decision` gets a fixed one. Which improvement a request is for is read from the improvement's text in it.
//   "The writer calls the fact F when it is asked again" makes every reply after the first for that improvement say F.
// - "The original PBI for P" is a filed issue whose body holds filingMarker's marker for P's place in the Retro, the one
//   every retro PBI holds today. "A data collection PBI" is a filed issue with the `data-collection` label. So a data
//   collection PBI must hold a marker of another form, or it is taken for a second original PBI.
// - Blockers are added with tracker.addBlockedBy and read with tracker.blockedBy. Adding one that is already there throws.
// - deps.coveringFact answers, of the candidates it's given, each issue a scenario says covers the fact, whatever its
//   labels or state, and each whose body holds the fact, or one a scenario says is the same fact, word for word. So the
//   candidates given must be the repo's data collection issues only. A fact worded in another way that no scenario calls
//   the same is not recognised, as a model may not, so the next try must know its own data collection PBI by a marker.
// - "The worker will stop after it files ..." makes the fake issue host file that issue, then throw, and every call to the
//   host and board fail until the next sweep. A refused filing or blocker is refused once.
// - "Names that data collection PBI" holds when the body holds its address, "<repo>#N" or "#N".
// - The data collection guidance of CLAUDE.md is each section under a heading that names data collection, and each
//   top-level list entry, with the entries nested in it, or paragraph that names the `data-collection` label. "It says" a
//   thing when one sentence of the guidance holds each part of it.
import { Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { DATA_COLLECTION_LABEL, filingMarker, retroView, type MissingFact } from "../../src/control/retro-filing.ts";
import { ctx as retroCtx, item } from "./pbi-451.steps.ts";
import {
  assertLabels, assertLinks, ctx as filingCtx, filedIn, issue, repo, summary, type Issue,
} from "./pbi-452.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

type Ctx = {
  /** Each improvement's text to the fact the writer says its fix depends on, or null for none. */
  facts: Map<string, string | null>;
  /** The fact the writer names from its second reply on, in place of the first. */
  again?: string;
  where: Map<string, string>;
  decision: Map<string, string>;
  /** How often the writer was asked for each improvement. */
  asked: Map<string, number>;
  /** "repo#number" to the facts that issue covers. */
  covers: Map<string, Set<string>>;
  same: Map<string, Set<string>>;
  thatData?: Issue;
  guide?: string;
};

function ctx(world: object): Ctx {
  const w = world as { pbi1735?: Ctx };
  w.pbi1735 ??= { facts: new Map(), where: new Map(), decision: new Map(), asked: new Map(), covers: new Map(), same: new Map() };
  return w.pbi1735;
}

function addTo(map: Map<string, Set<string>>, key: string, value: string): void {
  map.set(key, (map.get(key) ?? new Set<string>()).add(value));
}

Before({ tags: "@pbi-1735" }, function () {
  const c = ctx(this);
  const f = filingCtx(this);
  f.write = (prompt) => JSON.stringify({
    title: "Stop the problem the Retro found from happening again",
    body: "The factory keeps making the mistake the Retro found. Change the stage so it doesn't.",
    acceptanceCriteria: ["Given the stage runs again on a like PBI, the problem doesn't happen."],
    missingFact: missingFact(c, prompt),
  });
  f.coveringFact = async (fact, candidates) => {
    const words = [fact.fact, ...(c.same.get(fact.fact) ?? [])];
    return candidates
      .filter((i) => words.some((w) => c.covers.get(`${i.repo}#${i.number}`)?.has(w) || i.body.includes(w)))
      .map((i) => i.number);
  };
});

/** What the writer says of a missing fact, for the improvement its request names. */
function missingFact(c: Ctx, prompt: string): MissingFact | null {
  const text = [...c.facts.keys()].find((t) => prompt.includes(t));
  if (text === undefined) return null;
  const n = (c.asked.get(text) ?? 0) + 1;
  c.asked.set(text, n);
  const first = c.facts.get(text);
  if (!first) return null;
  return {
    fact: n > 1 && c.again ? c.again : first,
    where: c.where.get(first) ?? "the stage attempt's record",
    decision: c.decision.get(first) ?? "how the stage is changed",
    // #1731: a writer that names a missing fact says how much data is enough too. No scenario here is about the amount.
    enough: "20 red attempts",
  };
}

// ---- which issue is which ----

/** The place of the improvement `text` in the scenario's Retro. */
function placeOf(world: object, text: string): number {
  const reply = retroCtx(world).replies[0];
  assert.ok(reply?.kind === "retro", "the scenario gives no Retro");
  const at = reply.rows.filter((r) => r.section === "What can be improved").findIndex((r) => r.text === text);
  assert.ok(at >= 0, `the scenario's Retro has no improvement "${text}"`);
  return at;
}

const MARKER = new RegExp(filingMarker("ID", 0).replace("ID#0", "[^\\s#]+#(\\d+)"));

/** Whether an issue's body holds the marker of the original PBI for the improvement `text`. */
function isOriginal(world: object, body: string, text: string): boolean {
  const m = MARKER.exec(body);
  return m !== null && Number(m[1]) === placeOf(world, text);
}

const isData = (i: { labels: string[] }) => i.labels.includes(DATA_COLLECTION_LABEL);
const dataIn = (world: object, name: string) => filedIn(world, name).filter(isData);

function originalsIn(world: object, name: string, text: string): Issue[] {
  return filedIn(world, name).filter((i) => isOriginal(world, i.body, text));
}

/** The one original PBI for `text`, in whichever repo it was filed. */
function original(world: object, text: string): Issue {
  const all = [...filingCtx(world).repos.keys()].flatMap((n) => originalsIn(world, n, text));
  assert.equal(all.length, 1, `${all.length} original PBIs are filed for "${text}"; ${summary(world)}`);
  return all[0];
}

function thatData(world: object): Issue {
  const i = ctx(world).thatData;
  assert.ok(i, "no data collection PBI was named before");
  return i;
}

const blockersOf = (world: object, i: Issue) => filingCtx(world).blockers.get(`${i.repo}#${i.number}`) ?? [];

function assertBlockedBy(world: object, text: string, name: string, numbers: number[]): void {
  const i = original(world, text);
  if (numbers.length) assert.equal(i.repo, name, `the original PBI for "${text}" is in ${i.repo}, and its blocker in ${name}`);
  assert.deepEqual(blockersOf(world, i), numbers, `the blockers of ${i.repo}#${i.number}, the original PBI for "${text}", are wrong; ${summary(world)}`);
}

// ---- the repos ----

Given("{string} and {string} each already have a `data-collection` label", function (a: string, b: string) {
  for (const name of [a, b]) {
    repo(this, name).labels.set(DATA_COLLECTION_LABEL, { name: DATA_COLLECTION_LABEL, color: "ededed", description: "" });
  }
});

Given("{string} has no `data-collection` label", function (name: string) {
  repo(this, name).labels.delete(DATA_COLLECTION_LABEL);
});

Given("issue {int} in {string} was filed by a person", function (n: number, name: string) {
  const i = issue(this, name, n);
  i.body = `${i.title}, please. We can't tell without it.`;
});

Given("issue {int} in {string} was filed by the Retro on another PBI", function (n: number, name: string) {
  const i = issue(this, name, n);
  i.body = `${i.title}.\n\nThe Retro on https://github.com/${name}/issues/77 asked for it.\n\n${filingMarker("00000000-0000-4000-8000-000000000077", 0)}`;
});

Given("issue {int} in {string} covers the fact {string}", function (n: number, name: string, fact: string) {
  issue(this, name, n);
  addTo(ctx(this).covers, `${name}#${n}`, fact);
});

Given("issue {int} in {string} doesn't cover the fact {string}", function (n: number, name: string, fact: string) {
  issue(this, name, n);
  ctx(this).covers.get(`${name}#${n}`)?.delete(fact);
});

// ---- the writer ----

Given("the writer says the fix for {string} depends on the fact {string}, which no record holds", function (text: string, fact: string) {
  placeOf(this, text);
  ctx(this).facts.set(text, fact);
});

Given("the writer names no missing fact for the fix for {string}", function (text: string) {
  placeOf(this, text);
  ctx(this).facts.set(text, null);
});

Given("the writer says to record {string} in {string}", function (fact: string, where: string) {
  ctx(this).where.set(fact, where);
});

Given("the writer says {string} is needed to decide {string}", function (fact: string, decision: string) {
  ctx(this).decision.set(fact, decision);
});

Given("the writer calls the fact {string} when it is asked again", function (fact: string) {
  ctx(this).again = fact;
});

Given("the fact {string} is the same fact as {string}", function (a: string, b: string) {
  addTo(ctx(this).same, a, b);
  addTo(ctx(this).same, b, a);
});

// ---- filing that stops partway ----

/** `test`, true for the first match only. */
function once<A extends unknown[]>(test: (...a: A) => boolean): (...a: A) => boolean {
  let done = false;
  return (...a) => !done && (done = test(...a));
}

Given("the worker will stop after it files the data collection PBI in {string}", function (name: string) {
  filingCtx(this).stopAfterIssue = once((where: string, i: Issue) => where === name && isData(i));
});

Given("the worker will stop after it files the original PBI for {string} and before it adds the blocker", function (text: string) {
  filingCtx(this).stopAfterIssue = once((_where: string, i: Issue) => isOriginal(this, i.body, text));
});

Given("{string} refuses the original PBI for {string} the first time the factory tries to file it", function (_name: string, text: string) {
  filingCtx(this).refuseFiling = once((i: { body: string }) => isOriginal(this, i.body, text));
});

Given("{string} refuses the blocker of the original PBI for {string} the first time the factory tries to add it", function (name: string, text: string) {
  filingCtx(this).refuseBlocker = once((i: Issue) => i.repo === name && isOriginal(this, i.body, text));
});

// ---- the data collection PBI ----

Then("one data collection PBI is filed in {string}", function (name: string) {
  const all = dataIn(this, name);
  assert.equal(all.length, 1, `${all.length} data collection PBIs are filed in ${name}; ${summary(this)}`);
  ctx(this).thatData = all[0];
});

Then("{int} data collection PBIs are filed in {string}", function (n: number, name: string) {
  const all = dataIn(this, name);
  assert.equal(all.length, n, `${all.length} data collection PBIs are filed in ${name}; ${summary(this)}`);
});

Then("no data collection PBI is filed in {string}", function (name: string) {
  const all = dataIn(this, name);
  assert.equal(all.length, 0, `${all.length} data collection PBIs are filed in ${name}; ${summary(this)}`);
});

Then("that data collection PBI carries the labels {string}, {string} and {string}", function (a: string, b: string, c: string) {
  assertLabels(thatData(this), [a, b, c]);
});

function dataHolds(world: object, parts: (string | RegExp)[], what: string): void {
  const i = thatData(world);
  for (const p of parts) {
    assert.ok(typeof p === "string" ? i.body.includes(p) : p.test(i.body), `${i.repo}#${i.number} doesn't say ${what}:\n${i.body}`);
  }
}

Then("that data collection PBI says to record {string}", function (fact: string) {
  dataHolds(this, [fact, /\brecord/i], `to record "${fact}"`);
});

Then("that data collection PBI says to record it in {string}", function (where: string) {
  dataHolds(this, [where], `to record it in "${where}"`);
});

Then("that data collection PBI says it is needed to decide {string}", function (decision: string) {
  dataHolds(this, [decision, /\bdeci(?:de|sion)/i], `it is needed to decide "${decision}"`);
});

Then("that data collection PBI has acceptance criteria", function () {
  dataHolds(this, [/^#+\s*Acceptance criteria\s*\n(?:\s*\n)*\s*(?:[-*]|\d+\.)\s+\S/im], "its acceptance criteria");
});

Then("that data collection PBI links back to issue {int} in {string}", function (n: number, name: string) {
  const i = thatData(this);
  assertLinks(i.body, name, n, `${i.repo}#${i.number}`);
});

Then("{string} has a `data-collection` label", function (name: string) {
  assert.ok(repo(this, name).labels.has(DATA_COLLECTION_LABEL), `${name} has no ${DATA_COLLECTION_LABEL} label`);
});

// ---- the original PBI ----

Then("one original PBI is filed in {string} for {string}", function (name: string, text: string) {
  const all = originalsIn(this, name, text);
  assert.equal(all.length, 1, `${all.length} original PBIs are filed in ${name} for "${text}"; ${summary(this)}`);
  assert.ok(all[0].body.includes(text), `${name}#${all[0].number} doesn't describe "${text}":\n${all[0].body}`);
});

Then("the original PBI for {string} carries the labels {string} and {string}", function (text: string, a: string, b: string) {
  assertLabels(original(this, text), [a, b]);
});

Then("the original PBI for {string} doesn't carry the label {string}", function (text: string, label: string) {
  const i = original(this, text);
  assert.ok(!i.labels.includes(label), `${i.repo}#${i.number} carries ${JSON.stringify(i.labels)}`);
});

Then("the original PBI for {string} is blocked by that data collection PBI and nothing else", function (text: string) {
  const d = thatData(this);
  assertBlockedBy(this, text, d.repo, [d.number]);
});

Then("the original PBI for {string} is blocked only by the data collection PBI for the fact {string}", function (text: string, fact: string) {
  const i = original(this, text);
  const about = dataIn(this, i.repo).filter((d) => d.body.includes(fact));
  assert.equal(about.length, 1, `${about.length} data collection PBIs in ${i.repo} are for the fact "${fact}"; ${summary(this)}`);
  assertBlockedBy(this, text, i.repo, [about[0].number]);
});

Then("the original PBI for {string} is blocked by issue {int} in {string} and nothing else", function (text: string, n: number, name: string) {
  assertBlockedBy(this, text, name, [n]);
});

Then("the original PBI for {string} is blocked by nothing", function (text: string) {
  assertBlockedBy(this, text, "", []);
});

Then("the body of the original PBI for {string} names that data collection PBI", function (text: string) {
  const i = original(this, text);
  const d = thatData(this);
  // "#N" alone names an issue of the PBI's own repo, where both are filed.
  if (i.repo === d.repo && new RegExp(`(?<![\\w/])#${d.number}(?!\\d)`).test(i.body)) return;
  assertLinks(i.body, d.repo, d.number, `${i.repo}#${i.number}`);
});

Then("the body of the original PBI for {string} links to issue {int} in {string}", function (text: string, n: number, name: string) {
  const i = original(this, text);
  assertLinks(i.body, name, n, `${i.repo}#${i.number}`);
});

// ---- the board and the Retro's record ----

Then("that data collection PBI is on the backlog board", function () {
  const i = thatData(this);
  assert.ok(filingCtx(this).onBoard.has(`${i.repo}#${i.number}`), `${i.repo}#${i.number} isn't on the backlog board`);
});

Then("the original PBI for {string} is on the backlog board", function (text: string) {
  const i = original(this, text);
  assert.ok(filingCtx(this).onBoard.has(`${i.repo}#${i.number}`), `${i.repo}#${i.number} isn't on the backlog board`);
});

Then("the original PBI for {string} isn't on the backlog board", function (text: string) {
  const i = original(this, text);
  assert.ok(!filingCtx(this).onBoard.has(`${i.repo}#${i.number}`), `${i.repo}#${i.number} is on the backlog board`);
});

Then("the Retro of {string} records {string} as filed as its original PBI", long, async function (title: string, text: string) {
  const view = await retroView(need().pool, item(this, title).id);
  assert.ok(view.state === "recorded", `the Retro of "${title}" is ${view.state}`);
  const pbi = view.canBeImproved.find((x) => x.text === text)?.pbi;
  const i = original(this, text);
  assert.deepEqual(pbi && { repo: pbi.repo, number: pbi.number, action: pbi.action }, { repo: i.repo, number: i.number, action: "filed" },
    `the Retro of "${title}" records "${text}" as ${JSON.stringify(pbi)}`);
});

// ---- the writer's request ----

/** The sentences and lines of the request to write the original PBI for `text`. */
function requestFor(world: object, text: string): string[] {
  const asked = filingCtx(world).writes.find((w) => w.prompt.includes(text));
  assert.ok(asked, `no request was made to write the original PBI for "${text}"`);
  return asked.prompt.split(/\n|(?<=[.?!])\s+/);
}

const holdsAll = (s: string, parts: RegExp[]) => parts.every((p) => p.test(s));

Then("the request to write the original PBI for {string} asks for any fact the fix depends on that no record holds", function (text: string) {
  const all = requestFor(this, text);
  assert.ok(all.some((s) => holdsAll(s, [/\bfix\b/i, /\bdepends? on\b/i, /\bfact\b/i, /\bno record holds\b/i])),
    `the request doesn't ask for a fact the fix depends on that no record holds:\n${all.join("\n")}`);
});

Then("the request to write the original PBI for {string} asks what to record, where, and which decision needs it", function (text: string) {
  const all = requestFor(this, text);
  assert.ok(all.some((s) => holdsAll(s, [/\bwhat to record\b/i, /\bwhere\b/i, /\bdecision\b/i])),
    `the request doesn't ask what to record, where, and which decision needs it:\n${all.join("\n")}`);
});

// ---- CLAUDE.md ----

When("the repo's {string} is read for its data collection guidance", function (path: string) {
  const file = new URL(`../../${path}`, import.meta.url);
  ctx(this).guide = existsSync(file) ? readFileSync(file, "utf8").replaceAll("\r\n", "\n") : undefined;
});

/** The sentences of the data collection guidance. A paragraph or list entry ends a sentence too. */
function guidance(world: object): string[] {
  const text = ctx(world).guide;
  assert.ok(text !== undefined, "the repo has no CLAUDE.md");
  const parts = text.split(/\n(?=#{1,6}\s)/).flatMap((section) => {
    const [heading] = section.split("\n", 1);
    if (/^#.*\bdata[- ]collection\b/i.test(heading)) return [section];
    return section.split(/\n\s*\n|\n(?=[-*+]\s)/).filter((b) => b.includes(DATA_COLLECTION_LABEL));
  });
  assert.ok(parts.length > 0, "CLAUDE.md has no data collection guidance");
  return parts.flatMap((p) => p.split(/\n\s*\n|\n(?=\s*(?:[-*+]|\d+\.)\s)/))
    .map((b) => b.replace(/\s+/g, " ").trim()).filter(Boolean).flatMap((b) => b.split(/(?<=[.!?])\s+/));
}

function says(world: object, what: string, parts: RegExp[]): void {
  const all = guidance(world);
  assert.ok(all.some((s) => holdsAll(s, parts)), `no sentence of CLAUDE.md's data collection guidance says ${what}. It reads:\n${all.join("\n")}`);
}

const NO_RECORD = [/\bdepends? on\b/i, /\bfacts?\b/i, /\bno record holds\b/i];

Then("it says to file an item with the `data-collection` label when a new item depends on a fact no record holds", function () {
  says(this, "to file an item with the `data-collection` label when a new item depends on a fact no record holds",
    [/\bfile\b/i, /`data-collection`/, /\bitem\b/i, ...NO_RECORD]);
});

Then("it says to do the same when a decision depends on a fact no record holds", function () {
  says(this, "to do the same when a decision depends on a fact no record holds", [/\bdecision\b/i, ...NO_RECORD]);
});

Then("it says the data collection item states what to record, where, and which decision needs it", function () {
  says(this, "that the data collection item states what to record, where, and which decision needs it",
    [/\bwhat to record\b/i, /\bwhere\b/i, /\bwhich decision\b/i]);
});

Then("it says to file the item that needs the fact as blocked by the data collection item", function () {
  says(this, "to file the item that needs the fact as blocked by the data collection item", [/\bfile\b/i, /\bneeds\b/i, /\bblocked by\b/i]);
});

Then("it says to check every issue with the `data-collection` label, open or closed, before filing one", function () {
  says(this, "to check every issue with the `data-collection` label, open or closed, before filing one",
    [/\bcheck\b/i, /\bevery\b/i, /`data-collection`/, /\bopen (?:or|and) closed\b/i, /\bbefore\b/i]);
});

Then("it says that an open one that covers the fact blocks the item, and no second one is filed", function () {
  says(this, "that an open one that covers the fact blocks the item, and no second one is filed",
    [/\bopen\b/i, /\bcovers\b/i, /\bblock(?:s|ed)\b/i, /\b(?:no|not|never|don't)\b.*\bsecond\b/i]);
});

Then("it says that a closed one that covers the fact is linked, and blocks nothing", function () {
  says(this, "that a closed one that covers the fact is linked, and blocks nothing",
    [/\bclosed\b/i, /\bcovers\b/i, /\blink(?:s|ed)?\b/i, /\b(?:blocks nothing|isn't blocked|is not blocked|doesn't block|no blocker)\b/i]);
});
