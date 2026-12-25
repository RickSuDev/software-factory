// Step definitions for features/pbi-1053-ci-rerun-not-listed-yet-is-not-passed.feature.
//
// Every scenario runs PBI 550's cell harness (pbi-550.steps.ts), whose hooks run for @pbi-1053 too: PBI 18's engine
// from the Background's run, PBI 389's gate commands, Green's commit labels and Definition of Done lines, the fake npm
// whose log tells which commands the cell ran, the fake clock, the scripted Green agent, "Green pushed <c> and ended
// its claim while CI on it was still running", "the next claim's cell runs from green" (PBI 423's runNextClaim), and
// the Thens on the commands the cell ran, the green attempt, Green's agent and brief, the Definition of Done and the
// gate's lines. CI on a commit no step names passes, as PBI 128's fake repo host has it, which goes on the run here,
// since this feature's Background doesn't say "CI passes on every commit unless a scenario says otherwise". On top:
//
// - CI on the commit the Background says failed. Its check failed at the URL given, with a job log in cucumber-js's
//   summary that names the failing scenario under `Failed scenarios:`, and any check a step says passed on it passed
//   at its URL. Until the factory asks for the failed check's re-run, `/checks` answers failure with the failed check's
//   name, URL and log, `ciChecks` names every check with its conclusion, URL and failing tests (read from the log by
//   core's failingTests), and `pendingChecks` names none. In the first claim of a scenario that says Green pushed the
//   commit and ended its claim while CI on it still ran, CI on it is PBI 550's, running.
// - Re-runs. The cell API's `rerunFailedChecks(sha, checks)` takes every check it's asked to re-run, and is recorded as
//   a "/rerun-checks" call with the commit and the checks, as PBI 233's are, so PBI 233's "the factory re-ran the
//   check" counts it, across every claim of the run.
// - "The repo host lists no check run (only the check <c>) on <commit> when the cell (the first claim) reads CI after
//   asking for the re-run of the check <r>": once the re-run of <r> on the commit is asked for, the repo host lists no
//   check run of <r> on it at all, in any claim (in the first claim), and of the other checks only <c>. `/checks`
//   answers as the cell API does on what the host lists: success when a listed check passed and none failed or runs,
//   and `none` when it lists no check run, as it answers for a commit first asked about more than 10 minutes before.
//   `ciChecks` names only the listed checks, and `pendingChecks` names none, since no listed check runs. A safety stop
//   fails the cell after 300 reads of CI on the commit.
// - "By the next claim the re-run of <r> has passed (has failed again) on <commit> at <url>": from the next claim on,
//   the re-run's check run is listed at <url>, passed (failed, with the scenario named failing in its job log).
// - PBI 292's, PBI 233's and #974's steps read commits by PBI 292's labels, so before each step every commit PBI 389
//   labels is given PBI 292's label too, by its sha.
// - "The green attempt" is the green attempt of the claim during which the factory asked for the re-run of a check on
//   the commit: the ended green report whose attempt started before that "/rerun-checks" call and ended after it. Its
//   message is that report's message. A message says something of a check when one of its sentences (or lines), as
//   PBI 233 splits them, names the check as a word of its own and:
//   - "says the re-run of <c> on <commit> hadn't finished when CI was read": says "re-run" or "re-ran", holds the
//     commit's first 7 characters, and says it hadn't (had not, hasn't, has not) finished, or not yet finished, or is
//     still running;
//   - "says <c> passed on the re-run (on <commit>)": says "re-run" or "re-ran", and "pass"; with a commit, the
//     message holds the commit's first 7 characters too.
//   The message "says Green's gate ran in the cell" when a sentence names the gate, then says it ran (runs, run) in
//   the cell, as "so Green's gate ran in the cell", and doesn't say the gate didn't, doesn't, won't, never or wasn't.
// - The cell "ended its (first) claim (the next claim ended) while the re-run of <r> on <commit> was still running"
//   (#974's steps, which hand over to this file) when that claim's last ending report (a transition, an ended attempt
//   or a release) is a stopped attempt with `ciPending` naming the commit and a time it began waiting, the factory had
//   asked for the re-run of <r> on the commit by then, and the repo host listed no check run of <r> on it in that claim.
// - "In the next claim the factory asked for no re-run" (#974's, handed over): the next claim made no "/rerun-checks" call.
// - "No Green gate line names <url>": no green report in the run has a gate line whose reason holds <url>.
// - "That attempt" is the one ended attempt in the run whose message says CI failed on the commit, as PBI 292 reads it.
//   It "is the next claim's green attempt, and it counts against the stage's retries" when it's a green report the
//   next claim made, and it ended failed or handed a retry on.
// - "In the next claim the cell didn't run <c> at <commit>": PBI 550's fake npm logged no run of <c> outside Red in the
//   next claim at that commit.
//
// Given and When only set up and record. Every assertion is in a Then.
import { Before, BeforeStep, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import type { CiCheck } from "../../src/adapters/types.ts";
import { failingTests } from "../../src/core/failing-tests.ts";
import { ctx as pr128 } from "./pbi-128.steps.ts";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";
import { RERUN_WORD, sentences } from "./pbi-233.steps.ts";
import { ctx as ci292, namesWord, saysFailedOn } from "./pbi-292.steps.ts";
import { nextClaim } from "./pbi-423.steps.ts";
import { greenAttemptOnCi, m389, mine as p550, prepare as prepare550 } from "./pbi-550.steps.ts";

const BRANCH = "factory/pbi-482-r1";
const RERUN = "/rerun-checks";
const MAX_READS = 300;
const re = (s: string) => new RegExp(`^${s}$`);
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const short = (sha: string) => sha.slice(0, 7);

type Call = CellCtx["calls"][number];
type Failed = { label: string; check: string; url: string; scenario: string };
type Listed = { label: string; check: string; url: string };
type Unlisted = { label: string; check: string; only: string[]; scope: "every" | "first" };
type Later = { label: string; check: string; passed: boolean; url: string; scenario: string | null };
type Ask = { claim: number; sha: string; checks: string[] };
type Mine = {
  failed: Failed | null;
  passed: Listed[];
  unlisted: Unlisted | null;
  later: Later | null;
  asks: Ask[];
  reads: number;
  installedOn: CellCtx | null;
  wrapped: Pick<CellCtx, "checks" | "apiExtra"> | null;
};

function mine(world: object): Mine {
  const w = world as { pbi1053?: Mine };
  assert.ok(w.pbi1053, "this isn't a #1053 scenario");
  return w.pbi1053;
}

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

function settled(c: CellCtx) {
  assert.equal(c.error, null, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
}

Before({ tags: "@pbi-1053" }, function () {
  (this as { pbi1053?: Mine }).pbi1053 = { failed: null, passed: [], unlisted: null, later: null, asks: [], reads: 0, installedOn: null, wrapped: null };
});

// ---- CI on the commit that failed ----

function labelOf(world: object, sha: string): string | null {
  for (const [label, s] of m389(world).labels) if (s === sha) return label;
  return null;
}

function sha389(world: object, label: string): string {
  const s = m389(world).labels.get(label);
  assert.ok(s, `no commit was made as "${label}"; the commits made were ${JSON.stringify([...m389(world).labels.keys()])}`);
  return s;
}

/** A failed check run's job log, as GitHub Actions keeps cucumber-js's output. */
function jobLog(scenario: string): string {
  return [
    "##[group]Run npm run bdd", `Scenario: ${scenario} # features/widgets.feature:10`, "  ✖ Then it holds", "##[endgroup]",
    "Failed scenarios:", `  1) ${scenario} # features/widgets.feature:10`, "", "1 scenarios (1 failed)",
    "##[error]Process completed with exit code 1.",
  ].join("\n") + "\n";
}

const asked = (m: Mine, sha: string, check: string) => m.asks.some((a) => a.sha === sha && a.checks.includes(check));

/** Whether the repo host lists no check run of the re-run check on `sha` in this claim. */
function unlistedNow(world: object, sha: string): boolean {
  const m = mine(world);
  const u = m.unlisted;
  if (!u || !m.failed || labelOf(world, sha) !== u.label || !asked(m, sha, u.check)) return false;
  if (u.scope === "every") return true;
  return p550(world).claim === 1 || !m.later;
}

/** The checks the repo host lists on `sha` now, or null when it's a commit this file doesn't say CI on. */
function listed(world: object, sha: string): CiCheck[] | null {
  const m = mine(world);
  const f = m.failed;
  if (!f) return null;
  const label = labelOf(world, sha);
  if (label !== f.label) return null;
  const p = p550(world);
  // The first claim's CI wait, as PBI 550 has it, when a step says Green ended its claim while CI on it still ran.
  if (p.pushed === label && p.claim === 1) return null;
  const at = new Date(p.t).toISOString();
  const others: CiCheck[] = m.passed.filter((x) => x.label === label)
    .map((x) => ({ name: x.check, conclusion: "success", url: x.url, failingTests: [], completedAt: at }));
  if (!asked(m, sha, f.check)) {
    return [...others, { name: f.check, conclusion: "failure", url: f.url, failingTests: failingTests(jobLog(f.scenario)), completedAt: at }];
  }
  if (unlistedNow(world, sha)) return others.filter((x) => m.unlisted!.only.includes(x.name));
  const l = m.later;
  if (!l || l.label !== label) return others;
  const rerun: CiCheck = l.passed
    ? { name: l.check, conclusion: "success", url: l.url, failingTests: [], completedAt: at }
    : { name: l.check, conclusion: "failure", url: l.url, failingTests: failingTests(jobLog(l.scenario ?? "")), completedAt: at };
  return [...others, rerun];
}

function logOf(world: object, check: CiCheck): string {
  const m = mine(world);
  const scenario = m.later && check.url === m.later.url ? m.later.scenario : m.failed?.scenario;
  return jobLog(scenario ?? "");
}

/** Lays this file's CI and re-runs over PBI 550's, once per run. */
function installMine(world: object) {
  const m = mine(world);
  const c = cell(world);
  if (m.installedOn !== c) {
    m.installedOn = c;
    const inner = c.checks!;
    const extra = c.apiExtra ?? {};
    const innerCi = extra.ciChecks as ((sha: string) => Promise<CiCheck[]>) | undefined;
    const innerPending = extra.pendingChecks as ((sha: string) => Promise<string[]>) | undefined;
    const checks = (async (sha: string) => {
      const list = listed(world, sha);
      if (!list) return inner(sha);
      if (++m.reads > MAX_READS) throw new Error(`CI on ${short(sha)} was read ${m.reads} times: the cell never stopped reading it`);
      const failed = list.filter((x) => x.conclusion === "failure");
      const status = failed.length ? "failure" : list.some((x) => x.conclusion === "pending") ? "pending" : list.length ? "success" : "none";
      // PBI 550's record of CI reads, which its Thens on the green attempt read.
      const p = p550(world);
      p.reads.push({ claim: p.claim, sha, stage: c.stage, at: p.t, status, origin: git(c.root, "--git-dir", c.origin, "rev-parse", BRANCH), index: c.calls.length - 1 });
      return { status, failedChecks: failed.map((x) => ({ name: x.name, url: x.url, log: logOf(world, x) })) };
    }) as unknown as CellCtx["checks"];
    const apiExtra: Record<string, unknown> = {
      ...extra,
      async ciChecks(sha: string): Promise<CiCheck[] | null> {
        const list = listed(world, sha);
        // The GitHub repo host answers null, not [], when the commit lists no check run.
        if (list) return list.length ? list : null;
        return innerCi ? innerCi(sha) : [];
      },
      async pendingChecks(sha: string): Promise<string[]> {
        const list = listed(world, sha);
        if (list) return list.filter((x) => x.conclusion === "pending").map((x) => x.name);
        return innerPending ? innerPending(sha) : [];
      },
      async rerunFailedChecks(sha: string, names: string[]) {
        c.calls.push({ route: RERUN, body: { sha, checks: [...names], refused: false }, at: p550(world).t });
        m.asks.push({ claim: p550(world).claim, sha, checks: [...names] });
        return { rerun: [...names], refused: [] };
      },
    };
    m.wrapped = { checks, apiExtra };
  }
  Object.assign(c, m.wrapped);
}

BeforeStep({ tags: "@pbi-1053" }, function ({ pickleStep }) {
  const w = this as { pbi18?: unknown; pbi128?: unknown };
  if (!w.pbi18) return;
  // PBI 128's fake repo host passes CI on a commit no step names, and PBI 550's CI lays over it.
  if (!w.pbi128) pr128(this);
  // PBI 292's, PBI 233's and #974's steps read commits by PBI 292's labels.
  const roles = ci292(this).roles;
  for (const [label, sha] of m389(this).labels) if (!roles.has(label)) roles.set(label, { kind: "sha", sha });
  const text = pickleStep.text;
  if (text === "the cell runs" || text.startsWith("Green pushed ") || text.startsWith("the next claim's cell runs from")) {
    prepare550(this);
    installMine(this);
  }
});

// ---- Givens ----

Given("CI reports the check {string} failed on {string} at {string}, failing the scenario {string}", function (check: string, label: string, url: string, scenario: string) {
  mine(this).failed = { label, check, url, scenario };
});

Given("the check {string} passed on {string} at {string}", function (check: string, label: string, url: string) {
  mine(this).passed.push({ label, check, url });
});

Given(re(`the repo host lists (?:no check run|only the check "([^"]+)") on "([^"]+)" when the (cell|first claim) reads CI after asking for the re-run of the check "([^"]+)"`),
  function (only: string | undefined, label: string, when: string, check: string) {
    mine(this).unlisted = { label, check, only: only ? [only] : [], scope: when === "cell" ? "every" : "first" };
  });

Given("by the next claim the re-run of the check {string} has passed on {string} at {string}", function (check: string, label: string, url: string) {
  mine(this).later = { label, check, passed: true, url, scenario: null };
});

Given("by the next claim the re-run of the check {string} has failed again on {string} at {string}, failing the scenario {string}",
  function (check: string, label: string, url: string, scenario: string) {
    mine(this).later = { label, check, passed: false, url, scenario };
  });

// ---- Thens: the green attempt's message ----

/** Every report the run made, earlier claims first. */
const allCalls = (c: CellCtx): Call[] => [...(c.earlierCalls ?? []), ...c.calls];

/** The ended report of the green attempt during which the factory asked for the re-run of a check on the commit. */
function greenAttempt(world: object, label: string): Record<string, any> {
  const c = cell(world);
  settled(c);
  const sha = sha389(world, label);
  const calls = c.calls;
  const ask = calls.findIndex((x) => x.route === RERUN && x.body.sha === sha);
  assert.ok(ask >= 0, `the factory asked for no re-run on ${short(sha)} in the claim: it asked for ${allCalls(c).filter((x) => x.route === RERUN).map((x) => short(String(x.body.sha))).join(", ") || "none"}`);
  const started = calls.slice(0, ask).filter((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status === "started").at(-1);
  assert.ok(started, `no green attempt had started when the factory asked for the re-run on ${short(sha)}`);
  const ended = calls.slice(ask).find((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status !== "started" && x.body.attempt === started.body.attempt);
  assert.ok(ended, `the green attempt ${started.body.attempt} that asked for the re-run on ${short(sha)} never ended`);
  return ended.body;
}

const GATE_RAN_IN_CELL = /\bgate\b[^.]*?\b(ran|runs|run)\b[^.]*?\bin the cell\b/i;
const GATE_DIDNT_RUN = /\bgate\b\s+(didn't|did not|doesn't|does not|won't|will not|never|wasn't|was not|isn't|is not)\b/i;
const HADNT_FINISHED = /\b(hadn't|had not|hasn't|has not|not yet)\s+(yet\s+)?finished\b|\bstill running\b/i;
const saysPassedOnRerun = (s: string, check: string) => namesWord(s, check) && RERUN_WORD.test(s) && /pass/i.test(s);

Then("the green attempt's message says the re-run of the check {string} on {string} hadn't finished when CI was read", function (check: string, label: string) {
  const b = greenAttempt(this, label);
  const msg = String(b.message ?? "");
  const sha = short(sha389(this, label));
  const said = sentences(msg).some((s) => namesWord(s, check) && RERUN_WORD.test(s) && s.includes(sha) && HADNT_FINISHED.test(s));
  assert.ok(said, `the green attempt ${b.attempt}, which ended ${b.status}, doesn't say the re-run of the check "${check}" on ${sha} hadn't finished when CI was read: ${msg}`);
});

Then("the green attempt's message doesn't say the check {string} passed on the re-run", function (check: string) {
  const label = m389(this).greenLabel;
  assert.ok(label, "no step named Green's commit");
  const b = greenAttempt(this, label);
  const msg = String(b.message ?? "");
  const saying = sentences(msg).filter((s) => saysPassedOnRerun(s, check));
  assert.deepEqual(saying, [], `the green attempt ${b.attempt} says the check "${check}" passed on the re-run: ${msg}`);
});

Then("the green attempt's message doesn't say Green's gate ran in the cell", function () {
  const label = m389(this).greenLabel;
  assert.ok(label, "no step named Green's commit");
  // #1175's green attempt is PBI 550's, the one that ended to wait for CI, with no re-run asked for.
  const b = (this as { pbi1175?: unknown }).pbi1175 ? greenAttemptOnCi(this) : greenAttempt(this, label);
  const msg = String(b.message ?? "");
  const saying = sentences(msg).filter((s) => GATE_RAN_IN_CELL.test(s) && !GATE_DIDNT_RUN.test(s));
  assert.deepEqual(saying, [], `the green attempt ${b.attempt} says Green's gate ran in the cell: ${msg}`);
});

Then("no attempt in the run says the check {string} passed on the re-run on {string}", function (check: string, label: string) {
  const c = cell(this);
  settled(c);
  const sha = short(sha389(this, label));
  const saying = allCalls(c).filter((x) => x.route === "/stage" && x.body.status !== "started")
    .map((x) => ({ stage: String(x.body.stageId), attempt: x.body.attempt, message: String(x.body.message ?? "") }))
    .filter((a) => a.message.includes(sha) && sentences(a.message).some((s) => saysPassedOnRerun(s, check)));
  assert.deepEqual(saying, [], `attempts say the check "${check}" passed on the re-run on ${sha}`);
});

// ---- Thens: the gate's lines ----

Then("no Green gate line names {string}", function (url: string) {
  const c = cell(this);
  settled(c);
  const naming = allCalls(c).filter((x) => x.route === "/stage" && x.body.stageId === "green")
    .flatMap((x) => ((x.body.gate ?? []) as { line?: string; reason?: string }[]).map((g) => ({ attempt: x.body.attempt, ...g })))
    .filter((g) => String(g.reason ?? "").includes(url));
  assert.deepEqual(naming, [], `Green's gate lines name ${url}`);
});

// ---- Thens: the charged failure ----

Then("that attempt is the next claim's green attempt, and it counts against the stage's retries", function () {
  const next = nextClaim(this).calls;
  const c = cell(this);
  const label = mine(this).failed?.label;
  assert.ok(label, "no step said CI failed on a commit");
  const sha = sha389(this, label);
  const saying = allCalls(c).filter((x) => x.route === "/stage" && x.body.status !== "started" && saysFailedOn(String(x.body.message ?? ""), sha));
  assert.equal(saying.length, 1, `${saying.length} attempts say CI failed on ${short(sha)}: ${JSON.stringify(saying.map((x) => x.body))}`);
  const b = saying[0].body;
  assert.equal(b.stageId, "green", `that attempt is ${b.stageId} ${b.attempt}`);
  assert.ok(next.some((x) => x.body === b), "that attempt ended in the first claim, not the next");
  assert.ok(b.status === "failed" || b.retryCarry !== undefined, `that attempt ended ${b.status} with no retry carried, so it doesn't count against the stage's retries`);
});

// ---- Thens: what the next claim ran ----

/** How PBI 550's fake npm logs a command: npm's arguments lose their quotes on the way in. */
const key = (cmd: string) => cmd.replace(/\\"/g, '"').trim().replace(/["']/g, "").replace(/\s+/g, " ");

Then("in the next claim the cell didn't run {string} at {string}", function (cmd: string, label: string) {
  nextClaim(this);
  const sha = sha389(this, label);
  const f = m389(this).logFile;
  const runs = (f && existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean) : [])
    .map((l) => JSON.parse(l) as { cmd: string; head: string; stage: string; claim: number })
    .filter((r) => r.claim === 2 && r.stage !== "red" && r.cmd === key(cmd) && r.head === sha);
  assert.deepEqual(runs.map((r) => `${r.cmd} at ${short(r.head)} in ${r.stage}`), [], `in the next claim the cell ran "${cmd}" at ${short(sha)}`);
});

// ---- what #974's shared Thens hand over to ----

export const pbi1053 = {
  active: (world: object) => (world as { pbi1053?: Mine }).pbi1053 !== undefined,
  /** The claim's last ending report is a stopped attempt with ciPending for the commit, after the re-run was asked for and while its check run wasn't listed. */
  endedOnRerun(world: object, which: "only" | "first" | "next", label: string, check: string) {
    const c = cell(world);
    const first = (world as { pbi315?: { first?: { calls: Call[]; error: unknown } | null } }).pbi315?.first;
    const claim = which === "next" ? { calls: nextClaim(world).calls, error: null, n: 2, what: "the next claim" }
      : which === "first" && first ? { calls: first.calls, error: first.error, n: 1, what: "the first claim" }
        : { calls: c.calls, error: c.error, n: p550(world).claim, what: "the claim" };
    assert.equal(claim.error, null, `${claim.what}'s cell failed: ${claim.error instanceof Error ? claim.error.stack : String(claim.error)}`);
    const sha = sha389(world, label);
    const ends = claim.calls.filter((x) => x.route === "/transition" || x.route === "/release" || (x.route === "/stage" && x.body.status !== "started"));
    const last = ends.at(-1);
    const describe = !last ? "it made no ending report"
      : last.route === "/stage" ? `its last ending report was ${last.body.stageId} ${last.body.attempt} ${last.body.status}: ${String(last.body.message ?? "").slice(0, 400)}`
        : `its last ending report was ${last.route} ${last.body.event ?? ""}${last.body.question ? `, asking "${String(last.body.question.body ?? last.body.question).slice(0, 400)}"` : ""}`;
    assert.ok(last && last.route === "/stage" && last.body.status === "stopped" && last.body.ciPending, `${claim.what} didn't end through ci_pending: ${describe}`);
    assert.equal(last.body.ciPending.sha, sha, `${claim.what} ended through ci_pending on ${String(last.body.ciPending.sha)}, not ${short(sha)}`);
    assert.ok(typeof last.body.ciPending.since === "string" && !Number.isNaN(Date.parse(last.body.ciPending.since)),
      `the stopped attempt doesn't say when the stage began waiting on CI: ${JSON.stringify(last.body.ciPending)}`);
    const m = mine(world);
    assert.ok(m.asks.some((a) => a.sha === sha && a.claim <= claim.n && a.checks.includes(check)), `the factory hadn't asked for the re-run of the check "${check}" on ${short(sha)} when ${claim.what} ended`);
    const u = m.unlisted;
    assert.ok(u && u.label === label && u.check === check && (u.scope === "every" || claim.n === 1),
      `the repo host listed the re-run of the check "${check}" on ${short(sha)} in ${claim.what}`);
  },
  /** The next claim made no request to re-run checks. */
  noRerunInNext(world: object) {
    const asked = nextClaim(world).calls.filter((x) => x.route === RERUN).map((x) => x.body);
    assert.deepEqual(asked, [], "the next claim asked GitHub to re-run checks");
  },
};
