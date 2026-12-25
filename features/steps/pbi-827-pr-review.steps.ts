// Step definitions for features/pbi-827-pr-review-rests-on-full-suite-result-at-head.feature.
//
// Every scenario runs PBI 389's harness, PBI 18's engine in a real temporary git repo cloned from a bare origin with a
// fake `npm` on PATH, with PBI 128's fake repo host, scripted PR reviewer and scripted PR addresser on top, and PBI 190's
// restate hooks. The repo's `bdd.run`, `commands.test` and `commands.lint` are the Background's, and the Definition of
// Done's lines the scenario's. PBI 389's, PBI 680's, PBI 229's, PBI 128's and PBI 190's steps own the words they share
// with this feature, and read the contexts this file's Before sets up.
//
// The commits the feature names, such as "c0ffee1", "a11ce00" and "beef002", are labels for real commits, as in PBI
// 389. "The run's PR is open, and its branch is at <b>" names the commit the PR review reviews first:
//
// - When Green's gate passed at <b>, Green's scripted agent makes <b>, the self-reviewer approves its first round with no
//   commit, open-pr updates the PR, and the PR review reviews <b>, all in one claim.
// - When Green's gate passed at another commit, or no step named one, Green's agent makes that commit and self-review's
//   fix pass makes <b> after a first round that holds a finding open. So no gate run passed at <b>.
// - "The factory claims the run and its cell runs the PR review" is PBI 680's earlier claim, then the next claim from
//   self-review, which goes on through open-pr to the PR review. Its gate runs are those the cell API kept from the
//   earlier claim.
//
// CI is the cell API's `GET /ci-checks`, as PBI 680's `wire` answers it: the checks the scenario reports on a commit, by
// label, or null for a commit CI hasn't reported on. CI's status on a commit (`/checks`) is success.
//
// "The PR addresser fixes it with the commit <f>" labels the commit the addresser's next pass makes as <f>. "Green's gate
// passed at <f>", after Green's own gate, is a gate run at <f> the run has on record when the addresser's fix lands, as
// the cell API hands an earlier claim's on: it joins the claim's `gateRuns` once <f> exists.
//
// "The PR reviewer's brief" is the prompt of its first review, "its second brief" that of its second. A restate is a PR
// reviewer call that resumes a review's session (PBI 190), and is never a review. "A review ends with the lines" replaces
// the last line, the verdict, of the answer PBI 128's scripted reviewer works out for that review with those lines, so
// its thread verdicts stay.
import { Before, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import type { GateRun } from "../../src/cell/engine.ts";
import { headFromFiles } from "../../src/cell/git.ts";
import { endState, runTheCell, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { ctx as pr128, newPass, review, stageReports, that, type Ctx as PrCtx } from "./pbi-128.steps.ts";
import { hooked, type Restate } from "./pbi-190.steps.ts";
import { fullSuite, mine as ctx389, prepare, sentences, sha, start as start389 } from "./pbi-389.steps.ts";
import { claimAgain, wire } from "./pbi-680.steps.ts";

const LONG = { timeout: 300_000 };
const FEATURE = "pbi-827-pr-review-rests-on-full-suite-result-at-head.feature";

type Mine = {
  /** The commit the run's branch, and so the PR, is at when the PR review starts, by its label. */
  branchLabel: string | null;
  /** The labels of the commits the PR addresser's passes make, in order. */
  fixLabels: string[];
  /** How many of the addresser's passes have made a commit. */
  fixesMade: number;
  /** Gate runs at the addresser's fixes, by label, with their passing scenarios. */
  laterGates: { label: string; passed: number }[];
  /** Review n's last lines, in place of its verdict line. */
  endings: Map<number, string[]>;
  layered: boolean;
};

function mine(world: object): Mine {
  const w = world as { pbi827pr?: Mine };
  assert.ok(w.pbi827pr, "this isn't a PBI 827 PR review scenario");
  return w.pbi827pr;
}

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

Before({ tags: "@pbi-827" }, function ({ pickle }) {
  if (!pickle.uri.endsWith(FEATURE)) return;
  start389(this);
  // PBI 680's context, which its earlier-claim steps and PBI 229's CI steps read.
  (this as { pbi680?: unknown }).pbi680 = { earlier: null, handBack: null, fixLabel: null, branchAt: null, ci: new Map(), drainAfter: null };
  (this as { pbi827pr?: Mine }).pbi827pr = { branchLabel: null, fixLabels: [], fixesMade: 0, laterGates: [], endings: new Map(), layered: false };
});

/** PBI 128's and PBI 190's contexts, with this file's endings layered over PBI 190's `reword`. */
function reviews(world: object): { c: PrCtx; o: ReturnType<typeof hooked>["o"]; m: Mine } {
  const { c, o } = hooked(world);
  const m = mine(world);
  if (!m.layered) {
    m.layered = true;
    const prev = c.reword!;
    c.reword = (n, answer) => {
      const e = m.endings.get(n);
      return e ? [...answer.split("\n").slice(0, -1), ...e].join("\n") : prev(n, answer);
    };
  }
  return { c, o, m };
}

// ---- the functions the shared steps hand over to ----

export const pbi827 = {
  active: (world: object) => (world as { pbi827pr?: Mine }).pbi827pr !== undefined,
  /** PBI 389's "Green's gate passed at ...": true when it is a later gate run, at the PR addresser's fix. */
  gatePassed(world: object, label: string, passed: number): boolean {
    const m = mine(world);
    const m389 = ctx389(world);
    if (m389.greenLabel === null || m389.greenLabel === label) return false;
    assert.ok(m.fixLabels.includes(label), `"${label}" is neither Green's commit nor one the PR addresser makes`);
    m.laterGates.push({ label, passed });
    return true;
  },
  run: (world: object) => run(world, "one claim"),
};

// ---- Given ----

Given("the run's PR is open, and its branch is at {string}", function (label: string) {
  mine(this).branchLabel = label;
  // The fake repo host holds the run's PR, open, before PBI 389's fakes go on the run.
  pr128(this);
});

Given("that claim handed the run back before the PR review", function () {
  (this as { pbi680?: { handBack: string | null } }).pbi680!.handBack = "before";
});

Given("the PR addresser fixes it with the commit {string}", function (label: string) {
  newPass(pr128(this));
  mine(this).fixLabels.push(label);
});

Given("no thread of the factory's on the PR is open", function () {
  const c = pr128(this);
  assert.deepEqual(c.threads.map((t) => t.body), [], "the factory has threads on the PR");
});

function noFinding(c: PrCtx, n: number): void {
  assert.deepEqual(c.reviews.get(n)?.findings ?? [], [], `a step gave review ${n} a finding`);
}

Given("the PR reviewer's first review reports no finding and ends with the line {string}", function (line: string) {
  const { c, m } = reviews(this);
  noFinding(c, 1);
  m.endings.set(1, [line]);
});

Given("the PR reviewer's first review reports no finding and ends with the lines:", function (table: DataTable) {
  const { c, m } = reviews(this);
  noFinding(c, 1);
  m.endings.set(1, table.hashes().map((r) => r.line!.trim()));
});

Given("the PR reviewer's second review finds that thread fixed, with no new finding, and ends with the lines:", function (table: DataTable) {
  const { c, m } = reviews(this);
  review(c, 2).verdicts.set(that(c), { settled: true, reason: "Fixed at this head." });
  noFinding(c, 2);
  m.endings.set(2, table.hashes().map((r) => r.line!.trim()));
});

Given("the PR reviewer restates its answer with the same lines", function () {
  const { o, m } = reviews(this);
  const lines = m.endings.get(1);
  assert.ok(lines, "no step gave the first review's lines");
  o.restated.set(1, () => lines.join("\n"));
});

Given("the PR reviewer restates its second review as APPROVED", function () {
  const { c, o } = reviews(this);
  // Its thread verdicts as the second review gave them, then APPROVED.
  o.restated.set(2, () => [...(c.answers[1] ?? "APPROVED").split("\n").slice(0, -1), "APPROVED"].join("\n"));
});

// ---- When ----

async function run(world: object, how: "one claim" | "after a hand-back"): Promise<void> {
  const m = mine(world);
  const m389 = ctx389(world);
  const c = cell(world);
  reviews(world);
  assert.ok(m.branchLabel, "no step said where the run's branch is");
  // The PR addresser's commits take the scenario's labels, and a gate run at one joins the run's gate runs.
  const wrap = c.wrapAgent!;
  const gateRuns: GateRun[] = [];
  c.wrapAgent = (base) => {
    const inner = wrap(base);
    return async (a) => {
      const before = headFromFiles(a.cwd) ?? git(a.cwd, "rev-parse", "HEAD");
      const r = await inner(a);
      const after = headFromFiles(a.cwd) ?? git(a.cwd, "rev-parse", "HEAD");
      if (a.agent === "factory-pr-addresser" && after !== before) {
        const label = m.fixLabels[m.fixesMade++];
        if (label) {
          m389.labels.set(label, after);
          for (const g of m.laterGates.filter((x) => x.label === label)) {
            gateRuns.push({ sha: after, commands: [m389.bddRun, m389.test, m389.lint], passed: g.passed, failed: 0 });
          }
        }
      }
      return r;
    };
  };
  if (how === "after a hand-back") {
    await claimAgain(world, false);
    return;
  }
  if (m389.greenLabel !== m.branchLabel) {
    // Green's commit is another, so self-review's fix makes the branch's.
    m389.holdFirstRound = true;
    m389.fixLabel = m.branchLabel;
  }
  if (m.laterGates.length) c.context = { ...c.context, gateRuns };
  prepare(world);
  wire(world);
  await runTheCell(world);
}

When("the factory claims the run and its cell runs the PR review", LONG, async function () {
  await run(this, "after a hand-back");
});

// ---- Then: the PR reviewer's brief ----

const ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3 };
const BRIEF = "the PR reviewer's (?:(first|second|third) )?brief";

function brief(world: object, which: string | undefined): string {
  const n = which ? ORDINALS[which]! : 1;
  const c = pr128(world);
  const run = cell(world);
  const r = c.reviewerCalls[n - 1];
  assert.ok(r, `the PR reviewer ran ${c.reviewerCalls.length} reviews, so it has no brief ${n}${run.error ? `; the cell failed: ${run.error instanceof Error ? run.error.stack : String(run.error)}` : ""}`);
  return r.prompt;
}

const short = (world: object, label: string) => sha(ctx389(world), label).slice(0, 7);
const unescape = (s: string) => s.replace(/\\"/g, '"');
const namesCount = (text: string, n: number, word: string) =>
  new RegExp(`(^|[^\\d])${n}\\s+(scenarios?\\s+)?${word}`, "i").test(text) || new RegExp(`${word}:?\\s+${n}([^\\d]|$)`, "i").test(text);
const passedAt = (s: string, at: string) => fullSuite.test(s) && /\bpassed\b/i.test(s) && s.includes(at);
const inGate = (s: string) => /Green's gate/i.test(s);
const inCheck = (s: string, name: string) =>
  /\bCI\b/.test(s) && /\bcheck\b/i.test(s) && new RegExp(`(^|[^\\w-])${name.replace(/[-.*+?^${}()|[\]\\]/g, "\\$&")}([^\\w-]|$)`).test(s);

Then(new RegExp(`^${BRIEF} tells it to review "([^"]+)"$`), function (which: string | undefined, label: string) {
  const b = brief(this, which);
  const head = /Review its head `([0-9a-f]{40})`/.exec(b)?.[1];
  assert.equal(head, sha(ctx389(this), label), `the brief tells the PR reviewer to review ${head ?? "no commit"}, not ${label}:\n${b}`);
});

Then(new RegExp(`^${BRIEF} says the full suite passed in Green's gate at "([^"]+)"$`), function (which: string | undefined, label: string) {
  const at = short(this, label);
  const b = brief(this, which);
  assert.ok(sentences(b).some((s) => passedAt(s, at) && inGate(s)), `the brief doesn't say the full suite passed in Green's gate at ${label} (${at}):\n${b}`);
});

Then(new RegExp(`^${BRIEF} says the full suite passed in the CI check "([^"]+)" at "([^"]+)"$`), function (which: string | undefined, name: string, label: string) {
  const at = short(this, label);
  const b = brief(this, which);
  assert.ok(sentences(b).some((s) => passedAt(s, at) && inCheck(s, name)), `the brief doesn't say the full suite passed in the CI check "${name}" at ${label} (${at}):\n${b}`);
});

Then(new RegExp(`^${BRIEF} doesn't say the full suite passed in Green's gate at "([^"]+)"$`), function (which: string | undefined, label: string) {
  const at = short(this, label);
  const b = brief(this, which);
  const said = sentences(b).filter((s) => passedAt(s, at) && inGate(s));
  assert.deepEqual(said, [], `the brief says the full suite passed in Green's gate at ${label} (${at})`);
});

Then(new RegExp(`^${BRIEF} doesn't say the full suite passed at "([^"]+)"$`), function (which: string | undefined, label: string) {
  const b = brief(this, which);
  // A label no commit was made for was never the head of anything the brief could name.
  const s389 = ctx389(this).labels.get(label);
  if (!s389) return;
  const said = sentences(b).filter((s) => passedAt(s, s389.slice(0, 7)));
  assert.deepEqual(said, [], `the brief says the full suite passed at ${label} (${s389.slice(0, 7)})`);
});

Then(new RegExp(`^${BRIEF} names the command "(.*)"$`), function (which: string | undefined, cmd: string) {
  const b = brief(this, which);
  assert.ok(b.includes(unescape(cmd)), `the brief doesn't name the command ${unescape(cmd)}:\n${b}`);
});

Then(new RegExp(`^${BRIEF} names (\\d+) scenarios passed and (\\d+) failed$`), function (which: string | undefined, passed: string, failed: string) {
  const b = brief(this, which);
  assert.ok(sentences(b).some((s) => namesCount(s, Number(passed), "passed") && namesCount(s, Number(failed), "failed")),
    `the brief doesn't name ${passed} scenarios passed and ${failed} failed:\n${b}`);
});

Then(new RegExp(`^${BRIEF} names "(https?://[^"]+)"$`), function (which: string | undefined, url: string) {
  const b = brief(this, which);
  assert.ok(b.includes(url), `the brief doesn't name ${url}:\n${b}`);
});

Then(new RegExp(`^${BRIEF} doesn't name "(https?://[^"]+)"$`), function (which: string | undefined, url: string) {
  const b = brief(this, which);
  assert.ok(!b.includes(url), `the brief names ${url}:\n${b}`);
});

Then(new RegExp(`^${BRIEF} says not to run the full suite$`), function (which: string | undefined) {
  const b = brief(this, which);
  assert.ok(sentences(b).some((s) => fullSuite.test(s) && /\brun\b/i.test(s) && /\b(don't|do not|never|no)\b/i.test(s)), `the brief doesn't say not to run the full suite:\n${b}`);
});

Then(new RegExp(`^${BRIEF} says a single scenario can be run with "([^"]+)" and a "([^"]+)" filter$`), function (which: string | undefined, cmd: string, flag: string) {
  const b = brief(this, which);
  const hit = sentences(b).find((s) => s.includes(cmd) && s.includes(flag) && /\b(single|one|individual)\b[^.]*\bscenarios?\b/i.test(s));
  assert.ok(hit, `the brief doesn't say a single scenario can be run with "${cmd}" and a "${flag}" filter:\n${b}`);
});

Then(new RegExp(`^${BRIEF} says single test files may be run to check a finding$`), function (which: string | undefined) {
  const b = brief(this, which);
  const hit = sentences(b).find((s) => /\b(single|one|individual)\b[^.]*\btest files?\b/i.test(s) && /\bfinding\b/i.test(s));
  assert.ok(hit, `the brief doesn't say single test files may be run to check a finding:\n${b}`);
});

// ---- Then: the restate ----

function ran(world: object): { c: PrCtx; o: ReturnType<typeof hooked>["o"]; run: CellCtx } {
  const run = cell(world);
  const { c, o } = reviews(world);
  assert.ok(c.reviewerCalls.length > 0, `the PR reviewer never reviewed${run.error ? `; the cell failed: ${run.error instanceof Error ? run.error.stack : String(run.error)}` : ""}`);
  return { c, o, run };
}

function theRestate(o: { restates: Restate[] }): Restate {
  assert.ok(o.restates.length > 0, "the factory asked the PR reviewer for no restate");
  return o.restates[0]!;
}

Then("the factory didn't ask the PR reviewer to restate its answer", function () {
  const { o } = ran(this);
  assert.deepEqual(o.restates.map((r) => r.prompt), [], "the factory asked the PR reviewer to restate its answer");
});

Then("the restate request says the approval was called provisional for want of a full-suite result", function () {
  const r = theRestate(ran(this).o);
  assert.match(r.prompt, /provisional/i, `the restate request doesn't say the approval was called provisional:\n${r.prompt}`);
  assert.match(r.prompt, /full[- ]suite/i, `the restate request doesn't name the full-suite result it was called provisional for want of:\n${r.prompt}`);
});

Then("the PR review stage passed only after the restate", function () {
  const { o, run } = ran(this);
  const r = theRestate(o);
  const passed = stageReports(run, "pr-review").filter((x) => x.body.status === "passed");
  assert.ok(passed.length > 0, "the PR review stage didn't pass");
  assert.ok(passed.every((x) => x.i >= r.rec.index), "the PR review stage passed before the restate");
});

Then("the item moves to InReview only after the restate", function () {
  const { o, run } = ran(this);
  const r = theRestate(o);
  assert.equal(endState(run), "InReview");
  const moved = run.calls.map((x, i) => ({ ...x, i })).filter((x) => x.route === "/transition" && x.body.event === "pr_opened");
  assert.ok(moved.length > 0 && moved.every((x) => x.i >= r.rec.index), "the item moved to InReview before the restate");
});

Then("the PR review stage didn't pass", function () {
  const { run } = ran(this);
  const reports = stageReports(run, "pr-review");
  assert.ok(reports.length > 0, "the PR review stage never ran");
  assert.deepEqual(reports.filter((x) => x.body.status === "passed").map((x) => x.body.attempt), [], "the PR review stage passed");
});

Then("the PR review stage ran {int} round(s)", function (n: number) {
  const { c } = ran(this);
  assert.equal(c.reviewerCalls.length, n, `the PR review stage ran ${c.reviewerCalls.length} rounds`);
});

Then("the PR review stage has {int} attempt(s)", function (n: number) {
  const { run } = ran(this);
  const started = stageReports(run, "pr-review").filter((x) => x.body.status === "started").length;
  assert.equal(started, n, `the PR review stage has ${started} attempts`);
});

Then("the stage's log shows the restate on round {int}, saying the approval was called provisional", function (round: number) {
  const { run } = ran(this);
  const logged = stageReports(run, "pr-review").filter((x) => x.body.status !== "started")
    .flatMap((x) => (Array.isArray(x.body.restates) ? x.body.restates : []) as { round: number; reason: string }[]);
  const r = logged.find((x) => x.round === round);
  assert.ok(r, `the PR review stage's log shows restates on rounds ${JSON.stringify(logged.map((x) => x.round))}`);
  assert.match(String(r.reason), /provisional/i, `the logged restate doesn't say the approval was called provisional: ${r.reason}`);
});
