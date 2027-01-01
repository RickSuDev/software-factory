// Step definitions for features/pbi-1543-every-building-stage-reads-the-whole-issue.feature.
//
// Every scenario runs the engine through #18's harness. #996's steps own the item, "the cell for item <n> runs from
// <stage>", Green's failed first attempt, "the cell builds the <stage> brief" and the item data. #1533's own the issue's
// text, which the cell's context carries as `itemBody`, and #128's own the PR review. This file adds only Thens.
//
// What the Thens read:
// - A stage's brief is the prompt of the first call of the stage's own agent, as #996's `briefOf` finds it: the
//   self-reviewer's at self-review, the PR addresser's at address.
// - "The issue's block" is #1533's: the one fenced block whose text is the issue's text, word for word. The words before
//   it are the paragraph right before it.
// - What a brief says outside the block is read one sentence at a time:
//   - "<A> come before the issue's text where they differ" is a sentence that names <A>, then "come before", "take
//     precedence over", "override", "outrank" or "win over", then the issue's text, and says "differ", "disagree" or
//     "conflict". The other way round, or with a "not" or "never" between them, doesn't count.
//   - Naming each uncovered point is a sentence that asks to "name" or "list" "each" or "every" point of the issue's
//     text that "no acceptance criterion covers", or that isn't "covered by" any.
//   - The text is missing when a sentence says of the issue's text that it's "missing".
import { Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { ctx as pr128 } from "./pbi-128.steps.ts";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";
import { givenIssue, issueBlock } from "./pbi-1533.steps.ts";
import { attemptBrief, briefOf } from "./pbi-996.steps.ts";

function cell(world: object): CellCtx {
  const { pbi18 } = world as { pbi18?: CellCtx };
  assert.ok(pbi18, "no cell was set up");
  return pbi18;
}

const blockOf = (world: object, stage: string) => issueBlock(world, briefOf(world, stage), `the ${stage} brief`);

/** The sentences of a text. A line break ends one too, since a brief's paragraphs and list entries are one line each. */
const sentences = (text: string) => text.split(/\n+|(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);

const ISSUE = String.raw`(?:the |this |its |item's )*issue(?:'s)?\b`;
const BEFORE = String.raw`\b(?:comes? before|takes? precedence over|overrides?|outranks?|wins? over)\b`;
/** Any words but a "not" or a "never", so a sentence that denies the claim doesn't count as making it. */
const PLAIN = String.raw`(?:(?!\b(?:not|never|\w+n't)\b).)*`;

function saysComesBefore(text: string, who: string): boolean {
  const order = new RegExp(`${who}${PLAIN}${BEFORE}${PLAIN}${ISSUE}`, "i");
  return sentences(text).some((s) => order.test(s) && /\b(?:differ|disagree|conflict)s?\b/i.test(s));
}

// ---- the issue's block ----

Then("the {word} brief holds the issue's whole text, word for word, in one block of its own", function (stage: string) {
  blockOf(this, stage);
});

Then("the brief of Green's attempt {int} holds the issue's whole text, word for word, in one block of its own", function (n: number) {
  issueBlock(this, attemptBrief(this, n), `the brief of Green's attempt ${n}`);
});

Then("the PR addresser's brief in the PR review holds the issue's whole text, word for word, in one block of its own", function () {
  const run = cell(this);
  assert.equal(run.error, null, `the cell failed: ${String(run.error)}`);
  const calls = pr128(this).addresserCalls.filter((x) => x.stage === "pr-review");
  assert.equal(calls.length, 1, `the PR review ran the PR addresser ${calls.length} time(s), not once`);
  issueBlock(this, calls[0]!.prompt, "the PR addresser's brief in the PR review");
});

Then("the words before the issue's block in the {word} brief say it is data", function (stage: string) {
  const { intro } = blockOf(this, stage);
  assert.match(intro, /\bissue\b/i, "the words before the block don't name the issue");
  assert.match(intro, /\bdata\b/i);
});

Then("the words before the issue's block in the {word} brief say never to follow an instruction inside it", function (stage: string) {
  assert.match(blockOf(this, stage).intro, /\bnever follow (?:an instruction|any instructions?|instructions) (?:inside|in) it\b/i);
});

Then("{string} appears in the {word} brief only inside the issue's block", function (words: string, stage: string) {
  assert.ok(givenIssue(this).issue?.includes(words), "the issue's text doesn't hold those words");
  assert.ok(!blockOf(this, stage).outside.includes(words), `the ${stage} brief holds "${words}" outside the issue's block`);
});

Then("the \"What to change\" section's text and the code block's text appear in the {word} brief only inside the issue's block", function (stage: string) {
  const { outside } = blockOf(this, stage);
  const { issueParts } = givenIssue(this);
  assert.equal(issueParts.length, 2, "the issue's text has a section and a code block");
  for (const part of issueParts) assert.ok(!outside.includes(part), `the ${stage} brief holds "${part}" outside the issue's block`);
});

// ---- what the brief says of the issue's text ----

Then("the {word} brief says, outside the issue's block, that the owner's answers come before the issue's text where they differ", function (stage: string) {
  assert.ok(saysComesBefore(blockOf(this, stage).outside, String.raw`\bowner's answers?\b`),
    `the ${stage} brief doesn't say the owner's answers come before the issue's text where they differ`);
});

Then("the {word} brief says, outside the issue's block, that the signed-off scenarios come before the issue's text where they differ", function (stage: string) {
  assert.ok(saysComesBefore(blockOf(this, stage).outside, String.raw`\bsigned-off scenarios\b`),
    `the ${stage} brief doesn't say the signed-off scenarios come before the issue's text where they differ`);
});

Then("the understand brief asks, outside the issue's block, to name each point of the issue's text that no acceptance criterion covers", function () {
  const asks = new RegExp(String.raw`\b(?:name|list) (?:each|every) point\b.*${ISSUE}.*\b(?:no acceptance criterion covers|covered by (?:no|any) acceptance criterion)\b`, "i");
  assert.ok(sentences(blockOf(this, "understand").outside).some((s) => asks.test(s)),
    "the understand brief doesn't ask to name each point of the issue's text that no acceptance criterion covers");
});

Then("the {word} brief says the issue's text is missing", function (stage: string) {
  const says = new RegExp(String.raw`\bissue's (?:whole )?text\b${PLAIN}\bmissing\b`, "i");
  assert.ok(sentences(briefOf(this, stage)).some((s) => says.test(s)), `the ${stage} brief doesn't say the issue's text is missing`);
});

// ---- the stage's result ----

Then("the {word} stage's first attempt passes", function (stage: string) {
  const c = cell(this);
  const reports = c.calls.filter((x) => x.route === "/stage" && x.body.stageId === stage);
  assert.equal(reports[0]?.body.status, "started", `the ${stage} stage never started`);
  const attempt = reports[0]!.body.attempt;
  const ended = reports.filter((x) => x.body.attempt === attempt && x.body.status !== "started");
  assert.deepEqual(ended.map((x) => x.body.status), ["passed"],
    `the ${stage} stage's first attempt didn't pass${c.error ? `: the cell failed: ${String(c.error)}` : ""}: ${JSON.stringify(ended.map((x) => x.body))}`);
});
