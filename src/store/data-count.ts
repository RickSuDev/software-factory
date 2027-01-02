// #1731: how much of the data a closed data collection PBI asks for is in. An item it blocks waits until all of it is.
// Counting starts once the PBI is Done and the factory runs a commit that holds its merge, whichever comes later, since
// attempts by older code record nothing new. `data_count` holds when that was, and what has happened since is counted from
// stage_run and event each time it's asked for.
import type pg from "pg";
import type { CloseReason, RepoHost } from "../adapters/types.ts";
import type { DataWait } from "../core/data-wait.ts";
import { readAmount, type Amount } from "../core/enough-data.ts";
import { repoName } from "./runs.ts";

const DAY_MS = 86_400_000;

/** An issue that may hold an item back until its data is in, as the backlog or the Retro's issue host reads it. */
export type DataIssue = { externalId: string; repo: string; open: boolean; closedAs?: CloseReason; labels: string[]; body: string };

/** The label that marks an issue as one that collects data. */
const LABEL = "data-collection";

/**
 * The amount a closed issue still holds its dependents to, or null when it holds none: it's open, which blocks them by
 * itself, it collects no data, it names no amount, or it was closed as not planned or as a duplicate. One closed with no
 * recorded reason counts as completed.
 */
export function amountHeldTo(i: DataIssue): Amount | null {
  if (i.open || (i.closedAs ?? "completed") !== "completed" || !i.labels.some((l) => l.toLowerCase() === LABEL)) return null;
  return readAmount(i.body);
}

/** How much of `a` has come in after `since`. */
async function countSince(pool: pg.Pool, a: Amount, since: Date, now: Date): Promise<number> {
  if (a.stage !== undefined) {
    return (await pool.query<{ n: number }>("select count(*)::int as n from stage_run where stage_id = $1 and ended_at > $2", [a.stage, since])).rows[0].n;
  }
  if (a.what === "days") return Math.max(0, Math.floor((now.getTime() - since.getTime()) / DAY_MS));
  return (await pool.query<{ n: number }>(
    `select count(distinct item_id)::int as n from event
     where at > $1 and kind in ('transition', 'override') and payload->>'to' = 'Done' and payload->>'from' is distinct from 'Done'`, [since],
  )).rows[0].n;
}

/** What a closed data collection PBI still waits for, or null when it holds nothing back. Before counting starts, nothing is in. */
export async function dataWait(pool: pg.Pool, i: DataIssue, now: Date): Promise<DataWait | null> {
  const amount = amountHeldTo(i);
  if (!amount) return null;
  // One PBI on two boards has a row for each, and the first count started is the one that holds.
  const since = (await pool.query<{ since: Date | null }>(
    "select min(since) as since from data_count where repo = lower($1) and external_id = $2", [i.repo, i.externalId],
  )).rows[0].since;
  const have = since ? await countSince(pool, amount, since, now) : 0;
  return have >= amount.need ? null : { externalId: i.externalId, repo: i.repo, have, need: amount.need, what: amount.what };
}

/** The code the factory runs: its repo, null when unknown, and the commit, null when that can't be told. */
export type RunningCode = { repo: string | null; commit(): Promise<{ sha: string } | null> };

export type CountingDeps = { pool: pg.Pool; sourceId: string; repoHost: Pick<RepoHost, "holdsCommit">; factory: RunningCode; now: Date };

/** The data collection items of the source that are Done and whose count hasn't started. */
export async function uncounted(pool: pg.Pool, sourceId: string): Promise<{ externalId: string; repo: string }[]> {
  return (await pool.query<{ externalId: string; repo: string }>(
    `select i.external_id as "externalId", i.repo from item i
     where i.source_id = $1 and i.state = 'Done' and i.data_collection_label and i.repo is not null
       and not exists (select from data_count c where c.source_id = i.source_id and c.repo = lower(i.repo) and c.external_id = i.external_id)`, [sourceId],
  )).rows;
}

/**
 * Starts the count of a data collection PBI at `now`, unless it has started or can't yet. An item the factory holds must
 * be Done, and the running commit must hold each of its merges in the factory's own repo, those of a split item's
 * children included. Code merged into another repo never runs in the factory, so it's held to no commit. `closed` says
 * its issue is closed as completed: one the factory doesn't hold, or that it withdrew when a person closed the issue,
 * was finished by hand, so its count starts too, rather than never.
 */
export async function startCount(d: CountingDeps, p: { externalId: string; repo: string }, closed = false): Promise<void> {
  const held = (await d.pool.query<{ id: string; state: string }>(
    "select id, state from item where source_id = $1 and external_id = $2 and lower(repo) = lower($3)", [d.sourceId, p.externalId, p.repo],
  )).rows[0];
  if (held ? held.state !== "Done" && !(closed && held.state === "Abandoned") : !closed) return;
  const merges = held ? (await d.pool.query<{ sha: string; url: string }>(
    `with recursive part (id) as (
       select $1::uuid
       union
       select c.id from part x join split_child s on s.parent_id = x.id join item p on p.id = x.id
         join item c on c.source_id = p.source_id and c.external_id = s.external_id
     )
     select distinct r.merge_sha as sha, repo.url from part x join run r on r.item_id = x.id join repo on repo.id = r.repo_id where r.merge_sha is not null`,
    [held.id],
  )).rows : [];
  const own = merges.filter((m) => repoName(m.url).toLowerCase() === d.factory.repo?.toLowerCase());
  if (own.length > 0) {
    const running = await d.factory.commit();
    if (!running) return;
    for (const m of own) {
      if (m.sha !== running.sha && !(await d.repoHost.holdsCommit?.(d.factory.repo!, running.sha, m.sha))) return;
    }
  }
  await d.pool.query(
    "insert into data_count (source_id, repo, external_id, since) values ($1, lower($2), $3, $4) on conflict do nothing",
    [d.sourceId, p.repo, p.externalId, d.now],
  );
}
