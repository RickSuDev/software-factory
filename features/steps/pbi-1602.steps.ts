// Step definitions for features/pbi-1602-hold-set-while-requeue-applies.feature.
//
// Every scenario runs on #1548's set-up, whose hooks run for these scenarios too, and stops a real scheduler tick with
// #1562's parkTick, whose "that scheduler tick runs to its end" and After hook let it go on. PBI 265's items and
// controls, #1548's holds and PBI 89's "the scheduler ticks once" are reused.
//
// The contract these steps set up, which the code reads:
// - A tick reads the re-queues in the same query as the holds and releases, before it applies any.
// - Applying a re-queue of an item whose open run records an unmerged PR asks the repo host's `prState` about that PR.
//   It's the tick's first question about the PR, and the tick stops there until the scenario gives GitHub's answer. An
//   error rejects that one call, as Octokit does. Every later question, in this tick or the next, is answered.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { RepoHost } from "../../src/adapters/types.ts";
import "./pbi-1548.steps.ts";
import { parkAfterRead, parkTick } from "./pbi-1562.steps.ts";
import { itemOf, newItem, openRun } from "./pbi-265.steps.ts";
import { ctx as p89 } from "./pbi-89.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

const REPO = "octo/repo";

type Ctx = {
  /** Each item's PR number, by the feature's name for the item. */
  prs: Map<string, number>;
  /** The PR the parked tick asks about, and whether GitHub's answer to that question is an error. */
  asked?: { pr: number; answer?: "open" | "error" };
};

function ctx(world: object): Ctx {
  const w = world as { pbi1602?: Ctx };
  return (w.pbi1602 ??= { prs: new Map() });
}

function prOf(world: object, name: string): number {
  const pr = ctx(world).prs.get(name);
  assert.ok(pr !== undefined, `item "${name}" was set up with no PR`);
  return pr;
}

Given(/^item "([^"]+)" is Failed with an open PR$/, long, async function (name: string) {
  const id = await newItem(this, name, "Failed");
  await openRun(id, "pr-review");
  const { ext } = itemOf(this, name);
  const { number, url } = await p89(this).host!.openOrUpdatePr({ repo: REPO, branch: `factory/pbi-${ext}-r1`, base: "main", title: `Item ${name}`, body: "b" });
  const run = await need().pool.query(
    "update run set pr_number = $2, pr_url = $3, repo_id = (select id from repo where url = $4) where item_id = $1 and ended_at is null returning repo_id",
    [id, number, url, `https://github.com/${REPO}`],
  );
  assert.ok(run.rows[0]?.repo_id, "the item's run names no repo");
  ctx(this).prs.set(name, number);
});

Given("a scheduler tick has read the re-queues and not yet applied them", long, async function () {
  await parkAfterRead(this);
});

Given(/^a scheduler tick is applying the re-queue and waits on GitHub's answer about item "([^"]+)"'s PR$/, long, async function (name: string) {
  const asked: NonNullable<Ctx["asked"]> = { pr: prOf(this, name) };
  ctx(this).asked = asked;
  const host = p89(this).host!;
  await parkTick(this, `asking GitHub about item "${name}"'s PR`, (reached, go) => {
    let paused = false;
    const prState: RepoHost["prState"] = async (...args) => {
      if (!paused && args[0] === REPO && args[1] === asked.pr) {
        paused = true;
        reached();
        await go;
        if (asked.answer === "error") throw Object.assign(new Error("GitHub couldn't answer about the PR"), { status: 502 });
      }
      return host.prState(...args);
    };
    return { pool: need().pool, repoHost: { ...host, prState } };
  });
});

/** Settles what GitHub answers the parked tick. The tick hears it once "that scheduler tick runs to its end" lets it go on. */
function answer(world: object, name: string, what: "open" | "error"): void {
  const { asked } = ctx(world);
  assert.equal(asked?.pr, prOf(world, name), `no scheduler tick waits on GitHub's answer about item "${name}"'s PR`);
  asked!.answer = what;
}

When(/^GitHub answers that item "([^"]+)"'s PR is still open$/, async function (name: string) {
  assert.equal((await p89(this).host!.prState(REPO, prOf(this, name), [])).open, true, `item "${name}"'s PR isn't open`);
  answer(this, name, "open");
});

When(/^GitHub answers the question about item "([^"]+)"'s PR with an error$/, function (name: string) {
  answer(this, name, "error");
});

/** Checks that the item has no override that is neither cleared nor expired. */
export async function assertNoneActive(world: object, name: string): Promise<void> {
  const active = await need().pool.query<{ kind: string; reason: string }>(
    `select kind::text as kind, reason from override
     where scope = 'item' and target_id = $1 and cleared_at is null and (expires_at is null or expires_at > now()) order by created_at, id`,
    [itemOf(world, name).id],
  );
  assert.deepEqual(active.rows, [], `item "${name}"'s overrides still active`);
}

// The scenarios set nothing after that tick, so any override of the item still active was set before it.
Then(/^no override of item "([^"]+)" set before that tick is still active$/, async function (name: string) {
  await assertNoneActive(this, name);
});
