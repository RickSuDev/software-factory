// Step definitions for features/pbi-941-pending-ci-answer-reads-ci-on-waited-commit.feature.
//
// Every scenario runs the engine through PBI 18's harness, on PBI 809's run: "a run for item 941 whose PR is in review,
// with open PR 57" is PBI 809's run at address, with PBI 128's fake repo host, PR reviewer and PR addresser, and PBI
// 809's steps for "main" moving on and for how GitHub reports the PR's mergeability. The item number is only a name.
// The next claim is PBI 423's runNextClaim, and the Thens PBI 809 and PBI 515 own about it read it as theirs. On top of
// them:
//
// - A fake clock, from 2026-12-06 09:00 UTC. The engine's `now` reads it and its `sleep` moves it on, so an hour of
//   polling CI passes at once.
// - Fake CI, by commit. "CI then passed on <c>" and "CI then reported the check <k> failed on <c> at <url>, failing the
//   test <t>" say how CI on a commit ended. While it hadn't, the check "ci" runs on it. Any other commit, and the base,
//   has the check "ci", which passes. The cell API's `/checks` answers pending, success, or failure with the failed
//   check's name and URL, and no log. Its `ciChecks` names each check with its conclusion, URL and failing tests, and its
//   `pendingChecks` names the checks still running. A safety stop fails the cell after 300 reads of a commit whose CI
//   still runs.
// - "The branch last merged commit b4se001 of main" labels origin's main as it was when the run was set up, which the
//   branch holds. The base commits "main" gained since aren't merged into the branch before the question is asked: the
//   claim that asks it runs with origin's main at b4se001, and main is put back where it was once that claim ends.
// - The commit the question names. "The PR addresser's fix <c> was pushed at pr-review", "the <stage> stage pushed the
//   commit <c>" and "the PR addresser fixed the thread with the commit <c>, which address pushed" say which stage the
//   claim that asks the question runs from, and what pushes there: at pr-review, PBI 128's addresser fixing the PR
//   reviewer's first finding; at address, the addresser fixing a trusted person's thread, as it does on any pass whose
//   brief holds that thread; at open-pr, the branch's head;
//   at green, Green's commit, with a Definition of Done line naming the CI check "ci" (`ci: ci`), so Green's gate reads
//   CI on it (PBI 550). <c> is the commit that stage reads CI on: at open-pr the first commit CI is read on, elsewhere
//   the first one origin's branch didn't hold when the claim began.
// - "CI on <c> stayed pending for 60 minutes, and the item moved to Needs input with the pending-CI question about <c>"
//   runs that claim, with CI on <c> running, in a cell that waits on CI in its claim (`holdClaimOnPendingCi`), so the
//   claim asks PBI 234's pending-CI question after 60 minutes. The step checks the claim ended with that question, a
//   `blocked` transition whose question body says CI on <c> stayed pending.
// - The answer. "The owner answers the item's question" is a decision of kind `answer`, given at the clock's time then.
// - The contract this item adds, which the fake control plane reads. The cell's `blocked` transition for the pending-CI
//   question names the wait in `question.pendingCi`: `{ stageId, sha }`, the stage that waited and the commit CI stayed
//   pending on, and at address the threads that wait names as `fixed` and `seen`, as a `ciPending` report does (#808).
//   The cell API hands the first claim after the answer that wait as its `ciWait`, when its stage is the one the claim
//   resumes at: `{ stageId, sha, since }`, with `since` the answer's time, so the 60-minute cap counts from then. A
//   question with no `pendingCi` hands the next claim no wait. An answer to a question that blamed the base is PBI
//   754's `baseFailure` decision, which those scenarios run on PBI 754's own claims (pbi-754.steps.ts).
// - "Item 942, with open PR 58, waits in Needs input at the green stage with the pending-CI question about its commit
//   <c>" is a second run, in a world of its own, with its own origin and PBI 128 fakes, whose PR is 58: its claim at
//   green asks the pending-CI question about Green's commit, as above, and its "main" then gains b4se002. "The cells
//   claim both items again" runs its next claim after PBI 754's item 941's.
//
// What the Thens read:
// - A stage "began", in "the branch's head was <c> when <stage> began" and "nothing was pushed to the item's branch
//   before <stage> began", when its agent first ran in the next claim, as PBI 809's "when Green began" reads it: the
//   checkout's head and origin's branch at that call. "The next claim ran <b> after <a>" when, among the stages the next
//   claim reported started, <b> started after <a> first did.
// - "The first commit the factory read CI on" is the commit of the next claim's first `/checks` call.
// - The item "moved to Needs input" when a transition the cell sent moves an item in progress there. The event log's
//   `ci_pending` transitions are the attempts reported `stopped` with `ciPending`, from which the cell API makes them.
import { After, Before, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CiCheck } from "../../src/adapters/types.ts";
import { next, type ItemEvent } from "../../src/core/states.ts";
import { runTheCell, setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { ctx as pr128, newPass, type Ctx as ReviewCtx } from "./pbi-128.steps.ts";
import { ctx as ci292, shaOf } from "./pbi-292.steps.ts";
import { nextClaim, noNextClaim, runNextClaim, type Answered } from "./pbi-423.steps.ts";
import { mine as mine515 } from "./pbi-515.steps.ts";
import { pbi809 } from "./pbi-809.steps.ts";
import { pbi1102 } from "./pbi-1102.steps.ts";
import { pbi964 } from "./pbi-964.steps.ts";

const BRANCH = "factory/pbi-482-r1";
const REPO = "acme/app";
const LONG = { timeout: 180_000 };
const T0 = Date.parse("2026-12-06T09:00:00Z");
const MAX_RUNNING_READS = 300;
const RUNNING_URL = "https://github.com/acme/widgets/actions/runs/7000";
const PASSED_URL = "https://github.com/acme/widgets/actions/runs/7001";
const CI_DOD = "- [ ] Tests pass. `run: true` `ci: ci`\n";
const PERSON = "owner";

type Ci = { status: "running" | "passed" | "failed"; check: string; url: string; tests: string[] };
type Stage = "pr-review" | "open-pr" | "address" | "green";

type Mine = {
  t: number;
  /** CI on each commit a step said something about, by sha. */
  ci: Map<string, Ci>;
  runningReads: Map<string, number>;
  /** The commits this file labelled, by label. */
  labels: Map<string, string>;
  /** The claim that asks the question: the stage it runs from, and the label of the commit it waits on. */
  asking: { stage: Stage; label: string; anyCommit: boolean } | null;
  /** The commits origin held when the claim that asks the question began. */
  known: Set<string> | null;
  /** The question that claim asked: its stage and the commit it names. */
  question: { stage: string; label: string; sha: string } | null;
  answer: Answered | null;
  /** The base commit "main" gained after the run was set up, for this world's origin. */
  base: string | null;
  /** PBI 128's agent calls when the next claim began. */
  agentCallsBefore: number;
  /** Item 942's run, in a world of its own, in the scenario that claims two items. */
  others: { n: number; pr: number; world: World }[];
  ran: boolean;
  /** #964: the factory, not a person, answered the question, and gave this text, or none at all (null). */
  factoryAnswer?: string | null;
  /** #964: the calls the claim that asked the question made. */
  askingCalls?: Call[];
};

type World = { pbi941?: Mine; pbi18?: CellCtx; pbi128?: ReviewCtx };

function fresh(): Mine {
  return { t: T0, ci: new Map(), runningReads: new Map(), labels: new Map(), asking: null, known: null, question: null, answer: null,
    base: null, agentCallsBefore: 0, others: [], ran: false };
}

function mine(world: object): Mine {
  const w = world as World;
  w.pbi941 ??= fresh();
  return w.pbi941;
}

function cell(world: object): CellCtx {
  const w = world as World;
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const short = (sha: string) => sha.slice(0, 7);
const originHead = (run: CellCtx) => git(run.root, "--git-dir", run.origin, "rev-parse", BRANCH);
const originMain = (run: CellCtx) => git(run.root, "--git-dir", run.origin, "rev-parse", "main");
const holds = (run: CellCtx, tip: string, sha: string) => {
  try {
    execFileSync("git", ["--git-dir", run.origin, "merge-base", "--is-ancestor", sha, tip], { cwd: run.root, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

Before({ tags: "@pbi-941" }, function () {
  mine(this);
});

After({ tags: "@pbi-941" }, function () {
  for (const o of (this as World).pbi941?.others ?? []) if (o.world.pbi18) rmSync(o.world.pbi18.root, { recursive: true, force: true });
});

/** A label's commit: this file's, in this world or item 942's, else PBI 809's or 292's. */
function sha(world: object, label: string): string {
  const own = mine(world).labels.get(label);
  if (own) return own;
  for (const o of mine(world).others) {
    const s = mine(o.world).labels.get(label);
    if (s) return s;
  }
  return shaOf(world, label);
}

/** The world whose run a label's commit is on. */
function worldOf(world: object, label: string): object {
  if (mine(world).labels.has(label)) return world;
  for (const o of mine(world).others) if (mine(o.world).labels.has(label)) return o.world;
  return world;
}

function label(world: object, name: string, s: string) {
  mine(world).labels.set(name, s);
  // PBI 809's and 515's Thens read the commits a label names through PBI 292's roles.
  ci292(world).roles.set(name, { kind: "sha", sha: s });
}

// ---- the clock and CI on the run ----

function checksOf(s: string, ci: Ci | undefined): CiCheck[] {
  if (!ci) return [{ name: "ci", conclusion: "success", url: PASSED_URL, failingTests: [] }];
  const conclusion = ci.status === "running" ? "pending" : ci.status === "passed" ? "success" : "failure";
  return [{ name: ci.check, conclusion, url: ci.url, failingTests: ci.status === "failed" ? [...ci.tests] : [] }];
}

/** Puts the clock and CI on the run, again before each claim, since another feature's step may have put its own there. */
function install(world: object) {
  const m = mine(world);
  const run = cell(world);
  pr128(world);
  run.now = () => new Date(m.t);
  run.sleep = async (ms: number) => { m.t += ms; };
  const ciOn = (s: string): Ci | undefined => {
    if (s === originMain(run)) return undefined;
    const known = m.ci.get(s);
    if (known) return known;
    // The claim that asks the question: the commit its stage waits on is the first it reads CI on, and CI runs on it.
    const a = m.asking;
    if (a && !m.question && !m.labels.has(a.label) && (a.anyCommit || !m.known?.has(s))) {
      label(world, a.label, s);
      const ci: Ci = { status: "running", check: "ci", url: RUNNING_URL, tests: [] };
      m.ci.set(s, ci);
      return ci;
    }
    return undefined;
  };
  run.checks = (async (s: string) => {
    const ci = ciOn(s);
    if (!ci || ci.status === "passed") return "success";
    if (ci.status === "running") {
      const n = (m.runningReads.get(s) ?? 0) + 1;
      m.runningReads.set(s, n);
      if (n > MAX_RUNNING_READS) throw new Error(`CI on ${short(s)} was read ${n} times while it still ran: the cell never stopped waiting`);
      return "pending";
    }
    return { status: "failure", failedChecks: [{ name: ci.check, url: ci.url, log: null }] };
  }) as unknown as CellCtx["checks"];
  run.apiExtra = {
    ...run.apiExtra,
    async ciChecks(s: string) { return checksOf(s, ciOn(s)); },
    async pendingChecks(s: string) {
      const ci = ciOn(s);
      return ci?.status === "running" ? [ci.check] : [];
    },
  };
}

// ---- the run ----

function write(dir: string, path: string, text: string) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

/** Pushes a commit adding a file of its own to origin's main, from a clone of its own, and returns it. */
function mainGains(run: CellCtx, name: string): string {
  const tmp = mkdtempSync(join(run.root, "main-"));
  git(run.root, "clone", "-q", "-b", "main", run.origin, tmp);
  git(tmp, "config", "user.email", "someone@example.com");
  git(tmp, "config", "user.name", "someone");
  write(tmp, `docs/${name}.md`, `${name}\n`);
  git(tmp, "add", "-A");
  git(tmp, "commit", "-q", "-m", name);
  git(tmp, "push", "-q", "origin", "main");
  return git(tmp, "rev-parse", "HEAD");
}

Given("the branch last merged commit {string} of {string}", function (name: string, base: string) {
  assert.equal(base, "main", "the run's base is main");
  const run = cell(this);
  const main = originMain(run);
  assert.ok(holds(run, originHead(run), main), "the item's branch doesn't hold origin's main");
  label(this, name, main);
});

Given("{string} then gained the commit {string}, which doesn't conflict with the branch", function (base: string, name: string) {
  assert.equal(base, "main", "the run's base is main");
  assert.ok(mine(this).question, "main gains this commit after the question was asked");
  const run = cell(this);
  label(this, name, mainGains(run, name));
});

// ---- the claim that asks the question ----

function asks(world: object, stage: Stage, name: string) {
  const m = mine(world);
  assert.equal(m.asking, null, "the scenario already said which stage asks the question");
  const run = cell(world);
  run.nextStage = stage;
  m.asking = { stage, label: name, anyCommit: stage === "open-pr" };
  if (stage === "green") run.dod = CI_DOD;
}

/** A trusted person's thread on the PR, as PBI 130's step puts it, which the addresser fixes with a commit. */
function personThreadFixed(world: object, body: string) {
  const run = cell(world);
  const c = pr128(world);
  let thread = c.personThreads.find((p) => p.body === body);
  if (!thread) {
    const threadId = `PT-${c.personThreads.length + 1}`;
    const key = `${REPO}#${run.prNumber}`;
    const list = c.host.reviewComments.get(key) ?? [];
    list.push({ threadId, path: "src/totals.ts", line: 12, author: PERSON, body, submittedAt: new Date(T0 - 3_600_000).toISOString() });
    c.host.reviewComments.set(key, list);
    c.personThreads.push((thread = { threadId, body }));
    run.context = { ...run.context, trustedComments: [...((run.context?.trustedComments as unknown[]) ?? []), { threadId, path: "src/totals.ts", line: 12, author: PERSON, body }] };
  }
  // The addresser fixes the thread with a commit, and again on any later pass whose brief holds it, as one would on a
  // thread still open.
  newPass(c).actions.set(thread.body, { kind: "fix", reported: true });
  c.fixPersonEachTime.add(thread.body);
}

Given("the PR addresser's fix {string} was pushed at pr-review", function (name: string) {
  asks(this, "pr-review", name);
});

Given(/^the (open-pr|address|green) stage pushed the commit "([^"]+)"$/, function (stage: Stage, name: string) {
  // #964's scenarios set up no run in their Background: the run is this file's, with its PR in review.
  if (pbi964.active(this) && !(this as World).pbi18) pbi964.setUpRun(this);
  if (stage === "address") personThreadFixed(this, "Why not use the tax table?");
  asks(this, stage, name);
});

Given("the PR addresser fixed the thread with the commit {string}, which address pushed", function (name: string) {
  const c = pr128(this);
  const person = c.personThreads[0];
  assert.ok(person, "no person's thread was set up");
  personThreadFixed(this, person.body);
  asks(this, "address", name);
});

/** Runs the claim that asks the pending-CI question, with "main" back at the commit the branch last merged. */
async function askingClaim(world: object, base: string | null) {
  const m = mine(world);
  const run = cell(world);
  assert.ok(m.asking, "no step said which stage pushed the commit the question names");
  const tip = originMain(run);
  if (base) git(run.root, "--git-dir", run.origin, "update-ref", "refs/heads/main", base);
  m.known = new Set(git(run.root, "--git-dir", run.origin, "rev-list", "--all").split("\n").filter(Boolean));
  run.deps = { ...run.deps, holdClaimOnPendingCi: true };
  install(world);
  try {
    await runTheCell(world);
  } finally {
    git(run.root, "--git-dir", run.origin, "update-ref", "refs/heads/main", tip);
    const { holdClaimOnPendingCi: _, ...rest } = run.deps ?? {};
    run.deps = rest;
  }
}

/** Checks the claim ended asking the pending-CI question about the commit, and keeps the question. */
function askedAbout(world: object, stage: string, name: string) {
  const m = mine(world);
  const run = cell(world);
  assert.equal(run.error, null, `the claim that waited on CI failed: ${run.error instanceof Error ? run.error.stack : String(run.error)}`);
  const s = m.labels.get(name);
  assert.ok(s, `the claim never read CI on the commit "${name}" names`);
  const last = run.calls.filter((x) => x.route === "/transition").at(-1);
  assert.equal(last?.body.event, "blocked", `the claim didn't move the item to Needs input: its last transition was ${last?.body.event}`);
  assert.ok(String(last.body.question?.body).includes(`CI on ${s} stayed pending`), `the claim's question isn't the pending-CI question about ${short(s)}: ${last.body.question?.body}`);
  const started = run.calls.filter((x) => x.route === "/stage" && x.body.status === "started").at(-1);
  assert.equal(started?.body.stageId, stage, `the claim asked the question at ${started?.body.stageId}, not ${stage}`);
  m.question = { stage, label: name, sha: s };
  m.askingCalls = [...run.calls];
}

/** Runs the claim that waits on CI on the commit `name` names until it asks the pending-CI question at `at`. */
async function waitsPastTheCap(world: object, name: string, at: string | undefined) {
  const m = mine(world);
  assert.equal(m.asking?.label, name, `no step said which stage pushed "${name}"`);
  assert.equal(at ?? "pr-review", m.asking!.stage, `"${name}" was pushed at ${m.asking!.stage}`);
  await askingClaim(world, m.labels.get("b4se001") ?? null);
  askedAbout(world, m.asking!.stage, name);
}

Given(/^CI on "([^"]+)" stayed pending for (\d+) minutes, and the item moved to Needs input(?: at (open-pr|address|green))? with the pending-CI question about "([^"]+)"$/, LONG,
  async function (name: string, minutes: string, at: string | undefined, about: string) {
    // #1102's runs ask it in claims of their own.
    if (pbi1102.active(this)) return pbi1102.pendingCiQuestion(this, name);
    assert.equal(name, about);
    assert.equal(Number(minutes), 60, "the pending-CI question is asked after 60 minutes");
    await waitsPastTheCap(this, name, at);
  });

// ---- how CI on the commit ended ----

Given("CI then passed on {string}", function (name: string) {
  // #964's @db scenarios read CI on the commit through the poller's fake repo host.
  if (pbi964.db(this)) return pbi964.ciPassed(this, name);
  const w = worldOf(this, name);
  mine(w).ci.set(sha(this, name), { status: "passed", check: "ci", url: PASSED_URL, tests: [] });
});

Given("CI then reported the check {string} failed on {string} at {string}, failing the test {string}", function (check: string, name: string, url: string, test: string) {
  const w = worldOf(this, name);
  mine(w).ci.set(sha(this, name), { status: "failed", check, url, tests: [test] });
});

// ---- item 942 ----

Given("item {int}, with open PR {int}, waits in Needs input at the green stage with the pending-CI question about its commit {string}", LONG,
  async function (n: number, pr: number, name: string) {
    const sub: World = {};
    const run = setUp(sub, "green", true);
    run.prNumber = pr;
    write(run.dir, "src/app.ts", "export const side = 'branch';\n");
    git(run.dir, "add", "-A");
    git(run.dir, "commit", "-q", "-m", "the branch's work");
    git(run.dir, "push", "-q", "origin", `HEAD:refs/heads/${BRANCH}`);
    run.startHead = git(run.dir, "rev-parse", "HEAD");
    const host = pr128(sub).host;
    const p = host.prs.find((x) => x.repo === REPO);
    assert.ok(p, "PBI 128's repo host holds no PR");
    p.number = pr;
    p.title = `Item ${n}`;
    p.mergeable = null;
    const m = mine(sub);
    label(sub, "b4se001", originMain(run));
    asks(sub, "green", name);
    await askingClaim(sub, null);
    askedAbout(sub, "green", name);
    // "main" moves on past the commit the branch last merged, as it did for item 941.
    label(sub, "b4se002", mainGains(run, "b4se002"));
    m.base = "b4se002";
    mine(this).others.push({ n, pr, world: sub });
  });

// ---- the answer and the next claim ----

function answers(world: object) {
  const m = mine(world);
  assert.ok(m.question, "the item never asked the pending-CI question");
  m.answer = { decision: { kind: "answer", text: "The check has reported now, so carry on." }, at: new Date(m.t) };
}

async function claimAgain(world: object, stage: string) {
  const m = mine(world);
  assert.ok(m.question, "the item never asked the pending-CI question");
  // #964: the factory gave no answer, so the item still waits on the question and no claim follows. The Thens about
  // the next claim say so.
  if (m.factoryAnswer === null) return noNextClaim(world, `no next claim ran from ${stage}: the factory gave no answer to the pending-CI question, so the item still waits on it`);
  assert.ok(m.answer, "nobody answered the item's question");
  assert.equal(stage, m.question.stage, `the item asked its question at ${m.question.stage}`);
  install(world);
  const w = world as World;
  const run = cell(world);
  // Where things stood when the next claim began, for PBI 809's and 515's Thens.
  pbi809.beginClaim(world);
  const m515 = mine515(world);
  m515.claim = 2;
  m515.before = {
    reviewer: w.pbi128?.reviewerCalls.length ?? 0, addresser: w.pbi128?.addresserCalls.length ?? 0,
    origin: originHead(run), prs: w.pbi128?.host.prs.length ?? 0,
  };
  m.agentCallsBefore = w.pbi128?.agentCalls.length ?? 0;
  m.ran = true;
  await runNextClaim(world, stage, m.answer);
}

/** Steps PBI 423, 515, 550 and 754 own hand #941's scenarios to these. */
export const pbi941 = {
  active(world: object): boolean {
    return !!(world as World).pbi941;
  },
  ownerAnswers: answers,
  nextClaim: claimAgain,
  /** The items this file runs besides the one PBI 754's steps run, in the scenario that claims two. */
  others(world: object): number {
    return (world as World).pbi941?.others.length ?? 0;
  },
  mergesCleanly(world: object, pr: number) {
    const o = mine(world).others.find((x) => x.pr === pr);
    assert.ok(o, `no item with PR ${pr} was set up`);
    const p = pr128(o.world).host.prs.find((x) => x.number === pr);
    assert.ok(p, `the repo host holds no PR ${pr}`);
    p.mergeable = true;
  },
  ownerAnswersOthers(world: object) {
    for (const o of mine(world).others) answers(o.world);
  },
  async claimOthers(world: object, stage: string) {
    for (const o of mine(world).others) await claimAgain(o.world, stage);
  },
  /** #964: the claim that asks the pending-CI question, whatever the cap. */
  waitsPastTheCap,
  /** #964: how CI on a commit this file labelled ended, with the check that failed and no failing test named. */
  ciEnded(world: object, name: string, status: "passed" | "failed", check: string) {
    const w = worldOf(world, name);
    mine(w).ci.set(sha(world, name), { status, check, url: status === "passed" ? PASSED_URL : RUNNING_URL, tests: [] });
  },
  /** #964: the factory's own answer, given at the clock's time then, or none when `text` is null. */
  factoryAnswers(world: object, text: string | null) {
    const m = mine(world);
    assert.ok(m.question, "the item never asked the pending-CI question");
    m.factoryAnswer = text;
    m.answer = text === null ? null : { decision: { kind: "answer", text }, at: new Date(m.t) };
  },
  /** #964: the question the claim that asked it asked, and the calls that claim made. */
  asked(world: object): { stage: string; sha: string; calls: Call[] } {
    const m = mine(world);
    assert.ok(m.question && m.askingCalls, "the item never asked the pending-CI question");
    return { stage: m.question.stage, sha: m.question.sha, calls: m.askingCalls };
  },
  /** #964: PBI 128's agent calls in the next claim. */
  agentCallsInNextClaim(world: object) {
    calls(world);
    return pr128(world).agentCalls.slice(mine(world).agentCallsBefore);
  },
  sha,
};

// ---- Thens ----

type Call = CellCtx["calls"][number];

function calls(world: object): Call[] {
  return nextClaim(world).calls;
}

function baseSha(world: object): string {
  return sha(world, "b4se002");
}

/** The first call of a stage's agent in the next claim. */
function firstAgentCall(world: object, stage: string) {
  calls(world);
  const c = pr128(world);
  const first = c.agentCalls.slice(mine(world).agentCallsBefore).find((a) => a.stage === stage);
  const ran = [...new Set(c.agentCalls.slice(mine(world).agentCallsBefore).map((a) => a.stage))];
  assert.ok(first, `${stage}'s agent never ran in the next claim; the agents that ran were at ${ran.join(", ") || "no stage"}`);
  return first;
}

const stageId = (s: string) => (s === "Green" ? "green" : s);

Then("in the next claim the PR reviewer didn't review {string}", function (name: string) {
  calls(this);
  const s = sha(this, name);
  const reviews = pr128(this).reviewerCalls.slice(mine515(this).before?.reviewer ?? 0);
  const at = reviews.filter((r) => r.head === s);
  assert.deepEqual(at.map((r) => short(r.head)), [], `in the next claim the PR reviewer reviewed ${name}`);
});

Then(/^in the next claim nothing was pushed to the item's branch before (Green|pr-review|self-review) began$/, function (stage: string) {
  const first = firstAgentCall(this, stageId(stage));
  const before = mine515(this).before!.origin;
  assert.equal(short(first.originHead), short(before), `the item's branch on the repo host moved from ${short(before)} to ${short(first.originHead)} before ${stage} began`);
});

Then(/^in the next claim the cell merged no base into the branch before (pr-review|self-review)$/, function (stage: string) {
  const all = calls(this);
  const run = cell(this);
  const base = baseSha(this);
  const at = all.findIndex((x) => x.route === "/stage" && x.body.stageId === stage && x.body.status === "started");
  assert.ok(at >= 0, `${stage} never began in the next claim`);
  assert.ok(!all.slice(0, at).some((x) => x.route === "/stage" && x.body.stageId === "merge"), `the claim ran a merge attempt before ${stage}`);
  const first = firstAgentCall(this, stage);
  assert.ok(!holds(run, first.head, base), `the checkout held b4se002 when ${stage} began: the cell merged it`);
  assert.ok(!holds(run, first.originHead, base), `the branch on the repo host held b4se002 when ${stage} began`);
});

Then(/^the branch's head was "([^"]+)" when (pr-review|self-review) began$/, function (name: string, stage: string) {
  const first = firstAgentCall(this, stage);
  assert.equal(short(first.head), short(sha(this, name)), `the branch's head was ${short(first.head)} when ${stage} began, not ${name}`);
});

Then(/^the next claim ran (\S+) after (\S+)$/, function (later: string, earlier: string) {
  const started = calls(this).filter((x) => x.route === "/stage" && x.body.status === "started").map((x) => String(x.body.stageId));
  const a = started.indexOf(earlier);
  assert.ok(a >= 0, `${earlier} never began in the next claim; the stages were ${started.join(", ")}`);
  assert.ok(started.slice(a + 1).includes(later), `the next claim didn't run ${later} after ${earlier}; the stages were ${started.join(", ")}`);
});

Then("in the next claim the first commit the factory read CI on was {string}", function (name: string) {
  const reads = calls(this).filter((x) => x.route === "/checks").map((x) => String(x.body.sha));
  assert.ok(reads.length > 0, "the factory read CI on no commit in the next claim");
  assert.equal(short(reads[0]), short(sha(this, name)), `in the next claim the factory first read CI on ${short(reads[0])}, then on ${reads.slice(1).map(short).join(", ")}`);
});

Then("the item's event log holds no {string} transition between the answer and Green's start", function (event: string) {
  assert.equal(event, "ci_pending", `the cell API makes no "${event}" transition from a cell's reports`);
  const all = calls(this);
  const green = all.findIndex((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status === "started");
  assert.ok(green >= 0, "Green never began in the next claim");
  const waits = all.slice(0, green).filter((x) => x.route === "/stage" && x.body.status === "stopped" && x.body.ciPending);
  assert.deepEqual(waits.map((x) => short(String(x.body.ciPending.sha))), [], "the next claim ended on running CI before Green began");
});

Then("the item never moved to Needs input after the answer", function () {
  const moved = calls(this).filter((x) => x.route === "/transition" && next("InProgress", x.body.event as ItemEvent) === "NeedsInput");
  assert.deepEqual(moved.map((x) => String(x.body.question?.body ?? x.body.event)), [], "the item moved to Needs input after the answer");
});

Then("no {string} attempt is recorded for the next claim", function (stage: string) {
  const recorded = calls(this).filter((x) => x.route === "/stage" && x.body.stageId === stage);
  assert.deepEqual(recorded.map((x) => x.body.status), [], `the next claim recorded a "${stage}" attempt`);
});

Then("the head of PR {int}'s branch on the repo host doesn't hold commit {string} of {string}", function (pr: number, name: string, base: string) {
  assert.equal(base, "main");
  assert.equal(pr, cell(this).prNumber);
  calls(this);
  const run = cell(this);
  assert.ok(!holds(run, originHead(run), sha(this, name)), `the head of PR ${pr}'s branch on the repo host, ${short(originHead(run))}, holds ${name}`);
});

Then("item {int}'s branch on the repo host is still at {string} and doesn't hold commit {string} of {string}", function (n: number, name: string, baseName: string, base: string) {
  assert.equal(base, "main");
  const o = mine(this).others.find((x) => x.n === n);
  assert.ok(o, `no item ${n} was set up`);
  assert.ok(mine(o.world).ran, `item ${n} wasn't claimed again`);
  const run = cell(o.world);
  const head = originHead(run);
  const want = mine(o.world).labels.get(name);
  assert.ok(want, `item ${n} has no commit "${name}"`);
  assert.equal(short(head), short(want), `item ${n}'s branch on the repo host is at ${short(head)}, not ${name}`);
  const b = mine(o.world).labels.get(baseName)!;
  assert.ok(!holds(run, head, b), `item ${n}'s branch on the repo host holds ${baseName}`);
});
