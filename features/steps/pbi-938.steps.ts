// Step definitions for features/pbi-938-retro-quote-focuses-on-matched-text.feature.
//
// Every scenario runs PBI 451's Retro sweep and PBI 452's filing sweep against their fakes, with PBI 917's merged diff.
// Their steps are reused, and PBI 917's for a line the merged diff adds to a file and a line a retro PBI doesn't quote.
//
// The contract these steps read:
// - The merged diff adds a new file as one hunk from "/dev/null", "@@ -0,0 +1,N @@", each line an added one. PBI 917's
//   "adds the line L to F" puts a changed file's section after it.
// - An improvement row's `match` cell is the improvement's `match` in the Retro's reply, and an empty cell is no key.
// - A body's quote is the lines inside its fenced code blocks, without the hunk headers and the "…" that marks a gap,
//   each without its diff mark. It "holds lines A to B and no other line" when it is exactly those lines, in order.
// - A body "says its quote is around" lines in the words "around line 140" or "around lines 90 to 92".
// - The recorded Retro is retrosOf's (src/control/retro.ts), each improvement with its `match`, `part` and `lines`.
import { Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { retrosOf, type RetroImprovement } from "../../src/control/retro.ts";
import { item } from "./pbi-451.steps.ts";
import { ctx as filingCtx, that } from "./pbi-452.steps.ts";
import { ctx as diffCtx } from "./pbi-917.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

type Ctx = { files: Map<string, string[]> };

/** The new files the scenario's merged diff adds, by path, which the quote steps read line numbers from. */
function ctx(world: object): Ctx {
  const w = world as { pbi938?: Ctx };
  w.pbi938 ??= { files: new Map() };
  return w.pbi938;
}

function fileLines(world: object, path: string): string[] {
  const lines = ctx(world).files.get(path);
  assert.ok(lines, `the merged diff adds no new file "${path}"`);
  return lines;
}

Given("the merged diff of {string} adds the new file {string} with {int} lines, each reading {string} and its line number",
  function (title: string, path: string, count: number, word: string) {
    const lines = Array.from({ length: count }, (_, i) => `${word} ${i + 1}`);
    const { newFiles } = diffCtx(this);
    const id = item(this, title).id;
    newFiles.set(id, (newFiles.get(id) ?? new Map<string, string[]>()).set(path, lines));
    ctx(this).files.set(path, lines);
  });

Given("line {int} of the new file {string} reads {string} instead", function (n: number, path: string, text: string) {
  const lines = fileLines(this, path);
  assert.ok(n >= 1 && n <= lines.length, `"${path}" has no line ${n}`);
  // The merged diff holds this same array, so it changes too.
  lines[n - 1] = text;
});

/** The merged diff's lines a body quotes, in order. */
function quote(body: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const line of body.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    else if (fenced && !line.startsWith("@@") && line !== "…") out.push(line.replace(/^[+ ]/, ""));
  }
  return out;
}

function thatPbi(world: object): { body: string; what: string } {
  const i = that(world);
  return { body: i.body, what: `${i.repo}#${i.number}` };
}

function thatComment(world: object): { body: string; what: string } {
  const body = filingCtx(world).thatComment;
  assert.ok(body !== undefined, "no comment was named before");
  return { body, what: "the comment" };
}

function assertHolds(world: object, { body, what }: { body: string; what: string }, from: number, to: number, path: string): void {
  assert.deepEqual(quote(body), fileLines(world, path).slice(from - 1, to), `${what}'s quote isn't lines ${from} to ${to} of "${path}":\n${body}`);
}

function assertAround({ body, what }: { body: string; what: string }, where: string): void {
  assert.match(body, new RegExp(`\\baround ${where}\\b`), `${what} doesn't say its quote is around ${where}:\n${body}`);
}

Then("that retro PBI's quote holds lines {int} to {int} of {string} and no other line of it", function (from: number, to: number, path: string) {
  assertHolds(this, thatPbi(this), from, to, path);
});

Then("that comment's quote holds lines {int} to {int} of {string} and no other line of it", function (from: number, to: number, path: string) {
  assertHolds(this, thatComment(this), from, to, path);
});

Then("that retro PBI says its quote is around line {int}", function (n: number) {
  assertAround(thatPbi(this), `line ${n}`);
});

Then("that comment says its quote is around line {int}", function (n: number) {
  assertAround(thatComment(this), `line ${n}`);
});

Then("that retro PBI says its quote is around lines {int} to {int}", function (from: number, to: number) {
  assertAround(thatPbi(this), `lines ${from} to ${to}`);
});

Then("that retro PBI's quote starts at line {int} of {string}", function (n: number, path: string) {
  const { body, what } = thatPbi(this);
  assert.equal(quote(body)[0], fileLines(this, path)[n - 1], `${what}'s quote doesn't start at line ${n} of "${path}":\n${body}`);
});

Then("that retro PBI names no line its quote is around", function () {
  const { body, what } = thatPbi(this);
  assert.doesNotMatch(body, /\baround lines? \d/, `${what} names a line its quote is around:\n${body}`);
});

async function recorded(world: object, title: string, text: string): Promise<RetroImprovement> {
  const retros = await retrosOf(need().pool, item(world, title).id);
  assert.equal(retros.length, 1, `"${title}" has ${retros.length} Retros recorded`);
  const imp = retros[0].canBeImproved.find((e) => e.text === text);
  assert.ok(imp, `the recorded Retro of "${title}" has no problem "${text}"`);
  return imp;
}

Then("the recorded Retro of {string} keeps the match {string} for the problem {string}", long,
  async function (title: string, match: string, text: string) {
    assert.equal((await recorded(this, title, text)).match, match, `the recorded Retro doesn't keep the match for "${text}"`);
  });

Then("the recorded Retro of {string} keeps no match, part or lines for the problem {string}", long,
  async function (title: string, text: string) {
    const { match, part, lines } = await recorded(this, title, text);
    assert.deepEqual({ match, part, lines }, { match: undefined, part: undefined, lines: undefined });
  });
