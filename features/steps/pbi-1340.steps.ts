// Step definitions for features/pbi-1340-pass-over-merged-pr-at-every-stage.feature.
//
// Every scenario but the start line's runs on PBI 711's harness, as #596's do, and both files' hooks also run for
// @pbi-1340: PBI 89's control plane on PBI 4's test database, with a fake board and a fake repo host, and the real
// scheduler with a launcher that records each cell it starts. Reused as they are: #596's "a person has since merged PR",
// "GitHub fails every read of PR N's state" and "the cell for item X runs the stage"; PBI 711's WIP policy, new items
// and "exactly one cell has started, for item"; PBI 735's claim order; PBI 515's "no cell has started for item"; and
// through #596's hooks PBI 194's "PR N is still open" and PBI 366's "the scheduler ticks three times".
//
// The contract these steps set up, which the code reads:
// - "Has PR N open and is Queued at S" is an item whose open run resumes at S, having passed every stage before S, with
//   PR N open on the repo host and recorded on the run, and CI on the PR's head finished with every check passed. At
//   open-pr and green the item's last claim ended while that CI ran (`ci_pending`), as PBI 515's do.
// - "Is in NeedsInput at open-pr with its question answered" is the same run at open-pr, its last attempt failed, with a
//   `needs_input` question a person has answered.
// - "Its run records no PR" is an open run at open-pr whose `pr_number` is null.
// - A log line names an item by its id or as #<issue number>, and a PR as #<number> or "PR <number>".
// - The worker's start lines are what `printStartLines` prints from src/worker/start-lines/, which PBI 1083's scenarios
//   hold the worker's main to.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { format } from "node:util";
import { printStartLines } from "../../src/worker/start-lines.ts";
import { itemOf, newItem, user } from "./pbi-265.steps.ts";
import { openPr, run, stages } from "./pbi-320.steps.ts";
import { ctx as p515, host, repo, waitingOnCi } from "./pbi-515-db.steps.ts";
import { mark, noAttemptSince, renumber } from "./pbi-596.steps.ts";
import "./pbi-711.steps.ts";
import { ctx as p89 } from "./pbi-89.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

const REPO = "octo/repo";
const MIN = 60_000;
const STAGES = ["understand", "specify", "sign-off", "red", "green", "self-review", "open-pr"];
const re = (s: string) => new RegExp(`^${s}$`);
const pool = () => need().pool;
const before = (stage: string) => STAGES.slice(0, STAGES.indexOf(stage));

type Ctx = { logged: string[]; startLines: string[]; restore: (() => void) | null };

function ctx(world: object): Ctx {
  const w = world as { pbi1340?: Ctx };
  w.pbi1340 ??= { logged: [], startLines: [], restore: null };
  return w.pbi1340;
}

// PBI 711's Before, which this file's import registers first, set `runTick`: each tick it runs is logged here.
Before({ tags: "@pbi-1340" }, function () {
  const c = p89(this);
  const m = ctx(this);
  const runTick = c.runTick;
  if (!runTick) return;
  c.runTick = async (once) => {
    const originals = { log: console.log, warn: console.warn, error: console.error };
    m.restore = () => Object.assign(console, originals);
    for (const k of ["log", "warn", "error"] as const) {
      console[k] = (...args: unknown[]) => {
        m.logged.push(format(...args));
        originals[k](...args);
      };
    }
    try {
      await runTick(once);
    } finally {
      m.restore();
      m.restore = null;
    }
  };
});

After({ tags: "@pbi-1340" }, function () {
  ctx(this).restore?.();
});

// ---- items and their PRs ----

/** A head commit of the item's own, on which CI has finished with its one check passed. */
function passedHead(world: object, n: number): string {
  const sha = `c0de${String(n).padStart(36, "0")}`;
  const h = host(world);
  const key = `${REPO}@${sha}`;
  h.pendingChecks.set(key, []);
  h.ciChecks.set(key, [{ name: "ci", conclusion: "success", url: "https://github.com/acme/widgets/actions/runs/7201", completedAt: new Date().toISOString() }]);
  h.checks.set(key, "success");
  return sha;
}

/** An item in `state` whose open run resumes at `stage`, every stage before it passed, with no PR yet. */
async function itemAt(world: object, name: string, state: "Queued" | "NeedsInput", stage: string): Promise<{ id: string; runId: string }> {
  await repo(world);
  const id = await newItem(world, name, state);
  const runId = await run(id, stage);
  p515(world).runs.set(name, runId);
  await stages(runId, before(stage));
  return { id, runId };
}

async function assertAt(name: string, id: string, state: string, stage: string, pr: number | null): Promise<void> {
  const r = (await pool().query(
    "select i.state, r.next_stage, r.pr_number, r.merge_sha from item i join run r on r.item_id = i.id and r.ended_at is null where i.id = $1", [id],
  )).rows[0];
  assert.deepEqual(r, { state, next_stage: stage, pr_number: pr, merge_sha: null }, `item "${name}" isn't set up as the step says`);
}

Given(re(`item "([^"]+)" has PR (\\d+) open and is Queued at (open-pr|green|red|self-review)`), long, async function (name: string, number: string, stage: string) {
  const n = Number(number);
  if (stage === "open-pr" || stage === "green") {
    await repo(this);
    await waitingOnCi(this, name, passedHead(this, n), stage, new Date(Date.now() - 5 * MIN));
  } else {
    const { runId } = await itemAt(this, name, "Queued", stage);
    (await openPr(this, name, runId)).headSha = passedHead(this, n);
  }
  await renumber(this, name, n);
  await assertAt(name, itemOf(this, name).id, "Queued", stage, n);
  await mark(this, name);
});

Given(re(`item "([^"]+)" has PR (\\d+) open and is in NeedsInput at open-pr with its question answered`), long, async function (name: string, number: string) {
  const n = Number(number);
  const { id, runId } = await itemAt(this, name, "NeedsInput", "open-pr");
  (await openPr(this, name, runId)).headSha = passedHead(this, n);
  await renumber(this, name, n);
  await pool().query(
    `insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at, message)
     values ($1, 'open-pr', 1, 'failed', now() - interval '2 hours', now() - interval '1 hour', 'Asked the owner a question.')`, [runId]);
  await pool().query(
    `insert into question (item_id, kind, body, asked_at, answer, answered_by, answered_at, decision)
     values ($1, 'needs_input', 'Which label should the PR carry?', now() - interval '1 hour', 'enhancement', $2, now() - interval '1 minute', 'answer')`,
    [id, await user("olga-operator", "operator")]);
  await assertAt(name, id, "NeedsInput", "open-pr", n);
  await mark(this, name);
});

Given(re(`item "([^"]+)" is Queued at open-pr and its run records no PR`), long, async function (name: string) {
  const { id } = await itemAt(this, name, "Queued", "open-pr");
  await assertAt(name, id, "Queued", "open-pr", null);
  await mark(this, name);
});

// ---- what the scheduler did ----

Then(re(`no attempt is recorded for item "([^"]+)" since it was Queued at (?:open-pr|green|red|self-review)`), long, async function (name: string) {
  await noAttemptSince(this, name);
});

Then(re(`the scheduler has logged exactly one line that names item "([^"]+)", and it names PR (\\d+) and says the PR merged`), function (name: string, n: string) {
  const it = itemOf(this, name);
  const all = ctx(this).logged;
  const naming = all.filter((l) => l.includes(it.id) || new RegExp(`#${it.ext}(?!\\d)`).test(l));
  assert.equal(naming.length, 1, `the scheduler logged ${naming.length} lines naming item "${name}":\n${all.join("\n")}`);
  assert.match(naming[0], new RegExp(`(?:#|\\bPR )${n}(?!\\d)`), `the line doesn't name PR ${n}`);
  assert.match(naming[0], /\bmerged\b/i, "the line doesn't say the PR merged");
  assert.doesNotMatch(naming[0], /\b(?:without a merge|not merged|unmerged)\b/i, "the line says the PR didn't merge");
});

// ---- the worker's start lines ----

When("the worker prints its start lines", long, async function () {
  const m = ctx(this);
  await printStartLines(undefined, { log: (l) => m.startLines.push(l), error: () => undefined });
  assert.ok(m.startLines.length > 0, "the worker printed no start line");
});

Then("exactly one start line says the scheduler passes over an item whose PR has merged at every stage", function () {
  const lines = ctx(this).startLines;
  const saying = lines.filter((l) => /\bscheduler\b/i.test(l) && /\bpass(?:es|ing) over\b/i.test(l) && /\bPR\b/.test(l) && /\bmerged\b/i.test(l) && /\b(?:every|any|whatever|whichever) stage\b/i.test(l));
  assert.equal(saying.length, 1, `${saying.length} start lines say so:\n${lines.join("\n")}`);
});
