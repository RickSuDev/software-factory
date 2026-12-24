// Step definitions for features/pbi-1028-retro-comments-on-closed-not-planned-issue.feature.
//
// The contract these steps read (src/control/retro-filing.ts):
// - The factory, its fake repos, fake board and fake Retro agent are PBI 451's and PBI 452's, with their steps and PBI
//   547's; the steps here add why a seeded closed issue was closed, and what the scenarios check of it.
// - A closed issue's close reason is RetroIssue.closedAs, as the fake issue host's issuesWithLabel and openIssues
//   answer it: "completed" or "not_planned", or absent when the repo "records no close reason" for it. The date it was
//   closed on is kept by the scenario only: a higher issue number is also the issue closed later.
// - The "Retro PBIs" part of spec §5 is the list entry of §5 of the design spec in this checkout, as main holds it once
//   the item merges, that opens with "Retro PBIs.", read as prose. "It says" a thing when one of its sentences holds
//   each of the words the step names, without regard to case. "Then" (it files nothing then, that issue stays closed)
//   is that sentence or the one after it.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SPEC_PATH } from "../../src/gate/rule-changes.ts";
import { issue } from "./pbi-452.steps.ts";

type Ctx = { closedOn: Map<string, string>; part?: string[] };

function ctx(world: object): Ctx {
  const w = world as { pbi1028?: Ctx };
  w.pbi1028 ??= { closedOn: new Map() };
  return w.pbi1028;
}

// ---- close reasons ----

function closeAs(world: object, n: number, name: string, reason: "completed" | "not_planned" | null, on?: string): void {
  const i = issue(world, name, n);
  assert.equal(i.open, false, `issue ${n} in ${name} is open, so it has no close reason`);
  if (reason) i.closedAs = reason;
  else delete i.closedAs;
  if (on) ctx(world).closedOn.set(`${name}#${n}`, on);
}

Given("issue {int} in {string} was closed as not planned on {int}-{int}-{int}", function (n: number, name: string, y: number, m: number, d: number) {
  closeAs(this, n, name, "not_planned", `${y}-${m}-${d}`);
});

Given("issue {int} in {string} was closed as completed on {int}-{int}-{int}", function (n: number, name: string, y: number, m: number, d: number) {
  closeAs(this, n, name, "completed", `${y}-${m}-${d}`);
});

Given("{string} records no close reason for issue {int}", function (name: string, n: number) {
  closeAs(this, n, name, null);
});

// ---- the issue that got the comment ----

Then("issue {int} in {string} carries only the label {string}", function (n: number, name: string, label: string) {
  assert.deepEqual(issue(this, name, n).labels, [label], `issue ${n} in ${name}'s labels changed`);
});

Then("issue {int} in {string} is still closed as not planned", function (n: number, name: string) {
  const i = issue(this, name, n);
  assert.equal(i.open, false, `issue ${n} in ${name} was reopened`);
  assert.equal(i.closedAs, "not_planned", `issue ${n} in ${name} is closed as ${i.closedAs ?? "nothing recorded"}`);
});

// ---- spec §5 ----

function prose(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"').replace(/&sect;/g, "§").replace(/&amp;/g, "&")
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/`/g, "")
    .replace(/\s+/g, " ").trim();
}

When("a reader reads the {string} part of spec §5 of the design spec on main", function (title: string) {
  const html = readFileSync(new URL(`../../${SPEC_PATH}`, import.meta.url), "utf8");
  const start = html.search(/<h2><span class="n">05<\/span>/);
  const end = html.search(/<h2><span class="n">06<\/span>/);
  assert.ok(start >= 0 && end > start, "the design spec has no section §5");
  const section = html.slice(start, end);
  const at = section.indexOf(`<b>${title}.</b>`);
  assert.ok(at >= 0, `spec §5 has no "${title}" part`);
  const close = section.indexOf("</li>", at);
  const text = prose(section.slice(at, close < 0 ? undefined : close));
  // Sentences end at a full stop followed by a space and a capital, so "e.g." or a path doesn't cut one.
  ctx(this).part = text.split(/(?<=\.)\s+(?=[A-Z])/);
});

function sentences(world: object): string[] {
  const p = ctx(world).part;
  assert.ok(p, "no part of the spec was read");
  return p;
}

const holds = (s: string, words: (string | string[])[]) =>
  words.every((w) => (Array.isArray(w) ? w : [w]).some((x) => s.toLowerCase().includes(x.toLowerCase())));

/** The index of the first sentence holding each of `words` (a list is any one of them), asserted to be found. */
function sentenceWith(world: object, words: (string | string[])[], what: string): number {
  const all = sentences(world);
  const i = all.findIndex((s) => holds(s, words));
  assert.ok(i >= 0, `the "Retro PBIs" part of spec §5 doesn't say ${what}:\n${all.join("\n")}`);
  return i;
}

const NOT_PLANNED = ["no open issue", "newest", "closed as not planned"];

function notPlannedSentence(world: object): number {
  return sentenceWith(world, [...NOT_PLANNED, "comments on", "new occurrence", "link back"],
    "that the factory comments on the newest covering closed retro issue closed as not planned when no open issue covers the problem");
}

/** That sentence and the one after it, which says what happens then. */
function thenSentences(world: object): string {
  const i = notPlannedSentence(world);
  return sentences(world).slice(i, i + 2).join(" ");
}

Then("it says that when no open issue covers the problem and the newest covering closed `retro` issue was closed as not planned, the factory comments on that issue with the new occurrence and a link back to the PBI the Retro was on", function () {
  notPlannedSentence(this);
});

Then("it says the factory files nothing then", function () {
  const s = thenSentences(this);
  assert.ok(holds(s, [["files nothing", "nothing is filed", "files no "]]), `spec §5 doesn't say the factory files nothing then:\n${s}`);
});

Then("it says that issue stays closed", function () {
  const s = thenSentences(this);
  assert.ok(holds(s, ["stays closed"]), `spec §5 doesn't say that issue stays closed:\n${s}`);
});

Then("it says that when the newest covering closed `retro` issue was closed as completed, the factory files a new retro PBI that links each closed covering issue", function () {
  sentenceWith(this, ["newest", "closed as completed", ["files", "filed"], "link"],
    "that a new retro PBI linking each closed covering issue is filed when the newest one was closed as completed");
});

Then("it says that a covering closed `retro` issue with no recorded close reason gets a new retro PBI filed", function () {
  sentenceWith(this, ["no recorded close reason", ["files", "filed"]],
    "that a covering closed retro issue with no recorded close reason gets a new retro PBI filed");
});

Then("it still says that an open issue that covers the problem gets the comment, and nothing is filed", function () {
  sentenceWith(this, ["open", "comments on", ["files nothing", "nothing is filed"]],
    "that an open issue covering the problem gets the comment and nothing is filed");
});
