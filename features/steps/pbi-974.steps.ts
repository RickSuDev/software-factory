// Step definitions for features/pbi-974-ci-rerun-ends-claim-through-ci-pending.feature.
//
// The cell scenarios run the engine through PBI 18's harness, with PBI 128's fake repo host, PR reviewer and PR
// addresser, PBI 130's person's thread, PBI 292's CI by commit and by check, PBI 233's re-runs with PBI 420's refusals
// on them, and PBI 515's fake clock, running checks, first claim and next claim (PBI 423's), all put on the run just
// before each claim runs, as PBI 515's own scenarios have them. On top of them:
//
// - What a re-run check reports. Once the factory asked GitHub to re-run a check on a commit, CI on that commit reports
//   the check as the scenario says, by PBI 515's clock and by claim, through PBI 233's re-runs (overlayReruns):
//   - "still running whenever the cell reads CI on it", and "still running n minutes after it was asked for, and when
//     the cell reads CI on it once more": pending, whenever and in whichever claim CI is read;
//   - "finishes and passes (fails again) n minutes after it was asked for": pending until n minutes after the factory
//     asked for the re-run, then passed (failed again, with the failing tests it failed with before);
//   - "still running when the first claim reads CI on it, and has passed (has failed again at <url>, failing the test
//     <t>) by the next claim": pending throughout the first claim, and as said from the next claim on.
//   A re-run is a new run on GitHub, so a re-run check reads at a URL of its own, `<its old URL>/rerun`, unless the
//   scenario gives the URL its failed re-run is at. While a re-run check is still running, `/checks` on the commit
//   answers pending (failure when another check on it failed), `/ci-checks` gives the check as pending and
//   `pendingChecks` names it. A safety stop fails the cell after 300 such reads.
// - Every request to re-run checks the factory makes through the cell API's `rerunFailedChecks` is recorded, with the
//   claim it was made in and the clock, whether GitHub then refused a check or not. The factory "asked GitHub to re-run
//   the check n times" when n requests name it. The factory "re-ran" a check as PBI 233 has it: a request GitHub took,
//   counted here across every claim of the run. A re-run "was asked for" at the clock of the request that GitHub took.
// - Ending a claim on a re-run. A stage that ends its claim through `ci_pending` reports its attempt `stopped` with
//   `ciPending: { sha, since }`, as PBI 515 has it, and may add `ciPending.rerun`: what it re-ran and what the factory
//   said about the re-run, such as a check GitHub refused and why, in whatever shape the cell reads back. The fake
//   control plane ends the claim there, and hands the next claim `ciWait`, which carries that `rerun` as it came.
//   The cell "ended its claim while the re-run of the check <c> on <commit> was still running" when the claim's last
//   ending report (a transition, an ended attempt or a release) is that stopped attempt with `ciPending` naming the
//   commit, the factory had re-run <c> on the commit by then, and the re-run was still running at that report's time
//   and claim. "The re-runs on <commit>" are every check the scenario gave a re-run rule on the commit.
// - The cell "waited on the re-run of <commit> no more than n minutes" when, from the request in that claim that
//   re-ran checks on the commit to the claim's last report, PBI 515's clock moved no more than n minutes.
// - "The factory is preparing to restart": from the claim's first read of CI on a commit, each lease answer the cell
//   gets says a restart is being prepared (`restarting: true`, `stop: false`), as the cell API answers then. Before
//   that read it says nothing of a restart, so the run reaches the stage that reads CI. A claim that ends through
//   `ci_pending` reports its attempt stopped with `ciPending`, which is how the claim ends and how the next claim learns
//   of the re-run, so in this feature the cell "reports no attempt as stopped" when it reports none `stopped` without
//   `ciPending`: no attempt a stop cut short. It "made no work-in-progress commit" when neither its checkout nor origin
//   holds a commit whose subject starts "work in progress". It "exited" when the engine returned an outcome without an
//   error.
// - "Green's (second) brief" counts Green's briefs across the run's claims, the first claim's first (PBI 292's brief).
//   A brief, a question or an attempt's message "says the check <c> was re-run on <commit> and failed again" as PBI
//   233 reads an attempt's message: a sentence names <c>, says "re-run" and holds the commit's first 7 characters, and
//   a sentence names <c>, says "re-run" and says "again". A brief is read without the text of Green's prompt file.
//   "That attempt" is the one attempt in the run that says CI failed on the commit the scenario's re-run is on.
// - #1053's scenarios run on PBI 550's harness with their own re-runs, so the Thens on ending a claim on a re-run and on
//   the next claim's re-run requests hand over to pbi-1053.steps.ts for them.
//
// The @db scenario runs on PBI 711's harness, whose hooks also run for it: PBI 89's control plane on PBI 4's test
// database, with a fake board and a fake repo host, the real scheduler ticking with a launcher that records each cell
// it starts, and the cell API on that same control plane. "Cell X runs pr-review" is the real cell engine through PBI
// 301's runAsCell, whose lease, stage and release calls go to the real cell API as cell X's run: PBI 18's scripted
// agent, PBI 128's PR reviewer, which finds "Rename this variable." on its first review, and PBI 128's PR addresser,
// whose fix is the commit the scenario names, with the re-runs above on PBI 292's CI and a fake clock that starts at
// the real time. Once the cell has run, the fake repo host says CI on the PR addresser's fix is still running, the
// check named running, and the item's PR has that commit as its head, as GitHub would.
//
// Given and When only set up and record. Every assertion is in a Then.
import { Before, BeforeStep, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import type { CiCheck } from "../../src/adapters/types.ts";
import { endState, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { ctx as pr128, raise } from "./pbi-128.steps.ts";
import { checksNow, install as install233, overlayReruns, RERUN_WORD, says, saysRerunOn, sentences } from "./pbi-233.steps.ts";
import { itemOf, newItem } from "./pbi-265.steps.ts";
import { brief, ctx as ci292, ended, install as install292, keyOf, namesWord, saysFailedOn, settled, shaOf, tddPrompt } from "./pbi-292.steps.ts";
import { runAsCell } from "./pbi-301.steps.ts";
import { lease, openPr, run as newRun, stages } from "./pbi-320.steps.ts";
import { install as install420 } from "./pbi-420.steps.ts";
import { pbi1053 } from "./pbi-1053.steps.ts";
import { nextClaim, runNextClaim } from "./pbi-423.steps.ts";
import { beginNextClaim, ciPendingTransitions, mine as mine515, prepare as prepare515 } from "./pbi-515.steps.ts";
import { BEFORE, ciRunning, ctx as p515db, host, repo } from "./pbi-515-db.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

const MIN = 60_000;
const LONG = { timeout: 180_000 };
const MAX_PENDING_READS = 300;
const BRANCH = "factory/pbi-482-r1";
const PR = 57;
const FIX_URL = "https://github.com/acme/widgets/actions/runs/7301";
const re = (s: string) => new RegExp(`^${s}$`);
const pool = () => need().pool;
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const short = (sha: string) => sha.slice(0, 7);

type Then_ = { passed: true; /** #1065: the URL the scenario gives the re-run that passed. */ url?: string } | { passed: false; url: string | null; failingTests: string[] | null };
type Rule =
  | { kind: "running" }
  | { kind: "timed"; minutes: number; then: Then_ }
  | { kind: "byNext"; then: Then_ | null };
type Ask = { claim: number; sha: string; checks: string[]; at: number; took: string[] };
type Call = CellCtx["calls"][number];
type AgentCall = CellCtx["agentCalls"][number];
type Mine = {
  /** Each re-run rule, by the label of the commit and the check's name. */
  rules: Map<string, Map<string, Rule>>;
  /** The label of the commit the scenario's re-runs are on, the last one a step named. */
  label: string | null;
  /** When the re-run of each check was asked for, by `<sha>#<check>`. */
  askedAt: Map<string, number>;
  asks: Ask[];
  restart: boolean;
  installedOn: CellCtx | null;
  wrapped: Pick<CellCtx, "checks" | "apiExtra"> | null;
  /** The first claim's agent calls, kept as the next claim begins. */
  firstAgentCalls: AgentCall[] | null;
  pendingReads: number;
  /** The @db scenario's clock, and the item its cell runs for. */
  db: { t: number; item: string | null } | null;
};

function mine(world: object): Mine {
  const w = world as { pbi974?: Mine };
  w.pbi974 ??= {
    rules: new Map(), label: null, askedAt: new Map(), asks: [], restart: false, installedOn: null, wrapped: null,
    firstAgentCalls: null, pendingReads: 0, db: null,
  };
  return w.pbi974;
}

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

const now = (world: object) => mine(world).db?.t ?? mine515(world).t;
const claimNow = (world: object) => (mine(world).db ? 1 : mine515(world).claim);

// ---- re-run rules ----

function setRule(world: object, label: string, check: string, rule: Rule) {
  assert.ok(ci292(world).roles.has(label), `no commit is labelled "${label}"`);
  const m = mine(world);
  const rules = m.rules.get(label) ?? new Map<string, Rule>();
  rules.set(check, rule);
  m.rules.set(label, rules);
  m.label = label;
}

/** The labels whose commit is `sha`, once CI was asked about it. */
function labelsOf(world: object, sha: string): string[] {
  const c = ci292(world);
  return [...c.roles].filter(([, role]) => (role.kind === "sha" ? role.sha : c.shas.get(keyOf(role))) === sha).map(([l]) => l);
}

function ruleOn(world: object, sha: string, check: string): Rule | null {
  for (const l of labelsOf(world, sha)) {
    const r = mine(world).rules.get(l)?.get(check);
    if (r) return r;
  }
  return null;
}

const rerunOn = (world: object, sha: string) => (world as { pbi233?: { rerun: Map<string, Set<string>> } }).pbi233?.rerun.get(sha) ?? new Set<string>();

/** What the re-run of `check` on `sha` reports at `at` in claim `claim`: pending, passed, or the failure it failed again with. */
function stateAt(world: object, sha: string, check: string, at: number, claim: number): "pending" | Then_ | null {
  const rule = ruleOn(world, sha, check);
  if (!rule) return null;
  if (rule.kind === "running") return "pending";
  if (rule.kind === "timed") {
    const asked = mine(world).askedAt.get(`${sha}#${check}`) ?? at;
    return at - asked < rule.minutes * MIN ? "pending" : rule.then;
  }
  return claim < 2 || rule.then === null ? "pending" : rule.then;
}

const describeState = (s: ReturnType<typeof stateAt>) => (s === null ? "no rule" : s === "pending" ? "still running" : s.passed ? "passed" : "failed again");

function overlay(world: object, sha: string, x: CiCheck): CiCheck | null {
  if (!ruleOn(world, sha, x.name)) return null;
  const m = mine(world);
  const k = `${sha}#${x.name}`;
  if (!m.askedAt.has(k)) m.askedAt.set(k, now(world));
  const s = stateAt(world, sha, x.name, now(world), claimNow(world))!;
  const url = `${x.url}/rerun`;
  if (s === "pending") return { ...x, url, conclusion: "pending", failingTests: [] };
  if (s.passed) return { ...x, url: s.url ?? url, conclusion: "success", failingTests: [] };
  return { ...x, conclusion: "failure", url: s.url ?? url, failingTests: [...(s.failingTests ?? x.failingTests ?? [])] };
}

// ---- installing the re-runs, the asks and the restart on the run ----

/** Lays this file's re-runs, request records and restart over whatever CI and cell API the run has now, once per run. */
function installMine(world: object) {
  const m = mine(world);
  const run = cell(world);
  if (m.installedOn !== run) {
    m.installedOn = run;
    const inner = run.checks!;
    const checks = (async (sha: string) => {
      const list = checksNow(world, sha, false);
      const rerun = rerunOn(world, sha);
      const running = list.some((x) => x.conclusion === "pending" && rerun.has(x.name) && ruleOn(world, sha, x.name));
      if (!running) return inner(sha);
      if (++m.pendingReads > MAX_PENDING_READS) throw new Error(`CI on ${short(sha)} was read ${m.pendingReads} times while a re-run still ran: the cell never stopped waiting`);
      const failed = list.filter((x) => x.conclusion === "failure");
      const status = failed.length ? "failure" : "pending";
      if (!m.db) mine515(world).answers.push({ claim: claimNow(world), sha, status, at: now(world) });
      return { status, failedChecks: failed.map((x) => ({ name: x.name, url: x.url })) };
    }) as unknown as CellCtx["checks"];
    const extra = run.apiExtra ?? {};
    const rerun = extra.rerunFailedChecks as ((sha: string, checks: string[]) => Promise<unknown>) | undefined;
    const apiExtra: Record<string, unknown> = {
      ...extra,
      ...(rerun ? {
        async rerunFailedChecks(sha: string, names: string[]) {
          const at = now(world);
          const ask: Ask = { claim: claimNow(world), sha, checks: [...names], at, took: [] };
          m.asks.push(ask);
          try {
            return await rerun(sha, names);
          } finally {
            const done = rerunOn(world, sha);
            ask.took = names.filter((x) => done.has(x) && !m.askedAt.has(`${sha}#${x}`));
            for (const x of ask.took) m.askedAt.set(`${sha}#${x}`, at);
          }
        },
      } : {}),
      ...(m.restart ? {
        async lease() {
          run.calls.push({ route: "/lease", body: {}, at: now(world) });
          const restarting = run.calls.some((x) => x.route === "/checks");
          return { stop: false, ...(restarting ? { restarting: true } : {}) };
        },
      } : {}),
    };
    m.wrapped = { checks, apiExtra };
  }
  Object.assign(run, m.wrapped);
}

/** Readies the run for a claim: the fakes PBI 515's scenarios put on it, PBI 420's refusals, then this file's. */
function ready(world: object) {
  const w = world as { pbi128Later?: boolean; pbi128?: unknown; pbi18?: CellCtx };
  if (!w.pbi18) return;
  if (w.pbi128Later && !w.pbi128) pr128(world);
  ci292(world);
  install292(world);
  install233(world);
  install420(world);
  prepare515(world);
  installMine(world);
}

Before({ tags: "@pbi-974" }, function () {
  const m = mine(this);
  ci292(this).headFailsOncePrOpen = true;
  overlayReruns(this, (sha, x) => overlay(this, sha, x));
  // PBI 140's "the factory is preparing to restart" reaches this file's cell through this.
  (this as { preparingRestart?: () => void }).preparingRestart = () => {
    assert.equal(m.installedOn, null, "the cell already ran");
    m.restart = true;
  };
});

BeforeStep({ tags: "@pbi-974 and not @db" }, function ({ pickleStep }) {
  const w = this as { pbi18?: CellCtx };
  if (!w.pbi18) return;
  const text = pickleStep.text;
  if (text === "the cell runs") return ready(this);
  if (!text.startsWith("the next claim's cell runs from")) return;
  mine(this).firstAgentCalls = w.pbi18.agentCalls;
  ready(this);
  beginNextClaim(this);
  installMine(this);
});

/** #974's word in steps other features define, which read this feature's runs as it has them. */
export const pbi974 = {
  /** #1065: runs a scenario of another feature on this file's re-runs, claims and clock, as this file's Before does. */
  adopt(world: object) {
    mine(world);
    overlayReruns(world, (sha, x) => overlay(world, sha, x));
  },
  /** #1065: readies the run for its first claim, as this file's BeforeStep does before "the cell runs". */
  ready(world: object) {
    ready(world);
  },
  /** #1065: readies the next claim, as this file's BeforeStep does before "the next claim's cell runs from". */
  beginNext(world: object) {
    const w = world as { pbi18?: CellCtx };
    if (!w.pbi18) return;
    mine(world).firstAgentCalls = w.pbi18.agentCalls;
    ready(world);
    beginNextClaim(world);
    installMine(world);
  },
  /**
   * #1065: the re-run of `check` on the commit `label` names is still running when the first claim reads CI on it, and
   * by the next claim has passed at `url`.
   */
  passesByNext(world: object, label: string, check: string, url: string) {
    setRule(world, label, check, { kind: "byNext", then: { passed: true, url } });
  },
  /** #1065: the re-run of `check` on the commit `label` names is still running when the first claim reads CI on it. */
  runningInFirst(world: object, label: string, check: string) {
    const had = mine(world).rules.get(label)?.get(check);
    if (had?.kind === "byNext") return;
    setRule(world, label, check, { kind: "byNext", then: null });
  },
  active: (world: object) => (world as { pbi974?: Mine }).pbi974 !== undefined,
  /** Green's briefs across the run's claims, the first claim's first (PBI 292's brief). */
  greenBriefs(world: object): string[] {
    const run = cell(world);
    settled(run);
    const own = (a: AgentCall) => a.stage === "green" && a.mode !== "judge" && !a.prompt.startsWith("# Definition of Done");
    const nextRan = !!(world as { pbi315?: { next?: unknown } }).pbi315?.next;
    const first = nextRan ? mine(world).firstAgentCalls ?? [] : [];
    return [...first, ...run.agentCalls].filter(own).map((a) => a.prompt);
  },
  /** PBI 301's "the cell reports no attempt as stopped": none a stop cut short, so none `stopped` without `ciPending`. */
  noAttemptStopped(world: object) {
    const run = cell(world);
    settled(run);
    const stopped = run.calls.filter((x) => x.route === "/stage" && x.body.status === "stopped" && !x.body.ciPending)
      .map((x) => `${x.body.stageId}:${x.body.attempt}`);
    assert.deepEqual(stopped, [], "the cell reported an attempt as stopped");
  },
};

// ---- Givens: what a re-run reports ----

const RE_CHECK = `the re-run of the check "([^"]+)" on "([^"]+)"`;

Given(re(`${RE_CHECK} is still running whenever the cell reads CI on it`), function (check: string, label: string) {
  setRule(this, label, check, { kind: "running" });
});

Given(re(`${RE_CHECK} is still running (\\d+) minutes after it was asked for, and when the cell reads CI on it once more`), function (check: string, label: string, _minutes: string) {
  setRule(this, label, check, { kind: "running" });
});

Given(re(`${RE_CHECK} finishes and (passes|fails again) (\\d+) minutes after it was asked for`), function (check: string, label: string, how: string, minutes: string) {
  const then: Then_ = how === "passes" ? { passed: true } : { passed: false, url: null, failingTests: null };
  setRule(this, label, check, { kind: "timed", minutes: Number(minutes), then });
});

Given(re(`${RE_CHECK} is still running when the first claim reads CI on it, and has passed by the next claim`), function (check: string, label: string) {
  setRule(this, label, check, { kind: "byNext", then: { passed: true } });
});

Given(re(`${RE_CHECK} is still running when the first claim reads CI on it, and by the next claim has failed again at "([^"]+)", failing the test "([^"]+)"`),
  function (check: string, label: string, url: string, test: string) {
    setRule(this, label, check, { kind: "byNext", then: { passed: false, url, failingTests: [test] } });
  });

Given(re(`the re-runs of the checks "([^"]+)" and "([^"]+)" on "([^"]+)" are still running when the first claim reads CI on it, and have both passed by the next claim`),
  function (a: string, b: string, label: string) {
    for (const check of [a, b]) setRule(this, label, check, { kind: "byNext", then: { passed: true } });
  });

Given(re(`the re-runs of the checks "([^"]+)" and "([^"]+)" on "([^"]+)" are still running when the first claim reads CI on it`), function (a: string, b: string, label: string) {
  for (const check of [a, b]) setRule(this, label, check, { kind: "byNext", then: null });
});

Given(re(`by the next claim the re-run of "([^"]+)" has passed, and the re-run of "([^"]+)" has failed again at "([^"]+)", failing the test "([^"]+)"`),
  function (passed: string, failed: string, url: string, test: string) {
    const label = mine(this).label;
    assert.ok(label, "no re-run was set up before this step");
    setRule(this, label, passed, { kind: "byNext", then: { passed: true } });
    setRule(this, label, failed, { kind: "byNext", then: { passed: false, url, failingTests: [test] } });
  });

Given(re(`${RE_CHECK} is still running`), function (check: string, label: string) {
  setRule(this, label, check, { kind: "running" });
});

// ---- When: the next claim, later ----

When(re(`the next claim's cell runs from (open-pr), (\\d+) minutes after the re-run was asked for`), LONG, async function (stage: string, minutes: string) {
  const m = mine(this);
  const asked = [...m.askedAt.values()];
  if (asked.length) mine515(this).t = Math.max(mine515(this).t, Math.min(...asked) + Number(minutes) * MIN);
  await runNextClaim(this, stage);
});

// ---- Thens: ending the claim ----

type Claim = { calls: Call[]; error: unknown; claim: number; what: string };

function theClaim(world: object, which: "only" | "first" | "next"): Claim {
  const run = cell(world);
  if (which === "next") return { calls: nextClaim(world).calls, error: null, claim: 2, what: "the next claim" };
  const first = (world as { pbi315?: { first?: { calls: Call[]; error: unknown } | null } }).pbi315?.first;
  if (which === "first" && claimNow(world) >= 2 && first) return { calls: first.calls, error: first.error, claim: 1, what: "the first claim" };
  return { calls: run.calls, error: run.error, claim: claimNow(world), what: which === "first" ? "the first claim" : "the claim" };
}

const isEnd = (x: Call) => x.route === "/transition" || x.route === "/release" || (x.route === "/stage" && x.body.status !== "started");

function describeEnd(x: Call | undefined): string {
  if (!x) return "it made no ending report";
  if (x.route === "/transition") return `its last ending report was the transition ${x.body.event}${x.body.question ? ` asking "${String(x.body.question.body).slice(0, 300)}"` : ""}`;
  if (x.route === "/release") return "its last ending report was a release";
  return `its last ending report was ${x.body.stageId} ${x.body.attempt} ${x.body.status}${x.body.ciPending ? ` on running CI on ${short(String(x.body.ciPending.sha))}` : ""}: ${String(x.body.message ?? "").slice(0, 300)}`;
}

function endedOnRerun(world: object, which: "only" | "first" | "next", label: string, checks: string[] | null) {
  const c = theClaim(world, which);
  assert.equal(c.error, null, `${c.what}'s cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  const sha = shaOf(world, label);
  const last = c.calls.filter(isEnd).at(-1);
  assert.ok(last && last.route === "/stage" && last.body.status === "stopped" && last.body.ciPending,
    `${c.what} didn't end through ci_pending: ${describeEnd(last)}`);
  assert.equal(last.body.ciPending.sha, sha, `${c.what} ended through ci_pending on ${String(last.body.ciPending.sha)}, not ${short(sha)}`);
  assert.ok(typeof last.body.ciPending.since === "string" && !Number.isNaN(Date.parse(last.body.ciPending.since)),
    `the stopped attempt doesn't say when the stage began waiting on CI: ${JSON.stringify(last.body.ciPending)}`);
  const m = mine(world);
  const names = checks ?? [...(m.rules.get(label)?.keys() ?? [])];
  assert.ok(names.length > 0, `no re-run was set up on "${label}"`);
  for (const name of names) {
    const asked = m.asks.some((a) => a.sha === sha && a.claim <= c.claim && a.checks.includes(name)) && rerunOn(world, sha).has(name);
    assert.ok(asked, `the factory hadn't re-run the check "${name}" on ${short(sha)} when ${c.what} ended`);
    const s = stateAt(world, sha, name, last.at ?? now(world), c.claim);
    assert.equal(s, "pending", `the re-run of the check "${name}" on ${short(sha)} had ${describeState(s)} when ${c.what} ended`);
  }
}

Then(re(`the cell ended its claim while ${RE_CHECK} was still running`), function (check: string, label: string) {
  if (pbi1053.active(this)) return pbi1053.endedOnRerun(this, "only", label, check);
  endedOnRerun(this, "only", label, [check]);
});

Then(re(`the cell ended its first claim while ${RE_CHECK} was still running`), function (check: string, label: string) {
  if (pbi1053.active(this)) return pbi1053.endedOnRerun(this, "first", label, check);
  endedOnRerun(this, "first", label, [check]);
});

Then(re(`the cell ended its first claim while the re-runs on "([^"]+)" were still running`), function (label: string) {
  endedOnRerun(this, "first", label, null);
});

Then(re(`the next claim ended while ${RE_CHECK} was still running`), function (check: string, label: string) {
  if (pbi1053.active(this)) return pbi1053.endedOnRerun(this, "next", label, check);
  endedOnRerun(this, "next", label, [check]);
});

Then(re(`the cell waited on the re-run of "([^"]+)" no more than (\\d+) minutes?`), function (label: string, n: string) {
  const run = cell(this);
  settled(run);
  const sha = shaOf(this, label);
  const ask = mine(this).asks.find((a) => a.sha === sha && a.claim === claimNow(this) && a.took.length > 0);
  assert.ok(ask, `the factory re-ran no check on ${short(sha)} in the claim`);
  const last = run.calls.filter((x) => isEnd(x) && x.at !== undefined).at(-1);
  assert.ok(last?.at !== undefined, "the claim made no report");
  const waited = last.at - ask.at;
  assert.ok(waited <= Number(n) * MIN, `the cell waited on the re-run of ${short(sha)} ${waited / MIN} minutes: ${describeEnd(last)}`);
});

Then("the item's event log holds {int} {string} transitions for {string}", function (n: number, event: string, label: string) {
  assert.equal(event, "ci_pending", `the cell API makes no "${event}" transition from a cell's reports`);
  ciPendingTransitions(this, label, n, true);
});

Then("the cell exited", function () {
  const run = cell(this);
  settled(run);
  assert.ok(run.result !== null, "the cell didn't exit");
  endState(run);
});

Then("the cell made no work-in-progress commit", function () {
  const run = cell(this);
  settled(run);
  const subjects = [
    ...git(run.dir, "log", "--all", "--format=%s").split("\n"),
    ...git(run.root, "--git-dir", run.origin, "log", "--all", "--format=%s").split("\n"),
  ];
  const wip = subjects.filter((s) => /^work in progress/i.test(s));
  assert.deepEqual(wip, [], "the cell made a work-in-progress commit");
});

// ---- Thens: the re-run requests ----

Then("in the next claim the factory asked for no re-run", function () {
  if (pbi1053.active(this)) return pbi1053.noRerunInNext(this);
  const calls = nextClaim(this).calls;
  const asked = mine(this).asks.filter((a) => a.claim === 2).map((a) => ({ sha: short(a.sha), checks: a.checks }));
  assert.deepEqual(asked, [], "the next claim asked GitHub to re-run checks");
  const rerun = calls.filter((x) => x.route === "/rerun-checks").map((x) => x.body);
  assert.deepEqual(rerun, [], "the next claim re-ran checks");
});

Then("the factory asked GitHub to re-run the check {string} on {string} {int} time(s)", function (check: string, label: string, n: number) {
  settled(cell(this));
  const sha = shaOf(this, label);
  const asks = mine(this).asks.filter((a) => a.sha === sha && a.checks.includes(check));
  assert.equal(asks.length, n, `the factory asked GitHub to re-run the check "${check}" on ${short(sha)} ${asks.length} time(s), not ${n}`);
});

// ---- Thens: the charged failure ----

function theLabel(world: object): string {
  const l = mine(world).label;
  assert.ok(l, "no re-run was set up");
  return l;
}

/** The one ended attempt in the run that says CI failed on the commit, with whether it's the next claim's. */
function thatAttempt(world: object, label = theLabel(world)): Record<string, any> {
  const run = cell(world);
  settled(run);
  const sha = shaOf(world, label);
  const all = [...(run.earlierCalls ?? []), ...run.calls].filter((x) => x.route === "/stage" && x.body.status !== "started");
  const saying = all.filter((x) => saysFailedOn(String(x.body.message ?? ""), sha));
  assert.equal(saying.length, 1, `${saying.length} attempts say CI failed on ${short(sha)}: ${JSON.stringify(saying.map((x) => x.body))}`);
  return saying[0].body;
}

Then("that attempt is the next claim's open-pr attempt", function () {
  const next = nextClaim(this).calls;
  const b = thatAttempt(this);
  assert.equal(b.stageId, "open-pr", `that attempt is ${b.stageId} ${b.attempt}`);
  assert.ok(next.some((x) => x.body === b), "that attempt ended in the first claim, not the next");
});

Then("that attempt is the next claim's open-pr attempt, and it counts against the stage's retries", function () {
  const next = nextClaim(this).calls;
  const b = thatAttempt(this);
  assert.equal(b.stageId, "open-pr", `that attempt is ${b.stageId} ${b.attempt}`);
  assert.ok(next.some((x) => x.body === b), "that attempt ended in the first claim, not the next");
  assert.ok(b.status === "failed" || b.retryCarry !== undefined, `that attempt ended ${b.status} with no retry carried, so it doesn't count against the stage's retries`);
});

function saysFailedAgain(world: object, text: string, check: string, label: string) {
  saysRerunOn(world, text, check, label);
  says(text, "failed again on the re-run", check, (s) => RERUN_WORD.test(s) && /again/i.test(s));
}

Then("the attempt that says CI failed on {string} says the check {string} was re-run on {string} and failed again", function (failedOn: string, check: string, label: string) {
  saysFailedAgain(this, String(thatAttempt(this, failedOn).message ?? ""), check, label);
});

Then("that attempt says the check {string} was re-run on {string} and failed again", function (check: string, label: string) {
  saysFailedAgain(this, String(thatAttempt(this).message ?? ""), check, label);
});

Then("that attempt doesn't say the check {string} couldn't be re-run", function (check: string) {
  const m = String(thatAttempt(this).message ?? "");
  const saying = sentences(m).filter((s) => namesWord(s, check) && RERUN_WORD.test(s) && /couldn't|could not|can't|cannot|refused/i.test(s));
  assert.deepEqual(saying, [], `that attempt says the check "${check}" couldn't be re-run: ${m}`);
});

Then(re(`Green's (|second )brief says the check "([^"]+)" was re-run on "([^"]+)" and failed again`), function (which: string, check: string, label: string) {
  saysFailedAgain(this, brief(this, which).replace(tddPrompt(), ""), check, label);
});

Then("the question says the check {string} was re-run on {string} and failed again", function (check: string, label: string) {
  const run = cell(this);
  settled(run);
  const t = run.calls.filter((x) => x.route === "/transition").at(-1);
  assert.ok(t, "the cell sent no transition");
  assert.ok(t.body.question, `the last transition, ${t.body.event}, asks no question`);
  saysFailedAgain(this, String(t.body.question.body ?? ""), check, label);
});

// ---- the @db scenario ----

Given(re(`item "([^"]+)" has an open factory PR and is InProgress at pr-review in cell "([^"]+)", holding the only WIP slot`), long, async function (name: string, cellName: string) {
  await repo(this);
  const id = await newItem(this, name, "InProgress");
  const runId = await newRun(id, "pr-review");
  p515db(this).runs.set(name, runId);
  await stages(runId, BEFORE["pr-review"], "pr-review");
  await openPr(this, name, runId);
  await lease(id);
  await pool().query("update run set execution_name = $2 where id = $1", [runId, cellName]);
  mine(this).db = { t: Date.now(), item: name };
});

Given(re(`CI reports the check "([^"]+)" failed on the PR addresser's fix "([^"]+)" in item "([^"]+)"'s cell`), function (check: string, label: string, name: string) {
  const m = mine(this);
  m.db = { t: m.db?.t ?? Date.now(), item: name };
  const c = ci292(this);
  assert.ok(!c.roles.has(label), `"${label}" already labels a commit`);
  // The PR addresser's fix is the first new commit CI is asked about in the cell, which starts at pr-review.
  const role = { kind: "fix", n: 1 } as const;
  c.roles.set(label, role);
  const list = c.rules.get(keyOf(role)) ?? [];
  list.push({ name: check, conclusion: "failure", url: FIX_URL, failingTests: [] });
  c.rules.set(keyOf(role), list);
});

When(re(`cell "([^"]+)" runs pr-review and the factory re-runs the check "([^"]+)" on "([^"]+)"`), long, async function (cellName: string, check: string, label: string) {
  const m = mine(this);
  assert.ok(m.db?.item, "no item was set up in a cell");
  const w = this as { pbi18?: CellCtx; pbi128?: unknown };
  // The Background's run isn't the cell's: the cell runs on a run of its own, with PBI 128's fakes put on that one.
  if (w.pbi18) rmSync(w.pbi18.root, { recursive: true, force: true });
  delete w.pbi128;
  await runAsCell(this, cellName, (p) => {
    const db = m.db!;
    p.now = () => new Date(db.t);
    p.sleep = async (ms: number) => { db.t += ms; };
    p.prNumber = PR;
    raise(pr128(this), 1, { path: "src/totals.ts", line: 12, body: "Rename this variable." });
    // The cell starts at pr-review, so the branch's head is the PR's first head and the PR addresser's fix comes next.
    ci292(this).shas.set("head", git(p.root, "--git-dir", p.origin, "rev-parse", BRANCH));
    install292(this);
    install233(this);
    installMine(this);
    // PBI 301's cell answers CI as passed: here the engine's CI calls go to the fakes above instead.
    const api = p.api as Record<string, unknown>;
    api.checks = async (sha: string) => {
      p.calls.push({ route: "/checks", body: { sha }, at: db.t });
      const s = await p.checks!(sha) as unknown;
      return typeof s === "string" ? { status: s, failedChecks: [] } : s;
    };
    for (const k of ["ciChecks", "pendingChecks", "rerunFailedChecks"]) if (p.apiExtra?.[k]) api[k] = p.apiExtra[k];
  });
  // GitHub goes on running the re-run, and the PR's head is the PR addresser's fix.
  let sha: string | null = null;
  try { sha = shaOf(this, label); } catch { sha = null; }
  if (sha) {
    ciRunning(this, sha, check);
    const it = itemOf(this, m.db.item);
    const pr = host(this).prs.find((x) => x.branch === `factory/pbi-${it.ext}-r1`);
    if (pr) pr.headSha = sha;
  }
});

Then(re(`item "([^"]+)"'s event log holds a "([^"]+)" transition for "([^"]+)"`), long, async function (name: string, event: string, label: string) {
  const sha = shaOf(this, label);
  const r = await pool().query<{ payload: Record<string, unknown> }>(
    "select payload from event where item_id = $1 and kind = 'transition' order by at, id", [itemOf(this, name).id]);
  const all = r.rows.map((x) => x.payload);
  assert.ok(all.some((p) => p.event === event && p.sha === sha),
    `item "${name}"'s event log holds no ${event} transition for ${short(sha)}: ${JSON.stringify(all.map((p) => ({ event: p.event, sha: p.sha })))}`);
});
