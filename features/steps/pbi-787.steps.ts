// Step definitions for features/pbi-787-self-review-checks-docs-against-code.feature.
//
// Every scenario runs the real engine through #18's harness: a temporary git repo cloned from a bare origin, a
// recording cell API and a scripted agent. #996's steps own the item, "the cell for item <n> runs from <stage>" and "the
// cell builds the <stage> brief", #1533's the issue's text, #128's CI, and #389's "the self-reviewer approves in its
// second round", which hands over to this file. On top of them:
//
// - The claim ends at the boundary after self-review, as under a drain, so no PR opens.
// - "The branch's diff" is real. A doc it changes is first put on the base and merged into the branch, then edited in a
//   commit pushed to the branch. A doc it adds is on the branch alone. What "the base has since changed" is a commit on
//   the base that the branch never takes in.
// - The scripted self-reviewer reports the scenario's finding, ending `OPEN: 1`, and then approves. In a deadlock it
//   holds the finding through two rebuttals and ends the third round `DEADLOCK`.
// - "One run" is the Background's. "Another run" is a run of the same item in a repo of its own.
//
// What the Thens read:
// - A brief is read outside its fenced blocks, so nothing in the item, its issue or a quoted answer counts.
// - It's read a sentence at a time. A bullet is read with the last sentence of the line that introduces its list, so
//   "Each of these is a finding:" counts for each bullet under it.
// - "The doc files the brief lists as edited by the diff" are the bullets that hold one code span and nothing else, in a
//   list whose introducing line, or whose section's heading, speaks of the "doc files" the "diff" "edits" or "edited".
// - A spec section or plan task is "named among the docs to compare" on a line that says the "item names" spec sections,
//   plan tasks or docs to compare, or on a bullet of a list such a line or heading introduces.
import { After, Before, BeforeStep, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { next, type ItemEvent } from "../../src/core/states.ts";
import { ctx as pr128 } from "./pbi-128.steps.ts";
import { endState, resumeStage, runTheCell, setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { issueBlock } from "./pbi-1533.steps.ts";

const LONG = { timeout: 180_000 };
const BRANCH = "factory/pbi-482-r1";
const REVIEWER = "factory-self-reviewer";
const FIX_PASS = "# Fix review findings";
const CODE = "src/totals.ts";
const DOC = "docs/specs/app.html";

type Ending = "approves" | "deadlock";
type Script = { finding: string | null; fixes: string; ending: Ending };
type Mine = {
  script: Script;
  /** The second run of a scenario that compares two, in a world of its own. */
  other: { world: object; script: Script } | null;
};

function mine(world: object): Mine {
  const { pbi787 } = world as { pbi787?: Mine };
  assert.ok(pbi787, "this isn't a @pbi-787 scenario");
  return pbi787;
}

function cell(world: object): CellCtx {
  const { pbi18 } = world as { pbi18?: CellCtx };
  assert.ok(pbi18, "no cell was set up");
  return pbi18;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

Before({ tags: "@pbi-787" }, function () {
  const m: Mine = { script: { finding: null, fixes: DOC, ending: "approves" }, other: null };
  Object.assign(this, {
    pbi787: m,
    approvesInSecondRound: () => {
      assert.ok(m.script.finding, "the self-reviewer's first round reported nothing");
      m.script.ending = "approves";
    },
  });
});

After({ tags: "@pbi-787" }, function () {
  const { other } = mine(this);
  if (other) rmSync(cell(other.world).root, { recursive: true, force: true });
});

// #996's step runs the cell with no script, so the drain and the agents are put on the run just before it.
BeforeStep({ tags: "@pbi-787" }, function ({ pickleStep }) {
  if (pickleStep.text === "the cell builds the self-review brief") wire(this, mine(this).script);
});

// ---- the branch and its base ----

/** Writes each file and commits it. A file that's there already gets one more line. */
function commitFiles(cwd: string, message: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    const at = join(cwd, path);
    mkdirSync(dirname(at), { recursive: true });
    if (existsSync(at)) appendFileSync(at, text);
    else writeFileSync(at, text);
  }
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", message);
}

/** Commits files to the base as someone else would, and fetches it into the cell's clone. */
function commitToBase(world: object, message: string, files: Record<string, string>): void {
  const c = cell(world);
  const seed = join(c.root, "seed");
  git(seed, "checkout", "-q", "main");
  commitFiles(seed, message, files);
  git(seed, "push", "-q", "origin", "main");
  git(c.dir, "fetch", "-q", "origin");
}

/** Puts files on the base and takes the base into the branch, so the branch's diff doesn't hold them. */
function startWith(world: object, files: Record<string, string>): void {
  const c = cell(world);
  commitToBase(world, "The app as it stands", files);
  git(c.dir, "merge", "-q", "--no-edit", "origin/main");
  git(c.dir, "push", "-q", "origin", BRANCH);
}

function commitToBranch(world: object, files: Record<string, string>): void {
  const c = cell(world);
  commitFiles(c.dir, "Add the VAT to the totals", files);
  git(c.dir, "push", "-q", "origin", BRANCH);
}

const all = (paths: string[], text: string) => Object.fromEntries(paths.map((p) => [p, text]));

/** A branch whose diff changes files the base already holds. */
function changeOnBranch(world: object, paths: string[]): void {
  startWith(world, all(paths, "Totals.\n"));
  commitToBranch(world, all(paths, "Totals include VAT.\n"));
}

// ---- Given: the diff ----

Given("the branch's diff edits code and a doc file", function () {
  changeOnBranch(this, [CODE, DOC]);
});

Given("the branch's diff edits code and no doc file", function () {
  changeOnBranch(this, [CODE]);
});

Given("the branch's diff changes the doc file {string}", function (path: string) {
  changeOnBranch(this, [path]);
});

Given("the branch's diff adds the doc file {string}", function (path: string) {
  commitToBranch(this, { [path]: "Totals include VAT.\n" });
});

Given("the branch's diff changes these files:", function (table: DataTable) {
  changeOnBranch(this, table.raw().map((r) => r[0]!));
});

Given("the base has since changed the doc file {string}, which the branch doesn't hold", function (path: string) {
  const c = cell(this);
  commitToBase(this, "Describe the app", { [path]: "Another item's words.\n" });
  assert.ok(git(c.dir, "diff", "--name-only", "HEAD", "origin/main").split("\n").includes(path), "the branch already holds the base's change");
});

// ---- Given: the issue ----

Given("the item's issue names no spec section or plan task", function () {
  const c = cell(this);
  c.context = { ...c.context, itemBody: "## Why\n\nA customer read a total that left out the VAT." };
});

Given("the text of the item's issue can't be read", function () {
  // The cell API hands a cell no `itemBody` when it couldn't read the issue.
  assert.ok(!("itemBody" in (cell(this).context ?? {})), "the run's context holds the issue's text");
});

// ---- Given: #741's branch ----

Given("a branch rebuilt from #741, whose code reads commit-message rules from both {string} and {string}", function (one: string, other: string) {
  const reads = (files: string[]) => `export const RULE_FILES = ${JSON.stringify(files)};\n`;
  startWith(this, { "src/cell/commit-rules.ts": "// The files a brief's commit-message rules are read from.\n" });
  commitToBranch(this, { "src/cell/commit-rules.ts": reads([one, other]) });
});

Given("its diff edits these docs, which name only {string} as the source of those rules:", function (source: string, table: DataTable) {
  const paths = table.raw().map((r) => r[0]!);
  startWith(this, all(paths, "The cell's briefs.\n"));
  commitToBranch(this, all(paths, `A brief carries the commit-message rules the repo's ${source} sets.\n`));
});

// ---- Given: the reviewer and the fix pass ----

const mismatch = (path: string) => `${path}:1 doesn't describe what the code does.`;

Given("the self-reviewer's first round reports that {string} doesn't describe what the code does", function (path: string) {
  mine(this).script.finding = mismatch(path);
});

Given("the fix pass commits a change to the doc file {string}", function (path: string) {
  mine(this).script.fixes = path;
});

Given("one run whose self-reviewer first reports that {string} doesn't describe what the code does", function (path: string) {
  Object.assign(mine(this).script, { finding: mismatch(path), fixes: path });
});

Given("another run whose self-reviewer first reports a bug in {string}", function (path: string) {
  const world = {};
  const c = setUp(world, "self-review", true);
  c.context = { ...cell(this).context };
  pr128(world);
  mine(this).other = { world, script: { finding: `${path}:1 leaves the VAT out of the total.`, fixes: path, ending: "approves" } };
});

Given(/^in both runs (the fix pass fixes the finding and the reviewer then approves|the fix pass rebuts the finding and the reviewer ends in a deadlock)$/, function (how: string) {
  const m = mine(this);
  assert.ok(m.other, "the scenario set up one run");
  for (const s of [m.script, m.other.script]) s.ending = how.includes("deadlock") ? "deadlock" : "approves";
});

// ---- When ----

/** Ends the claim once self-review passed, and scripts the self-reviewer and the fix pass. */
function wire(world: object, script: Script): void {
  const c = cell(world);
  c.apiExtra = {
    ...c.apiExtra,
    async lease() {
      c.calls.push({ route: "/lease", body: {} });
      const passed = c.calls.some((x) => x.route === "/stage" && x.body.stageId === "self-review" && x.body.status === "passed");
      return { stop: false, ...(passed ? { restarting: true } : {}) };
    },
    async release() { c.calls.push({ route: "/release", body: {} }); },
  };
  let round = 0;
  c.agent = async (a, base) => {
    const r = await base(a);
    if (a.agent === REVIEWER) {
      round++;
      const last = script.ending === "deadlock" ? ["OPEN: 1", "OPEN: 1", "DEADLOCK"][round - 1] : ["OPEN: 1"][round - 1];
      return script.finding && last ? { ...r, text: String(r.text).replace(/APPROVED$/, `${script.finding}\n${last}`) } : r;
    }
    if (!String(a.prompt).startsWith(FIX_PASS)) return r;
    if (script.ending === "deadlock") return { ...r, text: "Not changed: the finding is wrong, since the total has the VAT." };
    commitFiles(a.cwd, "Say that totals include VAT", { [script.fixes]: "Totals include VAT, rounded once.\n" });
    return { ...r, text: "Fixed." };
  };
}

When("the cell runs self-review to its end", LONG, async function () {
  wire(this, mine(this).script);
  await runTheCell(this);
});

When("the cell runs self-review to its end in each run", LONG, async function () {
  const { script, other } = mine(this);
  assert.ok(other, "the scenario set up one run");
  wire(this, script);
  await runTheCell(this);
  wire(other.world, other.script);
  await runTheCell(other.world);
});

// ---- reading a brief ----

function reviews(world: object): string[] {
  const c = cell(world);
  assert.equal(c.error, null, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  return c.agentCalls.filter((x) => x.agent === REVIEWER).map((x) => x.prompt);
}

function theBrief(world: object, round = 1): string {
  const brief = reviews(world)[round - 1];
  assert.ok(brief !== undefined, `the self-reviewer had no round ${round}`);
  return brief;
}

/** The brief's lines outside every fenced block. */
function outside(brief: string): string[] {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of brief.split("\n")) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence !== null) {
      if (mark && mark[1]![0] === fence[0] && mark[1]!.length >= fence.length && !mark[2]!.trim()) fence = null;
    } else if (mark && !(mark[1]![0] === "`" && mark[2]!.includes("`"))) fence = mark[1]!;
    else out.push(line);
  }
  assert.equal(fence, null, "the brief leaves a fenced block open");
  return out;
}

const BULLET = /^\s*[-*]\s+(.*)$/;
const sentences = (line: string) => line.split(/(?<=[.!?:])\s+/).map((s) => s.trim()).filter(Boolean);

/** What the brief says, a sentence at a time, a bullet's each with the last sentence of the line before its list. */
function says(brief: string): string[] {
  let intro = "";
  return outside(brief).flatMap((line) => {
    if (!line.trim()) return [];
    const bullet = BULLET.exec(line);
    if (bullet) return sentences(bullet[1]!).map((s) => `${intro} ${s}`);
    intro = sentences(line).at(-1) ?? "";
    // A colon may end a clause of one sentence, so the line's sentences are also read without that split.
    return [...sentences(line), ...line.split(/(?<=[.!?])\s+/)];
  });
}

function assertSays(brief: string, what: string, needs: RegExp[], denies: RegExp): void {
  assert.ok(says(brief).some((s) => needs.every((n) => n.test(s)) && !denies.test(s)), `the self-review brief doesn't say ${what}:\n${outside(brief).join("\n")}`);
}

/** The bullets each line that `opens` a list introduces. A heading introduces every bullet of its section. */
function bulletsUnder(brief: string, opens: (line: string) => boolean): { intro: string; text: string }[] {
  const lines = outside(brief);
  const found = new Map<number, { intro: string; text: string }>();
  lines.forEach((intro, i) => {
    if (BULLET.test(intro) || !opens(intro)) return;
    const heading = /^#+ /.test(intro);
    for (let j = i + 1; j < lines.length; j++) {
      const bullet = BULLET.exec(lines[j]!);
      if (bullet) found.set(j, { intro, text: bullet[1]!.trim() });
      else if (lines[j]!.trim() && (!heading || /^#+ /.test(lines[j]!))) break;
    }
  });
  return [...found.values()];
}

/** The doc files a brief lists as edited by the diff. */
function editedDocs(brief: string): string[] {
  const opens = (l: string) => /\bdoc files?\b/i.test(l) && /\bdiff\b/i.test(l) && /\bedit(?:s|ed)\b/i.test(l);
  return bulletsUnder(brief, opens).flatMap(({ text }) => {
    const span = /^(`+)(.+)\1$/.exec(text);
    if (!span) return [];
    const path = span[2]!;
    return [/^ .*[^ ].* $/.test(path) ? path.slice(1, -1) : path];
  });
}

/** The lines of a brief that name what the item names, each with the line that introduces it. */
function namedByItem(brief: string): string[] {
  const opens = (l: string) => /\bitem\b.*\bnames?\b/i.test(l) && /\bspec sections?\b|\bplan tasks?\b|\bdocs to compare\b/i.test(l);
  return [...outside(brief).filter(opens), ...bulletsUnder(brief, opens).map((b) => `${b.intro} ${b.text}`)];
}

// ---- Then: what the brief asks for ----

const DENIED = /\b(?:don't|do not|never) (?:compare|report)\b|\b(?:not|isn't|never) a finding\b/i;

Then("the self-review brief tells the reviewer to compare what the code does with what the docs to compare say", function () {
  assertSays(theBrief(this), "to compare what the code does with what the docs to compare say",
    [/\bcompare\b.*\b(?:what the code does|the code's behaviou?r)\b.*\bdocs(?: to compare)?\b.*\bsay\b/i], DENIED);
});

Then("the self-review brief says the docs to compare are the spec sections, plan tasks and other docs that the change touches or the item names", function () {
  assertSays(theBrief(this), "which docs are the docs to compare",
    [/\bdocs to compare\b/i, /\bspec sections\b/i, /\bplan tasks\b/i, /\bother (?:\w+ )?docs\b/i, /\bchange (?:touches|edits)\b.*\bor\b.*\bitem names\b/i], DENIED);
});

Then("the self-review brief tells the reviewer to report a finding for every place where the code and those docs differ", function () {
  assertSays(theBrief(this), "to report a finding for every place where the code and those docs differ",
    [/\breport\b.*\bfinding\b.*\b(?:every|each) place\b.*\bdiffers?\b/i, /\bcode\b/i, /\bdocs\b/i], DENIED);
});

Then(/^the self-review brief says a (file|input|config key|source) the code reads and the docs to compare don't list is a finding$/, function (thing: string) {
  assertSays(theBrief(this), `a ${thing} the code reads and the docs to compare don't list is a finding`,
    [new RegExp(String.raw`\b${thing}\b.*\bthe code reads\b.*\bdocs\b.*\b(?:don't|do not) list\b`, "i"), /\bfinding\b/i], DENIED);
});

Then("the self-review brief says a behaviour the docs to compare describe and the code doesn't have is a finding", function () {
  assertSays(theBrief(this), "a behaviour the docs to compare describe and the code doesn't have is a finding",
    [/\bbehaviour\b.*\bdocs\b.*\bdescribe\b.*\bcode\b.*\b(?:doesn't|does not) have\b/i, /\bfinding\b/i], DENIED);
});

Then("the self-review brief says to compare a doc the item names whether or not the diff edits it", function () {
  assertSays(theBrief(this), "to compare a doc the item names whether or not the diff edits it",
    [/\bcompare\b/i, /\bitem names\b/i, /\bwhether or not the (?:branch's )?diff (?:edits|changes|touches)\b/i], DENIED);
});

// ---- Then: the doc files ----

Then("the self-review brief lists {string} as a doc file the diff edits", function (path: string) {
  const listed = editedDocs(theBrief(this));
  assert.ok(listed.includes(path), `the self-review brief doesn't list ${path} as a doc file the diff edits. It lists: ${listed.join(", ") || "none"}`);
});

function assertExactly(brief: string, table: DataTable): void {
  assert.deepEqual(editedDocs(brief).sort(), table.raw().map((r) => r[0]!).sort());
}

Then("the doc files the self-review brief lists as edited by the diff are exactly:", function (table: DataTable) {
  assertExactly(theBrief(this), table);
});

Then("the doc files the self-reviewer's second brief lists as edited by the diff are exactly:", function (table: DataTable) {
  assertExactly(theBrief(this, 2), table);
});

// ---- Then: what the item names ----

function assertNames(world: object, doc: RegExp, ref: RegExp, what: string): void {
  const brief = theBrief(world);
  // The brief must hold the issue's text in its block, and the block is left out of what's read here.
  const { outside: rest } = issueBlock(world, brief, "the self-review brief");
  assert.ok(namedByItem(rest).some((l) => doc.test(l) && ref.test(l)), `the self-review brief doesn't name ${what} among the docs to compare, outside the issue's block`);
}

Then("the self-review brief names spec {string} among the docs to compare, outside the issue's block", function (section: string) {
  assert.match(section, /^§\d+$/);
  assertNames(this, /\bspec\b/i, new RegExp(`${section}(?!\\.?\\d)`), `spec ${section}`);
});

Then("the self-review brief names plan {string} among the docs to compare, outside the issue's block", function (task: string) {
  assert.match(task, /^Task \d+$/);
  assertNames(this, /\bplan\b/i, new RegExp(`\\b${task}(?!\\.?\\d)`), `plan ${task}`);
});

// ---- Then: the route ----

const attempts = (c: CellCtx) => c.calls.filter((x) => x.route === "/stage" && x.body.stageId === "self-review").map((x) => x.body.status);

function assertPassed(world: object): void {
  reviews(world);
  assert.deepEqual(attempts(cell(world)), ["started", "passed"]);
}

/** Each stage's reports and each state the item moved to, in order, and the state the claim left it in. */
function route(world: object): string[] {
  reviews(world);
  const c = cell(world);
  return [...c.calls.flatMap((x) => x.route === "/stage" ? [`${x.body.stageId} ${x.body.status}`]
    : x.route === "/transition" ? [`item ${next("InProgress", x.body.event as ItemEvent)}`] : []), `ends ${endState(c)}`];
}

Then("the fix pass's brief holds the finding on {string}", function (path: string) {
  reviews(this);
  const briefs = cell(this).agentCalls.filter((x) => x.prompt.startsWith(FIX_PASS));
  assert.equal(briefs.length, 1, `the cell ran ${briefs.length} fix passes`);
  assert.ok(briefs[0]!.prompt.includes(mismatch(path)), "the fix pass's brief doesn't hold the finding");
});

Then("the self-reviewer was asked for {int} rounds", function (n: number) {
  assert.equal(reviews(this).length, n);
});

Then("the self-review attempt passed", function () {
  assertPassed(this);
});

Then("the item's next stage is open-pr", function () {
  assert.equal(resumeStage(cell(this)), "open-pr");
  assert.equal(endState(cell(this)), "Queued");
});

Then("both runs went through the same stages and item states, in the same order", function () {
  const { other } = mine(this);
  assert.ok(other, "the scenario set up one run");
  const one = route(this);
  assert.ok(one.includes("self-review started"), "the first run never reached self-review");
  assert.deepEqual(route(other.world), one);
  assert.equal(reviews(other.world).length, reviews(this).length, "the two self-reviewers were asked for different numbers of rounds");
});

Then(/^both runs ended with (the self-review attempt passed|a question for the owner)$/, function (outcome: string) {
  const { other } = mine(this);
  assert.ok(other, "the scenario set up one run");
  for (const world of [this, other.world]) {
    if (outcome === "the self-review attempt passed") { assertPassed(world); continue; }
    const last = cell(world).calls.filter((x) => x.route === "/transition").at(-1);
    assert.equal(last?.body.event, "blocked");
    assert.equal(last.body.question?.kind, "needs_input");
    assert.match(String(last.body.question.body), /deadlock/i);
  }
});
