// Step definitions for features/pbi-1648-watch-floor-priority-costs-few-points.feature, on top of those of
// pbi-1566.steps.ts, which run the real watch-floor.mjs against the stand-in gh and hold the scenario's state.
//
// The stand-in records each page of the board a query asks for, as the places of its entries in the listing. So a page
// "that holds issue 7" is any page with its entry's place in it, whatever size of page the command asks for.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Board, Call } from "../fixtures/pbi-1566-stand-in-gh.ts";
import { boardOf, calls, ctx, errorMessage, holds, SKILL_DIR, story } from "./pbi-1566.steps.ts";

const topUpSteps = new WeakMap<object, string>();

// ---- The stand-in gh -----------------------------------------------------------------------------------------------

function placeOf(world: object, issue: number): number {
  const at = boardOf(world).entries.findIndex((e) => e.issue === issue);
  assert.ok(at >= 0, `the board doesn't list issue ${issue}`);
  return at;
}

Given("a stand-in gh whose board lists {int} issues, none of them issue {int}", function (count: number, issue: number) {
  const entries = Array.from({ length: count }, (_, i) => ({ issue: 1000 + i, entry: `E${1000 + i}`, priority: "3" }));
  assert.ok(!entries.some((e) => e.issue === issue), `the board shouldn't list issue ${issue}`);
  holds(this, entries);
});

Given("the stand-in gh fails the board's first page with the error {string}", function (error: string) {
  boardOf(this).failing = { at: 0, error };
});

Given("the stand-in gh fails the board page that holds issue {int} with the error {string}", function (issue: number, error: string) {
  boardOf(this).failing = { at: placeOf(this, issue), error };
});

const pages = (world: object) => calls(world).flatMap((c) => c.pages ?? []);

Then("the stand-in gh was asked for the board page that holds issue {int}", function (issue: number) {
  const at = placeOf(this, issue);
  assert.ok(pages(this).some((p) => p.from <= at && at < p.to), `gh should have been asked for the page that holds issue ${issue}; ${story(this)}`);
});

Then("the stand-in gh was asked for every page of the board", function () {
  const asked = pages(this);
  const missed = boardOf(this).entries.filter((_, at) => !asked.some((p) => p.from <= at && at < p.to));
  assert.equal(missed.length, 0, `gh should have been asked for every page, and ${missed.length} entries were on none it was asked for; ${story(this)}`);
});

Then("the stand-in gh's board shows issue {int} with priority {string}", function (issue: number, priority: string) {
  const board = JSON.parse(readFileSync(join(ctx(this).dir!, "board.json"), "utf8")) as Board;
  assert.equal(board.entries.find((e) => e.issue === issue)?.priority, priority, `issue ${issue} should be at priority ${priority}; ${story(this)}`);
});

Then("the stand-in gh was never asked to run {string}", function (command: string) {
  const words = command.replace(/^gh /, "");
  const asked = calls(this).map((c) => c.args.join(" ")).filter((a) => ` ${a} `.includes(` ${words} `));
  assert.deepEqual(asked, [], `gh should never be asked to run "${command}"`);
});

/** Whether a call asks to add an entry, one the stand-in refused included. */
const asksToAdd = (c: Call) => /^item-(add|create)$/.test(c.args[1] ?? "") || c.args.some((a) => /^--(add-)?project\b(?!-)/.test(a) || /\bmutation\b/.test(a));

Then("the stand-in gh was asked to add no entry", function () {
  assert.deepEqual(calls(this).filter(asksToAdd).map((c) => c.args.join(" ")), [], "gh should have been asked to add nothing");
});

Then("the watch-floor command's error includes {string}", function (text: string) {
  assert.ok(errorMessage(this).includes(text), `the error should include ${JSON.stringify(text)}; ${story(this)}`);
});

// ---- SKILL.md ------------------------------------------------------------------------------------------------------

When("its top-up step is read from start to end", function () {
  const skill = ctx(this).skill ?? "";
  const start = skill.indexOf("**Topping up the bug priorities.**");
  const end = skill.indexOf("**Reading a lost claim.**", start);
  assert.ok(start >= 0 && end > start, 'SKILL.md has no top-up step from "Topping up the bug priorities" to "Reading a lost claim"');
  topUpSteps.set(this, skill.slice(start, end));
});

/** The step's commands: each fenced block, and each code span that holds more than one word. */
function commandsIn(step: string): string[] {
  const fence = /^[ \t]*```[^\n]*\n([\s\S]*?)^[ \t]*```/gm;
  const blocks = [...step.matchAll(fence)].map((m) => m[1]!);
  const spans = [...step.replace(fence, "").matchAll(/`([^`]+)`/g)].map((m) => m[1]!).filter((s) => /\s/.test(s.trim()));
  return [...blocks, ...spans].map((c) => c.replace(/\\\r?\n/g, " ").replace(/\s+/g, " ").trim());
}

Then("no command in the top-up step runs {string}", function (command: string) {
  const step = topUpSteps.get(this);
  assert.ok(step, "the top-up step wasn't read");
  const commands = commandsIn(step);
  assert.ok(commands.length > 0, "the top-up step has no command");
  // The bare name, with no board to list, is text about the command and not a run of it.
  assert.deepEqual(commands.filter((c) => c !== command && c.includes(command)), [], `no command in the top-up step should run "${command}"`);
  // A command of the watch-floor script would run it just as well, from inside the script.
  if (commands.some((c) => c.includes("watch-floor.mjs"))) {
    const subcommand = command.split(" ").at(-1)!;
    const code = readFileSync(join(SKILL_DIR, "watch-floor.mjs"), "utf8").split("\n").filter((l) => !/^\s*(?:\/\/|\/?\*)/.test(l));
    assert.deepEqual(code.filter((l) => new RegExp(`["'\`]${subcommand}["'\`]`).test(l)), [], `the watch-floor script, which the top-up step runs, shouldn't run "${command}"`);
  }
});
