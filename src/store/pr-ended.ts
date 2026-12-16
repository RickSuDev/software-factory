// PBI 596: the claimable items at address or pr-review whose PR has already merged or closed, which the scheduler
// passes over. A merged one's work is on main, and the poller moves it to Accepted. A closed one goes the way a closed
// PR takes it today.
import type pg from "pg";
import type { RepoHost } from "../adapters/types.ts";
import { ANSWERED } from "./items.ts";
import { repoName } from "./runs.ts";

/** A claimable item whose open run resumes at address or pr-review, on PR `prNumber` in `repo`. */
export type PrWork = { itemId: string; repo: string; prNumber: number };

/**
 * Every Queued or answered item whose open run resumes at address or pr-review with a PR recorded whose merge the
 * factory doesn't know of yet.
 */
export async function prWorkToCheck(c: pg.Pool | pg.PoolClient): Promise<PrWork[]> {
  const rows = (await c.query<{ id: string; pr_number: number; repo_url: string }>(
    `select i.id, r.pr_number, repo.url as repo_url
     from item i
     join lateral (select pr_number, merge_sha, next_stage, repo_id from run r where r.item_id = i.id and r.ended_at is null
       order by r.started_at desc limit 1) r on true
     join repo on repo.id = r.repo_id
     where (i.state = 'Queued' or ${ANSWERED}) and r.next_stage in ('address', 'pr-review')
       and r.pr_number is not null and r.merge_sha is null`,
  )).rows;
  return rows.map((r) => ({ itemId: r.id, repo: repoName(r.repo_url), prNumber: r.pr_number }));
}

type PrReader = Pick<RepoHost, "prState">;

/**
 * The items of `work` whose PR, as the repo host answers now, has merged or was closed without a merge. Each PR is read
 * once, all at once. A read that fails holds back none of its items: they're claimed as before.
 */
export async function endedPrs(work: PrWork[], repoHost: PrReader): Promise<Set<string>> {
  const byPr = new Map<string, PrWork[]>();
  for (const w of work) {
    const key = `${w.repo}#${w.prNumber}`;
    byPr.set(key, [...(byPr.get(key) ?? []), w]);
  }
  const answers = await Promise.all([...byPr.values()].map(async (ws) => ({ ws, ended: await ended(repoHost, ws[0]!) })));
  return new Set(answers.filter((a) => a.ended).flatMap((a) => a.ws.map((w) => w.itemId)));
}

async function ended(repoHost: PrReader, w: PrWork): Promise<boolean> {
  try {
    const pr = await repoHost.prState(w.repo, w.prNumber, []);
    return pr.merged || !pr.open;
  } catch (e) {
    console.error(`reading PR ${w.prNumber} on ${w.repo} for item ${w.itemId} failed, so it isn't passed over:`, e);
    return false;
  }
}

/** The items the scheduler passes over this tick because their PR has merged or closed. */
export async function onEndedPrs(c: pg.Pool | pg.PoolClient, repoHost: PrReader | undefined): Promise<Set<string>> {
  if (!repoHost) return new Set();
  const work = await prWorkToCheck(c);
  return work.length === 0 ? new Set() : endedPrs(work, repoHost);
}
