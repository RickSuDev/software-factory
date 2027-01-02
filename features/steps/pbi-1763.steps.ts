// Step definitions for features/pbi-1763-passed-open-pr-goes-on-to-pr-review.feature.
//
// The @db scenarios run the real cell engine, in PBI 18's harness, against the real cell API on the test database, with
// PBI 140's hooks, PBI 562's item at open-pr and PBI 301's `runAsCell`. The cell's repo host is PBI 128's fake, which can
// hold a PR review. What the control plane's own repo host reports about CI is set on PBI 89's and PBI 17's fakes.
// The cell's hand-over of the PR isn't sent on to the cell API, so an item whose PR review ran in the same claim reads
// as it stood while that review ran.
//
// The scenarios with "a run for item 1763 that is at open-pr's first attempt" run one claim on PBI 301's fake control
// plane. The others run a chain of claims on a fake control plane of this file's:
//
// - The Givens only record what happens. The When runs every claim, each a new cell in a fresh clone of the branch. A
//   claim that fails, or that leaves the item where no next claim can start, is reported by the Thens, which also check
//   that the earlier claim went as its Givens say.
// - A next claim starts at the stage the run recorded: PBI 18's `resumeStage`, which moves the run on past each passed
//   stage with the SOP's own `stageAfter`, as the cell API does. The rest of its context is built from the reports of
//   the claims before it, as GET /context builds it: the attempts made, the heads CI failed on, the last Definition of
//   Done verdicts, the PR body's findings held for Open PR, the carry of a failed attempt, a CI wait and what the PR's
//   description was written from.
// - The factory drains from the moment the scenario's claim is to end, which the lease answers with `restarting`.
// - Commits. "c0ffee1" is the PR's head as the first claim left it. "b4se002" is pushed to origin's main between the
//   first claim and the next. "The merge" is the commit whose second parent is "b4se002". "The fix" is the PR addresser's
//   first commit. CI passes on every commit a step doesn't say otherwise of.
// - The Definition of Done. Its two lines are judged, each by a rule: at the head Open PR opened the PR at, both pass.
//   After it, the one a scenario names fails: the spec's until Green changes the spec, and the body's until Open PR's
//   agent writes the body again in a later claim. Each has a reason of its own, which the brief Thens look for.
// - A review request is a login the engine asked the repo host for, noted with whether the PR reviewer's last review had
//   passed by then.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CiCheck } from "../../src/adapters/types.ts";
import { ctx as pr128, newPass, raise } from "./pbi-128.steps.ts";
import { ctx as p140 } from "./pbi-140.steps.ts";
import { ctx as p17, newItem } from "./pbi-17.steps.ts";
import { commitWork, endState, nameItem, resumeStage, runTheCell, setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { atStage, ctx as p301, pbi18, ranStage, runAsCell, runCell, stageCalls, finished } from "./pbi-301.steps.ts";
import { runOf } from "./pbi-379.steps.ts";
import { long, need } from "./pbi-8.steps.ts";
import { ctx as p89 } from "./pbi-89.steps.ts";

const ITEM = 1763;
const PR = 57;
const PR_KEY = `acme/app#${PR}`;
const BRANCH = "factory/pbi-482-r1";
const HEAD = "c0ffee1";
const BASE = "b4se002";
const BOT = "factory[bot]";
const PERSON = "octo";
const DB_REPO = "acme/widgets";
const CHECK_URL = "https://github.com/acme/app/actions/runs/1763";
const TEST = "totals include VAT";
const TIER = "Medium";
const SPEC_LINE = "The spec describes any behaviour this change adds or alters";
const BODY_LINE = `The PR body's "Live evidence" section names one check that proves the change`;
const SPEC_REASON = "The spec doesn't say that totals include VAT.";
const BODY_REASON = "The section describes the head before the last push.";
const FINDING = "This total leaves out the VAT.";
const REQUEST = "Show the VAT on a line of its own.";

type Call = CellCtx["calls"][number];
type Report = Record<string, any>;
type CiEnd = "success" | "failure" | "pending";

/** One claim of the run, as it ended. */
type Claim = {
  calls: Call[]; agentCalls: CellCtx["agentCalls"]; error: unknown;
  /** The stage the run was at when the claim started, and where it left the item and the run. */
  from: string; state: string; resumesAt: string;
  /** The branch's head on origin before and after. */
  before: string; after: string;
  /** PBI 128's reviewer calls made before the claim, and by its end. */
  reviewsBefore: number; reviewsAfter: number;
};

type Mine = {
  startAt: "open-pr" | "address";
  /** What the first claim's drain begins with: the report after which every lease says so. */
  drainAfter: { stage: string; status: string };
  /** What the first claim must have done for its Givens to hold, as `stage:status` in the order the attempts ended. */
  ends: string[];
  summary: string;
  mainGains: boolean;
  ciOnMerge: CiEnd; ciOnMergeLater: CiEnd | null; ciOnFix: CiEnd; ciOnLaterPushes: CiEnd;
  failingLine: "spec" | "body" | null;
  greenBreaksTest: boolean;
  /** How things stand while the claims run. */
  claim: number; now: number; drained: boolean;
  first: string | null; base: string | null;
  specFixed: boolean; bodyRewritten: boolean;
  requests: { login: string; passed: boolean }[];
  claims: Claim[];
  /** Why a claim that was to run didn't. */
  noClaim: string | null;
};

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const short = (sha: string) => sha.slice(0, 7);

function mine(world: object): Mine {
  const m = (world as { pbi1763?: Mine }).pbi1763;
  assert.ok(m, "no earlier claim of item 1763 was set up");
  return m;
}

function cell(world: object): CellCtx {
  const c = (world as { pbi18?: CellCtx }).pbi18;
  assert.ok(c, "no run was set up");
  return c;
}

// ---- hooks ----

Before({ tags: "@pbi-1763 and not @db" }, function () {
  Object.assign(this, {
    // PBI 140's "the factory is preparing to restart".
    preparingRestart: () => { p301(this).restarting = true; },
    // PBI 809's "main has since gained the commit", PBI 515's "CI has passed on" and PBI 928's "CI passes on every commit".
    mainHasGained: (label: string) => {
      assert.equal(label, BASE);
      mine(this).mainGains = true;
    },
    ciHasPassed: (label: string) => assert.equal(label, HEAD),
    ciPassesOnPushes: () => {
      const m = mine(this);
      m.ciOnMerge = "success";
      m.ciOnLaterPushes = "success";
    },
  });
});

// PBI 140's hook has emptied the database by now. PBI 562's item works in this repo.
Before({ tags: "@pbi-1763 and @db", ...long }, async function () {
  const pool = need().pool;
  await pool.query("insert into repo (host_adapter, url) values ('fake', $1) on conflict (url) do nothing", [`https://github.com/${DB_REPO}`]);
  const u = await pool.query<{ id: string }>(`insert into "user" (issuer, subject, role) values ('https://unsigned.test/dev', 'operator', 'operator') returning id`);
  const s = p17(this);
  s.operator = u.rows[0].id;
  s.repoHost!.heads.set(DB_REPO, "c0ffee0");
});

After({ tags: "@pbi-1763" }, function () {
  // PBI 18's own After removes the last root.
  const last = (this as { pbi18?: CellCtx }).pbi18?.root;
  for (const root of p301(this).roots) if (root !== last) rmSync(root, { recursive: true, force: true });
});

// ---- one claim, on PBI 301's fake control plane ----

Given("a run for item {int} that is at open-pr's first attempt", function (item: number) {
  atStage(this, "open-pr");
  nameItem(pbi18(this), item);
  pr128(this);
});

Given("the repo host has no way to post a PR review", function () {
  const run = pbi18(this);
  const host = run.repoHost!;
  run.repoHost = new Proxy(host, {
    get: (target, key, receiver) => (key === "postReview" || key === "resolveThread" ? undefined : Reflect.get(target, key, receiver)),
  });
  assert.equal(run.repoHost.postReview, undefined, "the repo host can still post a PR review");
});

When("open-pr passes", long, async function () {
  assert.equal(p301(this).stage, "open-pr", "the run isn't at open-pr");
  await runCell(this);
});

Then("the cell never ended its claim between the two stages", function () {
  const calls = finished(this).calls;
  const at = (stage: string, status: string) => calls.findIndex((x) => x.route === "/stage" && x.body.stageId === stage && x.body.status === status);
  const passed = at("open-pr", "passed");
  const started = at("pr-review", "started");
  assert.ok(passed >= 0 && started > passed, "pr-review didn't start after open-pr passed");
  const between = calls.slice(passed, started).filter((x) => x.route === "/release" || x.route === "/transition");
  assert.deepEqual(between.map((x) => x.route), [], "the cell ended its claim before pr-review started");
});

// ---- the control plane, with Postgres ----

Given("item {string} works in a slot on loan, which the scheduler has taken back for its lender", long, async function (name: string) {
  const s = p17(this);
  const lender = await newItem(s, "L", "InReview");
  const r = await need().pool.query(
    "update item set lent_by = $2, lent_generation = lease_generation, loan_recalled = true where id = $1 and state = 'InProgress'", [s.items[name], lender]);
  assert.equal(r.rowCount, 1, `item ${name} isn't in progress, so it holds no slot`);
});

async function openPrPasses(world: object, name: string): Promise<void> {
  await runAsCell(world, name, (p) => {
    pr128(world);
    // PBI 128's fake repo host holds the PR in its own repo, and the cell API takes only a PR in the run's.
    const api = p.api as { pr: (b: Record<string, unknown>) => Promise<void> };
    p.api = { ...api, pr: (b: Record<string, unknown>) => api.pr({ ...b, prUrl: `https://github.com/${DB_REPO}/pull/${PR}` }) };
  }, ["pr"]);
  ranStage(world, "open-pr");
}

When("cell {string} runs open-pr to the end and open-pr passes", long, async function (name: string) {
  await openPrPasses(this, name);
});

Given("cell {string} ran open-pr to the end and open-pr passed", long, async function (name: string) {
  await openPrPasses(this, name);
});

Given("CI has passed on the head of item {string}'s PR", long, async function (name: string) {
  const pr = (await need().pool.query<{ pr_number: number | null }>("select pr_number from run where id = $1", [await runOf(this, name)])).rows[0]?.pr_number;
  assert.ok(pr, `item ${name}'s run has no PR`);
  const sha = git(pbi18(this).root, "--git-dir", pbi18(this).origin, "rev-parse", BRANCH);
  const checks: CiCheck[] = [{ name: "ci", conclusion: "success", url: CHECK_URL, failingTests: [], completedAt: p140(this).clock.toISOString() }];
  const opened = pr128(this).host.prs.find((p) => p.number === pr);
  assert.ok(opened, `the cell's repo host holds no PR ${pr}`);
  for (const host of [p89(this).host, p17(this).repoHost] as unknown as ReturnType<typeof pr128>["host"][]) {
    host.prs.push({ ...opened, repo: DB_REPO, headSha: sha });
    host.checks.set(`${DB_REPO}@${sha}`, "success");
    host.ciChecks.set(`${DB_REPO}@${sha}`, checks);
  }
});

Then("cell {string} starts pr-review's first attempt for item {string}", long, async function (name: string, item: string) {
  const started = stageCalls(finished(this)).filter((x) => x.body.stageId === "pr-review" && x.body.status === "started").map((x) => x.body.attempt);
  assert.deepEqual(started, [1], `the pr-review attempts ${name} started`);
  const r = await need().pool.query<{ attempt: number; execution_name: string }>(
    "select s.attempt, r.execution_name from stage_run s join run r on r.id = s.run_id where r.id = $1 and s.stage_id = 'pr-review'", [await runOf(this, item)]);
  assert.deepEqual(r.rows, [{ attempt: 1, execution_name: name }], `item ${item}'s pr-review attempts`);
});

// ---- the earlier claim ----

function earlierClaim(world: object, startAt: Mine["startAt"], ends: string[]): Mine {
  const run = setUp(world, startAt, true);
  nameItem(run, ITEM);
  run.riskAnswer = TIER;
  run.context = { ...run.context, trustedBot: BOT, trustedLogins: [PERSON] };
  if (startAt === "address") run.prNumber = PR;
  const m: Mine = {
    startAt, drainAfter: { stage: "open-pr", status: "passed" }, ends, summary: `Item ${ITEM} asked for it.`, mainGains: false,
    ciOnMerge: "success", ciOnMergeLater: null, ciOnFix: "success", ciOnLaterPushes: "success", failingLine: null, greenBreaksTest: false,
    claim: 0, now: Date.parse("2027-01-02T05:00:00Z"), drained: false, first: null, base: null, specFixed: false, bodyRewritten: false,
    requests: [], claims: [], noClaim: null,
  };
  (world as { pbi1763?: Mine }).pbi1763 = m;
  pr128(world);
  install(world);
  return m;
}

Given("item {int}'s Open PR passed in an earlier claim, which ended there because the factory was draining", function (item: number) {
  assert.equal(item, ITEM);
  earlierClaim(this, "open-pr", ["open-pr:passed"]);
});

Given("that claim's Open PR wrote a summary that says {string}", function (text: string) {
  mine(this).summary = text;
});

Given("{string} has gained no commit since", function (branch: string) {
  assert.equal(branch, "main");
  mine(this).mainGains = false;
});

Given("item {int}'s PR went back to address because the trusted person {string} asked for changes", function (item: number, login: string) {
  assert.equal(item, ITEM);
  assert.equal(login, PERSON);
  earlierClaim(this, "address", ["address:failed", "address:failed", "green:passed", "self-review:passed", "open-pr:passed"]);
  const c = pr128(this);
  const run = cell(this);
  const comment = { threadId: "PT-1", path: "src/totals.ts", line: 3, author: login, body: REQUEST, submittedAt: "2027-01-01T12:00:00.000Z" };
  c.host.reviewComments.set(PR_KEY, [comment]);
  c.personThreads.push({ threadId: comment.threadId, body: REQUEST });
  c.host.prs[0].reviews.push({ state: "changes_requested", submittedAt: comment.submittedAt, author: login, body: "" });
  run.context = { ...run.context, trustedComments: [{ threadId: "PT-1", path: comment.path, line: comment.line, author: login, body: REQUEST }] };
});

Given("address dealt with them, CI failed on its commit, and Green, Self-review and Open PR then passed", function () {
  // Address's retry leaves the commit CI failed on as it is, which sends the item back to Green.
  const c = pr128(this);
  newPass(c).actions.set(REQUEST, { kind: "fix", reported: true });
  newPass(c).actions.set(REQUEST, { kind: "reply", body: "The VAT has a line of its own now." });
  mine(this).ciOnFix = "failure";
});

Given("that claim ended after Open PR because the factory was draining", function () {
  mine(this).drainAfter = { stage: "open-pr", status: "passed" };
});

/** The PR reviewer finds something on its first review, which the PR addresser fixes with a commit. */
function addresserFixed(world: object, ci: CiEnd): void {
  const m = earlierClaim(world, "open-pr", ["open-pr:passed", "pr-review:failed"]);
  m.drainAfter = { stage: "pr-review", status: "failed" };
  m.ciOnFix = ci;
  const c = pr128(world);
  raise(c, 1, { path: "src/totals.ts", line: 12, body: FINDING });
  newPass(c).actions.set(FINDING, { kind: "fix" });
}

Given("the PR addresser fixed a finding in the same claim as Open PR, and CI passed on the fix", function () {
  addresserFixed(this, "success");
});

Given("the PR addresser fixed a finding in the same claim as Open PR, and CI failed the check {string} on the fix", function (check: string) {
  assert.equal(check, "ci");
  addresserFixed(this, "failure");
});

Given("at that fix only the {string} line failed, so the PR review sent item {int} back to Open PR", function (section: string, _item: number) {
  assert.equal(section, "Live evidence");
  failingLine(this, "body");
});

Given("at that fix only the line about the spec failed, so the PR review sent item {int} back to Green", function (_item: number) {
  failingLine(this, "spec");
});

Given("the line about the spec still fails until Green changes the spec", function () {
  assert.equal(mine(this).failingLine, "spec", "the line about the spec doesn't fail");
});

Given("the PR review sent item {int} back to Green, and that claim ended there because the factory was draining", function (_item: number) {
  mine(this).drainAfter = { stage: "pr-review", status: "failed" };
});

Given("the PR review sent item {int} back to Green, whose attempt failed the test {string}", function (_item: number, test: string) {
  assert.equal(test, TEST);
  const m = mine(this);
  m.greenBreaksTest = true;
  m.ends = [...m.ends, "green:failed"];
  // The drain is on by the time Green's attempt fails, so the claim ends at that attempt's boundary.
  m.drainAfter = { stage: "green", status: "started" };
});

Given("that claim ended there because the factory was draining", function () {
  // Where "there" is, the step before says; the drain stands from then on.
  assert.ok(mine(this).ends.at(-1) !== "open-pr:passed", "no step said where the claim ended");
});

// ---- the Definition of Done and CI, from the next claim on ----

function failingLine(world: object, line: "spec" | "body"): void {
  mine(world).failingLine = line;
  cell(world).dod = `- [ ] ${SPEC_LINE}\n- [ ] ${BODY_LINE}\n`;
}

Given("at that merge only the {string} line, a line about the PR body, fails, until Open PR writes the body again", function (section: string) {
  assert.equal(section, "Live evidence");
  failingLine(this, "body");
});

Given("at the merge of {string} only the line about the spec, a line about the branch, fails, until Green changes the spec", function (branch: string) {
  assert.equal(branch, "main");
  failingLine(this, "spec");
});

Given("CI has passed on the PR's head", function () {
  assert.equal(mine(this).ciOnLaterPushes, "success", "CI doesn't pass on the head Open PR left");
});

Given("CI is still running on the next claim's merge of {string} when the claim reads it", function (branch: string) {
  assert.equal(branch, "main");
  mine(this).ciOnMerge = "pending";
});

Given("CI passes on the next claim's merge of {string}", function (branch: string) {
  assert.equal(branch, "main");
  mine(this).ciOnMerge = "success";
});

Given("CI fails the check {string} on the next claim's merge of {string}, and passes after Green's fix", function (check: string, branch: string) {
  assert.equal(check, "ci");
  assert.equal(branch, "main");
  const m = mine(this);
  m.ciOnMerge = "failure";
  m.ciOnLaterPushes = "success";
});

Given("the next claim merged {string} into the branch and ended while CI on that merge was still running", function (label: string) {
  assert.equal(label, BASE);
  const m = mine(this);
  assert.ok(m.mainGains, "main gained no commit to merge");
  m.ciOnMerge = "pending";
});

Given("CI has since passed on that merge", function () {
  mine(this).ciOnMergeLater = "success";
});

// ---- the fakes a claim runs on ----

const originHead = (run: CellCtx) => git(run.root, "--git-dir", run.origin, "rev-parse", BRANCH);

/** Whether `sha` is a claim's merge of the base commit main gained. */
function isMerge(m: Mine, run: CellCtx, sha: string): boolean {
  if (!m.base) return false;
  return git(run.dir, "rev-list", "--parents", "-n", "1", sha).split(" ")[2] === m.base;
}

function ciOn(world: object, sha: string): CiEnd {
  const m = mine(world);
  const run = cell(world);
  if (sha === m.first) return "success";
  if (sha === pr128(world).addresserShas[0]) return m.ciOnFix;
  if (isMerge(m, run, sha)) return m.claim >= 3 && m.ciOnMergeLater ? m.ciOnMergeLater : m.ciOnMerge;
  return m.first ? m.ciOnLaterPushes : "success";
}

const isJudge = (a: { prompt: string }) => a.prompt.startsWith("# Definition of Done");
const ownCall = (a: { mode: string; agent?: string; prompt: string }) => a.mode !== "judge" && !a.agent && !isJudge(a);

/** The judge's answer at the head the cell is on, line by line. */
function judged(world: object, prompt: string): string {
  const m = mine(world);
  const later = m.first !== null && git(cell(world).dir, "rev-parse", "HEAD") !== m.first;
  const fails: Record<string, string | false> = {
    [SPEC_LINE]: later && m.failingLine === "spec" && !m.specFixed && SPEC_REASON,
    [BODY_LINE]: later && m.failingLine === "body" && !m.bodyRewritten && BODY_REASON,
  };
  return [...prompt.matchAll(/^\{"index":(\d+),"criterion":"(.*)"\}$/gm)].map((g) => {
    const reason = fails[JSON.parse(`"${g[2]}"`) as string];
    return JSON.stringify({ index: Number(g[1]), status: reason ? "failed" : "passed", reason: reason || "The head meets this." });
  }).join("\n");
}

function install(world: object): void {
  const run = cell(world);
  const m = mine(world);
  const c = pr128(world);
  run.now = () => new Date(m.now);
  run.sleep = async (ms) => { m.now += ms; };
  run.checks = (async (sha: string) => {
    const status = ciOn(world, sha);
    return { status, failedChecks: status === "failure" ? [{ name: "ci", url: CHECK_URL, log: "The build failed." }] : [] };
  }) as never;
  const checks = (sha: string): CiCheck[] => [{ name: "ci", conclusion: ciOn(world, sha), url: CHECK_URL, failingTests: [] }];
  run.apiExtra = {
    async lease() {
      run.calls.push({ route: "/lease", body: {}, at: m.now });
      m.drained ||= m.claim === 1 && run.calls.some((x) => x.route === "/stage" && x.body.stageId === m.drainAfter.stage && x.body.status === m.drainAfter.status);
      return { stop: false, restarting: m.claim === 1 && m.drained };
    },
    async release() { run.calls.push({ route: "/release", body: {}, at: m.now }); },
    async ciChecks(sha: string) { return checks(sha); },
    async pendingChecks(sha: string) { return checks(sha).filter((x) => x.conclusion === "pending").map((x) => x.name); },
    async prText() { return { title: c.host.prs[0].title, body: c.host.prs[0].body }; },
  };
  // Green's gate runs this. It fails only on a branch whose Green left the test broken, so never on the base.
  run.editConfig = (config) => {
    config.commands.test = `sh -c 'if grep -qs broken totals.txt; then echo "not ok 1 - ${TEST}"; exit 1; fi'`;
  };
  const host = run.repoHost!;
  const noted = (logins: string[]) => {
    for (const login of logins) m.requests.push({ login, passed: /^APPROVED$/m.test(c.answers.at(-1) ?? "") });
  };
  run.repoHost = new Proxy(host, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver);
      if (key !== "requestReviewers" && key !== "requestReviewFrom") return value;
      return async (repo: string, pr: number, logins: string[]) => {
        const asked = await (value as (...a: unknown[]) => Promise<string[] | undefined>)(repo, pr, logins);
        noted(asked ?? logins);
        return asked;
      };
    },
  });
  run.agent = async (a, base) => {
    const stage = run.stage;
    const r = await base(a);
    if (isJudge(a)) return { ...r, text: judged(world, a.prompt) };
    if (!ownCall(a)) return r;
    if (stage === "open-pr") {
      if (m.claim > 1) m.bodyRewritten = true;
      else m.first ??= git(a.cwd, "rev-parse", "HEAD");
      return { ...r, text: `## Problem\n\n${m.summary}\n\n## Live evidence\n\nThe owner opens an invoice and reads its total, at the head this body was written for.` };
    }
    if (stage === "green") {
      // Green in the first claim leaves the test broken, when the scenario says so. Each later Green leaves it passing.
      if (m.greenBreaksTest) {
        writeFileSync(join(a.cwd, "totals.txt"), m.claim === 1 ? "broken\n" : "totals include VAT\n");
        commitWork(a.cwd, "green: the totals", "totals.txt");
      }
      if (m.failingLine === "spec" && m.claim > 1) {
        mkdirSync(join(a.cwd, "docs"), { recursive: true });
        writeFileSync(join(a.cwd, "docs", "spec.md"), "# Spec\n\nTotals include VAT.\n");
        commitWork(a.cwd, "green: say in the spec that totals include VAT", "docs/spec.md");
        m.specFixed = true;
      }
    }
    return r;
  };
}

// ---- running the claims ----

const reportsOf = (calls: Call[]): Report[] => calls.filter((x) => x.route === "/stage").map((x) => x.body);
const endedOf = (calls: Call[]) => reportsOf(calls).filter((b) => b.status !== "started");

/** The next claim's context, built from the reports of the claims before it as GET /context builds it. */
function nextContext(calls: Call[], from: string): Record<string, unknown> {
  const reports = reportsOf(calls);
  const ended = endedOf(calls);
  const stageAttempts: Record<string, number> = {};
  for (const b of reports) stageAttempts[b.stageId] = Math.max(stageAttempts[b.stageId] ?? 0, Number(b.attempt));
  const failedCiHeads: Report[] = [];
  for (const b of reports) {
    if (!b.ciFailure) continue;
    const known = failedCiHeads.find((x) => x.sha === b.ciFailure.sha);
    const f: Report = known ?? { ...b.ciFailure };
    if (!known) failedCiHeads.push(f);
    if (b.stageId === "green") f.green = true;
  }
  const dod = calls.filter((x) => x.route === "/policy-results" && x.body.file === "dod").at(-1)?.body;
  const held = ended.filter((b) => (b.stageId === "open-pr" || b.stageId === "pr-review") && (b.status === "failed" || b.status === "passed")).at(-1);
  const own = ended.filter((b) => b.stageId === from).at(-1);
  const last = ended.filter((b) => b.stageId !== "merge").at(-1);
  // A pass back to Green, or PR review's own carry, runs while the run is at another stage.
  const back = ["open-pr", "pr-review", "address"].includes(from) && (last?.stageId === "green" || last?.stageId === "pr-review") && last.status === "failed" ? last : undefined;
  const carrier = back?.retryCarry ? back : own?.status === "failed" ? own : undefined;
  const wait = own?.status === "stopped" ? own.ciPending : undefined;
  const written = ended.filter((b) => b.prWrittenFrom).at(-1)?.prWrittenFrom;
  const notes = ended.filter((b) => b.stageId === "self-review" && b.status === "passed").at(-1)?.scenarioNotes;
  const rounds = calls.filter((x) => x.route === "/policy-results" && x.body.file === "pr-review" && x.body.stageId === "self-review").map((x) => Number(x.body.attempt));
  return {
    stageAttempts, failedCiHeads,
    gateRuns: reports.filter((b) => b.gateRun).map((b) => ({ ...b.gateRun, attempt: b.attempt })),
    dodVerdicts: dod?.verdicts ?? [], dodCheckedSha: dod?.checkedSha ?? null,
    scenarioNotes: notes ?? [], resume: null,
    retry: carrier?.retryCarry ? { stageId: carrier.stageId, ...carrier.retryCarry } : null,
    ...(held?.status === "failed" && held.bodyFindings?.length ? { heldBodyFindings: held.bodyFindings } : {}),
    ...(wait ? { ciWait: { stageId: from, ...wait } } : {}),
    ...(written ? { prWrittenFrom: written } : {}),
    ...(rounds.length ? { selfReviewRounds: Math.max(...rounds) } : {}),
    trustedBot: BOT, trustedLogins: [PERSON], trustedComments: [],
  };
}

function gainOnMain(world: object): void {
  const run = cell(world);
  const tmp = mkdtempSync(join(run.root, "main-"));
  git(run.root, "clone", "-q", "-b", "main", run.origin, tmp);
  git(tmp, "config", "user.email", "someone@example.com");
  git(tmp, "config", "user.name", "someone");
  writeFileSync(join(tmp, "base.txt"), `${BASE}\n`);
  git(tmp, "add", "-A");
  git(tmp, "commit", "-q", "-m", BASE);
  git(tmp, "push", "-q", "origin", "main");
  mine(world).base = git(tmp, "rev-parse", "HEAD");
}

async function runClaim(world: object): Promise<void> {
  const m = mine(world);
  const run = cell(world);
  const before = originHead(run);
  const reviewsBefore = pr128(world).reviewerCalls.length;
  m.claim++;
  await runTheCell(world);
  const ended = (read: () => string) => {
    try { return read(); } catch (e) { return `unknown (${e instanceof Error ? e.message : String(e)})`; }
  };
  m.claims.push({
    calls: run.calls, agentCalls: run.agentCalls, error: run.error, from: run.nextStage,
    state: ended(() => endState(run)), resumesAt: resumeStage(run),
    before, after: originHead(run), reviewsBefore, reviewsAfter: pr128(world).reviewerCalls.length,
  });
}

/** Runs the scenario's claims, up to the `n`th. One that can't start, as the claim before it says, is left for the Thens. */
async function runClaims(world: object, n: number): Promise<void> {
  const m = mine(world);
  const run = cell(world);
  assert.equal(m.claim, 0, "the claims already ran");
  await runClaim(world);
  while (m.claims.length < n) {
    const last = m.claims.at(-1)!;
    if (last.error || last.state !== "Queued") {
      m.noClaim = `claim ${m.claims.length + 1} never ran: claim ${m.claims.length} ${last.error ? `failed: ${String(last.error)}` : `left the item ${last.state}`}`;
      return;
    }
    if (m.claims.length === 1 && m.mainGains) gainOnMain(world);
    const calls = m.claims.flatMap((x) => x.calls);
    const dir = join(run.root, `work-${m.claims.length + 1}`);
    git(run.root, "clone", "-q", "-b", BRANCH, run.origin, dir);
    git(dir, "config", "user.email", "cell@example.com");
    git(dir, "config", "user.name", "cell");
    const pr = calls.filter((x) => x.route === "/pr").at(-1);
    m.now += 5 * 60_000;
    Object.assign(run, {
      dir, nextStage: last.resumesAt, prNumber: pr ? Number(pr.body.prNumber) : run.prNumber, startHead: git(dir, "rev-parse", "HEAD"),
      calls: [], agentCalls: [], stage: "", result: null, error: null, earlierCalls: calls, leaseAnswers: [],
      context: { externalId: String(ITEM), ...nextContext(calls, last.resumesAt) },
    });
    await runClaim(world);
  }
}

When("the item's next claim runs", long, async function () {
  await runClaims(this, 2);
});

When("the claim after that runs", long, async function () {
  await runClaims(this, 3);
});

// ---- what the claims did ----

const describe = (x: Claim) => `it started at ${x.from}, ended ${endedOf(x.calls).map((b) => `${b.stageId}:${b.status}`).join(", ") || "no attempt"}, and left the item ${x.state} with its run at ${x.resumesAt}`;

/** The `n`th claim, once it and every claim before it ran, and the first went as the scenario's Givens say. */
function claim(world: object, n: number): Claim {
  const m = mine(world);
  for (const [i, x] of m.claims.entries()) {
    assert.equal(x.error, null, `claim ${i + 1} failed: ${x.error instanceof Error ? x.error.stack : String(x.error)}`);
  }
  const first = m.claims[0];
  assert.ok(first, "no claim ran");
  assert.deepEqual(endedOf(first.calls).map((b) => `${b.stageId}:${b.status}`), m.ends, "how the earlier claim's attempts ended");
  assert.ok(first.calls.some((x) => x.route === "/release") || first.state === "Queued", `the earlier claim didn't end for the drain: ${describe(first)}`);
  assert.equal(m.noClaim, null, m.noClaim ?? "");
  const x = m.claims[n - 1];
  assert.ok(x, `claim ${n} never ran`);
  return x;
}

const next = (world: object) => claim(world, 2);
const starts = (x: Claim) => reportsOf(x.calls).filter((b) => b.status === "started").map((b) => String(b.stageId));
const stages = (x: Claim) => starts(x).filter((s, i, all) => s !== all[i - 1]);
const agentRuns = (x: Claim, stage: string) => x.agentCalls.filter((a) => a.stage === stage && ownCall(a));
const reviewsIn = (world: object, x: Claim) => pr128(world).reviewerCalls.slice(x.reviewsBefore, x.reviewsAfter);

function firstBrief(world: object, stage: string): string {
  const x = next(world);
  const brief = agentRuns(x, stage)[0]?.prompt;
  assert.ok(brief, `${stage}'s agent didn't run in the next claim: ${describe(x)}`);
  return brief;
}

/** The commit the next claim merged "b4se002" in, which must be on the PR's branch. */
function mergeSha(world: object): string {
  const m = mine(world);
  const run = cell(world);
  next(world);
  assert.ok(m.base, "main gained no commit");
  const merges = git(run.root, "--git-dir", run.origin, "rev-list", "--parents", BRANCH).split("\n").map((l) => l.split(" ")).filter((l) => l[2] === m.base);
  assert.equal(merges.length, 1, `the PR's branch holds ${merges.length} merges of "${BASE}"`);
  return merges[0][0];
}

Then("the stages of the next claim, in order, were:", function (table: DataTable) {
  assert.deepEqual(stages(next(this)), table.hashes().map((r) => r.stage));
});

Then("the first stages of the next claim, in order, were:", function (table: DataTable) {
  const want = table.hashes().map((r) => r.stage);
  assert.deepEqual(stages(next(this)).slice(0, want.length), want);
});

Then("the first stage of the next claim was open-pr", function () {
  assert.equal(stages(next(this))[0], "open-pr");
});

Then("Open PR's agent didn't run in the next claim", function () {
  assert.equal(agentRuns(next(this), "open-pr").length, 0, "how often Open PR's agent ran in the next claim");
});

Then("Open PR's agent hasn't run since the claim that opened the PR", function () {
  claim(this, 3);
  for (const [i, x] of mine(this).claims.entries()) {
    if (i > 0) assert.equal(agentRuns(x, "open-pr").length, 0, `how often Open PR's agent ran in claim ${i + 1}`);
  }
});

Then("no Green attempt started in the next claim", function () {
  assert.ok(!starts(next(this)).includes("green"), "a Green attempt started in the next claim");
});

Then("the PR reviewer reviewed {string} in the next claim", function (label: string) {
  assert.equal(label, HEAD);
  const sha = mine(this).first;
  assert.ok(sha, "Open PR opened the PR at no head");
  assert.deepEqual(reviewsIn(this, next(this)).map((r) => r.head), [sha], "the heads the PR reviewer reviewed in the next claim");
});

Then("the PR reviewer didn't run in the next claim", function () {
  assert.equal(reviewsIn(this, next(this)).length, 0, "the PR reviewer's reviews in the next claim");
});

Then("the PR reviewer didn't run in the next claim before Green", function () {
  const x = next(this);
  const green = x.calls.findIndex((c) => c.route === "/stage" && c.body.stageId === "green" && c.body.status === "started");
  assert.ok(green >= 0, `Green didn't run in the next claim: ${describe(x)}`);
  assert.equal(reviewsIn(this, x).filter((r) => r.index <= green).length, 0, "the PR reviewer's reviews before Green in the next claim");
});

Then("the PR reviewer reviewed the merge of {string}", function (label: string) {
  assert.equal(label, BASE);
  const sha = mergeSha(this);
  assert.deepEqual(reviewsIn(this, claim(this, 3)).map((r) => r.head), [sha], `the heads the PR reviewer reviewed in the claim after that, not only ${short(sha)}`);
});

Then("the PR reviewer never reviewed the merge CI failed on", function () {
  const sha = mergeSha(this);
  assert.ok(!pr128(this).reviewerCalls.some((r) => r.head === sha), `the PR reviewer reviewed ${short(sha)}, which CI failed on`);
});

Then("the next claim pushed no commit", function () {
  const x = next(this);
  assert.equal(x.after, x.before, "the PR's branch moved in the next claim");
});

Then("the next claim pushed a merge of {string} to the PR's branch", function (label: string) {
  assert.equal(label, BASE);
  const x = next(this);
  assert.equal(x.after, mergeSha(this), "the PR's head after the next claim isn't its merge of main");
});

Then("the next claim ended through {string}, waiting on that merge", function (event: string) {
  // The cell API makes a ci_pending transition of an attempt reported stopped with `ciPending`.
  assert.equal(event, "ci_pending");
  const x = next(this);
  const last = endedOf(x.calls).at(-1);
  assert.equal(last?.status, "stopped", `the next claim's last attempt didn't end on running CI: ${describe(x)}`);
  assert.equal(last.ciPending?.sha, mergeSha(this), "the commit whose CI the next claim waits on");
});

Then("the item waits in Queued with its run at pr-review", function () {
  const x = next(this);
  assert.deepEqual({ state: x.state, run: x.resumesAt }, { state: "Queued", run: "pr-review" });
});

Then("Green's first brief in the next claim names the failed check {string}", function (check: string) {
  const brief = firstBrief(this, "green");
  assert.ok(brief.includes(CHECK_URL) && brief.split("\n").some((l) => l.includes(CHECK_URL) && new RegExp(`\\b${check}\\b`).test(l)),
    `Green's first brief doesn't name the failed check "${check}":\n${brief}`);
});

Then("Green's first brief in the next claim names the finding about the spec", function () {
  const brief = firstBrief(this, "green");
  assert.ok(brief.includes(SPEC_REASON), `Green's first brief doesn't name the finding about the spec:\n${brief}`);
});

Then("Green's first brief in the next claim names the test {string}", function (test: string) {
  const brief = firstBrief(this, "green");
  assert.ok(brief.includes(test), `Green's first brief doesn't name the test "${test}":\n${brief}`);
});

Then("Open PR's first brief in the next claim names the {string} line's finding", function (section: string) {
  assert.equal(section, "Live evidence");
  const brief = firstBrief(this, "open-pr");
  assert.ok(brief.includes(BODY_REASON), `Open PR's first brief doesn't name the "${section}" line's finding:\n${brief}`);
});

// ---- the hand-over ----

Then("nobody was asked to look at the PR before the PR review passed", function () {
  next(this);
  assert.ok(pr128(this).reviewerCalls.length > 0, "the PR reviewer never ran");
  assert.deepEqual(mine(this).requests.filter((r) => !r.passed).map((r) => r.login), [], "who was asked before the PR review passed");
});

Then(/^"([^"]+)" was asked to look at the PR (\d+) times?$/, function (login: string, n: string) {
  next(this);
  assert.equal(mine(this).requests.filter((r) => r.login === login).length, Number(n), `how often "${login}" was asked`);
});

Then("{string} wasn't asked to look at the PR", function (login: string) {
  next(this);
  assert.equal(mine(this).requests.filter((r) => r.login === login).length, 0, `how often "${login}" was asked`);
});

Then("the item's move to InReview names the PR's risk tier", function () {
  const moved = next(this).calls.filter((x) => x.route === "/transition" && x.body.event === "pr_opened");
  assert.deepEqual(moved.map((x) => x.body.tier), [TIER], "the risk tiers the item's moves to InReview name");
});
