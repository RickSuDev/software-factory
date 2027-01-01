// Step definitions for features/pbi-1660-addresser-self-reviews-its-fix.feature.
//
// Every scenario but the last runs the cell engine through #18's harness, with #128's fake repo host, scripted PR
// reviewer and scripted PR addresser. The run at address and its person's thread are #152's and #258's, and the run at
// PR review is #318's. The last scenario starts the worker's real main in a process of its own, as #1083's do. On top
// of them:
//
// - What the PR addresser says. This file replaces the text #128's addresser ends a call with, by the call's number in
//   the claim. A call no step gives a message keeps #128's, which holds "ADDRESS DONE" and no self-review line.
//   "Reports <line>" is that line, then "ADDRESS DONE".
// - The failed Definition of Done line. The run's dod.md gets a second line, whose command fails on a branch that holds
//   the PR addresser's first fix and not its second. "Given the failed line, the PR addresser commits a fix" is its
//   second call, which the cell makes in the same attempt.
// - The base's new commit is pushed to origin's main before the cell runs. GitHub can't say yet whether the PR merges
//   cleanly with it, since address merges the base only then or on a conflict (#809).
//
// What the Thens read:
// - The PR addresser's n-th brief is the prompt of its n-th call in the claim.
// - "The self-review instructions" are each section, list item or paragraph of a brief that speaks of a self-review or
//   of the addresser's own diff, outside the fenced data, in order. A paragraph or item that ends with a colon brings
//   the list after it along.
// - An attempt's record is its last /stage report other than `started`, and its recorded message is that report's
//   `message`. The message "holds the line" when the line stands on a line of its own there, as a list item or not, so a
//   failure that only quotes the addresser's last message doesn't count.
import { Before, Given, Then } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ADDRESS_DONE } from "../../src/cell/address-end.ts";
import { briefEntries, ctx as pr128, done, newPass, ordinal, raise, that, type AgentRecord } from "./pbi-128.steps.ts";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";

const REPO = "acme/app";
const PR = 57;
const BRANCH = "factory/pbi-482-r1";
const ADDRESSER = "factory-pr-addresser";
const REPORT = "SELF-REVIEW:";
const DOD_LINE = "The totals table is complete.";
// #128's addresser writes src/fix-<n>.txt in its n-th call.
const DOD_COMMAND = "test ! -e src/fix-1.txt || test -e src/fix-2.txt";
const ROOT = process.cwd();
const START_WORKER = join(ROOT, "features", "fixtures", "pbi-1083", "start-worker.ts");

type Mine = {
  /** What the PR addresser's calls end with, by call, from 0. */
  messages: Map<number, string>;
  installed: boolean;
  /** The base's new commit, when a step made one. */
  baseSha: string | null;
  started: string[] | null;
  /** The worker's line the last "exactly one line" step found. */
  line: string | null;
};

function mine(world: object): Mine {
  const { pbi1660 } = world as { pbi1660?: Mine };
  assert.ok(pbi1660, "this isn't a @pbi-1660 scenario");
  return pbi1660;
}

function cell(world: object): CellCtx {
  const { pbi18 } = world as { pbi18?: CellCtx };
  assert.ok(pbi18, "no run was set up");
  return pbi18;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** What the steps #1074 and #1487 already define hand over to in this item's scenarios. */
export const pbi1660 = {
  active: (world: object) => (world as { pbi1660?: Mine }).pbi1660 !== undefined,
  addresserRan(world: object, n: number) {
    const { c } = done(world);
    assert.equal(c.addresserCalls.length, n, `the PR addresser ran in ${c.addresserCalls.map((a) => a.stage).join(", ") || "no stage"}`);
  },
  addressRanAttempts(world: object, n: number) {
    const { run } = done(world);
    const started = run.calls.filter((x) => x.route === "/stage" && x.body.stageId === "address" && x.body.status === "started").map((x) => x.body.attempt);
    assert.equal(started.length, n, `address ran attempts ${started.join(", ") || "none"}`);
  },
  startLine: (world: object) => (world as { pbi1660?: Mine }).pbi1660?.line ?? null,
};

Before({ tags: "@pbi-1660" }, function () {
  (this as { pbi1660?: Mine }).pbi1660 = { messages: new Map(), installed: false, baseSha: null, started: null, line: null };
  (this as { workerStart?: () => Promise<void> }).workerStart = () => new Promise((resolve) => {
    execFile(process.execPath, [START_WORKER, join(ROOT, "src", "worker", "main.ts")],
      { cwd: ROOT, env: { PATH: process.env.PATH, HOME: process.env.HOME }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 240_000 },
      (_e, stdout) => {
        mine(this).started = stdout.split("\n").filter((l) => l !== "");
        resolve();
      });
  });
});

// ---- Givens: what the PR addresser does and says ----

/** Puts the scripted last messages over #128's addresser's own. */
function install(world: object) {
  const m = mine(world);
  if (m.installed) return;
  m.installed = true;
  const run = cell(world);
  const c = pr128(world);
  const prev = run.agent;
  run.agent = async (a, base) => {
    const n = c.addresserCalls.length;
    const r = prev ? await prev(a, base) : await base(a);
    const said = a.agent === ADDRESSER ? m.messages.get(n) : undefined;
    return said === undefined ? r : { ...r, text: said };
  };
}

/** The PR addresser's next call fixes the finding last named with a new commit, and ends with `message` when given. */
function fixes(world: object, message?: string) {
  const c = pr128(world);
  says(world, message);
  newPass(c).actions.set(that(c), { kind: "fix", reported: true });
}

/** The PR addresser's next call only replies to the finding last named. */
function replies(world: object, reply: string, message: string) {
  const c = pr128(world);
  says(world, message);
  newPass(c).actions.set(that(c), { kind: "reply", body: reply });
}

/** The message of the PR addresser's next call: the one the next newPass is for. */
function says(world: object, message: string | undefined) {
  install(world);
  if (message !== undefined) mine(world).messages.set(pr128(world).addresses.length, message);
}

const reporting = (line: string) => `Dealt with the thread.\n\n${line}\n${ADDRESS_DONE}`;
const UNREPORTED = `Dealt with the thread.\n${ADDRESS_DONE}`;

Given("the PR addresser's first attempt commits a change and ends without the line {string}", function (line: string) {
  assert.equal(line, ADDRESS_DONE);
  fixes(this, "I changed the rounding and will go on with its test.");
});

Given("the PR addresser's first attempt commits a change, and its last message is:", function (text: string) {
  fixes(this, text);
});

Given("the PR addresser's second attempt fixes that thread with a new commit", function () {
  assert.equal(pr128(this).addresses.length, 1, "the scenario scripts one attempt before the second");
  fixes(this);
});

Given(/^the PR addresser (?:fixes that thread|fixes it) with a new commit, and its last message is:$/, function (text: string) {
  fixes(this, text);
});

Given(/^the PR addresser (?:fixes it|then fixes it) with a new commit, and reports "([^"]*)"$/, function (line: string) {
  fixes(this, reporting(line));
});

Given(/^the PR addresser (?:fixes it|then fixes it) with a new commit, and its last message holds no self-review line$/, function () {
  fixes(this, UNREPORTED);
});

Given("the PR addresser only replies {string} on that thread, and its last message is:", function (reply: string, text: string) {
  replies(this, reply, text);
});

Given("the PR addresser only replies {string} on that thread, and its last message holds no self-review line", function (reply: string) {
  replies(this, reply, UNREPORTED);
});

Given(/^the PR addresser fixes that thread with a new commit that fails a Definition of Done line naming no CI check(?:, and reports "([^"]*)")?$/, function (line: string | undefined) {
  cell(this).dod += `- [ ] ${DOD_LINE} \`run: ${DOD_COMMAND}\`\n`;
  fixes(this, line === undefined ? undefined : reporting(line));
});

Given(/^given the failed line, the PR addresser commits a fix that passes it(?:, and reports "([^"]*)")?$/, function (line: string | undefined) {
  assert.equal(pr128(this).addresses.length, 1, "the fix for the failed line is the PR addresser's second commit");
  fixes(this, line === undefined ? undefined : reporting(line));
});

Given(/^the PR reviewer then reports a finding "([^"]*)" on line (\d+) of "([^"]*)" on its first review$/, function (body: string, line: string, path: string) {
  raise(pr128(this), 1, { path, line: Number(line), body });
});

Given("the PR addresser fixes the reviewer's finding with a new commit", function () {
  fixes(this);
});

Given("the base has a new commit, which the factory merges into the branch before the PR addresser runs", function () {
  const seed = join(cell(this).root, "seed");
  git(seed, "checkout", "-q", "main");
  writeFileSync(join(seed, "base.txt"), "a change someone else merged\n");
  git(seed, "add", "-A");
  git(seed, "commit", "-q", "-m", "someone else's change");
  git(seed, "push", "-q", "origin", "main");
  mine(this).baseSha = git(seed, "rev-parse", "HEAD");
  const pr = pr128(this).host.prs.find((p) => p.repo === REPO && p.number === PR);
  assert.ok(pr, `the repo host holds no PR #${PR}`);
  pr.mergeable = null;
});

// ---- Thens: the PR addresser's briefs ----

function call(world: object, which: string): AgentRecord {
  const { c } = done(world);
  const r = c.addresserCalls[ordinal(which) - 1];
  assert.ok(r, `the PR addresser ran ${c.addresserCalls.length} times, so it has no ${which} brief`);
  return r;
}

const ABOUT = /self-review|\b(?:your|its) own diff\b/i;

type Block = { kind: "heading" | "item" | "paragraph"; text: string; level: number };

/** A brief's prose in blocks: its headings, top-level list items with what's indented under them, and paragraphs. */
function blocks(prompt: string): Block[] {
  const out: Block[] = [];
  let open = false;
  for (const line of prompt.replace(/^(`{3,}).*\n[\s\S]*?^\1$/gm, "").split("\n")) {
    const last = out.at(-1);
    const heading = /^(#+) /.exec(line);
    if (heading) { out.push({ kind: "heading", text: line, level: heading[1]!.length }); open = false; }
    else if (/^(?:[-*]|\d+\.) /.test(line)) { out.push({ kind: "item", text: line, level: 0 }); open = true; }
    else if (line.trim() === "") open = false;
    else if (last && (open || (last.kind === "item" && /^\s/.test(line)))) last.text += `\n${line}`;
    else { out.push({ kind: "paragraph", text: line, level: 0 }); open = true; }
  }
  return out;
}

/** The self-review instructions a brief holds, as the top of this file says, in order. */
function instructions(prompt: string): string[] {
  const out: string[] = [];
  let section = 0; // the level of the heading about the self-review the block is under
  let list = false; // whether the last block taken announced a list
  for (const b of blocks(prompt)) {
    if (b.kind === "heading") {
      if (section && b.level <= section) section = 0;
      if (!section && ABOUT.test(b.text)) section = b.level;
      list = false;
    } else if (b.kind !== "item") list = false;
    if (!section && !list && !ABOUT.test(b.text)) continue;
    out.push(b.text);
    if (b.text.trimEnd().endsWith(":")) list = true;
  }
  return out;
}

const sentences = (blocks: string[]) => blocks.flatMap((b) => b.split(/(?<=[.!?])\s+|\n+/)).map((s) => s.trim()).filter(Boolean);

/** One sentence of the brief's self-review instructions matches every pattern. */
function tells(world: object, which: string, what: string, ...patterns: RegExp[]) {
  const told = instructions(call(world, which).prompt);
  assert.ok(sentences(told).some((s) => patterns.every((p) => p.test(s))),
    `the PR addresser's ${which} brief doesn't ${what}. Its self-review instructions: ${told.join("\n") || "none"}`);
}

const BEFORE_END = /\bbefore you (?:end|finish|stop)\b/i;

function tellsToReview(world: object, which: string) {
  tells(world, which, "tell it to review its own diff before it ends", /\breview your own diff\b/i, BEFORE_END);
}

Then(/^the PR addresser's (\w+) brief tells it to review its own diff before it ends$/, function (which: string) {
  tellsToReview(this, which);
});

Then("the PR addresser's first brief, at address, tells it to review its own diff before it ends", function () {
  assert.equal(call(this, "first").stage, "address", "the PR addresser's first call wasn't at address");
  tellsToReview(this, "first");
});

Then(/^the PR addresser's (\w+) brief says that diff runs from the branch tip last pushed to its new commit$/, function (which: string) {
  tells(this, which, "say the diff runs from the branch tip last pushed to its new commit",
    /\bdiff\b/i, /\bfrom the (?:branch(?:'s)? )?tip last pushed\b.*\bto your (?:new|last|latest) commit\b/i);
});

Then(/^the PR addresser's (\w+) brief says that diff includes commits an unfinished attempt left$/, function (which: string) {
  tells(this, which, "say the diff includes commits an unfinished attempt left",
    /\binclud(?:es?|ing)\b.*\bcommits\b.*\bunfinished attempt(?: of yours)? left\b/i);
});

/** What each row of the @ac-3 table looks like in the instructions. */
const CHECKS: Record<string, RegExp[]> = {
  "empty values": [/\bempty\b.*\bvalues\b/i],
  "repeated values": [/\brepeated\b.*\bvalues\b/i],
  "values that are already present": [/\balready[- ]present\b.*\bvalues\b|\bvalues\b.*\balready present\b/i],
  "input with other content before the part the code reads": [/\binput with other content\b.*\bbefore\b.*\bthe part the code reads\b/i],
  "input with other content after the part the code reads": [/\binput with other content\b.*\bafter\b.*\bthe part the code reads\b/i],
  "that each caller passes any new value through": [/\b(?:each|every) caller passes (?:any|each|every) new value through\b/i],
  "that a test covers each caller's passing of a new value": [/\bcaller\b/i, /\ba test covers (?:it|that|that passing|each caller's passing)\b|\ba test covering (?:it|that)\b/i],
  "that a test fails when the behaviour is wrong": [/\ba test fails when the behaviour is wrong\b/i],
};

Then("the PR addresser's first brief tells it to check each of these, for each behaviour its diff adds or alters:", function (table: DataTable) {
  tells(this, "first", "ask for the checks for each behaviour its diff adds or alters", /\bcheck\b/i, /\beach behaviour (?:your|the|that|it) ?(?:own )?(?:diff )?adds or alters\b/i);
  for (const { check } of table.hashes()) {
    const patterns = CHECKS[check!];
    assert.ok(patterns, `no pattern for the check "${check}"`);
    tells(this, "first", `tell it to check ${check}`, ...patterns);
  }
});

Then("the PR addresser's first brief tells it to correct what its self-review finds and commit that before it ends", function () {
  tells(this, "first", "tell it to correct and commit what its self-review finds before it ends", /\bcorrect (?:what|whatever|anything) (?:you|it|the self-review) finds?\b/i, /\bcommit\b/i, BEFORE_END);
});

Then("the PR addresser's first brief tells it to report one line {string} for each new or altered behaviour", function (line: string) {
  const told = instructions(call(this, "first").prompt);
  assert.ok(told.some((b) => b.includes(line) && /\bone line (?:per|for each) new or altered behaviour\b/i.test(b)),
    `the PR addresser's first brief doesn't ask for one line \`${line}\` for each new or altered behaviour: ${told.join("\n") || "none"}`);
});

Then("the PR addresser's first brief tells it to report {string} when its diff adds or alters no behaviour", function (line: string) {
  const told = instructions(call(this, "first").prompt);
  assert.ok(sentences(told).some((s) => s.includes(line) && /\b(?:adds or alters|new or altered) (?:no behaviour|none)\b|\bno (?:new or altered )?behaviour\b/i.test(s)),
    `the PR addresser's first brief doesn't ask for \`${line}\` when its diff adds or alters no behaviour: ${told.join("\n") || "none"}`);
});

Then("the PR addresser's first brief tells it to write its self-review lines before the line {string}", function (line: string) {
  tells(this, "first", `tell it to write its self-review lines before the line ${line}`, /\blines?\b/i, new RegExp(`\\bbefore\\b[^.]*\\b${line}\\b`));
});

Then("the PR addresser's first brief tells it to end its last message with the line {string}", function (line: string) {
  const { prompt } = call(this, "first");
  assert.ok(prompt.includes(`end your last message with the line \`${line}\``), `the PR addresser's first brief doesn't tell it to end its last message with the line ${line}`);
});

Then("the PR addresser's second brief, at PR review, holds {string} among its review comments", function (body: string) {
  const { prompt, stage } = call(this, "second");
  assert.equal(stage, "pr-review", "the PR addresser's second call wasn't at PR review");
  const bodies = briefEntries(prompt).filter((x) => typeof x.threadId === "string").map((x) => x.body);
  assert.ok(bodies.includes(body), `the PR addresser's second brief lacks "${body}" among its review comments: ${JSON.stringify(bodies)}`);
});

Then("the PR addresser's second brief holds the same self-review instructions as its first, word for word", function () {
  const first = instructions(call(this, "first").prompt);
  assert.ok(first.length, "the PR addresser's first brief holds no self-review instructions");
  assert.deepEqual(instructions(call(this, "second").prompt), first);
});

Then("the PR addresser's second brief names the failed Definition of Done line as a finding", function () {
  const { prompt, stage } = call(this, "second");
  assert.equal(stage, "address");
  assert.ok(prompt.split("\n").some((l) => l.startsWith("- ") && l.includes("Definition of Done line 2") && l.includes(DOD_LINE)),
    `the PR addresser's second brief doesn't name the failed Definition of Done line:\n${prompt}`);
});

// ---- Thens: the attempt's record ----

/** The record of the stage's first attempt in the claim. */
function record(world: object, stage: string): Record<string, any> {
  const { run } = done(world);
  const all = run.calls.filter((x) => x.route === "/stage" && x.body.stageId === stage).map((x) => x.body);
  const first = all.find((b) => b.status === "started");
  assert.ok(first, `${stage} never started`);
  const r = all.filter((b) => b.attempt === first.attempt && b.status !== "started").at(-1);
  assert.ok(r, `${stage}'s first attempt never ended`);
  return r;
}

const messageLines = (world: object, stage: string) => String(record(world, stage).message ?? "").split("\n").map((l) => l.trim().replace(/^[-*] /, ""));

function holdsLine(world: object, stage: string, line: string) {
  const lines = messageLines(world, stage);
  assert.ok(lines.includes(line), `the recorded message of ${stage}'s first attempt doesn't hold the line ${JSON.stringify(line)}:\n${lines.join("\n")}`);
}

/** The message's lines that speak of a self-review, other than the addresser's own. */
const onSelfReview = (world: object, stage: string) => messageLines(world, stage).filter((l) => !l.startsWith(REPORT) && /self-review/i.test(l));

const STAGE = "(address|pr-review)";

Then(new RegExp(`^the recorded message of ${STAGE}'s first attempt holds the line "([^"]*)"$`), function (stage: string, line: string) {
  holdsLine(this, stage, line);
});

Then(new RegExp(`^the recorded message of ${STAGE}'s first attempt holds each of these lines:$`), function (stage: string, table: DataTable) {
  for (const r of table.hashes()) holdsLine(this, stage, r.line!);
});

Then(new RegExp(`^the recorded message of ${STAGE}'s first attempt says the PR addresser reported no self-review$`), function (stage: string) {
  assert.ok(onSelfReview(this, stage).some((l) => /\baddresser\b.*\breported no self-review\b/i.test(l)),
    `the recorded message of ${stage}'s first attempt doesn't say the PR addresser reported no self-review:\n${messageLines(this, stage).join("\n")}`);
});

Then(new RegExp(`^the recorded message of ${STAGE}'s first attempt (?:doesn't say the PR addresser reported no self-review|says nothing about a missing self-review)$`), function (stage: string) {
  const { baseSha } = mine(this);
  if (baseSha) {
    // The scenario is about a merge the branch holds before the addresser runs, so the merge has to have happened.
    const { head } = call(this, "first");
    assert.ok(git(cell(this).dir, "rev-list", head).split("\n").includes(baseSha), "the factory hadn't merged the base when the PR addresser ran");
  }
  assert.deepEqual(onSelfReview(this, stage), [], `the recorded message of ${stage}'s first attempt speaks of a missing self-review`);
});

Then(/^address's first attempt is recorded as (not )?finished$/, function (not: string | undefined) {
  assert.equal(record(this, "address").finished, !not);
});

Then(new RegExp(`^${STAGE}'s first attempt is recorded as (passed|failed)$`), function (stage: string, status: string) {
  const r = record(this, stage);
  assert.equal(r.status, status, `${stage}'s first attempt is recorded ${r.status}: ${r.message ?? ""}`);
});

// ---- Thens: what the attempt did ----

Then("the PR addresser's commit was pushed", function () {
  const { c, run } = done(this);
  const sha = c.addresserShas[0];
  assert.ok(sha, "the PR addresser made no commit");
  assert.ok(git(run.origin, "rev-list", BRANCH).split("\n").includes(sha), "the item's branch on GitHub doesn't hold the PR addresser's commit");
});

Then("the thread {string} is resolved", function (body: string) {
  const { c } = done(this);
  const all = c.host.reviewComments.get(`${REPO}#${PR}`) ?? [];
  const id = all.find((x) => x.body === body)?.threadId;
  assert.ok(id, `no thread opens with "${body}"`);
  assert.ok(all.filter((x) => x.threadId === id).every((x) => x.resolved), `the thread "${body}" is still open`);
});

// ---- Thens: the worker's start line ----

Then("exactly one line it prints as it starts says that the PR addresser is asked to self-review the new code in its fix", function () {
  const m = mine(this);
  assert.ok(m.started?.length, "the worker printed no line as it started");
  const saying = m.started.filter((l) => /\bPR addresser is asked to self-review the new code in its fix\b/i.test(l));
  assert.equal(saying.length, 1, `the worker printed ${saying.length} lines saying so:\n${m.started.join("\n")}`);
  m.line = saying[0]!;
});
