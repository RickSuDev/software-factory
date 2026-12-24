// Step definitions for features/pbi-1102-answered-question-reaches-next-agents-brief.feature.
//
// Every scenario runs the engine through PBI 18's harness (setUp and runTheCell), with PBI 128's fake repo host, PR
// reviewer and PR addresser, which "CI passes on every commit unless a scenario says otherwise" puts on the run, and
// PBI 130's person's thread. "A run for item 482 whose scenarios were signed off, with open PR 57" is PBI 18's run at
// green with PBI 128's PR 57 open. The item number is only a name. Steps PBI 423, 550 and 941 own ("the next claim's
// cell runs from green", "... from address", "Green pushed <c> and ended its claim while CI on it was still running",
// "CI on <c> stayed pending for 60 minutes, and the item moved to Needs input with the pending-CI question about <c>")
// hand this feature's scenarios to this file. On top of those:
//
// - A fake clock, from 2026-12-20 09:00 UTC. The engine's `now` reads it and its `sleep` moves it on, so an hour of
//   polling CI passes at once. "The owner answered <a> at <t>" moves it on to <t>.
// - Fake CI, by commit. A commit no step names has the check "ci", which passes. "CI then reported the check <k> failed
//   on <c> at <url>" fails it, and a person's push that "cancelled CI on <c>" cancels it. `/checks` answers pending,
//   success, failure with the failed check's name and URL, or cancelled. `ciChecks` names each check with its
//   conclusion and URL, and `pendingChecks` the checks still running. A safety stop fails the cell after 400 reads of a
//   commit whose CI still runs. "Green's commit after the retry fails CI at the check <k>": CI on the commit Green's
//   passing retry made still runs through the claim that pushed it, and has failed by the next claim.
// - The fake control plane. Every claim of the run is kept, oldest first, each with the calls its cell made, and each
//   claim's context is built from them all, as the cell API builds it from the run's event log: the stage the run
//   resumes at, moved past each stage a claim reported passed, to the stage of a stopped attempt's `ciPending`, or to
//   the stage a question's `pendingCi` names; the highest attempt per stage; the CI failures the attempts reported
//   (`failedCiHeads`); the wait the last claim ended on (`ciWait`), from its stopped attempt's `ciPending`, or, after an
//   answered question whose `pendingCi` names one, that wait from the answer's time (#941); the newest answer as the
//   claim's decision; and the review threads that reach the cell (`trustedComments`).
// - The contract this item adds, which the fake control plane reads. The context's `answered` is the question, the
//   owner's answer and the answer's time, `{ question, answer, at }`, that src/core/answered-question.ts picks from the
//   run's questions and its ended attempts: the cell API hands it on until an attempt briefed with it passes, itself
//   or, when it stopped on running CI, through a later attempt of its stage that passes, and of two unused answers only
//   the newer. An attempt whose agent's brief carried an answer reports the answer's time as
//   `answeredAt` on its ended `/stage` report, which is how the control plane knows the answer was used.
// - Questions. The engine has no way yet for Green or the PR addresser to ask a question in their own words, so "Green
//   asked the question <q> and the item moved to Needs input" and "the PR addresser asked the question <q> at address"
//   are a claim of the run's event log as the cell would have reported it: an attempt at that stage started, ended
//   failed, and the item `blocked` with the question. The run then resumes at that stage. "Green pushed <c>, then asked
//   the question <q>" pushes Green's commit <c> to the item's branch first, with CI on it running and a Definition of
//   Done line naming the CI check "ci" (`ci: ci`), so Green's gate reads CI (PBI 550), and the question names that wait
//   as its `pendingCi`, so the first claim after the answer takes it up. "Green's commit <c> was pushed before the
//   question, with CI on it still running" does the same for the question already asked. "Green's commit <c> failed CI
//   at the check <k>, and the item went back to Green" is a claim in which Green passed at an earlier commit, open-pr
//   found CI failed on <c> at <k>, reported as its `ciFailure`, and a Green attempt began again. The pending-CI
//   question, and the claims that end while CI still runs, are the engine's own: real claims.
// - "The PR addresser asked the question <q> at address": the review threads the item is at address on reach the
//   addresser's brief. Those are a trusted person's thread when a step gave one; else each finding the PR reviewer
//   found on its first review, as a thread the factory's bot opened on PR 57, which that review posted before the
//   question was asked; with none, the PR reviewer's first review found "Split the totals module.". The PR reviewer's
//   next review in the run is then its second.
// - A scripted Green agent on PBI 18's and PBI 128's, which commit each attempt. "Green's agent fails its gate on its
//   first attempt" (on every attempt) makes the bdd report its first attempt (each attempt) in the next claim leaves
//   fail one of the item's scenarios. "The PR addresser fails on its first attempt" makes its first call in the next
//   claim end saying it failed. "Green pushed <c> and ended its claim while CI on it was still running" and "the next
//   claim's Green ... passed, and pushed <c>" label the first commit Green makes in that claim <c>, with CI on it
//   running: at green under the `ci: ci` line, Green's gate ends its claim on it, and otherwise open-pr does.
// - "When the next claim's cell runs from <stage>" and "the claim after that runs from green" run the item's next claim
//   from the stage the run resumes at. A run that ended a claim on CI at open-pr resumes there, and goes back to Green
//   from there once CI failed. A claim a person's push superseded on its first CI read, running no agent, ends with a
//   stopped attempt and sends the item back to Queued at the same stage, and the claim the item gets then is part of
//   the same step.
//
// What the Thens read:
// - "Green's agent" is its own prompted calls at green: not the judge's, nor the Definition of Done check's. "Green's
//   attempt <n>" in a claim is the n-th green attempt of that claim in which Green's agent ran: an attempt that only
//   read CI on the commit it waited on ran no agent and isn't one. "Green ran <n> attempts" counts those. Its brief is
//   the prompt of Green's agent in it. "Green's brief" is the prompt of Green's agent's last call in the claims the
//   scenario's When ran. "The Green that passed" is the last green attempt reported passed before those claims, and
//   "the Green in the claim after that" every attempt of Green's in that claim.
// - "The PR addresser's attempt <n>" in a claim is the n-th attempt, at address or pr-review, in which the PR addresser
//   ran, and "the PR addresser's brief" the prompt of its last call in the claims the When ran.
// - A brief holds a question or an answer when its text holds it. It "holds the pending-CI question about <c>" when it
//   holds "CI on <sha> stayed pending", as that question says. It "names the thread <t>" when it holds <t>.
// - "The message recorded for" an attempt is the `message` of its ended `/stage` report. It "says its brief carried
//   the owner's answer" when one of its sentences (or lines) says "brief" and "answer"; it "gives the time <t>" when
//   it holds <t> as an ISO time, with or without milliseconds.
// - "Green started afresh at <c>" when the first call of Green's agent in the claims the When ran had the branch's
//   head at <c>, and no claim of those took up a CI wait at green.
//
// Given and When only set up and record: a setup that went wrong is kept, and every Then fails on it first. A Given
// that runs a claim and names how it ended ("ran no agent and ended while CI ... was still running", "Green was briefed
// with that answer, passed, and pushed <c>") checks that in the claim's calls and the agents it ran, and fails there.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CiCheck } from "../../src/adapters/types.ts";
import { answerForBrief, type RunAttempt, type RunQuestion } from "../../src/core/answered-question.ts";
import { loadSop, stageAfter } from "../../src/config/sop.ts";
import { ctx as pr128, raise, type AgentRecord } from "./pbi-128.steps.ts";
import { runTheCell, setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";

const BRANCH = "factory/pbi-482-r1";
const REPO = "acme/app";
const BOT = "factory[bot]";
const ADDRESSER = "factory-pr-addresser";
const LONG = { timeout: 300_000 };
const T0 = Date.parse("2026-12-20T09:00:00Z");
const MAX_RUNNING_READS = 400;
const RUNNING_URL = "https://github.com/acme/widgets/actions/runs/7000";
const PASSED_URL = "https://github.com/acme/widgets/actions/runs/7001";
const FAILED_URL = "https://github.com/acme/widgets/actions/runs/7002";
const CI_DOD = "- [ ] Tests pass. `run: true` `ci: ci`\n";
const SPLIT = "Split the totals module.";
const SOP = loadSop(readFileSync(join(process.cwd(), "sop/default.yml"), "utf8"));

type Call = CellCtx["calls"][number];
type Status = "running" | "passed" | "failed" | "cancelled";
type Ci = { status: Status; check: string; url: string; runningInClaim?: number };
type AgentRec = { claim: number; stage: string; agent?: string; prompt: string; attempt: number; head: string };
type Claim = { n: number; label: string; from: string; calls: Call[]; error: unknown; synthetic: boolean; context?: Record<string, unknown> };
type PendingCi = { stageId: string; sha: string; fixed?: unknown; seen?: unknown };
type Question = { claim: number; stageId: string; body: string; askedAt: string; pendingCi: PendingCi | null; answer: string | null; answeredAt: string | null; transition: Call };

type Mine = {
  t: number;
  /** The stage the run resumes at. */
  stage: string;
  claims: Claim[];
  /** The synthetic claim a step left open, with a Green attempt begun in it. */
  open: Claim | null;
  questions: Question[];
  agents: AgentRec[];
  ci: Map<string, Ci>;
  labels: Map<string, string>;
  runningReads: Map<string, number>;
  /** The claim running now, and the label of the step that runs it. */
  claimNo: number;
  running: string | null;
  /** The claims each step ran, by its label: "next", "after that", "after those" and the like. */
  groups: Map<string, number[]>;
  /** The label of the claims the scenario's When ran. */
  whenGroup: string | null;
  gateFailFirst: boolean;
  gateFailEvery: boolean;
  failAfterRetry: string | null;
  labelGreen: string | null;
  addresserFailsLeft: number;
  problems: string[];
};

type World = { pbi1102?: Mine; pbi18?: CellCtx };

function mine(world: object): Mine {
  const w = world as World;
  assert.ok(w.pbi1102, "this isn't a #1102 scenario");
  return w.pbi1102;
}

function cell(world: object): CellCtx {
  const w = world as World;
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const short = (sha: string) => sha.slice(0, 7);
const iso = (t: number) => new Date(t).toISOString();

function problem(world: object, what: string) {
  mine(world).problems.push(what);
}

function sha(world: object, label: string): string {
  const s = mine(world).labels.get(label);
  assert.ok(s, `no commit is labelled "${label}"; the commits labelled were ${JSON.stringify([...mine(world).labels.keys()])}`);
  return s;
}

// ---- the run ----

Given("a run for item {int} whose scenarios were signed off, with open PR {int}", function (_item: number, pr: number) {
  const run = setUp(this, "green", true);
  run.prNumber = pr;
  (this as World).pbi1102 = {
    t: T0, stage: "green", claims: [], open: null, questions: [], agents: [], ci: new Map(), labels: new Map(), runningReads: new Map(),
    claimNo: 0, running: null, groups: new Map(), whenGroup: null, gateFailFirst: false, gateFailEvery: false, failAfterRetry: null,
    labelGreen: null, addresserFailsLeft: 0, problems: [],
  };
  const host = pr128(this).host;
  const p = host.prs.find((x) => x.repo === REPO);
  assert.ok(p, "PBI 128's repo host holds no PR");
  p.number = pr;
});

// ---- CI and the scripted agents, put on the run before each claim ----

function statusOf(m: Mine, ci: Ci): Status {
  return ci.runningInClaim !== undefined && ci.runningInClaim === m.claimNo ? "running" : ci.status;
}

/** A Cucumber Messages report of the item's three scenarios, the first failing when `fails`. */
function report(fails: boolean): string {
  return [1, 2, 3].flatMap((n, i) => {
    const failed = fails && n === 1;
    return [
      { pickle: { id: `p${i}`, name: `Criterion ${n} holds`, tags: [{ name: "@pbi-482" }, { name: `@ac-${n}` }],
        steps: [{ id: `s${i}a`, type: "Action", text: "the thing runs" }, { id: `s${i}b`, type: "Outcome", text: "it works" }] } },
      { testCase: { id: `c${i}`, pickleId: `p${i}`, testSteps: [{ id: `t${i}a`, pickleStepId: `s${i}a` }, { id: `t${i}b`, pickleStepId: `s${i}b` }] } },
      { testCaseStarted: { id: `r${i}`, testCaseId: `c${i}` } },
      { testStepFinished: { testCaseStartedId: `r${i}`, testStepId: `t${i}a`, testStepResult: { status: "PASSED" } } },
      { testStepFinished: { testCaseStartedId: `r${i}`, testStepId: `t${i}b`, testStepResult: failed ? { status: "FAILED", message: "AssertionError" } : { status: "PASSED" } } },
    ].map((x) => JSON.stringify(x));
  }).join("\n") + "\n";
}

function install(world: object) {
  const m = mine(world);
  const run = cell(world);
  pr128(world);
  run.now = () => new Date(m.t);
  run.sleep = async (ms: number) => { m.t += ms; };
  run.checks = (async (s: string) => {
    const ci = m.ci.get(s);
    if (!ci) return "success";
    const status = statusOf(m, ci);
    if (status === "running") {
      const n = (m.runningReads.get(s) ?? 0) + 1;
      m.runningReads.set(s, n);
      if (n > MAX_RUNNING_READS) throw new Error(`CI on ${short(s)} was read ${n} times while it still ran: the cell never stopped waiting`);
      return "pending";
    }
    if (status === "passed") return "success";
    if (status === "cancelled") return { status: "cancelled", failedChecks: [] };
    return { status: "failure", failedChecks: [{ name: ci.check, url: ci.url, log: null }] };
  }) as unknown as CellCtx["checks"];
  run.apiExtra = {
    ...run.apiExtra,
    async ciChecks(s: string): Promise<CiCheck[]> {
      const ci = m.ci.get(s);
      if (!ci) return [{ name: "ci", conclusion: "success", url: PASSED_URL, failingTests: [], completedAt: iso(m.t) }];
      const status = statusOf(m, ci);
      const conclusion = status === "running" ? "pending" : status === "passed" ? "success" : status === "failed" ? "failure" : "cancelled";
      return [{ name: ci.check, conclusion, url: ci.url, failingTests: [], ...(status === "running" ? {} : { completedAt: iso(m.t) }) }];
    },
    async pendingChecks(s: string): Promise<string[]> {
      const ci = m.ci.get(s);
      return ci && statusOf(m, ci) === "running" ? [ci.check] : [];
    },
    async release() { run.calls.push({ route: "/release", body: {}, at: m.t }); },
  };
  run.agent = async (a: { prompt: string; agent?: string; mode: string; cwd: string; model: string }, base: (a: any) => Promise<any>) => {
    const stage = run.stage;
    const own = !a.agent && a.mode !== "judge" && !String(a.prompt).startsWith("# Definition of Done");
    const isGreen = stage === "green" && own;
    const isAddresser = a.agent === ADDRESSER;
    const started = run.calls.filter((x) => x.route === "/stage" && x.body.status === "started" && x.body.stageId === stage).at(-1);
    const head = git(a.cwd, "rev-parse", "HEAD");
    if (isGreen || isAddresser) m.agents.push({ claim: m.claimNo, stage, agent: a.agent, prompt: a.prompt, attempt: Number(started?.body.attempt ?? 0), head });
    if (isAddresser && m.running === "next" && m.addresserFailsLeft > 0) {
      m.addresserFailsLeft--;
      return { ok: false, text: "I couldn't finish the split.", costUsd: 0.5, tokensIn: 10, tokensOut: 5, model: a.model, limit: null, usage: null, transcript: "{}\n", sessionId: "addresser-failed" };
    }
    const r = await base(a);
    if (!isGreen) return r;
    const nth = new Set(m.agents.filter((x) => x.claim === m.claimNo && x.stage === "green").map((x) => x.attempt)).size;
    const now = git(a.cwd, "rev-parse", "HEAD");
    if (m.labelGreen && now !== head) {
      m.labels.set(m.labelGreen, now);
      m.ci.set(now, { status: "running", check: "ci", url: RUNNING_URL });
      m.labelGreen = null;
    }
    const fails = m.running === "next" && (m.gateFailEvery || (m.gateFailFirst && nth === 1));
    if (fails) writeFileSync(join(run.fixtures, "run.ndjson"), report(true));
    if (m.running === "next" && m.gateFailFirst && m.failAfterRetry && nth === 2) {
      m.labels.set("Green's commit after the retry", now);
      m.ci.set(now, { status: "failed", check: m.failAfterRetry, url: FAILED_URL, runningInClaim: m.claimNo });
    }
    return r;
  };
}

// ---- the fake control plane ----

function history(m: Mine): Call[] {
  return m.claims.flatMap((c) => c.calls);
}

/** The call that ended the claim: its last transition, or a stopped attempt after it. */
function ending(c: Claim): Call | undefined {
  return c.calls.filter((x) => x.route === "/transition" || (x.route === "/stage" && x.body.status === "stopped")).at(-1);
}

function resumeAfter(from: string, calls: Call[]): string {
  let at = from;
  for (const x of calls) {
    if (x.route === "/stage" && x.body.status === "passed") at = stageAfter(SOP, String(x.body.stageId)) ?? at;
    if (x.route === "/stage" && x.body.status === "stopped" && x.body.ciPending) at = String(x.body.stageId);
    if (x.route === "/transition" && x.body.event === "blocked" && x.body.question?.pendingCi?.stageId) at = String(x.body.question.pendingCi.stageId);
  }
  return at;
}

function contextNow(world: object): Record<string, unknown> {
  const m = mine(world);
  const run = cell(world);
  const all = history(m);
  const stageAttempts: Record<string, number> = {};
  for (const x of all) {
    if (x.route === "/stage" && x.body.status === "started") stageAttempts[x.body.stageId] = Math.max(stageAttempts[x.body.stageId] ?? 0, Number(x.body.attempt ?? 0));
  }
  const failedCiHeads: { sha: string }[] = [];
  for (const x of all) {
    const f = x.route === "/stage" ? x.body.ciFailure as { sha: string } | undefined : undefined;
    if (f && !failedCiHeads.some((g) => g.sha === f.sha)) failedCiHeads.push(f);
  }
  let ciWait: Record<string, unknown> | undefined;
  const last = m.claims.at(-1);
  const end = last ? ending(last) : undefined;
  if (end?.route === "/stage" && end.body.ciPending) {
    const p = end.body.ciPending;
    ciWait = { stageId: String(end.body.stageId), sha: String(p.sha), since: String(p.since),
      ...(p.fixed ? { fixed: p.fixed } : {}), ...(p.seen ? { seen: p.seen } : {}), ...(p.rerun !== undefined ? { rerun: p.rerun } : {}),
      ...(typeof end.body.answeredAt === "string" ? { answeredAt: end.body.answeredAt } : {}) };
  } else if (end?.route === "/transition" && end.body.event === "blocked") {
    const q = m.questions.find((x) => x.transition === end);
    if (q?.pendingCi && q.answeredAt) {
      ciWait = { stageId: q.pendingCi.stageId, sha: q.pendingCi.sha, since: q.answeredAt,
        ...(q.pendingCi.fixed ? { fixed: q.pendingCi.fixed } : {}), ...(q.pendingCi.seen ? { seen: q.pendingCi.seen } : {}) };
    }
  }
  const questions: RunQuestion[] = m.questions.map((q) => ({ kind: "needs_input", body: q.body, askedAt: q.askedAt, answer: q.answer, answeredAt: q.answeredAt }));
  const attempts: RunAttempt[] = all.filter((x) => x.route === "/stage" && x.body.status !== "started")
    .map((x) => ({ stageId: String(x.body.stageId), attempt: Number(x.body.attempt ?? 0), status: String(x.body.status), answeredAt: typeof x.body.answeredAt === "string" ? x.body.answeredAt : null,
      ciPending: x.body.status === "stopped" && !!x.body.ciPending }));
  const answered = answerForBrief(questions, attempts);
  return {
    trustedComments: (run.context?.trustedComments as unknown[]) ?? [],
    stageAttempts, failedCiHeads,
    ...(ciWait ? { ciWait } : {}),
    ...(answered ? { answered } : {}),
  };
}

function decisionNow(m: Mine): { kind: string; text: string } | null {
  const answered = m.questions.filter((q) => q.answeredAt).sort((a, b) => Date.parse(b.answeredAt!) - Date.parse(a.answeredAt!));
  return answered[0] ? { kind: "answer", text: answered[0].answer ?? "" } : null;
}

function questionsOf(world: object, claim: Claim) {
  const m = mine(world);
  for (const x of claim.calls) {
    if (x.route !== "/transition" || x.body.event !== "blocked") continue;
    const p = x.body.question?.pendingCi as PendingCi | undefined;
    m.questions.push({ claim: claim.n, stageId: p?.stageId ?? claim.from, body: String(x.body.question?.body ?? ""), askedAt: iso(x.at ?? m.t),
      pendingCi: p ?? null, answer: null, answeredAt: null, transition: x });
  }
}

/** Runs one claim of the item, from the stage its run resumes at, with the context the cell API would hand it. */
async function runClaim(world: object, label: string, hold = false): Promise<Claim> {
  const m = mine(world);
  const run = cell(world);
  m.open = null;
  install(world);
  const n = m.claims.length + 1;
  const dir = join(run.root, `work-${n}`);
  git(run.root, "clone", "-q", "-b", BRANCH, run.origin, dir);
  git(dir, "config", "user.email", "cell@example.com");
  git(dir, "config", "user.name", "cell");
  const from = m.stage;
  const context = contextNow(world);
  Object.assign(run, {
    dir, nextStage: from, decision: decisionNow(m), prNumber: 57, calls: [], agentCalls: [], stage: "", prBodies: [], result: null, error: null,
    earlierCalls: history(m), startHead: git(dir, "rev-parse", "HEAD"),
  });
  run.context = context;
  const { holdClaimOnPendingCi: _, ...deps } = run.deps ?? {};
  run.deps = hold ? { ...deps, holdClaimOnPendingCi: true } : deps;
  m.claimNo = n;
  m.running = label;
  try {
    await runTheCell(world);
  } finally {
    m.claimNo = 0;
    m.running = null;
    run.deps = deps;
  }
  const claim: Claim = { n, label, from, calls: run.calls, error: run.error, synthetic: false, context };
  m.claims.push(claim);
  m.groups.set(label, [...(m.groups.get(label) ?? []), n]);
  if (run.error) problem(world, `claim ${n} (${label}), from ${from}, failed: ${run.error instanceof Error ? run.error.stack : String(run.error)}`);
  m.stage = resumeAfter(from, claim.calls);
  questionsOf(world, claim);
  return claim;
}

function superseded(c: Claim): boolean {
  const e = ending(c);
  return e?.route === "/stage" && e.body.status === "stopped" && typeof e.body.supersededBy === "string";
}

/** The item's next claim, and the one it gets once a person's push superseded that claim before any agent ran. */
async function claims(world: object, label: string) {
  const m = mine(world);
  for (let i = 0; i < 3; i++) {
    const c = await runClaim(world, label);
    if (!superseded(c) || m.agents.some((a) => a.claim === c.n)) return;
  }
}

// ---- synthetic claims: questions Green and the PR addresser asked ----

function nextAttempt(m: Mine, stage: string): number {
  let max = 0;
  for (const x of [...history(m), ...(m.open?.calls ?? [])]) {
    if (x.route === "/stage" && x.body.stageId === stage && x.body.status === "started") max = Math.max(max, Number(x.body.attempt ?? 0));
  }
  return max + 1;
}

function synthetic(world: object, label: string, from: string): Claim {
  const m = mine(world);
  if (m.open) return m.open;
  const c: Claim = { n: m.claims.length + 1, label, from, calls: [], error: null, synthetic: true };
  m.claims.push(c);
  m.groups.set(label, [...(m.groups.get(label) ?? []), c.n]);
  m.open = c;
  return c;
}

function report1102(world: object, c: Claim, body: Record<string, unknown>) {
  c.calls.push({ route: "/stage", body: { model: "claude-opus-5-5", effort: "medium", tokensIn: 10, tokensOut: 5, costUsd: 0.5, ...body }, at: mine(world).t });
}

/** An attempt at the stage began, unless one is still open in the claim. Returns its number. */
function begun(world: object, c: Claim, stage: string): number {
  const m = mine(world);
  const startedHere = c.calls.filter((x) => x.route === "/stage" && x.body.stageId === stage && x.body.status === "started").at(-1);
  if (startedHere && !c.calls.some((x) => x.route === "/stage" && x.body.stageId === stage && x.body.attempt === startedHere.body.attempt && x.body.status !== "started")) {
    return Number(startedHere.body.attempt);
  }
  const attempt = nextAttempt(m, stage);
  report1102(world, c, { stageId: stage, attempt, status: "started" });
  return attempt;
}

/** The stage's attempt ends failed, and the item moves to Needs input with the question. */
function asks(world: object, stage: string, body: string, label = "asked", pendingCi: PendingCi | null = null) {
  const m = mine(world);
  const c = synthetic(world, label, stage);
  const attempt = begun(world, c, stage);
  report1102(world, c, { stageId: stage, attempt, status: "failed", message: body, failureReason: body });
  const transition: Call = { route: "/transition", body: { event: "blocked", question: { kind: "needs_input", body, ...(pendingCi ? { pendingCi } : {}) } }, at: m.t };
  c.calls.push(transition);
  m.questions.push({ claim: c.n, stageId: stage, body, askedAt: iso(m.t), pendingCi, answer: null, answeredAt: null, transition });
  m.open = null;
  m.stage = pendingCi?.stageId ?? stage;
  m.t += 60_000;
}

/** Pushes a commit of its own to the item's branch on origin, from a clone of its own, and labels it. */
function pushCommit(world: object, label: string, who: string): string {
  const run = cell(world);
  const tmp = mkdtempSync(join(run.root, "push-"));
  git(run.root, "clone", "-q", "-b", BRANCH, run.origin, tmp);
  git(tmp, "config", "user.email", `${who}@example.com`);
  git(tmp, "config", "user.name", who);
  writeFileSync(join(tmp, `${label}.txt`), `${label}\n`);
  git(tmp, "add", "-A");
  git(tmp, "commit", "-q", "-m", `${who}: ${label}`);
  git(tmp, "push", "-q", "origin", BRANCH);
  const s = git(tmp, "rev-parse", "HEAD");
  mine(world).labels.set(label, s);
  return s;
}

/** Green's commit, pushed with CI on it running, and the `ci: ci` line that makes Green's gate read CI on it. */
function greenPushedRunning(world: object, label: string): string {
  const s = pushCommit(world, label, "cell");
  mine(world).ci.set(s, { status: "running", check: "ci", url: RUNNING_URL });
  cell(world).dod = CI_DOD;
  return s;
}

Given("Green asked the question {string} and the item moved to Needs input", function (q: string) {
  asks(this, "green", q);
});

Given("Green then asked the question {string} and the item moved to Needs input", function (q: string) {
  asks(this, "green", q);
});

Given(/^Green pushed "([^"]+)",? (?:and )?then asked the question "([^"]*)", and the item moved to Needs input$/, function (label: string, q: string) {
  const s = greenPushedRunning(this, label);
  asks(this, "green", q, "asked", { stageId: "green", sha: s });
});

Given("the next claim's Green, briefed with that answer, asked the question {string} and the item moved to Needs input", function (q: string) {
  asks(this, "green", q, "next");
});

Given("Green's commit {string} was pushed before the question, with CI on it still running", function (label: string) {
  const m = mine(this);
  const s = greenPushedRunning(this, label);
  const q = m.questions.at(-1);
  if (!q) return problem(this, "no question was asked before Green's commit was said to be pushed before it");
  q.pendingCi = { stageId: "green", sha: s };
  q.transition.body.question = { ...q.transition.body.question, pendingCi: q.pendingCi };
  m.stage = "green";
});

Given("Green's commit {string} failed CI at the check {string}, and the item went back to Green", function (label: string, check: string) {
  const m = mine(this);
  const s = pushCommit(this, label, "cell");
  m.ci.set(s, { status: "failed", check, url: FAILED_URL });
  const c = synthetic(this, "back to green", "green");
  for (const stage of ["green", "self-review"]) {
    const attempt = begun(this, c, stage);
    report1102(this, c, { stageId: stage, attempt, status: "passed" });
  }
  const ciFailure = { sha: s, checks: [{ name: check, url: FAILED_URL, failingTests: [] }] };
  const openPr = begun(this, c, "open-pr");
  report1102(this, c, { stageId: "open-pr", attempt: openPr, status: "failed", ciFailure, message: `CI failed on ${s}, the PR's head: the check "${check}" failed at ${FAILED_URL}.` });
  report1102(this, c, { stageId: "green", attempt: nextAttempt(m, "green"), status: "started", ciFailure });
  m.stage = "green";
});

Given("the PR addresser asked the question {string} at address, and the item moved to Needs input", function (q: string) {
  const m = mine(this);
  const run = cell(this);
  const c = pr128(this);
  // The review threads the item is at address on reach the addresser's brief.
  if (!c.personThreads.length) {
    const found = c.reviews.get(1)?.findings ?? [];
    const findings = found.length ? found : [{ path: "src/totals.ts", line: 12, body: SPLIT }];
    const key = `${REPO}#${run.prNumber}`;
    const list = c.host.reviewComments.get(key) ?? [];
    const comments = [...((run.context?.trustedComments as unknown[]) ?? [])];
    findings.forEach((f, i) => {
      const threadId = `RT-${i + 1}`;
      list.push({ threadId, path: f.path, line: f.line, author: BOT, body: f.body, submittedAt: iso(m.t - 3_600_000) });
      c.threads.push({ threadId, body: f.body, path: f.path, line: f.line });
      if (!c.raisedAt.has(f.body)) c.raisedAt.set(f.body, 1);
      comments.push({ threadId, path: f.path, line: f.line, author: BOT, body: f.body });
    });
    c.host.reviewComments.set(key, list);
    run.context = { ...run.context, trustedComments: comments };
    // That first review happened before the question, so the PR reviewer's next review in the run is its second.
    const done: AgentRecord = { stage: "pr-review", agent: "factory-pr-reviewer", prompt: "", mode: "cell", index: -1, head: "", originHead: "" };
    if (!c.reviewerCalls.length) c.reviewerCalls.push(done);
  }
  asks(this, "address", q);
});

Given("the owner answered {string} at {string}", function (answer: string, at: string) {
  const m = mine(this);
  const q = [...m.questions].reverse().find((x) => x.answeredAt === null);
  if (!q) return problem(this, `the owner answered "${answer}", but the item had no question waiting on an answer`);
  q.answer = answer;
  q.answeredAt = at;
  m.t = Math.max(m.t, Date.parse(at));
});

// ---- Givens: CI ----

Given("CI on {string} is still running when the next claim reads it", function (label: string) {
  const m = mine(this);
  const s = m.labels.get(label);
  if (!s) return problem(this, `no commit is labelled "${label}"`);
  m.ci.set(s, { ...(m.ci.get(s) ?? { check: "ci", url: RUNNING_URL }), status: "running" });
});

Given("CI then reported the check {string} failed on {string} at {string}", function (check: string, label: string, url: string) {
  const m = mine(this);
  const s = m.labels.get(label);
  if (!s) return problem(this, `no commit is labelled "${label}", so CI can't fail on it`);
  m.ci.set(s, { status: "failed", check, url });
});

Given("a person pushed {string} to the item's branch, which cancelled CI on {string}", function (label: string, waited: string) {
  const m = mine(this);
  pushCommit(this, label, "person");
  const s = m.labels.get(waited);
  if (!s) return problem(this, `no commit is labelled "${waited}", so its CI can't be cancelled`);
  m.ci.set(s, { status: "cancelled", check: "ci", url: m.ci.get(s)?.url ?? RUNNING_URL });
});

// ---- Givens: the agents ----

Given("Green's agent passes on its first attempt", function () {
  const m = mine(this);
  m.gateFailFirst = false;
  m.gateFailEvery = false;
});

Given("Green's agent fails its gate on its first attempt and passes on its second", function () {
  mine(this).gateFailFirst = true;
});

Given("Green's agent fails its gate on every attempt", function () {
  mine(this).gateFailEvery = true;
});

Given("Green has {int} retries", function (n: number) {
  cell(this).editSop = (sop: { stages: { id: string; retries?: number }[] }) => {
    const green = sop.stages.find((s) => s.id === "green");
    if (green) green.retries = n;
  };
});

Given("Green's commit after the retry fails CI at the check {string}", function (check: string) {
  mine(this).failAfterRetry = check;
});

Given("the PR addresser fails on its first attempt and passes on its second", function () {
  mine(this).addresserFailsLeft = 1;
});

Given("the PR addresser passes on its first attempt", function () {
  mine(this).addresserFailsLeft = 0;
});

Given("the PR reviewer found {string} on its next review", function (body: string) {
  const c = pr128(this);
  raise(c, c.reviewerCalls.length + 1, { path: "src/totals.ts", line: 20, body });
});

// ---- the claims ----

/** The claim ran no agent and ended on a stopped attempt whose `ciPending` names the commit, `label`'s when given. */
function ranNoAgentAndWaited(world: object, c: Claim, label?: string) {
  const m = mine(world);
  assert.equal(c.error, null, `claim ${c.n} failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  const ran = m.agents.filter((a) => a.claim === c.n);
  assert.deepEqual(ran.map((a) => `${a.stage}: ${a.agent ?? "Green"}`), [], `claim ${c.n} ran an agent`);
  const end = ending(c);
  assert.ok(end?.route === "/stage" && end.body.status === "stopped" && end.body.ciPending,
    `claim ${c.n} didn't end on a stopped attempt with ciPending; it ended on ${JSON.stringify(end?.body)}`);
  if (label !== undefined) assert.equal(end.body.ciPending.sha, sha(world, label), `claim ${c.n} waited on CI on another commit than "${label}"`);
}

Given("the next claim's cell ran from green, ran no agent, and ended while CI was still running", LONG, async function () {
  const c = await runClaim(this, "next");
  assert.equal(c.from, "green", `the next claim ran from ${c.from}, not from green`);
  ranNoAgentAndWaited(this, c);
});

Given("the next claim ran no agent and ended while CI on {string} was still running", LONG, async function (label: string) {
  ranNoAgentAndWaited(this, await runClaim(this, "next"), label);
});

Given("the next {int} claims each ran no agent and ended while CI on {string} was still running", LONG, async function (n: number, label: string) {
  for (let i = 0; i < n; i++) ranNoAgentAndWaited(this, await runClaim(this, "next"), label);
});

Given("the next claim's Green was briefed with that answer, passed, and pushed {string}", LONG, async function (label: string) {
  const m = mine(this);
  const answer = [...m.questions].filter((q) => q.answeredAt).sort((a, b) => Date.parse(b.answeredAt!) - Date.parse(a.answeredAt!))[0]?.answer;
  assert.ok(answer, "no question was answered before the next claim");
  m.labelGreen = label;
  const c = await runClaim(this, "next");
  assert.equal(c.error, null, `claim ${c.n} failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  const briefs = m.agents.filter((a) => a.claim === c.n && a.stage === "green" && !a.agent);
  assert.ok(briefs.length > 0, `Green's agent never ran in claim ${c.n}`);
  assert.ok(briefs[0].prompt.includes(answer), `Green's brief in claim ${c.n} doesn't hold the answer "${answer}"`);
  assert.ok(c.calls.some((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status === "passed"), `Green didn't pass in claim ${c.n}`);
  const s = sha(this, label);
  const origin = cell(this).origin;
  assert.doesNotThrow(() => git(origin, "merge-base", "--is-ancestor", s, BRANCH), `"${label}" (${short(s)}) wasn't pushed to ${BRANCH}`);
});

When(/^the claim after (that|those) runs from green$/, LONG, async function (which: string) {
  const label = `after ${which}`;
  mine(this).whenGroup = label;
  await claims(this, label);
});

/** Steps PBI 423, 550 and 941 own hand #1102's scenarios to these. */
export const pbi1102 = {
  active(world: object): boolean {
    return !!(world as World).pbi1102;
  },
  /** "The next claim's cell runs from <stage>". */
  async nextClaim(world: object, _stage: string) {
    mine(world).whenGroup = "next";
    await claims(world, "next");
  },
  /** "Green pushed <c> and ended its claim while CI on it was still running": a claim from green, under `ci: ci`. */
  async greenPushedAndEnded(world: object, label: string) {
    const m = mine(world);
    cell(world).dod = CI_DOD;
    m.labelGreen = label;
    await runClaim(world, "pushed");
  },
  /** "CI on <c> stayed pending for 60 minutes, and the item moved to Needs input with the pending-CI question about <c>". */
  async pendingCiQuestion(world: object, label: string) {
    const m = mine(world);
    if (!m.labels.has(label)) problem(world, `no commit is labelled "${label}", so no claim can wait on CI on it`);
    await runClaim(world, "waited", true);
  },
};

// ---- Thens ----

function settledRun(world: object): Mine {
  const m = mine(world);
  assert.deepEqual(m.problems, [], `the scenario's setup went wrong:\n${m.problems.join("\n")}`);
  return m;
}

function claimsOf(world: object, which: string): number[] {
  const m = settledRun(world);
  const label = which === "the next claim" ? "next" : which === "the claim after that" ? "after that" : which;
  const ns = m.groups.get(label) ?? [];
  assert.ok(ns.length > 0, `${which} never ran`);
  return ns;
}

function whenClaims(world: object): number[] {
  const m = settledRun(world);
  assert.ok(m.whenGroup, "no claim ran in the scenario's When");
  return claimsOf(world, m.whenGroup);
}

/** Green's attempts in those claims: each green attempt in which Green's agent ran, with its calls. */
function greenAttempts(world: object, ns: number[]): { claim: number; attempt: number; calls: AgentRec[] }[] {
  const m = mine(world);
  const out: { claim: number; attempt: number; calls: AgentRec[] }[] = [];
  for (const a of m.agents.filter((x) => x.stage === "green" && ns.includes(x.claim))) {
    const at = out.find((o) => o.claim === a.claim && o.attempt === a.attempt);
    if (at) at.calls.push(a);
    else out.push({ claim: a.claim, attempt: a.attempt, calls: [a] });
  }
  return out;
}

function addresserAttempts(world: object, ns: number[]): { claim: number; stage: string; attempt: number; calls: AgentRec[] }[] {
  const m = mine(world);
  const out: { claim: number; stage: string; attempt: number; calls: AgentRec[] }[] = [];
  for (const a of m.agents.filter((x) => x.agent === ADDRESSER && ns.includes(x.claim))) {
    const at = out.find((o) => o.claim === a.claim && o.stage === a.stage && o.attempt === a.attempt);
    if (at) at.calls.push(a);
    else out.push({ claim: a.claim, stage: a.stage, attempt: a.attempt, calls: [a] });
  }
  return out;
}

function nth<T>(list: T[], n: number, what: string): T {
  const x = list[n - 1];
  assert.ok(x, `${what} ${n} never ran; ${list.length} did`);
  return x;
}

function ended(world: object, claim: number, stage: string, attempt: number): Record<string, any> {
  const c = mine(world).claims.find((x) => x.n === claim);
  assert.ok(c, `no claim ${claim}`);
  const r = c.calls.filter((x) => x.route === "/stage" && x.body.stageId === stage && Number(x.body.attempt) === attempt && x.body.status !== "started").at(-1);
  assert.ok(r, `${stage} attempt ${attempt} in claim ${claim} never ended`);
  return r.body;
}

const what = (kind: string, text: string) => `the ${kind} "${text}"`;
const excerpt = (prompt: string) => (prompt.length > 1500 ? `${prompt.slice(0, 1500)}\n[...]` : prompt);

function holds(prompt: string, kind: string, text: string, want: boolean, whose: string) {
  const has = prompt.includes(text);
  if (want) assert.ok(has, `${whose} doesn't hold ${what(kind, text)}. It was:\n${excerpt(prompt)}`);
  else assert.ok(!has, `${whose} holds ${what(kind, text)}`);
}

function lastGreenBrief(world: object): string {
  const ns = whenClaims(world);
  const a = greenAttempts(world, ns).at(-1);
  assert.ok(a, "Green's agent never ran in the claims the scenario's When ran");
  return a.calls.at(-1)!.prompt;
}

function lastAddresserBrief(world: object): string {
  const ns = whenClaims(world);
  const a = addresserAttempts(world, ns).at(-1);
  assert.ok(a, "the PR addresser never ran in the claims the scenario's When ran");
  return a.calls.at(-1)!.prompt;
}

Then(/^Green's brief (holds|doesn't hold) the (question|answer) "([^"]*)"$/, function (h: string, kind: string, text: string) {
  holds(lastGreenBrief(this), kind, text, h === "holds", "Green's brief");
});

Then("Green's brief holds the pending-CI question about {string}", function (label: string) {
  const s = sha(this, label);
  holds(lastGreenBrief(this), "pending-CI question about", `CI on ${s} stayed pending`, true, "Green's brief");
});

Then(/^Green ran (\d+) attempts? in the next claim$/, function (n: string) {
  const got = greenAttempts(this, claimsOf(this, "the next claim"));
  assert.equal(got.length, Number(n), `Green ran ${got.length} attempts in the next claim`);
});

Then(/^the brief of Green's attempt (\d+) in (the next claim|the claim after that) (holds|doesn't hold) the (question|answer) "([^"]*)"$/,
  function (n: string, which: string, h: string, kind: string, text: string) {
    const a = nth(greenAttempts(this, claimsOf(this, which)), Number(n), `Green's attempt in ${which}`);
    holds(a.calls.at(-1)!.prompt, kind, text, h === "holds", `the brief of Green's attempt ${n} in ${which}`);
  });

Then("the brief of each of Green's {int} attempts in the next claim holds the answer {string}", function (n: number, text: string) {
  const got = greenAttempts(this, claimsOf(this, "the next claim"));
  assert.equal(got.length, n, `Green ran ${got.length} attempts in the next claim`);
  got.forEach((a, i) => holds(a.calls.at(-1)!.prompt, "answer", text, true, `the brief of Green's attempt ${i + 1} in the next claim`));
});

Then("Green's agent ran in the claim after that", function () {
  const got = greenAttempts(this, claimsOf(this, "the claim after that"));
  assert.ok(got.length > 0, "Green's agent didn't run in the claim after that");
});

Then("Green started afresh at {string}", function (label: string) {
  const ns = whenClaims(this);
  const m = mine(this);
  const first = greenAttempts(this, ns)[0];
  assert.ok(first, "Green's agent never ran in the claims the scenario's When ran");
  assert.equal(short(first.calls[0].head), short(sha(this, label)), `Green's agent began at ${short(first.calls[0].head)}, not at ${label}`);
  const c = m.claims.find((x) => x.n === first.claim)!;
  const wait = c.context?.ciWait as { stageId?: string; sha?: string } | undefined;
  assert.ok(wait?.stageId !== "green", `the claim in which Green's agent began took up a CI wait at green on ${short(String(wait?.sha))}`);
});

Then("the brief of the Green that passed holds the answer {string}", function (text: string) {
  const m = settledRun(this);
  const before = whenClaims(this)[0];
  let found: { claim: number; attempt: number } | null = null;
  for (const c of m.claims.filter((x) => x.n < before && !x.synthetic)) {
    for (const x of c.calls) if (x.route === "/stage" && x.body.stageId === "green" && x.body.status === "passed") found = { claim: c.n, attempt: Number(x.body.attempt) };
  }
  assert.ok(found, "no Green attempt passed before the claim after that");
  const a = greenAttempts(this, [found.claim]).find((x) => x.attempt === found!.attempt);
  assert.ok(a, `Green's agent didn't run in the green attempt ${found.attempt} that passed`);
  holds(a.calls.at(-1)!.prompt, "answer", text, true, "the brief of the Green that passed");
});

Then(/^the brief of the Green in the claim after that doesn't hold the (question|answer) "([^"]*)"$/, function (kind: string, text: string) {
  const got = greenAttempts(this, claimsOf(this, "the claim after that"));
  assert.ok(got.length > 0, "Green's agent didn't run in the claim after that");
  got.forEach((a) => a.calls.forEach((c) => holds(c.prompt, kind, text, false, `the brief of Green's attempt ${a.attempt} in the claim after that`)));
});

Then(/^the PR addresser's brief (holds|doesn't hold) the (question|answer) "([^"]*)"$/, function (h: string, kind: string, text: string) {
  holds(lastAddresserBrief(this), kind, text, h === "holds", "the PR addresser's brief");
});

Then("the PR addresser's brief names the thread {string}", function (body: string) {
  holds(lastAddresserBrief(this), "thread", body, true, "the PR addresser's brief");
});

Then(/^the brief of the PR addresser's attempt (\d+) in the next claim holds the (question|answer) "([^"]*)"$/, function (n: string, kind: string, text: string) {
  const a = nth(addresserAttempts(this, claimsOf(this, "the next claim")), Number(n), "the PR addresser's attempt in the next claim");
  holds(a.calls.at(-1)!.prompt, kind, text, true, `the brief of the PR addresser's attempt ${n} in the next claim`);
});

// ---- Thens: the recorded messages ----

function sentences(message: string): string[] {
  return message.split(/\n+|(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

function saysAnswer(message: string): boolean {
  return sentences(message).some((s) => /\bbrief/i.test(s) && /\banswer/i.test(s));
}

function givesTime(message: string, at: string): boolean {
  const t = Date.parse(at);
  return [at, iso(t), iso(t).replace(".000Z", "Z")].some((x) => message.includes(x));
}

function greenMessage(world: object, n: string, which: string): string {
  const a = nth(greenAttempts(world, claimsOf(world, which)), Number(n), `Green's attempt in ${which}`);
  return String(ended(world, a.claim, "green", a.attempt).message ?? "");
}

const ORD: Record<string, number> = { first: 1, second: 2, third: 3 };

function addresserMessage(world: object, which: string): string {
  const a = nth(addresserAttempts(world, claimsOf(world, "the next claim")), ORD[which], "the PR addresser's attempt in the next claim");
  return String(ended(world, a.claim, a.stage, a.attempt).message ?? "");
}

Then(/^the message recorded for Green's attempt (\d+) in (the next claim|the claim after that) says its brief carried the owner's answer$/, function (n: string, which: string) {
  const msg = greenMessage(this, n, which);
  assert.ok(saysAnswer(msg), `the message recorded for Green's attempt ${n} in ${which} doesn't say its brief carried the owner's answer: ${JSON.stringify(msg)}`);
});

Then(/^the message recorded for Green's attempt (\d+) in (the next claim|the claim after that) gives the answer's time "([^"]+)"$/, function (n: string, which: string, at: string) {
  const msg = greenMessage(this, n, which);
  assert.ok(givesTime(msg, at), `the message recorded for Green's attempt ${n} in ${which} doesn't give the answer's time ${at}: ${JSON.stringify(msg)}`);
});

Then(/^the message recorded for Green's attempt (\d+) in (the next claim|the claim after that) doesn't give the time "([^"]+)"$/, function (n: string, which: string, at: string) {
  const msg = greenMessage(this, n, which);
  assert.ok(!givesTime(msg, at), `the message recorded for Green's attempt ${n} in ${which} gives the time ${at}: ${JSON.stringify(msg)}`);
});

Then(/^the message recorded for the PR addresser's (first|second) attempt in the next claim gives the answer's time "([^"]+)"$/, function (which: string, at: string) {
  const msg = addresserMessage(this, which);
  assert.ok(givesTime(msg, at), `the message recorded for the PR addresser's ${which} attempt doesn't give the answer's time ${at}: ${JSON.stringify(msg)}`);
});

Then(/^the message recorded for the PR addresser's (first|second) attempt in the next claim doesn't say its brief carried an answer$/, function (which: string) {
  const msg = addresserMessage(this, which);
  assert.ok(!saysAnswer(msg), `the message recorded for the PR addresser's ${which} attempt says its brief carried an answer: ${JSON.stringify(msg)}`);
});
