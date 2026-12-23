// Step definitions for features/pbi-947-resumed-ci-wait-reads-the-persons-push.feature.
//
// Every scenario is a PBI 515 cell scenario: PBI 18's harness, with PBI 128's fakes, PBI 130's person's thread, PBI
// 292's CI by commit and by check, PBI 233's re-runs, PBI 423's next claim and PBI 515's clock and running checks, all
// put on the run just before each claim runs (pbi-515.steps.ts prepares a @pbi-947 scenario's claims as its own). On
// top of them:
//
// - A person's push. "A person (then) pushes the commit <c> to the item's branch" is PBI 515's: a commit of the
//   person's lands on origin's item branch between the two claims, and <c> names it. Whether the person pushed before
//   or after CI on the factory's commit failed, nothing else differs: neither claim was running.
// - CI on the person's commit. "The check <c> is still running on <commit>" keeps the check running there, as PBI 515's
//   running checks do, until a step says how CI on it went on. With no check said to be running on it, the person's
//   commit passes, and a step that says a check failed on it adds that check's failure, as PBI 292's rules do.
// - "CI has since reported these checks on <commit>": each row's check finished on the commit as its status says, and
//   CI on the commit finished.
//
// What the Thens read:
// - The factory "re-ran no check on <commit>" when no accepted "/rerun-checks" call in the run (PBI 233) names the
//   commit.
// - The factory "cancelled no CI run on <commit>": on GitHub, re-running checks on an older commit of the branch starts
//   CI on the branch again and cancels the run on its head. So the factory cancelled CI on the person's commit when, in
//   the next claim, it re-ran checks on any other commit while a check still ran on the person's.
// - "The check <c> is still running on <commit> when the next claim ends": the next claim ended, the check is one of
//   PBI 515's running checks on the commit, and the factory cancelled no CI run on it.
import { Before, Given, Then } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";
import { addRule, ctx as ci292, settled, shaOf } from "./pbi-292.steps.ts";
import { nextClaim } from "./pbi-423.steps.ts";
import { mine as mine515, pbi515 } from "./pbi-515.steps.ts";

const RERUN = "/rerun-checks";

type Mine = Record<string, never>;
type Call = CellCtx["calls"][number];

const short = (sha: string) => sha.slice(0, 7);

function mine(world: object): Mine {
  const w = world as { pbi947?: Mine };
  assert.ok(w.pbi947, "not a #947 scenario");
  return w.pbi947;
}

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

function roleOf(world: object, label: string) {
  const role = ci292(world).roles.get(label);
  assert.ok(role, `no commit is labelled "${label}"`);
  return role;
}

/** The accepted re-runs in `calls`, each with the commit and the checks it named. */
function reruns(calls: Call[]): { sha: string; checks: string[] }[] {
  return calls.filter((x) => x.route === RERUN && !x.body.refused).map((x) => ({ sha: String(x.body.sha), checks: [...(x.body.checks as string[])] }));
}

/** The next claim's re-runs on another commit while a check still ran on the person's `label`: each cancelled CI there. */
function cancellations(world: object, label: string): { sha: string; checks: string[] }[] {
  const calls = nextClaim(world).calls;
  const sha = shaOf(world, label);
  if (pbi515.runningOn(world, sha).size === 0) return [];
  return reruns(calls).filter((r) => r.sha !== sha);
}

export const pbi947 = {
  active: (world: object) => (world as { pbi947?: Mine }).pbi947 !== undefined,
  /** "The check <c> is still running on <commit>", for a commit a #947 step labelled. */
  running(world: object, check: string, label: string) {
    roleOf(world, label);
    pbi515.setRunning(world, label, [[check, pbi515.RUNNING_URL]]);
  },
  /** CI passed on a commit with no check running on it: nothing to add, as CI passes on every commit by default. */
  passed(world: object, label: string) {
    roleOf(world, label);
  },
  /** CI failed the check on a commit with no check running on it. */
  failed(world: object, check: string, label: string, url: string, test: string) {
    addRule(world, roleOf(world, label), { name: check, conclusion: "failure", url, failingTests: [test] });
  },
  /** PBI 423's "the factory re-ran no check on <commit>", for a commit a #947 step labelled. */
  reranNone(world: object, label: string) {
    const run = cell(world);
    settled(run);
    const sha = shaOf(world, label);
    const on = reruns([...(run.earlierCalls ?? []), ...run.calls]).filter((r) => r.sha === sha);
    assert.deepEqual(on, [], `the factory re-ran checks on ${short(sha)}: ${JSON.stringify(on.map((r) => r.checks))}`);
  },
};

Before({ tags: "@pbi-947" }, function () {
  (this as { pbi947?: Mine }).pbi947 = {};
});

// ---- Givens ----

Given("a person then pushes the commit {string} to the item's branch", function (label: string) {
  // PBI 515's push, once CI on the factory's commit already failed: the same push, at a later point in the wait.
  const r = mine515(this).running;
  assert.ok([...r.values()].some((x) => x.done), "CI on the factory's commit hasn't finished yet");
  pbi515.personPush(this, label);
});

Given("CI has since reported these checks on {string}:", function (label: string, table: DataTable) {
  const r = mine515(this).running.get(label);
  assert.ok(r, `no check was running on "${label}"`);
  const role = roleOf(this, label);
  for (const row of table.hashes()) {
    const url = `${pbi515.RUNNING_URL}/${row.check}`;
    if (row.status === "passed") addRule(this, role, { name: row.check, conclusion: "success", url, failingTests: [] });
    else if (row.status === "failed") addRule(this, role, { name: row.check, conclusion: "failure", url, failingTests: [] });
    else assert.fail(`not a finished check's status: ${row.status}`);
  }
  r.done = true;
});

// ---- Thens ----

Then("the factory cancelled no CI run on {string}", function (label: string) {
  const sha = shaOf(this, label);
  const cancelled = cancellations(this, label);
  assert.deepEqual(cancelled, [],
    `the factory re-ran checks on ${cancelled.map((r) => short(r.sha)).join(", ")} while CI ran on ${short(sha)}, which cancels CI on ${short(sha)}: ${JSON.stringify(cancelled)}`);
});

Then("the check {string} is still running on {string} when the next claim ends", function (check: string, label: string) {
  const sha = shaOf(this, label);
  const running = pbi515.runningOn(this, sha);
  assert.ok(running.has(check), `the check "${check}" wasn't running on ${short(sha)} when the next claim ended`);
  const cancelled = cancellations(this, label);
  assert.deepEqual(cancelled, [], `the factory cancelled the check "${check}" on ${short(sha)} by re-running checks on ${cancelled.map((r) => short(r.sha)).join(", ")}`);
});
