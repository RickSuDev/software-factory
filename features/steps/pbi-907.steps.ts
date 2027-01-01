// Step definitions for features/pbi-907-three-failing-tests-charged-with-no-rerun.feature and
// features/pbi-907-in-review-three-failing-tests-no-rerun.feature.
//
// Most steps are other features'. This file puts each scenario on the harness its steps are written for:
//
// - Most cell scenarios run on PBI 515's: PBI 18's engine with PBI 128's repo host, PR reviewer and PR addresser, PBI
//   292's CI by commit and by check, PBI 233's re-runs on it, and PBI 515's fake clock, running checks and next claim
//   (PBI 423's). CI on the PR's first head passes until the PR is open, as #974's scenarios have it, so open-pr reads
//   the failure after its session. A check whose log can't be read names no test and says `logUnread`, as the cell API does.
// - The scenario that is at open-pr with a failure already there runs on #701's run, with #1483's CI.
// - The scenario at Green's CI gate, the one where Green pushed a commit, runs on PBI 550's harness, whose fake cell API
//   gets a `rerunFailedChecks` here. Once it's asked for, the check is running at every later read.
// - The @db scenarios run PBI 235's poller and webhook handler, with #394's clock and re-runs on the fake repo host.
// On each, GitHub takes every re-run, and one no step says the end of is still running at every later read.
//
// What the Thens read:
// - The factory "asked for no re-run on <commit>" when no claim of the run called the cell API's `rerunFailedChecks` on
//   it, or, in review, when the fake repo host recorded no re-run on it.
// - The factory "has no re-run on record for <commit>" when also no attempt's `ciPending` in the run hands on a re-run of
//   it, or, in review, when `ci_rerun` holds no row for it.
// - "That attempt" is the one attempt in the run whose message says CI failed on the commit. Its message "says the failed
//   checks weren't re-run on <commit>" when one of its sentences (PBI 233's) says "re-run", holds the commit's first 7
//   characters and says they weren't or nothing was. It "says n tests failed" when it says "n tests failed", "n failing
//   tests" or "failed n tests", so the rule's own "3 or more failing tests" doesn't count.
//
// Given and When only set up and record. Every assertion about the factory is in a Then.
import { After, AfterStep, Before, BeforeStep, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { ctx as pollCtx, polled } from "./pbi-12.steps.ts";
import { ctx as pr128, raise } from "./pbi-128.steps.ts";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";
import { RERUN_WORD, sentences, theFailingAttempt, unsaidRerunsRun } from "./pbi-233.steps.ts";
import { addCheck } from "./pbi-235.steps.ts";
import { addRule, ctx as ci292, keyOf, settled, shaOf } from "./pbi-292.steps.ts";
import { install as install394, unsaidRerunsRun as unsaidPollerRerunsRun } from "./pbi-394.steps.ts";
import { nextClaim } from "./pbi-423.steps.ts";
import { beginNextClaim, mine as mine515, prepare as prepare515 } from "./pbi-515.steps.ts";
import { enter550, m389, mine as mine550, prepare as prepare550, setCi } from "./pbi-550.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const REPO = "acme/widgets";
const RERUN = "/rerun-checks";
const RUNNING_URL = "https://github.com/acme/widgets/actions/runs/7302";
const quoted = (s: string) => [...s.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
const short = (sha: string) => sha.slice(0, 7);

type Mine = {
  /** Whether the scenario runs on PBI 550's harness, for Green's CI gate. */
  gate: boolean;
  gateInstalledOn: CellCtx | null;
  /** What becomes of CI between the first claim and the next. */
  byNextClaim: (() => void)[];
  /** The commit the last "that attempt" step named. */
  failedOn: string | null;
  /** The worker's stdout lines since it started, and the console.log it replaced. */
  output: string[] | null;
  log: typeof console.log | null;
};

function mine(world: object): Mine {
  const m = (world as { pbi907?: Mine }).pbi907;
  assert.ok(m, "this isn't a #907 scenario");
  return m;
}

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

/** #907's word in steps other features define. */
export const pbi907 = {
  active: (world: object) => (world as { pbi907?: Mine }).pbi907 !== undefined,
  /** PBI 515's "the check <c> is still running on <sha>", on the head of the PR in review. */
  running(world: object, check: string, sha: string) {
    addCheck(world, sha, { name: check, conclusion: "pending", url: RUNNING_URL, failingTests: [] });
  },
};

// ---- hooks ----

Before({ tags: "@pbi-907" }, function ({ pickle }) {
  const gate = pickle.steps.some((s) => s.text.startsWith("Green pushed "));
  (this as { pbi907?: Mine }).pbi907 = { gate, gateInstalledOn: null, byNextClaim: [], failedOn: null, output: null, log: null };
  if (gate) {
    enter550(this);
    // The repo's gate commands, as PBI 550's Background names them, all reach the harness's fake npm.
    Object.assign(m389(this), { bddRun: 'npm run bdd -- --tags "not @local"', test: "npm test", lint: "npm run lint" });
    return;
  }
  unsaidRerunsRun(this);
  ci292(this).headFailsOncePrOpen = true;
});

Before({ tags: "@pbi-907 and @db", ...long }, async function () {
  const d = await testDb();
  if (d) await d.pool.query('truncate item, event, backlog_source, repo, webhook_delivery, "user" cascade');
  unsaidPollerRerunsRun(this);
});

/** Puts PBI 550's fakes on the run, with re-runs GitHub takes and never finishes. */
function prepareGate(world: object) {
  const m = mine(world);
  const run = cell(world);
  if (!(world as { pbi128?: unknown }).pbi128) pr128(world);
  prepare550(world);
  if (m.gateInstalledOn === run) return;
  m.gateInstalledOn = run;
  run.apiExtra = {
    ...run.apiExtra,
    async rerunFailedChecks(sha: string, checks: string[]) {
      run.calls.push({ route: RERUN, body: { sha, checks: [...checks] }, at: mine550(world).t });
      for (const [label, s] of m389(world).labels) {
        const ci = s === sha ? mine550(world).ci.get(label) : undefined;
        if (ci) setCi(world, label, { check: ci.check, status: "running", url: `${ci.url}/rerun` });
      }
      return { rerun: [...checks], refused: [] };
    },
  };
}

BeforeStep({ tags: "@pbi-907" }, function ({ pickleStep }) {
  const text = pickleStep.text;
  if (text === "the worker starts") {
    const m = mine(this);
    const log = console.log;
    const out: string[] = [];
    m.output = out;
    m.log = log;
    console.log = (...a: unknown[]) => {
      out.push(...a.map(String).join(" ").split("\n"));
      log(...a);
    };
    return;
  }
  if (text === "the poller runs once" || text.startsWith("GitHub delivers ")) return install394(this);
  const w = this as { pbi18?: CellCtx; pbi701?: unknown };
  // #1483's own hook readies #701's run.
  if (!w.pbi18 || w.pbi701) return;
  if (mine(this).gate) {
    if (text.startsWith("Green pushed ") || text.startsWith("the next claim's cell runs from")) prepareGate(this);
    return;
  }
  if (text === "the cell runs") return prepare515(this);
  if (!text.startsWith("the next claim's cell runs from")) return;
  for (const change of mine(this).byNextClaim.splice(0)) change();
  beginNextClaim(this);
});

function restoreLog(world: object) {
  const m = mine(world);
  if (m.log) console.log = m.log;
  m.log = null;
}

AfterStep({ tags: "@pbi-907" }, function ({ pickleStep }) {
  if (pickleStep.text === "the worker starts") restoreLog(this);
});

// A worker that failed to start leaves its step's AfterStep unrun.
After({ tags: "@pbi-907" }, function () {
  restoreLog(this);
});

// ---- Givens: CI ----

Given("the log of the check {string} on {string} can't be read", function (check: string, label: string) {
  const c = ci292(this);
  const role = c.roles.get(label);
  assert.ok(role, `no commit is labelled "${label}"`);
  const failed = (c.rules.get(keyOf(role)) ?? []).filter((x) => x.name === check && x.conclusion === "failure");
  assert.ok(failed.length > 0, `no step says the check "${check}" failed on "${label}"`);
  for (const x of failed) {
    x.failingTests = [];
    x.logUnread = true;
  }
});

Given(/^by the next claim the check "([^"]+)" has failed on "([^"]+)" at "([^"]+)", failing the test "([^"]+)"$/, function (check: string, label: string, url: string, test: string) {
  const role = ci292(this).roles.get(label);
  assert.ok(role, `no commit is labelled "${label}"`);
  // A rule added once the check was set running ends its run (PBI 515), so it waits for the next claim.
  mine(this).byNextClaim.push(() => addRule(this, role, { name: check, conclusion: "failure", url, failingTests: [test] }));
});

When("the check {string} finishes on {string} and passes", function (check: string, sha: string) {
  addCheck(this, sha, { name: check, conclusion: "success", url: RUNNING_URL, failingTests: [] });
});

// ---- Givens: PR review ----

Given("the PR reviewer asks for one change on its first review", function () {
  raise(pr128(this), 1, { path: "src/totals.ts", line: 12, body: "Rename this variable." });
});

// PBI 128's scripted addresser fixes every finding with a new commit, the next one CI is asked about after the PR's first head.
Given("the PR addresser fixes it during PR review with the commit {string}", function (label: string) {
  const c = ci292(this);
  assert.ok(!c.roles.has(label), `"${label}" already labels a commit`);
  c.roles.set(label, { kind: "fix", n: 1 });
});

Given(/^CI reports the check "([^"]+)" failed on the PR addresser's fix "([^"]+)" at "([^"]+)", failing the tests (".+")$/,
  function (check: string, label: string, url: string, tests: string) {
    const role = ci292(this).roles.get(label);
    assert.ok(role, `no commit is labelled "${label}"`);
    addRule(this, role, { name: check, conclusion: "failure", url, failingTests: quoted(tests) });
  });

// ---- Thens: the re-runs ----

/** The real commit a label names, on whichever harness the run is on. */
function commitOf(world: object, label: string): string {
  const at701 = (world as { pbi701?: { label: string; sha: string } }).pbi701;
  const sha = mine(world).gate ? m389(world).labels.get(label) : at701?.label === label ? at701.sha : shaOf(world, label);
  assert.ok(sha, `no commit was made as "${label}"`);
  return sha;
}

function allCalls(world: object): CellCtx["calls"] {
  const run = cell(world);
  settled(run);
  return [...(run.earlierCalls ?? []), ...run.calls];
}

const inReview = (world: object) => !(world as { pbi18?: unknown }).pbi18;

/** The re-runs asked for on the commit: the checks each request named. */
function asksOn(world: object, label: string): string[][] {
  if (inReview(world)) {
    const c = pollCtx(world);
    polled(c);
    return c.host!.reruns.filter((r) => r.key === `${REPO}@${label}`).map((r) => r.checks);
  }
  const sha = commitOf(world, label);
  const calls = allCalls(world);
  assert.ok(calls.some((x) => x.route === "/checks" && x.body.sha === sha), `the factory never read CI on ${short(sha)}`);
  return calls.filter((x) => x.route === RERUN && x.body.sha === sha).map((x) => x.body.checks as string[]);
}

Then("the factory asked for no re-run on {string}", function (label: string) {
  assert.deepEqual(asksOn(this, label), [], `the factory asked for a re-run on "${label}"`);
});

Then("the factory asked for no re-run on {string} in either claim", function (label: string) {
  nextClaim(this);
  assert.deepEqual(asksOn(this, label), [], `the factory asked for a re-run on "${label}"`);
});

Then("the factory has no re-run on record for {string}", long, async function (label: string) {
  assert.deepEqual(asksOn(this, label), [], `the factory asked for a re-run on "${label}"`);
  if (inReview(this)) {
    const r = await need().pool.query("select sha, checks from ci_rerun where sha = $1", [label]);
    assert.deepEqual(r.rows, [], `ci_rerun holds a re-run for "${label}"`);
    return;
  }
  const sha = commitOf(this, label);
  const kept = allCalls(this).filter((x) => x.route === "/stage" && x.body.ciPending?.sha === sha && x.body.ciPending.rerun).map((x) => x.body.ciPending.rerun);
  assert.deepEqual(kept, [], `an attempt hands on a re-run of "${label}"`);
});

// ---- Thens: the attempt's message ----

Then("that attempt's message says the failed checks weren't re-run on {string}", function (label: string) {
  mine(this).failedOn = label;
  const m = theFailingAttempt(this, label);
  const sha = short(shaOf(this, label));
  const said = sentences(m).some((s) => RERUN_WORD.test(s) && s.includes(sha)
    && /\b(weren't|were not|wasn't|was not|didn't|did not|nothing|none|no re-?run|without)\b/i.test(s));
  assert.ok(said, `the message doesn't say the failed checks weren't re-run on ${sha}: ${m}`);
});

Then("that attempt's message says {int} tests failed", function (n: number) {
  const label = mine(this).failedOn;
  assert.ok(label, "no step named the commit that attempt says CI failed on");
  const m = theFailingAttempt(this, label);
  assert.match(m, new RegExp(`\\b${n} (?:different )?(?:tests failed|failing tests)\\b|\\bfailed ${n} (?:different )?tests\\b`, "i"), `the message doesn't say ${n} tests failed: ${m}`);
});

// ---- Thens: the worker's startup line ----

Then("the worker's output since it started has exactly one line saying a red CI whose failed checks name 3 or more failing tests is charged with no re-run", function () {
  const out = mine(this).output;
  assert.ok(out, "the worker never started");
  assert.ok(out.some((l) => l.trim()), "the worker printed no line as it started");
  const saying = out.filter((l) => /\bCI\b/.test(l) && /\b(3|three) or more\b[^.;]*\btests?\b/i.test(l) && /\bcharge[sd]?\b/i.test(l)
    && (/\b(no|without|not|never|nothing)\b[^.;,]*\bre-?r[ua]n/i.test(l) || /\bre-?runs? (nothing|none)\b/i.test(l)));
  assert.equal(saying.length, 1, `the worker printed ${saying.length} lines saying a red CI of 3 or more failing tests is charged with no re-run:\n${out.join("\n")}`);
});
