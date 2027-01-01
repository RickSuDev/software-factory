// Step definitions for features/pbi-1483-open-pr-acts-on-failed-ci-before-session.feature.
//
// The cell scenarios run the engine through PBI 18's harness on #701's run at open-pr: "The run is at open-pr with the
// item's branch at commit <label>", the attempts and claims before this one, the checks that passed on <label>, the
// scripted open-pr session and the fake clock are #701's. The next claim is PBI 423's runNextClaim. Just before the
// first claim runs, these steps lay their own CI over #701's, on <label> and on the base commit:
//
// - A check's run on <label>, until the factory asks for its re-run, is the one the scenario gives: failed at its URL,
//   with the tests it names. A check that "was re-run there once, and failed again" shows its second run, and the
//   control plane's record holds that re-run, whoever asked for it. As the real cell API's `POST /rerun-checks` does
//   (`ci_rerun`), the fake one then turns down a further request on the commit with "the checks on <sha> were already
//   re-run once", and GitHub is asked nothing.
// - Once GitHub took a request to re-run a check, CI shows the check as the scenario says: still running in every
//   claim, passed or failed again from the next read on, still running in the first claim and finished by the next, or
//   queued, in progress, not listed at all, or as the old failed run still. A finished or running re-run is a new run,
//   at a URL of its own. `/checks` answers failure when a listed check failed, then pending when one runs, then
//   success, and `none` when the commit lists no check. `/ci-checks` lists each check, or answers null when there's none.
// - A check GitHub refuses to re-run is named in the answer with the scenario's reason, and stays as it failed. When
//   GitHub refuses every check asked for, the call rejects as httpCellApi rejects the cell API's 400 (PBI 420).
// - The base commit's checks are what `/ci-checks` answers for a read with `on: "base"`. "The bug item of a standing
//   break on main" is a run whose context says `fixesBreak` (PBI 564).
// - The next claim's context also holds what the cell API hands on from the stopped report that PBI 423's next claim
//   leaves out: `ciWait.sessionAgain`, `ciWait.pr` and `ciWait.results`, and the report's `retryCarry` as `retry`.
//
// What the Thens read:
// - An "open-pr agent session" is #701's: a call to the agent while open-pr's attempt is open, not in `judge` mode. It
//   started "on <label>" when that commit was the clone's head.
// - The factory "asked for a re-run on <label>" when a request to re-run checks reached GitHub, whether GitHub then took
//   it or not. A request the control plane turned down for a re-run made before the scenario's claims reached no GitHub
//   and doesn't count. A repeat of a request made in the scenario's own claims does count.
// - "The item goes back to Green" when a Green attempt started in the last claim, which began at open-pr. The claim may
//   then go on to open-pr again, on Green's new commit. "The item didn't go back to Green" when none started in any
//   claim of the scenario.
// - "The findings Green gets" are those the last claim's first Green attempt says it was briefed with (#1292's
//   `briefedFindings`), each of which its agent's brief holds. "CI" in capitals names CI itself, not a check called
//   "ci". A finding says a check couldn't be re-run in a sentence that names it, as PBI 233 reads a message.
// - A claim "ended through ci_pending for <label>" when its last ending report is an open-pr attempt `stopped` with
//   `ciPending` naming the commit.
// - A "base question" is a question that says the base fails in the cell (PBI 215).
//
// "The worker starts" is PBI 156's step, run here as PBI 1347's scenarios run it: the worker's real main through PBI
// 1083's start-worker.ts, in a process of its own, whose stdout is what it printed as it started.
//
// Given and When only set up and record. Every assertion about the factory is in a Then.
import { Before, BeforeStep, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { join } from "node:path";
import type { CiCheck, RerunAnswer } from "../../src/adapters/types.ts";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";
import { RERUN_WORD, sentences } from "./pbi-233.steps.ts";
import { namesWord } from "./pbi-292.steps.ts";
import { nextClaim } from "./pbi-423.steps.ts";

const repo = process.cwd();
const START_WORKER = join(repo, "features", "fixtures", "pbi-1083", "start-worker.ts");
const BASE_URL = "https://github.com/acme/widgets/actions/runs/7100";
/** When the runs that finished before the claim did, before #701's clock starts. */
const BEFORE_CLAIM = "2026-12-06T08:30:00.000Z";
const MAX_READS = 300;
const re = (s: string) => new RegExp(`^${s}$`);
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const short = (sha: string) => sha.slice(0, 7);

type Outcome = { passed: true } | { passed: false; url: string };
type Rule =
  | { kind: "running" }
  | { kind: "again"; then: Outcome }
  | { kind: "byNext"; then: Outcome }
  | { kind: "shown"; as: "pending" | "unlisted" | "old" };
/** A request to re-run checks. `reached` is false when the control plane turned it down before GitHub was asked. */
type Ask = { claim: number; sha: string; checks: string[]; reached: boolean };
type Session = { claim: number; sha: string; seq: number };
type Mine = {
  claim: number;
  /** Each check's run on the labelled commit before any re-run asked for in the scenario. */
  checks: Map<string, CiCheck>;
  /** The control plane's record says the commit's checks were re-run, before the scenario's claims. */
  recorded: boolean;
  rules: Map<string, Rule>;
  refused: Map<string, string>;
  /** The checks GitHub took to re-run in the scenario, each with when it did. */
  rerun: Map<string, string>;
  base: CiCheck[];
  /** What becomes of CI as open-pr's attempt 1 ends. */
  afterAttempt1: (() => void)[];
  asks: Ask[];
  sessions: Session[];
  /** When CI first told the cell each re-run had passed, in the order of `seq`. */
  passedSeen: Map<string, number>;
  seq: number;
  reads: number;
  installed: boolean;
  stdout: string[] | null;
};

function mine(world: object): Mine {
  const w = world as { pbi1483?: Mine };
  w.pbi1483 ??= {
    claim: 1, checks: new Map(), recorded: false, rules: new Map(), refused: new Map(), rerun: new Map(), base: [], afterAttempt1: [],
    asks: [], sessions: [], passedSeen: new Map(), seq: 0, reads: 0, installed: false, stdout: null,
  };
  return w.pbi1483;
}

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

/** The real commit `label` names: the one #701's step put the item's branch at. */
function shaOf(world: object, label: string): string {
  const m = (world as { pbi701?: { label: string; sha: string } }).pbi701;
  assert.ok(m, "the run isn't at open-pr yet");
  assert.equal(label, m.label, `the item's branch is at "${m.label}"`);
  return m.sha;
}

// ---- CI on the labelled commit ----

/** The check as CI shows it now, or null while the repo host lists no run of it. */
function shown(m: Mine, x: CiCheck): CiCheck | null {
  const askedAt = m.rerun.get(x.name);
  if (askedAt === undefined) return x;
  const pending: CiCheck = { name: x.name, conclusion: "pending", url: `${x.url}/attempts/2`, failingTests: [] };
  const ended = (o: Outcome): CiCheck => o.passed
    ? { ...pending, conclusion: "success", completedAt: askedAt }
    : { ...x, url: o.url, completedAt: askedAt };
  const rule = m.rules.get(x.name);
  if (!rule || rule.kind === "running") return pending;
  if (rule.kind === "again") return ended(rule.then);
  if (rule.kind === "byNext") return m.claim < 2 ? pending : ended(rule.then);
  return rule.as === "unlisted" ? null : rule.as === "old" ? x : pending;
}

/** Lays this file's CI, re-runs and records over #701's, once, before the first claim. The next claim keeps them. */
function install(world: object) {
  const m = mine(world);
  if (m.installed) return;
  m.installed = true;
  const c = cell(world);
  const sha = (world as { pbi701?: { sha: string } }).pbi701!.sha;
  const at = () => c.now!().toISOString();
  const extra = c.apiExtra!;
  const innerChecks = c.checks!;
  const innerCi = extra.ciChecks as (sha: string) => Promise<CiCheck[]>;
  const innerStage = extra.stage as (b: Record<string, any>) => Promise<void>;

  const listed = async (): Promise<CiCheck[]> => {
    if (++m.reads > MAX_READS) throw new Error(`CI on ${short(sha)} was read ${m.reads} times: the cell never stopped reading it`);
    const others = (await innerCi(sha)).filter((x) => !m.checks.has(x.name));
    const list = [...others, ...[...m.checks.values()].flatMap((x) => shown(m, x) ?? [])];
    m.seq++;
    for (const x of list) if (m.rerun.has(x.name) && x.conclusion === "success" && !m.passedSeen.has(x.name)) m.passedSeen.set(x.name, m.seq);
    return list;
  };

  c.checks = (async (asked: string) => {
    if (asked !== sha) return innerChecks(asked);
    const list = await listed();
    const failed = list.filter((x) => x.conclusion === "failure");
    const status = failed.length ? "failure" : list.some((x) => x.conclusion === "pending") ? "pending" : list.length ? "success" : "none";
    return { status, failedChecks: failed.map((x) => ({ name: x.name, url: x.url, log: null })) };
  }) as unknown as CellCtx["checks"];

  c.apiExtra = {
    ...extra,
    async ciChecks(asked: string, on?: "base"): Promise<CiCheck[] | null> {
      if (on === "base") {
        c.calls.push({ route: "/ci-checks", body: { sha: asked, on } });
        return m.base.length ? m.base : null;
      }
      if (asked !== sha) return innerCi(asked);
      const list = await listed();
      return list.length ? list : null;
    },
    async pendingChecks(asked: string): Promise<string[]> {
      const list = asked === sha ? await listed() : await innerCi(asked);
      return list.filter((x) => x.conclusion === "pending").map((x) => x.name);
    },
    async rerunFailedChecks(asked: string, names: string[]): Promise<RerunAnswer> {
      const turnDown = (error: string) => new Error(`POST /rerun-checks: 400 ${JSON.stringify({ error })}`);
      const ask: Ask = { claim: m.claim, sha: asked, checks: [...names], reached: !m.recorded };
      m.asks.push(ask);
      c.calls.push({ route: "/rerun-checks", body: { sha: asked, checks: [...names] } });
      if (m.recorded || m.rerun.size) throw turnDown(`the checks on ${asked} were already re-run once`);
      const refused = names.flatMap((check) => (m.refused.has(check) ? [{ check, reason: m.refused.get(check)! }] : []));
      const rerun = names.filter((x) => !m.refused.has(x));
      if (!rerun.length) throw turnDown(`the repo host re-ran none of the checks: ${refused.map((r) => `${r.check}: ${r.reason}`).join("; ")}`);
      for (const x of rerun) m.rerun.set(x, at());
      return { rerun, refused };
    },
    async stage(b: Record<string, any>) {
      await innerStage(b);
      if (b.stageId === "open-pr" && b.attempt === 1 && b.status !== "started") for (const change of m.afterAttempt1.splice(0)) change();
    },
  };

  const innerAgent = c.agent!;
  c.agent = async (a: any, base: (a: any) => Promise<any>) => {
    if (c.stage === "open-pr" && a.mode !== "judge") m.sessions.push({ claim: m.claim, sha: git(a.cwd, "rev-parse", "HEAD"), seq: ++m.seq });
    return innerAgent(a, base);
  };

  const innerPrelude = c.prelude;
  c.prelude = async () => {
    await innerPrelude?.();
    if (m.claim < 2) return;
    // The rest of what the cell API hands the claim after one that ended through ci_pending.
    const stopped = (c.earlierCalls ?? []).filter((x) => x.route === "/stage" && x.body.status === "stopped" && x.body.ciPending).at(-1)?.body;
    const wait = c.context?.ciWait as Record<string, unknown> | undefined;
    if (!stopped || !wait) return;
    const { sessionAgain, pr, results } = stopped.ciPending;
    c.context = {
      ...c.context, ciWait: { ...wait, ...(sessionAgain ? { sessionAgain } : {}), ...(pr ? { pr } : {}), ...(results ? { results } : {}) },
      retry: stopped.retryCarry ? { stageId: stopped.stageId, ...stopped.retryCarry } : null,
    };
  };
}

BeforeStep({ tags: "@pbi-1483 or @pbi-907" }, function ({ pickleStep }) {
  if (!(this as { pbi701?: unknown }).pbi701) return;
  if (pickleStep.text === "the cell runs") install(this);
  if (pickleStep.text.startsWith("the next claim's cell runs from")) mine(this).claim = 2;
});

// ---- Givens: the failed checks ----

// #907's failure has never been re-run, so GitHub takes a re-run asked for, which is still running at every later read.
Given(/^CI has already reported the check "([^"]+)" failed on "([^"]+)" at "([^"]+)", failing the tests (".+")$/, function (check: string, label: string, url: string, tests: string) {
  shaOf(this, label);
  failedOn(this, check, url, [...tests.matchAll(/"([^"]+)"/g)].map((m) => m[1]!));
});

function failedOn(world: object, check: string, url: string, tests: string[]) {
  mine(world).checks.set(check, { name: check, conclusion: "failure", url, failingTests: tests, completedAt: BEFORE_CLAIM });
}

Given(re(`the check "([^"]+)" failed on "([^"]+)", was re-run there once, and failed again at "([^"]+)", (?:failing the test "([^"]+)"|naming no failing test)`),
  function (check: string, label: string, url: string, test: string | undefined) {
    shaOf(this, label);
    failedOn(this, check, url, test ? [test] : []);
    mine(this).recorded = true;
  });

Given(re(`the check "([^"]+)" failed on "([^"]+)" at "([^"]+)" and hasn't been re-run there`), function (check: string, label: string, url: string) {
  shaOf(this, label);
  failedOn(this, check, url, []);
});

Given(re(`by the end of attempt 1 the check "([^"]+)" has failed on "([^"]+)", been re-run there once, and failed again at "([^"]+)"`),
  function (check: string, label: string, url: string) {
    shaOf(this, label);
    const m = mine(this);
    m.afterAttempt1.push(() => {
      m.checks.set(check, { name: check, conclusion: "failure", url, failingTests: [], completedAt: cell(this).now!().toISOString() });
      m.recorded = true;
    });
  });

// ---- Givens: the re-runs ----

function setRule(world: object, label: string, check: string, rule: Rule) {
  shaOf(world, label);
  assert.ok(mine(world).checks.has(check), `no step says the check "${check}" failed on "${label}"`);
  mine(world).rules.set(check, rule);
}

const RERUN_OF = `the re-run of "([^"]+)" on "([^"]+)"`;

Given(re(`${RERUN_OF} is still running whenever open-pr reads CI`), function (check: string, label: string) {
  setRule(this, label, check, { kind: "running" });
});

Given(re(`the re-runs of "([^"]+)" and "([^"]+)" on "([^"]+)" are still running whenever open-pr reads CI`), function (a: string, b: string, label: string) {
  for (const check of [a, b]) setRule(this, label, check, { kind: "running" });
});

Given(re(`${RERUN_OF} has passed by the time open-pr reads CI again`), function (check: string, label: string) {
  setRule(this, label, check, { kind: "again", then: { passed: true } });
});

Given(re(`${RERUN_OF} has failed again at "([^"]+)" by the time open-pr reads CI again`), function (check: string, label: string, url: string) {
  setRule(this, label, check, { kind: "again", then: { passed: false, url } });
});

Given(re(`${RERUN_OF} is still running in the first claim and has passed by the next claim`), function (check: string, label: string) {
  setRule(this, label, check, { kind: "byNext", then: { passed: true } });
});

Given(re(`${RERUN_OF} is still running in the first claim and has failed again at "([^"]+)" by the next claim`), function (check: string, label: string, url: string) {
  setRule(this, label, check, { kind: "byNext", then: { passed: false, url } });
});

const SHOWN = { "queued": "pending", "in progress": "pending", "not listed yet": "unlisted", "the old failed run, not replaced": "old" } as const;

Given(re(`CI shows ${RERUN_OF} as (${Object.keys(SHOWN).join("|")}) when open-pr reads CI again`), function (check: string, label: string, as: string) {
  setRule(this, label, check, { kind: "shown", as: SHOWN[as as keyof typeof SHOWN] });
});

Given(re(`GitHub refuses to re-run "([^"]+)" on "([^"]+)" with the reason "([^"]+)"`), function (check: string, label: string, reason: string) {
  shaOf(this, label);
  mine(this).refused.set(check, reason);
});

// ---- Givens: the PR, the base commit and the break on main ----

Given(re(`there is (no PR yet|an open PR) for the item`), function (pr: string) {
  cell(this).prNumber = pr === "an open PR" ? 7 : null;
});

Given(re(`the check "([^"]+)" also failed on the item's base commit, failing the test "([^"]+)"`), function (check: string, test: string) {
  mine(this).base.push({ name: check, conclusion: "failure", url: BASE_URL, failingTests: [test], completedAt: BEFORE_CLAIM });
});

Given(re(`the check "([^"]+)" passed on the item's base commit`), function (check: string) {
  mine(this).base.push({ name: check, conclusion: "success", url: BASE_URL, failingTests: [], completedAt: BEFORE_CLAIM });
});

Given(re(`the item (is|isn't) the bug item of a standing break on main`), function (is: string) {
  const c = cell(this);
  c.context = { ...c.context, fixesBreak: is === "is" };
});

// ---- Thens: the claims and their sessions ----

type Call = CellCtx["calls"][number];

/** Each claim's calls, oldest first. A cell that failed, or a next claim that never ran, fails the Then. */
function claims(world: object): Call[][] {
  const c = cell(world);
  assert.equal(c.error, null, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  if (mine(world).claim < 2) return [c.calls];
  const next = nextClaim(world).calls;
  return [c.earlierCalls ?? [], next];
}

const lastClaim = (world: object): Call[] => claims(world).at(-1)!;

function sessions(world: object, label: string | null, claim?: number): Session[] {
  claims(world);
  const sha = label === null ? null : shaOf(world, label);
  return mine(world).sessions.filter((s) => (sha === null || s.sha === sha) && (claim === undefined || s.claim === claim));
}

Then(re(`no open-pr agent session started on "([^"]+)"( in either claim)?`), function (label: string, either: string | undefined) {
  const n = sessions(this, label).length;
  assert.equal(n, 0, `${n} open-pr agent session(s) started on "${label}"${either ?? ""}`);
  if (either) assert.equal(claims(this).length, 2, "only one claim ran");
});

Then(re(`exactly (\\d+) open-pr agent sessions? started on "([^"]+)"`), function (n: string, label: string) {
  const got = sessions(this, label).length;
  assert.equal(got, Number(n), `${got} open-pr agent session(s) started on "${label}"`);
});

Then("no open-pr agent session started in the first claim", function () {
  const n = sessions(this, null, 1).length;
  assert.equal(n, 0, `${n} open-pr agent session(s) started in the first claim`);
});

Then("an open-pr agent session started in the next claim", function () {
  assert.ok(sessions(this, null, 2).length > 0, "no open-pr agent session started in the next claim");
});

Then(re(`the first open-pr agent session started only after the re-run of "([^"]+)" had passed`), function (check: string) {
  const first = sessions(this, null)[0];
  assert.ok(first, "no open-pr agent session started");
  const passed = mine(this).passedSeen.get(check);
  assert.ok(passed !== undefined, `the cell never read that the re-run of "${check}" had passed`);
  assert.ok(first.seq > passed, `the first open-pr agent session started before the cell read that the re-run of "${check}" had passed`);
});

// ---- Thens: the re-run requests ----

function asksOn(world: object, label: string): Ask[] {
  claims(world);
  const sha = shaOf(world, label);
  return mine(world).asks.filter((a) => a.sha === sha && a.reached);
}

Then(re(`the factory asked for no re-run on "([^"]+)" in this claim`), function (label: string) {
  assert.deepEqual(asksOn(this, label).filter((a) => a.claim === mine(this).claim), [], `the factory asked for a re-run on "${label}"`);
});

Then(re(`the factory asked for exactly 1 re-run on "([^"]+)", of the checks? "([^"]+)"(?: and "([^"]+)")?`), function (label: string, a: string, b: string | undefined) {
  const asks = asksOn(this, label);
  assert.equal(asks.length, 1, `the factory asked for ${asks.length} re-runs on "${label}": ${JSON.stringify(asks)}`);
  assert.deepEqual([...asks[0]!.checks].sort(), [a, ...(b ? [b] : [])].sort(), `the factory asked for a re-run of other checks on "${label}"`);
});

// ---- Thens: back to Green ----

const isStart = (x: Call, stage: string) => x.route === "/stage" && x.body.stageId === stage && x.body.status === "started";

/** The `started` report of the last claim's first Green attempt. */
function greenStart(world: object): Record<string, any> {
  const calls = lastClaim(world);
  const at = calls.findIndex((x) => isStart(x, "green"));
  const seen = calls.filter((x) => x.route === "/stage" || x.route === "/transition").map((x) => (x.route === "/stage" ? `${x.body.stageId} ${x.body.attempt} ${x.body.status}` : String(x.body.event)));
  assert.ok(at >= 0, `the item didn't go back to Green: ${seen.join(", ")}`);
  return calls[at]!.body;
}

Then("the item goes back to Green", function () {
  greenStart(this);
});

Then("the item didn't go back to Green", function () {
  const greens = claims(this).flat().filter((x) => isStart(x, "green"));
  assert.equal(greens.length, 0, `Green started ${greens.length} time(s)`);
});

/** The findings Green's first attempt in the last claim is briefed with, each of which its agent's brief holds. */
function findings(world: object): string[] {
  const told = (greenStart(world).briefedFindings ?? []) as string[];
  assert.ok(told.length > 0, "Green got no findings");
  const brief = cell(world).agentCalls.find((a) => a.stage === "green" && a.mode !== "judge")?.prompt;
  assert.ok(brief !== undefined, "Green's agent never ran");
  for (const f of told) assert.ok(brief.includes(f), `Green's brief doesn't hold the finding: ${f}\n\n${brief}`);
  // "CI" in capitals is the word for CI itself, as in "CI failed on <commit>", not a check called "ci".
  return told.map((f) => f.replace(/\bCI\b/g, ""));
}

const list = (f: string[]) => f.map((x) => `- ${x}`).join("\n");

Then(re(`the findings Green gets name the check "([^"]+)" and "([^"]+)"`), function (check: string, url: string) {
  const f = findings(this);
  assert.ok(f.some((x) => namesWord(x, check) && x.includes(url)), `no finding names the check "${check}" and ${url}:\n${list(f)}`);
});

Then(re(`the findings Green gets name the test "([^"]+)"`), function (test: string) {
  const f = findings(this);
  assert.ok(f.some((x) => x.includes(test)), `no finding names the test "${test}":\n${list(f)}`);
});

Then(re(`the findings Green gets don't name the check "([^"]+)"`), function (check: string) {
  const f = findings(this);
  assert.ok(!f.some((x) => namesWord(x, check)), `a finding names the check "${check}":\n${list(f)}`);
});

Then(re(`the findings Green gets say the check "([^"]+)" couldn't be re-run, with the reason "([^"]+)"`), function (check: string, reason: string) {
  const f = findings(this);
  const saying = f.flatMap(sentences).some((s) => namesWord(s, check) && RERUN_WORD.test(s) && /couldn't|could not|can't|cannot|refused/i.test(s) && s.includes(reason));
  assert.ok(saying, `no finding says the check "${check}" couldn't be re-run because "${reason}":\n${list(f)}`);
});

Then("the owner is asked no base question", function () {
  const asked = claims(this).flat().filter((x) => x.route === "/transition" && x.body.question).map((x) => String(x.body.question.body ?? ""));
  assert.deepEqual(asked.filter((q) => /base fails in the cell/i.test(q)), [], "the owner was asked a base question");
});

// ---- Thens: ending the claim through ci_pending ----

function endedOnCi(world: object, calls: Call[], label: string, what: string) {
  const last = calls.filter((x) => x.route === "/transition" || x.route === "/release" || (x.route === "/stage" && x.body.status !== "started")).at(-1);
  assert.ok(last?.route === "/stage" && last.body.stageId === "open-pr" && last.body.status === "stopped" && last.body.ciPending,
    `${what} didn't end through ci_pending at open-pr: ${JSON.stringify(last)}`);
  assert.equal(last.body.ciPending.sha, shaOf(world, label), `${what} ended through ci_pending for another commit`);
}

Then(re(`the claim ended through ci_pending for "([^"]+)"`), function (label: string) {
  endedOnCi(this, lastClaim(this), label, "the claim");
});

Then(re(`both claims ended through ci_pending for "([^"]+)"`), function (label: string) {
  const all = claims(this);
  assert.equal(all.length, 2, "only one claim ran");
  all.forEach((calls, i) => endedOnCi(this, calls, label, i === 0 ? "the first claim" : "the next claim"));
});

/** The claim's ended open-pr attempts. */
function openPrEnds(calls: Call[], what: string): Record<string, any>[] {
  const ends = calls.filter((x) => x.route === "/stage" && x.body.stageId === "open-pr" && x.body.status !== "started").map((x) => x.body);
  assert.ok(ends.length > 0, `no open-pr attempt ended in ${what}`);
  return ends;
}

Then("neither claim's open-pr attempt counts against the stage's retries", function () {
  const all = claims(this);
  assert.equal(all.length, 2, "only one claim ran");
  all.forEach((calls, i) => {
    for (const b of openPrEnds(calls, i === 0 ? "the first claim" : "the next claim")) {
      assert.notEqual(b.status, "failed", `the open-pr attempt ${b.attempt} ended failed: ${b.message ?? ""}`);
      assert.equal(b.retryCarry?.tried ?? 0, 0, `the open-pr attempt ${b.attempt} handed on spent tries: ${JSON.stringify(b.retryCarry)}`);
    }
  });
});

Then("open-pr has as many retries left for the next claim as it had before this one", function () {
  const before = (cell(this).context?.retry as { tried: number } | undefined)?.tried ?? 0;
  const ends = openPrEnds(lastClaim(this), "the claim");
  for (const b of ends) assert.notEqual(b.status, "failed", `the open-pr attempt ${b.attempt} ended failed: ${b.message ?? ""}`);
  const after = ends.at(-1)!.retryCarry?.tried ?? 0;
  assert.equal(after, before, `open-pr had spent ${before} tries before the claim, and hands the next one ${after}`);
});

// ---- the worker's startup lines ----

Before({ tags: "@pbi-1483 and @ac-9" }, function () {
  const m = mine(this);
  (this as { workerStart?: () => Promise<void> }).workerStart = () => new Promise((resolve) => {
    execFile(process.execPath, [START_WORKER, join(repo, "src", "worker", "main.ts")],
      { cwd: repo, env: { PATH: process.env.PATH, HOME: process.env.HOME }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 240_000 },
      (_e, stdout) => {
        m.stdout = stdout.split("\n").filter((l) => l !== "");
        resolve();
      });
  });
});

/** Whether a line says that open-pr acts on a failed CI read of the head before it starts its agent session. */
const saysActsBeforeSession = (l: string) =>
  /\bopen-pr\b/i.test(l) && /\bCI\b/.test(l) && /\bfail(?:ed|s|ure|ures)?\b/i.test(l) && /\bhead\b/i.test(l) && /\bbefore\b[^.;]*\bagent session\b/i.test(l);

Then("exactly one line it prints as it starts says that open-pr acts on a failed CI read of the head before it starts its agent session", function () {
  const out = mine(this).stdout;
  assert.ok(out, "the worker wasn't started");
  assert.ok(out.length > 0, "the worker printed no line as it started");
  const saying = out.filter(saysActsBeforeSession);
  assert.equal(saying.length, 1, `the worker printed ${saying.length} lines saying open-pr acts on a failed CI read of the head before its agent session:\n${out.join("\n")}`);
});
