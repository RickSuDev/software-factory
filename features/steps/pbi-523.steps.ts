// Step definitions for features/pbi-523-green-runs-own-scenarios-then-full-suite-once.feature.
//
// Every scenario runs PBI 550's cell harness (pbi-550.steps.ts): PBI 18's engine from the Background's run, PBI 389's
// gate commands and Definition of Done lines, the fake npm, the fake clock, fake CI on the commits Green makes by label,
// and the scripted Green agent. "Green's first gate run fails the scenario ...", "Green pushed <c> and ended its claim
// while CI on it was still running", "the next claim's cell runs from green" and "Green's brief names the scenario ..."
// are PBI 550's, and the Thens on what CI runs and on "the full suite" are #958's. On top of them:
//
// - "The run's item is number N": the cell's context holds the number, and the reports the fake npm writes carry its tag.
// - The repo's bdd.run may run through `npx cucumber-js`: a fake `npx` hands it to the fake npm as `npm run bdd`.
// - "The scenario S, tagged T, fails in ...": the report the fake npm writes at Green's gate holds S too, failing.
// - Green's brief is the prompt of the claim's last own Green call, and Green's second brief that of its second.
//
// The Thens on the brief read it a sentence at a time, so a word in one instruction can't stand in for another's. A
// sentence ends at the line's end, or at a full stop, question mark or exclamation mark with a space after it. "The
// full run" is the "full", "whole" or "entire" "suite", "scenario suite" or "run". A command is given in a code span, or
// on a line of its own in a code block, whole and with nothing added.
//
// - Run only the item's scenarios: a sentence says to "run", "only", the scenarios, the item's tag, and "while" or
//   "until".
// - The command for running them: the sentence holding the command names the scenarios and isn't about the full run.
//   The command for the full run: the sentence holding it is about the full run. For a code block, the sentence is
//   the last one above the block.
// - No full run until the item's scenarios pass: a sentence names the full run, says "don't", "do not", "not", "never"
//   or "no", and "until" or "before", with the item's tag and "pass"; the foreground and background are named in it.
// - One full run after they pass: a sentence says to run it "once", names the item's tag and "pass", and says "before"
//   Green finishes, ends, is done or hands over.
// - Rerun the failing scenarios: a sentence says to "run" or "rerun" the failing scenarios by name or tag, and says it's
//   for a fix.
// - Once more: a sentence says to run the full run "once more" or "again" before Green finishes, on a line that says
//   it's after a fix.
// - An attempt's findings are the reason its failed report gives the cell API, as `failureReason`.
// - No run asked for: no sentence tells Green to run, start, make or do the full run. Saying that CI runs it is fine.
//
// #958's signed-off scenarios hold that in a repo where CI doesn't run Green's gate no line of the brief says not to
// run "the full suite" in those words, so a line there calls it "the full scenario suite", as this feature does.
import { Before, BeforeStep, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ctx as pr128 } from "./pbi-128.steps.ts";
import { nameItem, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { nextClaim } from "./pbi-423.steps.ts";
import { enter550, m389, mine as p550, prepare } from "./pbi-550.steps.ts";

type Other = { name: string; tag: string; on: "each" | "first" };
type Mine = { item: number; other: Other | null };

function mine(world: object): Mine {
  const w = world as { pbi523?: Mine };
  assert.ok(w.pbi523, "this isn't a #523 scenario");
  return w.pbi523;
}

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

Before({ tags: "@pbi-523" }, function () {
  enter550(this);
  (this as { pbi523?: Mine }).pbi523 = { item: 482, other: null };
});

// PBI 550's harness reads CI through PBI 128's fake repo host, which passes CI on any commit no step names.
BeforeStep({ tags: "@pbi-523" }, function ({ pickleStep }) {
  const w = this as { pbi18?: unknown; pbi128?: unknown };
  if (!w.pbi18) return;
  if (!w.pbi128) pr128(this);
  if (pickleStep.text === "the cell runs") ready(this);
});

/** Readies PBI 550's run, with a fake npx and the scenarios this feature adds to what the fake npm reports. */
function ready(world: object): void {
  prepare(world);
  const c = cell(world);
  const bin = join(c.root, "pbi550-bin");
  writeFileSync(join(bin, "npx"), `#!/bin/sh\n[ "$1" = "cucumber-js" ] && shift\nexec ${JSON.stringify(join(bin, "npm"))} run bdd "$@"\n`);
  chmodSync(join(bin, "npx"), 0o755);
  const scripted = c.agent;
  assert.ok(scripted, "PBI 550's harness scripted no agent");
  c.agent = async (a, base) => {
    const answer = await scripted(a, base);
    rewriteReport(world, c.stage);
    return answer;
  };
}

/** Gives the report the scripted agent left the item's tag, and at Green the other item's failing scenario. */
function rewriteReport(world: object, stage: string): void {
  const { item, other } = mine(world);
  const file = m389(world).fixture;
  if (!existsSync(file)) return;
  const messages = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, any>);
  for (const t of messages.flatMap((x) => (x.pickle?.tags ?? []) as { name: string }[])) if (t.name === "@pbi-482") t.name = `@pbi-${item}`;
  const there = messages.some((x) => x.pickle && x.pickle.name === other?.name);
  if (other && stage === "green" && !there && (other.on === "each" || p550(world).greenCalls === 1)) {
    messages.push(
      { pickle: { id: "other", name: other.name, tags: [{ name: other.tag }],
        steps: [{ id: "other-a", type: "Action", text: "the thing runs" }, { id: "other-b", type: "Outcome", text: "it works" }] } },
      { testCase: { id: "other-c", pickleId: "other", testSteps: [{ id: "other-ta", pickleStepId: "other-a" }, { id: "other-tb", pickleStepId: "other-b" }] } },
      { testCaseStarted: { id: "other-r", testCaseId: "other-c" } },
      { testStepFinished: { testCaseStartedId: "other-r", testStepId: "other-ta", testStepResult: { status: "PASSED" } } },
      { testStepFinished: { testCaseStartedId: "other-r", testStepId: "other-tb", testStepResult: { status: "FAILED", message: "AssertionError" } } },
    );
  }
  writeFileSync(file, messages.map((x) => JSON.stringify(x)).join("\n") + "\n");
}

// ---- Given ----

Given("the run's item is number {int}", function (n: number) {
  mine(this).item = n;
  nameItem(cell(this), n);
});

Given("every {string} scenario passes in each of Green's gate runs", function (tag: string) {
  // PBI 550's scripted Green has each of the item's scenarios pass unless a step names one that fails.
  assert.equal(tag, `@pbi-${mine(this).item}`, "the run's item has another tag");
  assert.equal(p550(this).firstGateFails, null, "a step said one of the item's scenarios fails");
});

Given("the scenario {string}, tagged {string}, fails in each of Green's gate runs", function (name: string, tag: string) {
  mine(this).other = { name, tag, on: "each" };
});

Given("the scenario {string}, tagged {string}, fails in Green's first gate run only", function (name: string, tag: string) {
  mine(this).other = { name, tag, on: "first" };
});

// ---- reading the brief ----

function greenBrief(world: object, nth?: number): string {
  if (p550(world).claim > 1) nextClaim(world);
  const c = cell(world);
  settled(c);
  const own = c.agentCalls.filter((a) => a.stage === "green" && !a.agent && a.mode !== "judge" && !a.prompt.startsWith("# Definition of Done"));
  const call = nth === undefined ? own.at(-1) : own[nth - 1];
  assert.ok(call, `Green's agent ran ${own.length} time(s)`);
  return call.prompt;
}

function settled(c: CellCtx): void {
  assert.equal(c.error, null, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
}

const linesOf = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);
const sentencesOf = (text: string) => linesOf(text).flatMap((l) => l.split(/(?<=[.!?])\s+/));

const FULL = /\b(?:full|whole|entire)\s+(?:scenario\s+)?(?:suite|run)\b/i;
const NEGATION = /\b(?:don['’]t|do not|not|never|no)\b/i;
/** Whether the words say no, leaving out code spans: a command's `--tags "not @local"` forbids nothing. */
const forbids = (s: string) => NEGATION.test(s.replace(/`[^`]*`/g, "``"));
const FINISH = /\bbefore\b.*\b(?:finish|finishing|end|ending|done|hand|handing)\b/i;
const RUN = /\b(?:re-?)?run\b/i;
const MORE = /\b(?:once more|one more time|again)\b/i;
/** "Once" as a count, not as in "once every scenario passes" or "once more". */
const ONE_TIME = /\bonce\b(?!\s+(?:more|again|every|each|all|they|the|those|these|your|its?|you|that)\b|\s+`?@)/i;
const named = (s: string, tag: string) => new RegExp(`${tag}(?![\\w-])`).test(s);
const passes = (s: string) => /\bpass(?:es|ed)?\b/i.test(s);

const onlyOwn = (tag: string) => (s: string) =>
  RUN.test(s) && /\bonly\b/i.test(s) && /\bscenarios?\b/i.test(s) && named(s, tag) && /\b(?:while|until)\b/i.test(s);
const notUntil = (tag: string, where?: string) => (s: string) =>
  FULL.test(s) && forbids(s) && /\b(?:until|before)\b/i.test(s) && named(s, tag) && passes(s) && (!where || new RegExp(`\\b${where}\\b`, "i").test(s));
const onceAfter = (tag: string) => (s: string) =>
  FULL.test(s) && RUN.test(s) && !forbids(s) && ONE_TIME.test(s) && named(s, tag) && passes(s) && FINISH.test(s);
const rerunFailing = (s: string) =>
  RUN.test(s) && /\bfail(?:s|ed|ing)?\b/i.test(s) && /\bscenarios?\b/i.test(s) && /\bby (?:name or (?:by )?tag|tag or (?:by )?name)\b/i.test(s) && /\bfix(?:es|ed|ing)?\b/i.test(s);
const onceMore = (s: string) => FULL.test(s) && RUN.test(s) && !forbids(s) && MORE.test(s) && FINISH.test(s);

/** Whether a sentence tells its reader to make a full run: "run the full suite", with no "don't" in that clause. */
function asksForFullRun(s: string): boolean {
  const ask = /\b(?:re-?run|run|start|make|do)\s+(?:the|a|one)\s+(?:full|whole|entire)\s+(?:scenario\s+)?(?:suite|run)\b/gi;
  return [...s.matchAll(ask)].some((m) => {
    const clause = s.slice(0, m.index).split(/[;:]/).at(-1)!;
    return !forbids(clause) && !/\bCI(?:['’]ll| will| can| must| does)?\s*$/.test(clause);
  });
}

/** The sentences that give the command, whole: the one with its code span, or the last above its code block. */
function givenBy(brief: string, command: string): string[] {
  const out: string[] = [];
  let fenced = false;
  let above = "";
  for (const line of linesOf(brief)) {
    if (line.startsWith("```")) fenced = !fenced;
    else if (fenced) {
      if (line === command) out.push(above);
    } else {
      const sentences = sentencesOf(line);
      out.push(...sentences.filter((s) => s.includes(`\`${command}\``)));
      above = sentences.at(-1)!;
    }
  }
  return out;
}

function says(brief: string, test: (sentence: string) => boolean, what: string, which = "Green's brief"): void {
  assert.ok(sentencesOf(brief).some(test), `${which} doesn't tell Green ${what}:\n${brief}`);
}

// ---- Then: the item's own scenarios ----

Then(/^Green's (second )?brief tells Green to run only the scenarios tagged "([^"]+)" while it makes the item's scenarios pass$/, function (second: string | null, tag: string) {
  says(greenBrief(this, second ? 2 : undefined), onlyOwn(tag), `to run only the scenarios tagged ${tag} while it makes them pass`, `Green's ${second ?? ""}brief`);
});

Then("Green's brief gives the command {string} for running them", function (command: string) {
  const brief = greenBrief(this);
  const by = givenBy(brief, command);
  assert.ok(by.some((s) => /\bscenarios?\b/i.test(s) && !FULL.test(s)), `Green's brief doesn't give the command \`${command}\` for the item's scenarios:\n${brief}`);
});

// ---- Then: the full run ----

Then(/^Green's brief tells Green not to run the full scenario suite in the (foreground|background) until every "([^"]+)" scenario passes$/, function (where: string, tag: string) {
  says(greenBrief(this), notUntil(tag, where), `not to run the full scenario suite in the ${where} until every ${tag} scenario passes`);
});

Then("Green's second brief tells Green not to run the full scenario suite until every {string} scenario passes", function (tag: string) {
  says(greenBrief(this, 2), notUntil(tag), `not to run the full scenario suite until every ${tag} scenario passes`, "Green's second brief");
});

Then(/^Green's (second )?brief tells Green to run the full scenario suite once after every "([^"]+)" scenario passes, before it finishes$/, function (second: string | null, tag: string) {
  says(greenBrief(this, second ? 2 : undefined), onceAfter(tag), `to run the full scenario suite once after every ${tag} scenario passes, before it finishes`, `Green's ${second ?? ""}brief`);
});

Then("Green's brief gives the command {string} for the full run", function (command: string) {
  const brief = greenBrief(this);
  assert.ok(givenBy(brief, command).some((s) => FULL.test(s)), `Green's brief doesn't give the command \`${command}\` for the full run:\n${brief}`);
});

Then("Green's brief doesn't ask Green for a run of the full scenario suite", function () {
  const asked = sentencesOf(greenBrief(this)).filter((s) => asksForFullRun(s) || onceMore(s));
  assert.deepEqual(asked, [], "Green's brief asks Green for a run of the full scenario suite");
});

// ---- Then: a regression ----

Then("Green's brief tells Green to rerun the scenarios the full run shows failing by name or tag while it fixes them", function () {
  says(greenBrief(this), rerunFailing, "to rerun the failing scenarios by name or tag while it fixes them");
});

Then("Green's brief tells Green to run the full scenario suite once more after that fix, before it finishes", function () {
  const brief = greenBrief(this);
  const said = linesOf(brief).some((l) => /\bfix(?:es|ed|ing)?\b/i.test(l) && sentencesOf(l).some(onceMore));
  assert.ok(said, `Green's brief doesn't tell Green to run the full scenario suite once more after the fix, before it finishes:\n${brief}`);
});

// ---- Then: when Green is done ----

type Ended = { attempt: number; status: string; message?: string; failureReason?: string };

/** How each of the run's green attempts ended, oldest first. */
function greenEnds(world: object): Ended[] {
  const c = cell(world);
  settled(c);
  const ends = c.calls.filter((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status !== "started").map((x) => x.body as Ended);
  assert.ok(ends.length > 0, "no green attempt ended");
  return ends;
}

function failedOn(end: Ended, scenario: string): void {
  assert.equal(end.status, "failed", `green attempt ${end.attempt} ended ${end.status}`);
  const found = end.failureReason ?? "";
  assert.ok(found.includes(scenario), `green attempt ${end.attempt}'s findings don't name the scenario "${scenario}": ${found}`);
}

Then("no green attempt passes", function () {
  assert.deepEqual(greenEnds(this).filter((x) => x.status === "passed").map((x) => x.attempt), [], "the green attempts that passed");
});

Then("each green attempt's findings name the scenario {string}", function (scenario: string) {
  for (const end of greenEnds(this)) failedOn(end, scenario);
});

Then("Green's first attempt fails, and its findings name the scenario {string}", function (scenario: string) {
  failedOn(greenEnds(this)[0]!, scenario);
});

Then("Green's second attempt passes", function () {
  const second = greenEnds(this).find((x) => x.attempt === 2);
  assert.ok(second, "Green made no second attempt");
  assert.equal(second.status, "passed", `green attempt 2 ended ${second.status}: ${second.message ?? ""}`);
});
