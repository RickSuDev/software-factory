// The Queued or answered items the scheduler passes over because their PR merged while they waited to be claimed, at any
// stage (#1340), or closed without a merge while they waited at address or pr-review (#596).
import type pg from "pg";
import type { RepoHost } from "../adapters/types.ts";
import { ANSWERED } from "./items.ts";
import { repoName } from "./runs.ts";

/** What the worker prints as it starts, the live evidence for a claim the scheduler rarely has to pass over. */
export const MERGED_PR_LINE = "worker: the scheduler passes over an item whose PR has merged, at every stage (#1340)";

/** A Queued or answered item whose open run records PR `pr` in `repo` and resumes at `stage`. */
export type PrWait = { itemId: string; repo: string; pr: number; stage: string | null };

/**
 * The stages that work on the run's open PR, so one closed without a merge leaves them nothing to do. At any other stage
 * the item is claimed, since open-pr opens a fresh PR. A merged PR leaves no stage anything to do.
 */
const PR_STAGES = ["address", "pr-review"];

/**
 * Every item the claim could take, Queued or answered (a SignOff or NeedsInput item whose question was answered), and
 * neither held nor blocked, whose open run records a PR the factory hasn't recorded a merge of, whatever stage it
 * resumes at. A held or blocked item isn't claimed anyway, so its PR isn't read.
 */
export async function prWaits(c: pg.Pool | pg.PoolClient): Promise<PrWait[]> {
  const rows = (await c.query<{ id: string; pr_number: number; next_stage: string | null; repo_url: string }>(
    `select i.id, r.pr_number, r.next_stage, repo.url as repo_url
     from item i
     join lateral (select * from run r where r.item_id = i.id and r.ended_at is null order by r.started_at desc limit 1) r on true
     join repo on repo.id = r.repo_id
     where (i.state = 'Queued' or ${ANSWERED}) and not i.held and cardinality(i.blocked_by) = 0
       and r.pr_number is not null and r.merge_sha is null`,
  )).rows;
  return rows.map((r) => ({ itemId: r.id, repo: repoName(r.repo_url), pr: r.pr_number, stage: r.next_stage }));
}

/**
 * The items of `waits` whose PR leaves their stage nothing to do, as the repo host answers: one that merged, at any
 * stage, or one closed without a merge, at address or pr-review. Every PR is read at once, once however many items name
 * it. A read that fails passes over none of its items, so a host that can't answer holds nothing back, and the claim
 * runs as it would have.
 */
export async function goneOf(waits: PrWait[], repoHost: Pick<RepoHost, "prState">): Promise<Set<string>> {
  return new Set((await howGone(waits, repoHost)).keys());
}

/** #893: goneOf's items, each with whether its PR merged or closed without a merge, which an overdue item's reasons say. */
export type GoneItems = Map<string, "merged" | "closed">;
async function howGone(waits: PrWait[], repoHost: Pick<RepoHost, "prState">): Promise<GoneItems> {
  const byPr = new Map<string, PrWait[]>();
  for (const w of waits) {
    const key = `${w.repo}#${w.pr}`;
    byPr.set(key, [...(byPr.get(key) ?? []), w]);
  }
  const out: GoneItems = new Map();
  await Promise.all([...byPr.entries()].map(async ([key, ws]) => {
    try {
      const pr = await repoHost.prState(ws[0]!.repo, ws[0]!.pr, []);
      if (pr.open) return;
      for (const w of ws) {
        if (!pr.merged && !PR_STAGES.includes(w.stage ?? "")) continue;
        out.set(w.itemId, pr.merged ? "merged" : "closed");
        console.log(`scheduler: passing over item ${w.itemId}, since PR ${key} ${pr.merged ? "merged" : "closed without a merge"}`);
      }
    } catch (e) {
      console.error(`reading PR ${key} for item${ws.length > 1 ? "s" : ""} ${ws.map((w) => w.itemId).join(", ")} failed, so it isn't passed over:`, e);
    }
  }));
  return out;
}

/** The Queued or answered items whose PR merged, or closed at address or pr-review, as the repo host answers now. */
export async function prGone(c: pg.Pool | pg.PoolClient, repoHost: Pick<RepoHost, "prState"> | undefined): Promise<GoneItems> {
  if (!repoHost) return new Map();
  const waits = await prWaits(c);
  return waits.length === 0 ? new Map() : howGone(waits, repoHost);
}
