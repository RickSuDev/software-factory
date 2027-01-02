// Step definitions for features/pbi-809-ci-wait-claim-skips-clean-base-merge.feature.
//
// Every scenario runs the engine through PBI 18's harness, with PBI 128's fake repo host, PR reviewer and PR addresser,
// PBI 130's person's thread, PBI 292's CI by commit, PBI 423's next claim and PBI 515's running checks, fake clock and
// first claim that ends on running CI. On top of them:
//
// - The run. "A run for item 809 whose PR is in review, with open PR 57" is PBI 130's run at address, whose branch also
//   adds "src/app.ts", so a base commit that adds its own "src/app.ts" conflicts with it there. The harness's branch is
//   PBI 18's `factory/pbi-482-r1`; the item number is only a name. The repo host's "PR 57's branch" is that branch on
//   the bare origin, which holds only what was pushed to it.
// - Whether the PR conflicts with its base is the fake PR's `mergeable`: false conflicts, true merges cleanly, null
//   isn't worked out yet. The run starts at null, so a first claim the scenario runs before saying how GitHub reports
//   the PR merges the base as every claim did before this item.
// - "<base> has (since) gained the commit <label>" pushes a commit to origin's main: one adding a file of its own when
//   it doesn't conflict, or its own "src/app.ts" when it conflicts with the branch there. The label names that commit.
// - A claim at pr-review that resumes a CI wait starts its first claim at pr-review, with the branch's head as the PR's
//   first head, so the PR addresser's fix is the first fix CI is asked about.
// - "A restart stopped the run's pr-review attempt" runs the claim from pr-review with one earlier pr-review attempt and
//   no CI wait.
// - "The PR addresser fixes the thread with the commit <label>": the addresser fixes the person's thread with a commit,
//   which is the commit address pushes (PBI 292's `address` role), so CI's rules for it apply.
// - "CI on any commit the next claim pushes would still be running": CI on a commit origin's branch didn't hold when
//   the next claim began answers pending, with the check "ci" pending.
//
// What the Thens read:
// - The cell "merged no base into the branch" in a claim when neither the claim's checkout nor origin's branch holds the
//   base commit, and no merge attempt started. "Before Green" reads the checkout's head and origin's branch at Green's
//   first agent call instead. It "merged <label> into the branch" when origin's branch holds the commit, which the head
//   the claim started on didn't.
// - It "pushed no commit" when origin's branch is where it was when the claim began.
// - The factory "read CI on <label> and on no other commit" when each `/checks` call in the claim names that commit. It
//   "read CI on the merged head" when a `/checks` call names origin's branch head, which holds the base commit.
// - An attempt's message "names <label> as the commit CI was read on" when a sentence of it holds the commit's first 7
//   characters and "CI", and "names <label> as the base commit that wasn't merged" when a sentence holds the base's
//   first 7 characters and a form of "merge".
import { BeforeStep, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CiCheck } from "../../src/adapters/types.ts";
import { runTheCell, setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { ctx as pr128, newPass, raise, type Ctx as ReviewCtx } from "./pbi-128.steps.ts";
import { addRule, ctx as ci292, settled, shaOf } from "./pbi-292.steps.ts";
import { nextClaim } from "./pbi-423.steps.ts";
import { mine as mine515, prepare } from "./pbi-515.steps.ts";
import { pbi754 } from "./pbi-754.steps.ts";
import { pbi928 } from "./pbi-928.steps.ts";
import { pbi958 } from "./pbi-958.steps.ts";

const BRANCH = "factory/pbi-482-r1";
const PR = 57;
const REPO = "acme/app";
const LONG = { timeout: 180_000 };
const MAX_PENDING_READS = 300;
const BRANCH_APP = "export const side = 'branch';\n";
const BASE_APP = "export const side = 'base';\n";

type Mine = {
  /** The base commit the scenario's main gained, by label. */
  base: string | null;
  labels: Map<string, string>;
  /** CI on every commit the next claim pushes still runs. */
  pushedRunning: boolean;
  pendingReads: Map<string, number>;
  /** Where things stood when the claim the Thens read began. */
  before: { origin: string; known: Set<string>; agentCalls: number; reviewerCalls: number } | null;
};

function mine(world: object): Mine {
  const w = world as { pbi809?: Mine };
  w.pbi809 ??= { base: null, labels: new Map(), pushedRunning: false, pendingReads: new Map(), before: null };
  return w.pbi809;
}

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const short = (sha: string) => sha.slice(0, 7);
const originHead = (run: CellCtx) => git(run.root, "--git-dir", run.origin, "rev-parse", BRANCH);
const holds = (run: CellCtx, tip: string, sha: string) => {
  try {
    execFileSync("git", ["--git-dir", run.origin, "merge-base", "--is-ancestor", sha, tip], { cwd: run.root, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

function thePr(world: object) {
  const pr = pr128(world).host.prs.find((p) => p.repo === REPO && p.number === PR);
  assert.ok(pr, `the repo host holds no PR ${PR}`);
  return pr;
}

/** The real commit a label names: one this file pushed, else PBI 292's. */
function sha(world: object, label: string): string {
  return mine(world).labels.get(label) ?? shaOf(world, label);
}

function baseSha(world: object): string {
  const m = mine(world);
  assert.ok(m.base, "main gained no commit in this scenario");
  return sha(world, m.base);
}

/** PBI 331's "the merge agent resolves the conflict" on this file's run. */
function resolves(world: object, path: string) {
  const run = cell(world);
  const prev = run.agent;
  run.agent = async (a, base) => {
    if (run.stage === "merge") {
      writeFileSync(join(a.cwd, path), "export const side = 'branch and base';\n");
      git(a.cwd, "add", "-A");
      git(a.cwd, "commit", "-q", "--no-edit");
      return base(a);
    }
    return prev ? prev(a, base) : base(a);
  };
}

export const pbi809 = {
  active(world: object): boolean {
    return !!(world as { pbi809?: Mine }).pbi809;
  },
  resolves,
  /** PBI 305's "GitHub hasn't yet worked out whether PR <n> conflicts with its base", on this file's PR. */
  notWorkedOut(world: object, pr: number) {
    assert.equal(pr, PR);
    thePr(world).mergeable = null;
  },
  readCi(world: object, label: string) {
    readCi(world, label);
  },
  /** #941's next claim: where things stood when it began, and CI still running on what it pushes when a step says so. */
  beginClaim(world: object) {
    begin(world);
    installPushedRunning(world);
  },
  /** PBI 128's fake PR, as "GitHub reports" sets it. */
  thePr,
};

// ---- the claim the Thens read ----

/** CI on a commit origin's branch didn't hold when the claim began still runs, when the scenario says so. */
function installPushedRunning(world: object) {
  const m = mine(world);
  if (!m.pushedRunning) return;
  const run = cell(world);
  const known = m.before!.known;
  const fresh = (s: string) => !known.has(s) && s !== git(run.root, "--git-dir", run.origin, "rev-parse", "main");
  const prevChecks = run.checks!;
  run.checks = (async (s: string) => {
    if (!fresh(s)) return prevChecks(s);
    const n = (m.pendingReads.get(s) ?? 0) + 1;
    m.pendingReads.set(s, n);
    if (n > MAX_PENDING_READS) throw new Error(`CI on ${short(s)} was read ${n} times while it still ran: the cell never stopped waiting`);
    return { status: "pending", failedChecks: [] };
  }) as unknown as CellCtx["checks"];
  const pending = (): CiCheck => ({ name: "ci", conclusion: "pending", url: "https://github.com/acme/widgets/actions/runs/7900", failingTests: [] });
  const prevCi = run.apiExtra?.ciChecks as ((s: string, ...rest: unknown[]) => Promise<CiCheck[]>) | undefined;
  const prevPending = run.apiExtra?.pendingChecks as ((s: string) => Promise<string[]>) | undefined;
  run.apiExtra = {
    ...run.apiExtra,
    async ciChecks(s: string, ...rest: unknown[]) { return fresh(s) ? [pending()] : prevCi ? prevCi(s, ...rest) : []; },
    async pendingChecks(s: string) { return fresh(s) ? ["ci"] : prevPending ? prevPending(s) : []; },
  };
  // PBI 515's preparation puts its saved fakes back on the run before each claim, so these go in with them.
  const saved = mine515(world).saved;
  if (saved) Object.assign(saved, { checks: run.checks, apiExtra: run.apiExtra });
}

function begin(world: object) {
  const run = cell(world);
  const c = (world as { pbi128?: ReviewCtx }).pbi128;
  const tip = originHead(run);
  const known = new Set(git(run.root, "--git-dir", run.origin, "rev-list", "--all").split("\n").filter(Boolean));
  mine(world).before = { origin: tip, known, agentCalls: c?.agentCalls.length ?? 0, reviewerCalls: c?.reviewerCalls.length ?? 0 };
}

BeforeStep({ tags: "@pbi-809" }, function ({ pickleStep }) {
  const w = this as { pbi18?: CellCtx };
  if (!w.pbi18) return;
  const text = pickleStep.text;
  if (text.startsWith("the next claim's cell runs from")) {
    prepare(this);
    begin(this);
    installPushedRunning(this);
    return;
  }
  // A claim at pr-review that resumes a CI wait: its first claim starts at pr-review, with the branch's head as the
  // PR's first head, so the PR addresser's fix is the first fix CI is asked about.
  if (text.startsWith("the PR addresser's fix ") && text.includes("pr-review ended its claim")) {
    const run = w.pbi18;
    run.nextStage = "pr-review";
    ci292(this).shas.set("head", originHead(run));
  }
});

// ---- the run ----

function write(dir: string, path: string, text: string) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

Given("a run for item {int} whose PR is in review, with open PR {int}", function (_item: number, pr: number) {
  assert.equal(pr, PR);
  prInReview(this);
});

/** The run, at address with its PR in review. #964's scenarios set it up too, from #941's first step. */
export function prInReview(world: object): void {
  const run = setUp(world, "address", true);
  run.prNumber = PR;
  // The branch's own work adds src/app.ts, which a base commit can conflict with.
  write(run.dir, "src/app.ts", BRANCH_APP);
  git(run.dir, "add", "-A");
  git(run.dir, "commit", "-q", "-m", "the branch's work");
  git(run.dir, "push", "-q", "origin", `HEAD:refs/heads/${BRANCH}`);
  run.startHead = git(run.dir, "rev-parse", "HEAD");
  mine(world);
  // GitHub hasn't worked out the PR's mergeability until a step says how it reports it.
  thePr(world).mergeable = null;
}

// Before the claim it names the branch's head; once a step has named the commit, as the PR addresser's fix, it reads it.
Given("the head of PR {int}'s branch on the repo host is {string}", function (pr: number, label: string) {
  assert.equal(pr, PR);
  const run = cell(this);
  const head = originHead(run);
  if (mine(this).labels.has(label) || ci292(this).roles.has(label)) {
    assert.equal(short(head), short(sha(this, label)), `the head of PR ${PR}'s branch on the repo host isn't ${label}`);
    return;
  }
  assert.equal(git(run.dir, "rev-parse", "HEAD"), head, "the claim's checkout isn't at the branch's head");
  mine(this).labels.set(label, head);
  ci292(this).roles.set(label, { kind: "sha", sha: head });
});

function mainGains(world: object, label: string, conflictsIn: string | null) {
  const run = cell(world);
  const tmp = mkdtempSync(join(run.root, "main-"));
  git(run.root, "clone", "-q", "-b", "main", run.origin, tmp);
  git(tmp, "config", "user.email", "someone@example.com");
  git(tmp, "config", "user.name", "someone");
  if (conflictsIn) {
    assert.equal(conflictsIn, "src/app.ts", "only src/app.ts is on the branch for a base commit to conflict with");
    write(tmp, conflictsIn, BASE_APP);
  } else {
    write(tmp, `docs/${label}.md`, `${label}\n`);
  }
  git(tmp, "add", "-A");
  git(tmp, "commit", "-q", "-m", label);
  git(tmp, "push", "-q", "origin", "main");
  const s = git(tmp, "rev-parse", "HEAD");
  const m = mine(world);
  m.labels.set(label, s);
  m.base = label;
  ci292(world).roles.set(label, { kind: "sha", sha: s });
}

Given(/^"main" has (?:since gained the commit "([^"]+)"|gained the commit "([^"]+)" since the branch last merged it), which doesn't conflict with the branch$/,
  function (a: string | undefined, b: string | undefined) {
    // #1763's main gains the commit between its claims.
    const own = (this as { mainHasGained?: (label: string) => void }).mainHasGained;
    if (own) return own((a ?? b)!);
    // PBI 928's main gains the commit once its run's earlier claims are on origin, just before the claim.
    if (pbi928.active(this)) return pbi928.mainGains(this, (a ?? b)!, null);
    mainGains(this, (a ?? b)!, null);
  });

Given(/^"main" has (?:since gained the commit "([^"]+)"|gained the commit "([^"]+)" since the branch last merged it), which conflicts with the branch in "([^"]+)"$/,
  function (a: string | undefined, b: string | undefined, path: string) {
    if (pbi928.active(this)) return pbi928.mainGains(this, (a ?? b)!, path);
    mainGains(this, (a ?? b)!, path);
  });

Given("GitHub reports that PR {int} merges cleanly with its base", function (pr: number) {
  // #941's item answered on a question that blamed the base is PBI 754's claim.
  if (pbi754.active(this)) return pbi754.mergesCleanly(this, pr);
  assert.equal(pr, PR);
  thePr(this).mergeable = true;
});

Given("GitHub reports that PR {int} conflicts with its base", function (pr: number) {
  assert.equal(pr, PR);
  thePr(this).mergeable = false;
});


Given("CI on any commit the next claim pushes would still be running when the claim reads it", function () {
  mine(this).pushedRunning = true;
});

Given("the PR reviewer reports a finding {string} on line {int} of {string} on its next review", function (body: string, line: number, path: string) {
  const c = pr128(this);
  raise(c, c.reviewerCalls.length + 1, { path, line, body });
});

Given("the PR addresser fixes the thread with the commit {string}", function (label: string) {
  const c = pr128(this);
  const person = c.personThreads[0];
  assert.ok(person, "no person's thread was set up");
  newPass(c).actions.set(person.body, { kind: "fix" });
  ci292(this).roles.set(label, { kind: "address" });
});

Given("the check {string} fails on {string}", function (check: string, label: string) {
  const role = ci292(this).roles.get(label);
  assert.ok(role, `no commit is labelled "${label}"`);
  addRule(this, role, { name: check, conclusion: "failure", url: "https://github.com/acme/widgets/actions/runs/7801", failingTests: [] });
});

Given("a restart stopped the run's pr-review attempt, and the item went back to Queued at pr-review", function () {
  const run = cell(this);
  run.nextStage = "pr-review";
  run.context = { ...run.context, stageAttempts: { "pr-review": 1 } };
});

// ---- the claim ----

When(/^the cell runs the claim from (address|pr-review)$/, LONG, async function (stage: string) {
  const run = cell(this);
  assert.equal(run.nextStage, stage, `the run resumes from ${run.nextStage}, not ${stage}`);
  pr128(this);
  prepare(this);
  begin(this);
  installPushedRunning(this);
  await runTheCell(this);
});

// ---- Thens ----

type Call = CellCtx["calls"][number];

/** The calls of the claim the Thens read: the next claim when one ran, else the only one. */
function claimCalls(world: object, next: boolean): Call[] {
  if (next) return nextClaim(world).calls;
  const run = cell(world);
  settled(run);
  return run.calls;
}

function before(world: object) {
  const b = mine(world).before;
  assert.ok(b, "the claim never began");
  return b;
}

function assertMergedNoBase(world: object, next: boolean) {
  const calls = claimCalls(world, next);
  const run = cell(world);
  const base = baseSha(world);
  const label = mine(world).base!;
  assert.ok(!calls.some((x) => x.route === "/stage" && x.body.stageId === "merge"), "the claim ran a merge attempt");
  assert.ok(!holds(run, git(run.dir, "rev-parse", "HEAD"), base), `the claim's checkout holds ${label}: the cell merged it`);
  assert.ok(!holds(run, originHead(run), base), `the branch on the repo host holds ${label}: the cell merged it and pushed`);
}

Then(/^(in the next claim )?the cell merged no base into the branch$/, function (next: string | undefined) {
  assertMergedNoBase(this, !!next);
});

Then("in the next claim the cell merged no base into the branch before Green", function () {
  const calls = claimCalls(this, true);
  const run = cell(this);
  const base = baseSha(this);
  const label = mine(this).base!;
  const green = calls.findIndex((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status === "started");
  assert.ok(green >= 0, "Green never began in the next claim");
  assert.ok(!calls.slice(0, green).some((x) => x.route === "/stage" && x.body.stageId === "merge"), "the claim ran a merge attempt before Green");
  const first = pr128(this).agentCalls.slice(before(this).agentCalls).find((a) => a.stage === "green");
  assert.ok(first, "Green's agent never ran in the next claim");
  assert.ok(!holds(run, first.head, base), `the checkout held ${label} when Green began: the cell merged it`);
  assert.ok(!holds(run, first.originHead, base), `the branch on the repo host held ${label} when Green began`);
});

Then(/^(in the next claim )?the cell pushed no commit$/, function (next: string | undefined) {
  claimCalls(this, !!next);
  const now = originHead(cell(this));
  assert.equal(short(now), short(before(this).origin), "the branch on the repo host moved in the claim");
});

Then(/^the head of PR (\d+)'s branch on the repo host is still "([^"]+)"$/, function (pr: string, label: string) {
  assert.equal(Number(pr), PR);
  const want = sha(this, label);
  const now = originHead(cell(this));
  assert.equal(short(now), short(want), `the head of PR ${PR}'s branch on the repo host isn't ${label}`);
});

Then("the head of PR {int}'s branch on the repo host merges {string}", function (pr: number, label: string) {
  assert.equal(pr, PR);
  const run = cell(this);
  settled(run);
  assert.ok(holds(run, originHead(run), sha(this, label)), `the head of PR ${PR}'s branch on the repo host doesn't hold ${label}`);
});

Then(/^(in the next claim )?the cell merged "([^"]+)" into the branch$/, function (next: string | undefined, label: string) {
  claimCalls(this, !!next);
  const run = cell(this);
  const s = sha(this, label);
  assert.ok(!holds(run, run.startHead, s), `the claim started on a head that already held ${label}`);
  assert.ok(holds(run, originHead(run), s), `the branch on the repo host doesn't hold ${label}`);
});

Then("in the next claim the factory read CI on {string} and on no other commit", function (label: string) {
  const calls = claimCalls(this, true);
  const want = sha(this, label);
  const read = [...new Set(calls.filter((x) => x.route === "/checks").map((x) => String(x.body.sha)))];
  assert.ok(read.includes(want), `in the next claim the factory never read CI on ${label}`);
  assert.deepEqual(read.map(short), [short(want)], `in the next claim the factory read CI on ${read.map(short).join(", ")}`);
});

Then("in the next claim the factory read CI on the merged head", function () {
  const calls = claimCalls(this, true);
  const run = cell(this);
  const head = originHead(run);
  assert.ok(holds(run, head, baseSha(this)), "the branch's head on the repo host doesn't merge the base");
  assert.ok(calls.some((x) => x.route === "/checks" && x.body.sha === head), `in the next claim the factory never read CI on the merged head ${short(head)}`);
});

/** PBI 315's "the factory read CI on <label>", on this file's single claim. */
function readCi(world: object, label: string) {
  const calls = claimCalls(world, false);
  const want = sha(world, label);
  assert.ok(calls.some((x) => x.route === "/checks" && x.body.sha === want),
    `the factory never read CI on ${label}: it read ${calls.filter((x) => x.route === "/checks").map((x) => short(String(x.body.sha))).join(", ")}`);
}

Then("the only parent of {string} is {string}", function (child: string, parent: string) {
  const run = cell(this);
  settled(run);
  const c = pr128(this);
  const fix = c.addresserShas[0];
  assert.ok(fix, "the PR addresser made no commit");
  assert.equal(short(fix), short(sha(this, child)), `the PR addresser's commit isn't ${child}`);
  const parents = git(run.root, "--git-dir", run.origin, "rev-list", "--parents", "-n", "1", fix).split(" ").slice(1);
  assert.deepEqual(parents.map(short), [short(sha(this, parent))], `${child}'s parents are ${parents.map(short).join(", ")}`);
});

Then("the next claim didn't end while CI was still running", function () {
  const calls = claimCalls(this, true);
  const stops = calls.filter((x) => x.route === "/stage" && x.body.status === "stopped" && x.body.ciPending);
  assert.deepEqual(stops.map((x) => x.body), [], "the next claim ended while CI was still running");
});

Then("the item's event log holds no second {string} transition", function (event: string) {
  assert.equal(event, "ci_pending", `the cell API makes no "${event}" transition from a cell's reports`);
  const calls = claimCalls(this, true);
  const run = cell(this);
  const all = [...(run.earlierCalls ?? []), ...calls];
  const waits = all.filter((x) => x.route === "/stage" && x.body.status === "stopped" && x.body.ciPending);
  assert.ok(waits.length <= 1, `the run ended ${waits.length} claims on running CI: ${waits.map((x) => short(String(x.body.ciPending.sha))).join(", ")}`);
});

function greenBrief(world: object): string {
  claimCalls(world, true);
  const first = pr128(world).agentCalls.slice(before(world).agentCalls)
    .find((a) => a.stage === "green" && a.mode !== "judge" && !a.prompt.startsWith("# Definition of Done"));
  assert.ok(first, "Green's agent never ran in the next claim");
  return first.prompt;
}

Then("Green's brief doesn't name {string}", function (label: string) {
  if (pbi958.active(this)) return pbi958.doesntName(this, label);
  const b = greenBrief(this);
  assert.ok(!b.includes(short(sha(this, label))), `Green's brief names ${label}:\n${b}`);
});

Then("the branch's head was {string} when Green began", function (label: string) {
  claimCalls(this, true);
  const first = pr128(this).agentCalls.slice(before(this).agentCalls).find((a) => a.stage === "green");
  assert.ok(first, "Green's agent never ran in the next claim");
  assert.equal(short(first.head), short(sha(this, label)), `the branch's head was ${short(first.head)} when Green began, not ${label}`);
});

Then("the factory posted a review with that finding on PR {int} at {string}", function (pr: number, label: string) {
  claimCalls(this, true);
  const c = pr128(this);
  const finding = c.last;
  assert.ok(finding, "no finding was named");
  const want = sha(this, label);
  const posted = c.host.postedReviews.filter((r) => r.prNumber === pr);
  const withIt = posted.filter((r) => r.comments.some((x) => x.body.includes(finding)) || r.body.includes(finding));
  assert.ok(withIt.length > 0, `the factory posted no review with "${finding}" on PR ${pr}`);
  assert.ok(withIt.some((r) => r.commitSha === want),
    `the review with "${finding}" is at ${withIt.map((r) => short(String(r.commitSha))).join(", ")}, not ${label}`);
});

Then("in the next claim no commit that merges {string} was pushed", function (label: string) {
  claimCalls(this, true);
  const run = cell(this);
  assert.ok(!holds(run, originHead(run), sha(this, label)), `the branch on the repo host holds ${label}`);
});

Then("the PR reviewer reviewed the head that merges {string}", function (label: string) {
  const run = cell(this);
  settled(run);
  const s = sha(this, label);
  const reviews = pr128(this).reviewerCalls.slice(before(this).reviewerCalls);
  assert.ok(reviews.length > 0, "the PR reviewer didn't run");
  assert.ok(reviews.some((r) => holds(run, r.head, s)), `the PR reviewer reviewed ${reviews.map((r) => short(r.head)).join(", ")}, none of which merges ${label}`);
});

Then("the factory posted the addresser's reply on the person's thread", function () {
  const run = cell(this);
  settled(run);
  const c = pr128(this);
  const person = c.personThreads[0];
  assert.ok(person, "no person's thread was set up");
  const thread = (c.host.reviewComments.get(`${REPO}#${PR}`) ?? []).filter((x) => x.threadId === person.threadId);
  assert.ok(thread.some((x) => x.author !== "owner" && x.body !== person.body), `the factory posted no reply on the person's thread: ${JSON.stringify(thread)}`);
});

function endedMessages(world: object, stage: string, next: boolean): string[] {
  const calls = claimCalls(world, next);
  const ended = calls.filter((x) => x.route === "/stage" && x.body.stageId === stage && x.body.status !== "started");
  assert.ok(ended.length > 0, `no ${stage} attempt ended in the claim`);
  return ended.map((x) => String(x.body.message ?? ""));
}

Then("an address attempt says CI failed on {string}", function (label: string) {
  const s = short(sha(this, label));
  const messages = endedMessages(this, "address", false);
  assert.ok(messages.some((m) => m.split("\n").some((l) => l.includes("CI failed") && l.includes(s))), `no address attempt says CI failed on ${label}: ${JSON.stringify(messages)}`);
});

const sentences = (m: string) => m.split(/(?<=[.!?])\s+|\n+/);

Then(/^(the next claim's |the )(address|pr-review|open-pr) attempt's message names "([^"]+)" as the commit CI was read on$/, function (which: string, stage: string, label: string) {
  const s = short(sha(this, label));
  const messages = endedMessages(this, stage, which.startsWith("the next"));
  assert.ok(messages.some((m) => sentences(m).some((x) => x.includes(s) && /\bCI\b/.test(x))),
    `no ${stage} attempt's message names ${label} (${s}) as the commit CI was read on: ${JSON.stringify(messages)}`);
});

Then(/^(the next claim's |the )(address|pr-review|open-pr) attempt's message names "([^"]+)" as the base commit that wasn't merged$/, function (which: string, stage: string, label: string) {
  const s = short(sha(this, label));
  const messages = endedMessages(this, stage, which.startsWith("the next"));
  assert.ok(messages.some((m) => sentences(m).some((x) => x.includes(s) && /merg/i.test(x))),
    `no ${stage} attempt's message names ${label} (${s}) as the base commit that wasn't merged: ${JSON.stringify(messages)}`);
});
