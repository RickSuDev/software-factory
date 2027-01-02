// Step definitions for features/pbi-1713-compare-approved-rule-text-with-main.feature.
//
// Every scenario but the start line's runs the engine through PBI 18's harness with PBI 128's fake repo host, as #638's
// do. Reused as they are: #638's item body, "the cell runs from green", address set-up and approved-text Thens, and
// #1340's "the worker prints its start lines".
//
// What the Givens build:
// - "Has read, oldest first" commits each row to main in the scratch repo's seed and pushes it: a design spec at
//   SPEC_PATH holding every section a step has named, or the policy file. After each commit, main is merged into the
//   item's branch in the cell's checkout, and the branch is pushed.
// - "The item's branch doesn't hold main's last commit" puts the branch, on origin too, back to where it was before the
//   last of those merges. The checkout's origin/main stays at main's last commit, as the clone a claim starts with
//   fetches it (cloneRun in src/cell/git.ts), which the engine alone doesn't do for a claim from green.
// - "A scenario fails in Green's gate on the first attempt" has the report the gate reads hold one failed scenario after
//   each agent call of Green's first attempt.
//
// What the Thens read:
// - The changed-text block opens at a line that is CHANGED_TEXT_HEADING (src/cell/approved-text.ts) and runs to the next
//   heading of level one or two, or the brief's end. An entry opens at a line `### <label>`, as in the approved-text
//   block, and holds one list item, opening with "- " at the start of a line, for each changed sentence.
// - An item quotes the approved sentence and then, unless main removed it, main's current wording, each whole and alone
//   in double quotation marks or on `> ` lines, and quotes nothing else. It names main. For a removed sentence it quotes
//   the approved one only and says main "removed" it.
// - The instruction is one sentence of the block: "keep", "main", "newer", and "add only what the After adds".
// - "Names no changed sentence" is a brief with no such block, or for one label, no entry of that label.
// - An attempt's recorded message is that of the /stage report that ended it. It names a place as holding a changed
//   sentence when one sentence of it holds the place, "main" and "changed".
import { Given, Then } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CHANGED_TEXT_HEADING } from "../../src/cell/approved-text.ts";
import { SPEC_PATH } from "../../src/gate/rule-changes.ts";
import { ctx as pr128 } from "./pbi-128.steps.ts";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";

const BRANCH = "factory/pbi-482-r1";
const ADDRESSER = "factory-pr-addresser";

type Mine = { sections: Map<number, string>; /** The item's branch before the last commit to main was merged into it. */ before: string | null; startLine: string | null };

function mine(world: object): Mine {
  const w = world as { pbi1713?: Mine };
  w.pbi1713 ??= { sections: new Map(), before: null, startLine: null };
  return w.pbi1713;
}

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---- main, and the item's branch ----

/** Commits `text` at `path` on main and pushes it, then merges main into the item's branch and pushes that. */
function commitOnMain(world: object, path: string, text: string): void {
  const c = cell(world);
  const seed = join(c.root, "seed");
  git(seed, "checkout", "-q", "main");
  mkdirSync(dirname(join(seed, path)), { recursive: true });
  writeFileSync(join(seed, path), text);
  git(seed, "add", "--", path);
  git(seed, "commit", "-q", "-m", `Write ${path}`);
  git(seed, "push", "-q", "origin", "main");
  mine(world).before = git(c.dir, "rev-parse", "HEAD");
  git(c.dir, "fetch", "-q", "origin", "main");
  git(c.dir, "merge", "-q", "--no-edit", "origin/main");
  git(c.dir, "push", "-q", "origin", BRANCH);
  c.startHead = git(c.dir, "rev-parse", "HEAD");
}

/** Gives section §n the body `html` in the design spec on main, in a commit of its own. */
function writeSection(world: object, n: number, html: string): void {
  const { sections } = mine(world);
  sections.set(n, html);
  const parts = [...sections].sort(([a], [b]) => a - b).map(([k, body]) =>
    `<section id="s${k}">\n<h2><span class="n">${String(k).padStart(2, "0")}</span> Section ${k}</h2>\n${body}\n</section>`);
  commitOnMain(world, SPEC_PATH, ["<!doctype html>", "<html><body>", "<h1>Software factory</h1>", ...parts, "</body></html>", ""].join("\n"));
}

const LONG = { timeout: 60_000 };

Given("section §{int} of the design spec on main has read, oldest first:", LONG, function (n: number, table: DataTable) {
  for (const r of table.hashes()) writeSection(this, n, `<p>${escape(r.text!)}</p>`);
});

Given("section §{int} of the design spec on main first held this HTML:", LONG, function (n: number, html: string) {
  writeSection(this, n, html);
});

Given("main has since changed section §{int} of the design spec to this HTML:", LONG, function (n: number, html: string) {
  assert.ok(mine(this).sections.has(n), `main never held section §${n}`);
  writeSection(this, n, html);
});

Given("the policy file {string} on main has read, oldest first:", LONG, function (path: string, table: DataTable) {
  for (const r of table.hashes()) commitOnMain(this, path, `# ${path}\n\n${r.text!}\n`);
});

Given("the item's branch doesn't hold main's last commit", LONG, function () {
  const c = cell(this);
  const { before } = mine(this);
  assert.ok(before, "main has no commit of this scenario's");
  git(c.dir, "reset", "-q", "--hard", before);
  git(c.dir, "push", "-q", "--force", "origin", BRANCH);
  c.startHead = before;
  const last = git(join(c.root, "seed"), "rev-parse", "main");
  assert.equal(git(c.dir, "rev-parse", "origin/main"), last, "the checkout's origin/main isn't main's last commit");
  assert.equal(git(c.dir, "rev-list", "HEAD").split("\n").includes(last), false, "the item's branch holds main's last commit");
});

// ---- Green's gate ----

/** Fails the first scenario of the report Green's gate reads, on its Then. */
function failOneScenario(c: CellCtx): void {
  const path = join(c.fixtures, "run.ndjson");
  let failed = 0;
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => {
    const m = JSON.parse(l) as { testStepFinished?: { testStepId: string; testStepResult: object } };
    if (m.testStepFinished?.testStepId === "t0b") {
      m.testStepFinished.testStepResult = { status: "FAILED", message: "AssertionError" };
      failed++;
    }
    return JSON.stringify(m);
  });
  assert.equal(failed, 1, "the report Green's gate reads doesn't hold the item's first scenario");
  writeFileSync(path, `${lines.join("\n")}\n`);
}

Given("a scenario fails in Green's gate on the first attempt and passes on the second", function () {
  const c = cell(this);
  const inner = c.agent;
  c.agent = async (a, base) => {
    const answer = await (inner ? inner(a, base) : base(a));
    const started = c.calls.filter((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status === "started").length;
    if (c.stage === "green" && started === 1) failOneScenario(c);
    return answer;
  };
});

// ---- the briefs ----

function greensBrief(world: object): string {
  const c = cell(world);
  const brief = c.agentCalls.filter((a) => a.stage === "green" && !a.agent && a.mode !== "judge" && !a.prompt.startsWith("# Definition of Done")).at(-1)?.prompt;
  assert.ok(brief !== undefined, `Green's agent never ran${c.error ? `: ${String(c.error)}` : ""}`);
  return brief;
}

function addressersBrief(world: object): string {
  const c = cell(world);
  const brief = [...c.agentCalls, ...pr128(world).agentCalls].filter((a) => a.agent === ADDRESSER).at(-1)?.prompt;
  assert.ok(brief !== undefined, `the PR addresser never ran${c.error ? `: ${String(c.error)}` : ""}`);
  return brief;
}

const BRIEF: Record<string, (w: object) => string> = { "Green's": greensBrief, "the PR addresser's": addressersBrief };

/** The changed-text block's lines, or null when the brief has none. */
function changedBlock(prompt: string): string[] | null {
  const lines = prompt.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === CHANGED_TEXT_HEADING);
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#{1,2}\s/.test(l));
  return end < 0 ? rest : rest.slice(0, end);
}

type Changed = { text: string; quoted: string[] };

/** What a list item quotes, in order: each run of `> ` lines, and each text in double quotation marks. */
function quotedIn(item: string): string[] {
  return [...item.matchAll(/(?:^[ \t]*>.*(?:\n|$))+|"([^"]+)"|“([^”]+)”/gm)]
    .map((m) => (m[1] ?? m[2] ?? m[0].replace(/^[ \t]*>[ \t]?/gm, "")).replace(/\s+/g, " ").trim());
}

/** The block's entries by label, each with its list items. */
function changedEntries(prompt: string): Map<string, Changed[]> {
  const out = new Map<string, Changed[]>();
  for (const part of (changedBlock(prompt) ?? []).join("\n").split(/^###\s+/m).slice(1)) {
    const [label, ...body] = part.split("\n");
    const items = body.join("\n").split(/^- /m).slice(1).map((text) => ({ text, quoted: quotedIn(text) }));
    const name = label!.replace(/`/g, "").trim();
    out.set(name, [...(out.get(name) ?? []), ...items]);
  }
  return out;
}

/** The list item that reports `approved` as changed under `label`. */
function changedSentence(prompt: string, whose: string, label: string, approved: string): Changed {
  assert.ok(changedBlock(prompt), `${whose} brief names no changed sentence (no line "${CHANGED_TEXT_HEADING}"). It reads:\n${prompt}`);
  const all = changedEntries(prompt);
  const found = (all.get(label) ?? []).filter((i) => i.quoted[0] === approved);
  assert.equal(found.length, 1, `${whose} brief reports the approved sentence "${approved}" ${found.length} times for "${label}". Its entries: ${JSON.stringify([...all])}`);
  return found[0]!;
}

Then(/^(Green's|the PR addresser's) brief quotes, for "([^"]+)", the approved sentence "([^"]+)" beside main's current wording "([^"]+)"$/, function (whose: string, label: string, approved: string, current: string) {
  const item = changedSentence(BRIEF[whose]!(this), whose, label, approved);
  assert.deepEqual(item.quoted, [approved, current], `${whose} brief doesn't quote main's current wording beside the approved sentence: ${item.text}`);
  assert.match(item.text, /\bmain\b/, `${whose} brief doesn't say the second wording is main's: ${item.text}`);
});

Then(/^(Green's|the PR addresser's) brief quotes, for "([^"]+)", the approved sentence "([^"]+)" and says main removed it$/, function (whose: string, label: string, approved: string) {
  const item = changedSentence(BRIEF[whose]!(this), whose, label, approved);
  assert.deepEqual(item.quoted, [approved], `${whose} brief quotes another wording beside a sentence main removed: ${item.text}`);
  assert.match(item.text, /\bmain\b/, `${whose} brief doesn't name main: ${item.text}`);
  assert.match(item.text, /\bremoved\b/i, `${whose} brief doesn't say main removed the sentence: ${item.text}`);
});

Then(/^(Green's|the PR addresser's) brief tells the agent to keep main's newer words there and add only what the After adds$/, function (whose: string) {
  const prompt = BRIEF[whose]!(this);
  const lines = changedBlock(prompt);
  assert.ok(lines, `${whose} brief names no changed sentence (no line "${CHANGED_TEXT_HEADING}"). It reads:\n${prompt}`);
  const told = lines.join("\n").replace(/`/g, "").split(/(?<=[.!?])\s+|\n+/)
    .some((s) => /\bkeep\b/i.test(s) && /\bmain\b/.test(s) && /\bnewer\b/i.test(s) && /\badd only what the After adds\b/i.test(s));
  assert.ok(told, `${whose} brief doesn't tell the agent to keep main's newer words and add only what the After adds:\n${lines.join("\n")}`);
});

Then(/^(Green's|the PR addresser's) brief names no changed sentence$/, function (whose: string) {
  const lines = changedBlock(BRIEF[whose]!(this));
  assert.equal(lines, null, `${whose} brief has a changed-text block:\n${lines?.join("\n")}`);
});

Then(/^(Green's|the PR addresser's) brief names no changed sentence for "([^"]+)"$/, function (whose: string, label: string) {
  const all = changedEntries(BRIEF[whose]!(this));
  assert.ok(!all.has(label), `${whose} brief has a changed-text entry for "${label}": ${JSON.stringify(all.get(label))}`);
});

Then("Green's brief doesn't report the approved sentence {string} as changed", function (approved: string) {
  const reported = [...changedEntries(greensBrief(this)).values()].flat().filter((i) => i.quoted.includes(approved));
  assert.deepEqual(reported, [], `Green's brief reports the approved sentence "${approved}" as changed`);
});

// ---- the attempts' messages ----

/** The message of the one attempt of `stage` that ended, with `status` when it's given. */
function recordedMessage(world: object, stage: string, status?: string): string {
  const c = cell(world);
  assert.equal(c.error, null, `the cell failed: ${String(c.error)}`);
  const ends = c.calls.filter((x) => x.route === "/stage" && x.body.stageId === stage && x.body.status !== "started");
  const own = ends.filter((x) => status === undefined || x.body.status === status);
  assert.equal(own.length, 1, `${own.length} ${status ?? "ended"} ${stage} attempts: its attempts ended ${JSON.stringify(ends.map((x) => x.body.status))}`);
  return String(own[0]!.body.message ?? "");
}

const PLACE = /spec section §\d+|(?:policy|\.factory)\/[\w-]+\.md/g;

/** The places a message names as holding a changed sentence. */
function changedPlaces(message: string): string[] {
  return message.replace(/`/g, "").split(/(?<=[.!?])\s+|\n+/)
    .filter((s) => /\bmain\b/.test(s) && /\bchanged\b/i.test(s))
    .flatMap((s) => s.match(PLACE) ?? []);
}

function namesPlace(message: string, who: string, place: string): void {
  assert.ok(changedPlaces(message).includes(place), `${who} recorded message doesn't name "${place}" as holding a changed sentence. It reads: ${JSON.stringify(message)}`);
}

Then(/^the (passed|failed) green attempt's recorded message names "([^"]+)" as holding a changed sentence$/, function (status: string, place: string) {
  namesPlace(recordedMessage(this, "green", status), `the ${status} green attempt's`, place);
});

Then("the address attempt's recorded message names {string} as holding a changed sentence", function (place: string) {
  namesPlace(recordedMessage(this, "address"), "the address attempt's", place);
});

Then("the passed green attempt's recorded message names no place as holding a changed sentence", function () {
  assert.deepEqual(changedPlaces(recordedMessage(this, "green", "passed")), []);
});

// ---- the worker's start line ----

Then("exactly one start line says approved rule text is compared with main before Green or the PR addresser applies it", function () {
  const lines = (this as { pbi1340?: { startLines: string[] } }).pbi1340?.startLines;
  assert.ok(lines?.length, "the worker printed no start line");
  const saying = lines.filter((l) => /\bapproved rule text\b/i.test(l) && /\bcompare[ds]?\b/i.test(l) && /\bmain\b/.test(l) && /\bbefore\b/i.test(l)
    && /\bGreen\b/.test(l) && /\bPR addresser\b/.test(l));
  assert.equal(saying.length, 1, `${saying.length} start lines say so:\n${lines.join("\n")}`);
  mine(this).startLine = saying[0]!;
});

Then("that start line ends with {string}", function (ending: string) {
  const { startLine } = mine(this);
  assert.ok(startLine?.endsWith(ending), `the start line doesn't end with ${ending}: ${startLine}`);
});
