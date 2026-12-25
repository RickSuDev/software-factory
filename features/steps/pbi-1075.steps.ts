// Step definitions for features/pbi-1075-open-pr-rewrites-body-that-fails-dod-line.feature.
//
// Every scenario runs the cell engine through #18's harness (setUp, "the cell runs" and runTheCell): a real temporary
// git repo cloned from a bare origin, a recording cell API, a scripted agent and a fake repo host. The harness names
// its item 482, so item 1075 here is that run. "The run resumes at the <stage> stage" is #756's step, which sets the
// claim's next stage. The Definition of Done table is #18's step, which writes each row as a line of `dod.md`. A row's
// "about" column says whether the line judges the branch or the PR body; the engine reads that from the line itself.
//
// Commits are named by label. "c0ffee1" is the head the run starts at, the signed-off branch Green and Self-review
// passed at. "fe11a00" is the commit Green's agent makes in its first attempt of the claim, whatever that attempt does.
// The origin keeps a reflog of the run's branch, so the steps can tell every commit the cell pushed.
//
// What this file puts on the run, just before the cell runs:
// - Open PR's agent. Its own calls, other than the Definition of Done judge and the risk classifier, answer with the
//   PR body the scenario names: "first ... then ..." answers the first call with one body and every later call with
//   the other, and "each time it's asked" answers every call with the same body. Every brief it gets is kept.
// - The branch. A body naming a worker log line comes with a file on the branch that prints it, committed at the head
//   the run starts at, since Open PR fails a log line no file on the branch prints (#1139).
// - The Definition of Done judge. The engine itself fails the "Live evidence" line on a body with no such section, and
//   hands it to the judge only on a body that has one, where the judge passes it. The judge fails the line about the
//   spec at each commit a scenario says it fails at, and passes every other line.
// - Green's agent. It runs as #18's does, and in its first attempt of the claim it also makes the change the scenario
//   names (the spec, or the failing test), committed on its own, at "fe11a00".
// - CI. A commit passes, except a commit a scenario says CI failed on. The fake CI runs on a commit when the cell reads
//   its result, so "CI ran on" a commit means the cell read CI on it, as well as each commit the cell pushed.
// - The repo host. It is #18's, and it also keeps the commit the branch was at each time the PR was opened or updated.
// - An earlier claim. "An earlier Open PR attempt wrote a PR body ..." gives the context the earlier attempts' records:
//   the attempts so far and that attempt's Definition of Done verdicts. Open PR's agent writes that same body again in
//   this claim. "The run went back to Green with a finding about the line about the spec" hands Green that one finding
//   as its carry, with one try spent.
import { BeforeStep, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { next, type ItemEvent } from "../../src/core/states.ts";
import { commitWork, endState, resumesFrom, setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";

const SECTION = "Live evidence";
const NO_SECTION_BODY = "## Problem\n\nItem 1075's invoice totals round the wrong way.\n\n## Change\n\nTotals now round half away from zero.";
const withEvidence = (line: string) => `${NO_SECTION_BODY}\n\n## ${SECTION}\n\nThe worker prints the log line \`${line}\` once the change runs.`;

type Fix = { label: string; kind: "spec" | "test" | "app" };

type Mine = {
  /** Commit labels, by the label the scenario uses, to real commits. */
  labels: Map<string, string>;
  /** What Open PR's agent writes on its first call, and on every later one. */
  firstBody: string | null;
  laterBody: string | null;
  /** The briefs Open PR's agent got, in order. */
  openPrBriefs: string[];
  /** Green's agent's briefs, in order, with the attempt they came in. */
  greenBriefs: string[];
  /** The Definition of Done judge's prompts, with the stage each came in. */
  judged: { stage: string; prompt: string }[];
  /** The labels of the commits the line about the spec fails at. */
  specFailsAt: Set<string>;
  /** The labels of the commits CI failed on. */
  ciFailsOn: Set<string>;
  /** What Green's agent does in its first attempt of the claim, once a step set it. */
  greenFix: Fix;
  greenFixed: boolean;
  /** The body of the earlier PR, which Green's judge mustn't be shown. */
  earlierBody: string | null;
  /** Each PR opened or updated: its body and the branch's head on the repo host then. */
  prs: { body: string; head: string }[];
  installedOn: CellCtx | null;
};

function mine(world: object): Mine {
  const w = world as { pbi1075?: Mine };
  w.pbi1075 ??= {
    labels: new Map(), firstBody: null, laterBody: null, openPrBriefs: [], greenBriefs: [], judged: [], specFailsAt: new Set(),
    ciFailsOn: new Set(), greenFix: { label: "fe11a00", kind: "app" }, greenFixed: false, earlierBody: null, prs: [], installedOn: null,
  };
  return w.pbi1075;
}

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const branchOf = (c: CellCtx) => git(c.dir, "rev-parse", "--abbrev-ref", "HEAD");
const originHead = (c: CellCtx) => git(c.root, "--git-dir", c.origin, "rev-parse", `refs/heads/${branchOf(c)}`);

function sha(world: object, label: string): string {
  const s = mine(world).labels.get(label);
  assert.ok(s, `no commit is labelled "${label}" yet`);
  return s;
}

function rows(world: object): Record<string, string>[] {
  const r = cell(world).dodRows;
  assert.ok(r?.length, "the repo's Definition of Done has no lines");
  return r;
}
const bodyLine = (world: object) => {
  const r = rows(world).find((x) => x.about === "the PR body" && x.line!.includes(`"${SECTION}"`));
  assert.ok(r, `no Definition of Done line about the PR body names the "${SECTION}" section`);
  return r.line!;
};
const branchLines = (world: object) => rows(world).filter((x) => x.about === "the branch").map((x) => x.line!);
const specLine = (world: object) => {
  const r = rows(world).find((x) => x.about === "the branch" && /\bspec\b/.test(x.line!));
  assert.ok(r, "no Definition of Done line about the branch is about the spec");
  return r.line!;
};

/** The brief without its fenced blocks, such as the whole Definition of Done Green is shown, or the PR body sections note. */
function ownWords(prompt: string): string[] {
  const unfenced = prompt.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, "");
  return unfenced.split("\n").filter((l) => !l.startsWith("- `## "));
}
const names = (prompt: string, line: string) => ownWords(prompt).some((l) => l.includes(line));

const saysMissing = (text: string) => text.split("\n").some((l) =>
  l.includes(SECTION) && (/missing/i.test(l) || /\bno\s+["“`]?Live evidence["”`]?\s+section/i.test(l) || /\b(?:lacks|without)\b/i.test(l)));

const allCalls = (c: CellCtx) => [...(c.earlierCalls ?? []), ...c.calls];
const starts = (c: CellCtx, stage: string) => allCalls(c).filter((x) => x.route === "/stage" && x.body.stageId === stage && x.body.status === "started");
const failedHow = (c: CellCtx) => (c.error ? ` (the cell failed: ${String(c.error)})` : ` (the cell ended ${c.result})`);

// ---- the runs ----

Given("a run for item {int} that has passed Green and Self-review at commit {string}", function (_item: number, label: string) {
  const c = setUp(this, "open-pr", true);
  git(c.root, "--git-dir", c.origin, "config", "core.logAllRefUpdates", "always");
  mine(this).labels.set(label, c.startHead);
});

Given("CI passed on commit {string}", function (label: string) {
  mine(this).ciFailsOn.delete(label);
});

Given("Open PR has {int} retry", function (n: number) {
  const c = cell(this);
  const prev = c.editSop;
  c.editSop = (sop) => {
    prev?.(sop);
    const s = sop.stages.find((x: { id: string }) => x.id === "open-pr");
    assert.ok(s, "the SOP has no open-pr stage");
    s.retries = n;
  };
});

// ---- Open PR's agent ----

Given("Open PR's agent first writes a PR body with no {string} section", function (section: string) {
  assert.equal(section, SECTION);
  const m = mine(this);
  m.firstBody = NO_SECTION_BODY;
  m.laterBody ??= NO_SECTION_BODY;
});

Given("Open PR's agent then writes a PR body whose {string} section names the worker log line {string}", function (section: string, line: string) {
  assert.equal(section, SECTION);
  mine(this).laterBody = withEvidence(line);
  // #1139: Open PR fails a log line no file on the branch prints, so the branch the run starts at prints this one.
  const c = cell(this);
  const m = mine(this);
  mkdirSync(join(c.dir, "src"), { recursive: true });
  writeFileSync(join(c.dir, "src", "dod-evidence.ts"), `console.log(${JSON.stringify(line)});\n`);
  commitWork(c.dir, "print the live evidence line", "src/dod-evidence.ts");
  git(c.dir, "push", "-q", "origin", "HEAD");
  const head = git(c.dir, "rev-parse", "HEAD");
  for (const [label, at] of m.labels) if (at === c.startHead) m.labels.set(label, head);
  c.startHead = head;
});

Given("Open PR's agent writes a PR body with no {string} section each time it's asked", function (section: string) {
  assert.equal(section, SECTION);
  const m = mine(this);
  m.firstBody = NO_SECTION_BODY;
  m.laterBody = NO_SECTION_BODY;
});

Given("Open PR's agent writes a PR body with no {string} section", function (section: string) {
  assert.equal(section, SECTION);
  const m = mine(this);
  m.firstBody = NO_SECTION_BODY;
  m.laterBody = NO_SECTION_BODY;
});

// ---- the Definition of Done ----

Given("every Definition of Done line other than the {string} line passes", function (section: string) {
  assert.equal(section, SECTION);
  bodyLine(this);
  mine(this).specFailsAt.clear();
});

Given("the {string} line passes on the rewritten body", function (section: string) {
  assert.equal(section, SECTION);
  const m = mine(this);
  assert.ok(m.laterBody !== null && m.laterBody.includes(`## ${SECTION}`), `Open PR's agent's rewritten body has no "${SECTION}" section`);
});

Given("the line about the spec fails at commit {string}", function (label: string) {
  specLine(this);
  mine(this).specFailsAt.add(label);
});

Given("every other Definition of Done line passes", function () {
  // The judge passes every line no step said fails. #1139's runs write their Definition of Done without a table.
  if (!cell(this).dodRows) assert.ok(cell(this).dod.trim(), "the repo's Definition of Done has no lines");
  else rows(this);
});

Given("every Definition of Done line about the branch passes at commit {string}", function (label: string) {
  branchLines(this);
  mine(this).specFailsAt.delete(label);
});

// ---- an earlier claim ----

Given("an earlier Open PR attempt wrote a PR body with no {string} section, which failed the {string} line", function (section: string, line: string) {
  assert.equal(section, SECTION);
  assert.equal(line, SECTION);
  const c = cell(this);
  const m = mine(this);
  m.earlierBody = NO_SECTION_BODY;
  m.firstBody = NO_SECTION_BODY;
  m.laterBody = NO_SECTION_BODY;
  const lines = rows(this).map((r) => r.line!);
  const spec = specLine(this);
  const body = bodyLine(this);
  c.context = {
    ...c.context,
    stageAttempts: { red: 1, green: 1, "self-review": 1, "open-pr": 1 },
    dodCheckedSha: c.startHead,
    dodVerdicts: lines.map((text, i) => ({
      index: i + 1, criterion: text,
      status: text === spec || text === body ? "failed" : "passed",
      reason: text === body ? `The PR body has no "${SECTION}" section: it's missing, and this line requires it.`
        : text === spec ? "The spec doesn't describe the behaviour this change adds." : "judged",
    })),
  };
});

Given("the run went back to Green with a finding about the line about the spec", function () {
  const c = cell(this);
  const spec = specLine(this);
  const index = rows(this).findIndex((r) => r.line === spec) + 1;
  c.context = { ...c.context, retry: { stageId: "green", tried: 1, findings: [`Definition of Done line ${index} failed: ${spec}: The spec doesn't describe the behaviour this change adds.`] } };
});

Given("item {int}'s PR is open with a body that has no {string} section", function (_item: number, section: string) {
  assert.equal(section, SECTION);
  const c = cell(this);
  const m = mine(this);
  c.prNumber = 7;
  m.earlierBody = NO_SECTION_BODY;
  m.firstBody = NO_SECTION_BODY;
  m.laterBody = NO_SECTION_BODY;
  c.context = { ...c.context, stageAttempts: { red: 1, green: 1, "self-review": 1, "open-pr": 1 } };
});

Given("CI reported the check {string} failed on commit {string}, which sent the item back to Green", function (check: string, label: string) {
  const c = cell(this);
  const m = mine(this);
  m.ciFailsOn.add(label);
  const url = "https://github.com/acme/app/actions/runs/1075";
  c.context = {
    ...c.context,
    failedCiHeads: [{ sha: sha(this, label), checks: [{ name: check, url, failingTests: [] }] }],
    retry: { stageId: "green", tried: 1, findings: [`CI check "${check}" failed on ${sha(this, label).slice(0, 7)}: ${url}`] },
  };
});

// ---- Green's agent ----

Given("Green's agent fixes the spec at commit {string}", function (label: string) {
  mine(this).greenFix = { label, kind: "spec" };
});

Given("Green's agent fixes the failing test at commit {string}", function (label: string) {
  mine(this).greenFix = { label, kind: "test" };
});

Given("Green's agent makes commit {string} that leaves the spec as it was", function (label: string) {
  mine(this).greenFix = { label, kind: "app" };
});

// The run's scripted Green makes its first commit of the claim at this label, and the scripted self-reviewer approves.
Given("Green passes again at commit {string} and Self-review approves it", function (label: string) {
  assert.equal(mine(this).greenFix.label, label, `Green's first commit of the claim is labelled "${mine(this).greenFix.label}"`);
});

When("the run reaches the open-pr stage again", function () {
  // The claim the cell ran goes on past Green and Self-review to Open PR, in the same claim.
  cell(this);
});

// ---- installing it all on the run, just before it runs ----

function judgeAnswer(world: object, c: CellCtx, prompt: string): string {
  const m = mine(world);
  const head = git(c.dir, "rev-parse", "HEAD");
  const spec = specLine(world);
  const failsHere = [...m.specFailsAt].some((l) => m.labels.get(l) === head);
  return [...prompt.matchAll(/^\{"index":(\d+),"criterion":"(.*)"\}$/gm)].map((g) => {
    const line = JSON.parse(`"${g[2]}"`) as string;
    const failed = line === spec && failsHere;
    return JSON.stringify({ index: Number(g[1]), status: failed ? "failed" : "passed", reason: failed ? "The spec doesn't describe the behaviour this change adds." : "judged" });
  }).join("\n");
}

function greenWork(world: object, c: CellCtx, cwd: string): void {
  const m = mine(world);
  if (m.greenFixed) return;
  m.greenFixed = true;
  if (m.greenFix.kind === "spec") {
    mkdirSync(join(cwd, "docs"), { recursive: true });
    writeFileSync(join(cwd, "docs", "spec.md"), "# Spec\n\nInvoice totals round half away from zero.\n");
    commitWork(cwd, "green: describe the rounding in the spec", "docs/spec.md");
  } else if (m.greenFix.kind === "test") {
    writeFileSync(join(cwd, "totals.test.txt"), "rounds half away from zero: passes\n");
    commitWork(cwd, "green: fix the failing test", "totals.test.txt");
  }
  m.labels.set(m.greenFix.label, git(c.dir, "rev-parse", "HEAD"));
}

function install(world: object, c: CellCtx): void {
  const m = mine(world);
  if (m.installedOn === c) return;
  m.installedOn = c;

  c.checks = async (s: string) => ([...m.ciFailsOn].some((l) => m.labels.get(l) === s)
    ? { status: "failure", failedChecks: [{ name: "ci", url: "https://github.com/acme/app/actions/runs/1075", failingTests: [] }] }
    : "success") as never;

  c.repoHost = {
    async openOrUpdatePr(p: { body: string }) {
      c.prBodies.push(p.body);
      m.prs.push({ body: p.body, head: originHead(c) });
      return { number: 7, url: "https://github.com/acme/app/pull/7" };
    },
    async requestReviewers() { return []; },
    async openReviewComments() { return []; },
    async prState() { return { open: true, merged: false, mergeSha: null, mergeable: true, lastChangesRequestedAt: null }; },
  };

  const prev = c.agent;
  c.agent = async (a, base) => {
    const prompt = String(a.prompt);
    const judge = prompt.startsWith("# Definition of Done");
    if (judge) m.judged.push({ stage: c.stage, prompt });
    const r = prev ? await prev(a, base) : await base(a);
    if (judge) return { ...r, text: judgeAnswer(world, c, prompt) };
    const own = a.mode !== "judge" && a.agent === undefined;
    if (own && c.stage === "open-pr") {
      m.openPrBriefs.push(prompt);
      const body = m.openPrBriefs.length === 1 ? m.firstBody : m.laterBody;
      return body === null ? r : { ...r, text: body };
    }
    if (own && c.stage === "green") {
      m.greenBriefs.push(prompt);
      greenWork(world, c, a.cwd);
    }
    return r;
  };
}

BeforeStep({ tags: "@pbi-1075" }, function ({ pickleStep }) {
  const w = this as { pbi18?: CellCtx };
  if (pickleStep.text === "the cell runs" && w.pbi18) install(this, w.pbi18);
});

// ---- Open PR's briefs ----

function openPrBrief(world: object, n: number): string {
  const c = cell(world);
  const briefs = mine(world).openPrBriefs;
  assert.ok(briefs.length >= n, `Open PR's agent was asked to write the PR body ${briefs.length} time(s), not ${n}${failedHow(c)}`);
  return briefs[n - 1]!;
}

Then("Open PR's agent is asked to write the PR body a second time", function () {
  openPrBrief(this, 2);
});

Then("that second brief names the {string} line", function (section: string) {
  assert.equal(section, SECTION);
  const b = openPrBrief(this, 2);
  assert.ok(names(b, bodyLine(this)), `Open PR's second brief doesn't name the "${SECTION}" line:\n${b}`);
});

Then("that second brief says the body has no {string} section", function (section: string) {
  assert.equal(section, SECTION);
  const b = openPrBrief(this, 2);
  assert.ok(saysMissing(ownWords(b).join("\n")), `Open PR's second brief doesn't say the body has no "${SECTION}" section:\n${b}`);
});

Then("Open PR's agent's second brief names no finding about a line about the branch", function () {
  const b = openPrBrief(this, 2);
  for (const line of branchLines(this)) assert.ok(!names(b, line), `Open PR's second brief names the line about the branch "${line}":\n${b}`);
});

Then("Open PR's agent was asked to write the PR body {int} times", function (n: number) {
  const c = cell(this);
  assert.equal(mine(this).openPrBriefs.length, n, `Open PR's agent was asked ${mine(this).openPrBriefs.length} time(s)${failedHow(c)}`);
});

// The brief Open PR's agent got after Green passed again: the first brief after the claim's last Green start.
function nextOpenPrBrief(world: object): string {
  const c = cell(world);
  const m = mine(world);
  const greens = starts(c, "green").length;
  assert.ok(greens > 0, `the item never went back to Green${failedHow(c)}`);
  assert.ok(m.openPrBriefs.length >= 2, `Open PR's agent wasn't asked to write the PR body again after Green passed${failedHow(c)}`);
  const passed = allCalls(c).some((x) => x.route === "/stage" && x.body.stageId === "self-review" && x.body.status === "passed");
  assert.ok(passed, `Self-review didn't approve Green's work${failedHow(c)}`);
  return m.openPrBriefs[1]!;
}

Then("Open PR's agent's next brief names the {string} line", function (section: string) {
  assert.equal(section, SECTION);
  const b = nextOpenPrBrief(this);
  assert.ok(names(b, bodyLine(this)), `Open PR's next brief doesn't name the "${SECTION}" line:\n${b}`);
});

Then("that brief says the earlier body had no {string} section", function (section: string) {
  assert.equal(section, SECTION);
  const b = nextOpenPrBrief(this);
  assert.ok(saysMissing(ownWords(b).join("\n")), `Open PR's next brief doesn't say the earlier body had no "${SECTION}" section:\n${b}`);
});

// ---- Green ----

Then("the item isn't sent back to Green", function () {
  const c = cell(this);
  assert.equal(c.error, null, `the cell failed: ${String(c.error)}`);
  assert.deepEqual(starts(c, "green").map((x) => x.body.attempt), [], "Green started again after Open PR");
});

Then("no Green attempt is started for item {int}", function (_item: number) {
  const c = cell(this);
  assert.equal(c.error, null, `the cell failed: ${String(c.error)}`);
  assert.equal(starts(c, "green").length, 0, "a Green attempt was started");
});

Then("the item is sent back to Green", function () {
  const c = cell(this);
  assert.ok(starts(c, "open-pr").length > 0, `Open PR never ran${failedHow(c)}`);
  assert.ok(starts(c, "green").length > 0, `the item wasn't sent back to Green${failedHow(c)}`);
});

function greenBrief(world: object): string {
  const c = cell(world);
  const b = mine(world).greenBriefs[0];
  assert.ok(b, `Green's agent was never briefed${failedHow(c)}`);
  return b;
}

Then("Green's next brief names the line about the spec", function () {
  const b = greenBrief(this);
  assert.ok(names(b, specLine(this)), `Green's brief doesn't name the line about the spec:\n${b}`);
});

Then("Green's next brief doesn't name the {string} line", function (section: string) {
  assert.equal(section, SECTION);
  const b = greenBrief(this);
  assert.ok(!names(b, bodyLine(this)) && !ownWords(b).some((l) => l.includes(SECTION)), `Green's brief names the "${SECTION}" line:\n${b}`);
});

/** Every finding Green holds: what its attempts reported, the verdicts its checks failed, and what its briefs handed it. */
function greenFindings(world: object): string[] {
  const c = cell(world);
  const reports = allCalls(c).filter((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status !== "started")
    .flatMap((x) => [x.body.message, x.body.failureReason, ...(x.body.notes ?? [])].filter((s): s is string => typeof s === "string"));
  const verdicts = allCalls(c).filter((x) => x.route === "/policy-results" && x.body.file === "dod" && x.body.stageId === "green")
    .flatMap((x) => (x.body.verdicts as { criterion: string; status: string; reason: string }[]).filter((v) => v.status === "failed").map((v) => `${v.criterion}: ${v.reason}`));
  const briefs = mine(world).greenBriefs.flatMap((b) => ownWords(b));
  return [...new Set([...reports, ...verdicts, ...briefs])];
}

const aboutBody = (world: object, text: string) => text.includes(bodyLine(world)) || text.includes(SECTION);

Then("the run holds no Green findings about the {string} line", function (section: string) {
  assert.equal(section, SECTION);
  const c = cell(this);
  assert.equal(c.error, null, `the cell failed: ${String(c.error)}`);
  const about = greenFindings(this).filter((t) => aboutBody(this, t));
  assert.deepEqual(about, [], `Green holds findings about the "${SECTION}" line`);
});

Then("Green's findings don't name the {string} line", function (section: string) {
  assert.equal(section, SECTION);
  const about = greenFindings(this).filter((t) => aboutBody(this, t));
  assert.deepEqual(about, [], `Green's findings name the "${SECTION}" line`);
});

type V = { index: number; criterion: string; status: string; reason: string };
const greenVerdicts = (c: CellCtx): V[] => allCalls(c)
  .filter((x) => x.route === "/policy-results" && x.body.file === "dod" && x.body.stageId === "green")
  .flatMap((x) => x.body.verdicts as V[]);

Then("Green's Definition of Done check stores no verdict for the {string} line", function (section: string) {
  assert.equal(section, SECTION);
  const c = cell(this);
  assert.ok(allCalls(c).some((x) => x.route === "/policy-results" && x.body.file === "dod" && x.body.stageId === "green"),
    `Green stored no Definition of Done verdicts${failedHow(c)}`);
  const line = bodyLine(this);
  const held = greenVerdicts(c).filter((v) => v.criterion === line);
  assert.deepEqual(held, [], `Green stored a verdict for the "${SECTION}" line`);
});

Then("Green's Definition of Done check stores a failed verdict for the line about the spec", function () {
  const c = cell(this);
  const spec = specLine(this);
  assert.ok(greenVerdicts(c).some((v) => v.criterion === spec && v.status === "failed"),
    `Green stored no failed verdict for the line about the spec: ${JSON.stringify(greenVerdicts(c))}${failedHow(c)}`);
});

Then("the Definition of Done judge isn't asked about the {string} line at the green stage", function (section: string) {
  assert.equal(section, SECTION);
  const line = bodyLine(this);
  const asked = mine(this).judged.filter((j) => j.stage === "green" &&
    [...j.prompt.matchAll(/^\{"index":\d+,"criterion":"(.*)"\}$/gm)].some((g) => JSON.parse(`"${g[1]}"`) === line));
  assert.equal(asked.length, 0, `the judge was asked about the "${SECTION}" line at Green ${asked.length} time(s)`);
});

Then("the Definition of Done judge at the green stage isn't shown the earlier PR body", function () {
  const m = mine(this);
  assert.ok(m.earlierBody, "no earlier PR body was set up");
  const marker = m.earlierBody.split("\n").find((l) => l.length > 20)!;
  const shown = m.judged.filter((j) => j.stage === "green" && j.prompt.includes(marker));
  assert.equal(shown.length, 0, "the judge at Green was shown the earlier PR body");
});

Then("the green attempt is recorded as passed", function () {
  const c = cell(this);
  const closed = allCalls(c).filter((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status !== "started");
  assert.ok(closed.length > 0, `no Green attempt was closed${failedHow(c)}`);
  const notPassed = closed.filter((x) => x.body.status !== "passed");
  assert.deepEqual(notPassed.map((x) => `green attempt ${x.body.attempt} ${x.body.status}: ${x.body.failureReason ?? x.body.message ?? ""}`), [],
    "a Green attempt of the claim wasn't recorded as passed");
});

// ---- the PR ----

Then("a PR is opened for item {int}", function (_item: number) {
  const c = cell(this);
  assert.ok(mine(this).prs.length > 0, `no PR was opened${failedHow(c)}`);
});

Then("the PR's body has a {string} section naming the worker log line {string}", function (section: string, line: string) {
  const c = cell(this);
  const pr = mine(this).prs.at(-1);
  assert.ok(pr, `no PR was opened${failedHow(c)}`);
  assert.match(pr.body, new RegExp(`^#{1,6}\\s+${section}\\s*$`, "m"), `the PR's body has no "${section}" section:\n${pr.body}`);
  const after = pr.body.split(new RegExp(`^#{1,6}\\s+${section}\\s*$`, "m"))[1] ?? "";
  assert.ok(after.split(/^#{1,6}\s/m)[0]!.includes(line), `the PR's "${section}" section doesn't name "${line}":\n${pr.body}`);
});

Then("the PR for item {int} opens at commit {string}", function (_item: number, label: string) {
  const c = cell(this);
  const pr = mine(this).prs.at(-1);
  assert.ok(pr, `no PR was opened${failedHow(c)}`);
  assert.equal(pr.head, sha(this, label), `the PR opened at ${pr.head}, not "${label}"`);
});

Then("the branch's head on the repo host is {string}", function (label: string) {
  assert.equal(originHead(cell(this)), sha(this, label));
});

Then("the PR for item {int} was never opened or updated with a body that lacks a {string} section", function (_item: number, section: string) {
  const c = cell(this);
  const prs = mine(this).prs;
  assert.ok(prs.length > 0, `the PR for item 1075 never opened${failedHow(c)}`);
  const lacking = prs.filter((p) => !new RegExp(`^#{1,6}\\s+${section}\\s*$`, "m").test(p.body));
  assert.deepEqual(lacking.map((p) => p.body), [], `the PR was opened or updated with a body that lacks a "${section}" section`);
});

// ---- CI and pushes ----

/** Each commit the cell pushed to the run's branch, oldest first, from the origin's reflog of it. */
function pushed(c: CellCtx): string[] {
  const log = git(c.root, "--git-dir", c.origin, "reflog", "show", "--format=%H", `refs/heads/${branchOf(c)}`);
  return [...new Set(log.split("\n").filter(Boolean).reverse())];
}

Then("CI has run only once on item {int}'s branch, on commit {string}", function (_item: number, label: string) {
  const c = cell(this);
  const want = sha(this, label);
  const read = allCalls(c).filter((x) => x.route === "/checks" || x.route === "/ci-checks").map((x) => String(x.body.sha));
  assert.ok(read.includes(want), `CI never ran on "${label}": the cell read no CI result for it${failedHow(c)}`);
  const ran = [...new Set([...pushed(c), ...read])].filter((s) => s !== c.lockSha || s === want);
  assert.deepEqual(ran, [want], `CI ran on ${JSON.stringify(ran)}`);
  assert.ok(!allCalls(c).some((x) => /rerun/i.test(x.route)), "the cell asked CI to run its checks again");
});

Then("the cell pushed no commit other than {string}", function (label: string) {
  const c = cell(this);
  const others = pushed(c).filter((s) => s !== sha(this, label));
  assert.deepEqual(others, [], "the cell pushed other commits");
});

// ---- the item's state ----

/** "Needs input" is the state NeedsInput. */
const stateName = (s: string) => s.split(/\s+/).map((w) => w[0]!.toUpperCase() + w.slice(1)).join("");

Then("item {int} is in state {string} at the {word} stage", function (_item: number, state: string, stage: string) {
  const c = cell(this);
  const want = stateName(state);
  assert.equal(endState(c), want, `the item is ${endState(c)}`);
  assert.equal(resumesFrom(this), stage);
});

Then("item {int} isn't in state {string}", function (_item: number, state: string) {
  const c = cell(this);
  assert.notEqual(endState(c), stateName(state));
});

function question(world: object): string {
  const c = cell(world);
  assert.equal(c.error, null, `the cell failed: ${String(c.error)}`);
  const t = allCalls(c).filter((x) => x.route === "/transition").at(-1);
  assert.ok(t, "the cell sent no transition");
  assert.equal(next("InProgress", t.body.event as ItemEvent), "NeedsInput", `the item moved on ${t.body.event}`);
  return String(t.body.question?.body ?? "");
}

Then("the question asked of the Product Owner names the {string} line", function (section: string) {
  assert.equal(section, SECTION);
  const q = question(this);
  assert.ok(q.includes(bodyLine(this)), `the question doesn't name the "${SECTION}" line:\n${q}`);
});

Then("the question says the body has no {string} section", function (section: string) {
  assert.equal(section, SECTION);
  const q = question(this);
  assert.ok(saysMissing(q), `the question doesn't say the body has no "${SECTION}" section:\n${q}`);
});
