// #596: the Queued or answered items the scheduler passes over because their PR merged, or closed without a merge, while they
// waited to be claimed at address or pr-review.
import type pg from "pg";
import type { RepoHost } from "../adapters/types.ts";
import { ANSWERED } from "./items.ts";
import { repoName } from "./runs.ts";

/** A Queued or answered item whose open run resumes at address or pr-review on PR `pr` in `repo`. */
export type PrWait = { itemId: string; repo: string; pr: number };

/** The stages that work on the run's open PR, so a PR that merged or closed leaves them nothing to do. */
const PR_STAGES = ["address", "pr-review"];

/**
 * Every item the claim could take, Queued or answered (a SignOff or NeedsInput item whose question was answered), and
 * neither held nor blocked, whose open run resumes at address or pr-review on a PR the factory hasn't recorded a merge
 * of. A held or blocked item isn't claimed anyway, so its PR isn't read.
 */
export async function prWaits(c: pg.Pool | pg.PoolClient): Promise<PrWait[]> {
  const rows = (await c.query<{ id: string; pr_number: number; repo_url: string }>(
    `select i.id, r.pr_number, repo.url as repo_url
     from item i
     join lateral (select * from run r where r.item_id = i.id and r.ended_at is null order by r.started_at desc limit 1) r on true
     join repo on repo.id = r.repo_id
     where (i.state = 'Queued' or ${ANSWERED}) and not i.held and cardinality(i.blocked_by) = 0
       and r.next_stage = any($1) and r.pr_number is not null and r.merge_sha is null`,
    [PR_STAGES],
  )).rows;
  return rows.map((r) => ({ itemId: r.id, repo: repoName(r.repo_url), pr: r.pr_number }));
}

/**
 * The items of `waits` whose PR the repo host answers is no longer open: merged, or closed without a merge. Every PR is
 * read at once, once however many items name it. A read that fails passes over none of its items, so a host that can't
 * answer holds nothing back, and the claim runs as it would have.
 */
export async function goneOf(waits: PrWait[], repoHost: Pick<RepoHost, "prState">): Promise<Set<string>> {
  const byPr = new Map<string, PrWait[]>();
  for (const w of waits) {
    const key = `${w.repo}#${w.pr}`;
    byPr.set(key, [...(byPr.get(key) ?? []), w]);
  }
  const out = new Set<string>();
  await Promise.all([...byPr.entries()].map(async ([key, ws]) => {
    try {
      const pr = await repoHost.prState(ws[0]!.repo, ws[0]!.pr, []);
      if (pr.open) return;
      for (const w of ws) {
        out.add(w.itemId);
        console.log(`scheduler: passing over item ${w.itemId}, since PR ${key} ${pr.merged ? "merged" : "closed without a merge"}`);
      }
    } catch (e) {
      console.error(`reading PR ${key} for item${ws.length > 1 ? "s" : ""} ${ws.map((w) => w.itemId).join(", ")} failed, so it isn't passed over:`, e);
    }
  }));
  return out;
}

/** The Queued or answered items at address or pr-review whose PR merged or closed, as the repo host answers now. */
export async function prGone(c: pg.Pool | pg.PoolClient, repoHost: Pick<RepoHost, "prState"> | undefined): Promise<Set<string>> {
  if (!repoHost) return new Set();
  const waits = await prWaits(c);
  return waits.length === 0 ? new Set() : goneOf(waits, repoHost);
}
