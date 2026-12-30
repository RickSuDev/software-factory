// Step definitions for features/pbi-986-docs-describe-idle-worker-stop-report.feature.
//
// The scenarios read the repo's own design spec and Phase 0 plan, as text: tags dropped, entities decoded, white space
// collapsed.
// - The description of the watchdog's stop report is the list item, in the spec's HTML or the plan's Markdown, that
//   cites #649, the item that built the watchdog, and says the run "exits 124".
// - The plan's #1347 bullet is the list item whose bold title cites #1347, with the lines indented under it.
//
// The Thens hold the docs to what they say, not to exact wording, so each looks for the terms a statement can't do
// without, in one sentence or in a few that follow each other. A When only reads and records. A passage that isn't
// there fails in the Then.
import { Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SPEC = "docs/superpowers/specs/2026-11-05-software-factory-design.html";
const PLAN = "docs/superpowers/plans/2026-11-05-phase-0-walking-skeleton.md";

/** What the scenario's When read: where from, and the passage, empty when the doc has none. */
type Passage = { from: string; text: string };
type World = { pbi986?: Passage };

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'" };

function htmlText(html: string): string {
  return collapse(html.replace(/<[^>]+>/g, "").replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m));
}

const describesStopReport = (text: string) => /#649\b/.test(text) && /\bexits 124\b/.test(text);

/** The bullet of `markdown` whose bold title cites #1347: its own line and every line indented deeper than it. */
function bullet1347(markdown: string): string {
  const lines = markdown.split("\n");
  const start = lines.findIndex((l) => /^\s*- \*\*[^*]*#1347\b[^*]*\*\*/.test(l));
  if (start < 0) return "";
  const indent = (l: string) => l.length - l.trimStart().length;
  const after = lines.slice(start + 1);
  const end = after.findIndex((l) => l.trim() !== "" && indent(l) <= indent(lines[start]!));
  return collapse([lines[start]!, ...(end < 0 ? after : after.slice(0, end))].join("\n"));
}

function passage(world: object): Passage {
  const p = (world as World).pbi986;
  assert.ok(p, "no step read a passage");
  assert.ok(p.text, `${p.from} wasn't found`);
  return p;
}

const sentences = (text: string) => text.split(/(?<=[.!?])\s+/);

/** Each run of up to three sentences that follow each other, since a statement may take more than one. */
function spans(text: string): string[] {
  const all = sentences(text);
  return all.map((_s, i) => all.slice(i, i + 3).join(" "));
}

const NO_STACK = /\b(?:no|without an?|lacks an?|hasn't an?|doesn't have an?) JavaScript stack\b/gi;

When("a person reads the design spec's description of the watchdog's stop report", function () {
  const items = readFileSync(SPEC, "utf8").split(/(?=<(?:li|h[1-6])\b)/).map(htmlText);
  (this as World).pbi986 = { from: "the design spec's description of the watchdog's stop report", text: items.find(describesStopReport) ?? "" };
});

When("a person reads the Phase 0 plan's passage on the watchdog's stop report", function () {
  const items = readFileSync(PLAN, "utf8").split(/^(?=- |#{1,6} |\*\*)/m).map(collapse);
  (this as World).pbi986 = { from: "the Phase 0 plan's passage on the watchdog's stop report", text: items.find(describesStopReport) ?? "" };
});

When("a person reads the Phase 0 plan's #1347 bullet", function () {
  (this as World).pbi986 = { from: "the Phase 0 plan's #1347 bullet", text: bullet1347(readFileSync(PLAN, "utf8")) };
});

Then("the description says that a worker with a JavaScript stack is reported with that stack", function () {
  const p = passage(this);
  const said = sentences(p.text).some((s) => /\b(?:worker|thread)\b/i.test(s) && /\bJavaScript stack\b/i.test(s.replace(NO_STACK, "")));
  assert.ok(said, `${p.from} doesn't say that a worker with a JavaScript stack is reported with it`);
});

Then("the description says that an idle worker with no JavaScript stack is reported as idle, with its active event-loop handles", function () {
  const p = passage(this);
  const said = spans(p.text).some((s) =>
    /\b(?:worker|thread)\b/i.test(s) &&
    /\bidle\b(?! window)/i.test(s) &&
    s.search(NO_STACK) >= 0 &&
    /\bevent[- ]loop\b/i.test(s) &&
    /\bactive\b[^.]*\bhandles\b/i.test(s));
  assert.ok(said, `${p.from} doesn't say that an idle worker with no JavaScript stack is reported as idle, with its event loop's active handles`);
});

Then("the bullet says that the claim's stage comes from the run's `nextStage` once the context arrives", function () {
  const p = passage(this);
  const said = sentences(p.text).some((s) => /\bnextStage\b/.test(s) && /\bstage\b/.test(s) && /\bcontext\b/i.test(s));
  assert.ok(said, `${p.from} doesn't say that the claim's stage comes from the run's \`nextStage\` once the context arrives:\n${p.text}`);
});

Then("the bullet says that after that the claim's stage comes from `CellDeps.onStage`", function () {
  const p = passage(this);
  const said = spans(p.text).some((s) => /\bnextStage\b[\s\S]*\b(?:after|afterwards|then|from there|later|until)\b[\s\S]*\bCellDeps\.onStage\b/.test(s)
    || /\bnextStage\b[\s\S]*\bCellDeps\.onStage\b[^.]*\b(?:after|afterwards|then|from there|later)\b/.test(s));
  assert.ok(said, `${p.from} doesn't say that the claim's stage comes from \`CellDeps.onStage\` after \`nextStage\`:\n${p.text}`);
});
