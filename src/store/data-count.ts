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

/**
 * How much of `a` has come in since `since`. An attempt counts once it passed or failed. One that was stopped, as when it
 * waits for CI or its cell drains, did neither, and the attempt that takes the work up again is the one that counts.
 */
async function countSince(pool: pg.Pool, a: Amount, since: Date, now: Date): Promise<number> {
  if (a.stage !== undefined) {
    return (await pool.query<{ n: number }>("select count(*)::int as n from stage_run where stage_id = $1 and status in ('passed', 'failed') and ended_at > $2", [a.stage, since])).rows[0].n;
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

/**
 * Whether a running commit holds a merge, as GitHub last said, by repo and the two commits, kept for the worker's life.
 * A yes never changes. A no is asked again after COMMIT_REREAD_MS, in case GitHub hadn't the running commit yet.
 */
export type CommitMemo = Map<string, { holds: boolean; at: number }>;
export const COMMIT_REREAD_MS = 60 * 60_000;

/** `now` is asked as each count starts, never once for a whole poll: a PBI can reach Done while the poll runs. */
export type CountingDeps = { pool: pg.Pool; sourceId: string; repoHost: Pick<RepoHost, "holdsCommit">; factory: RunningCode; now: () => Date; memo?: CommitMemo };

/** Whether the running commit `sha` holds `merge`, asking GitHub only when the memo can't say. */
async function runs(d: CountingDeps, repo: string, sha: string, merge: string): Promise<boolean> {
  if (sha === merge) return true;
  const key = `${repo.toLowerCase()} ${sha} ${merge}`;
  const at = d.now().getTime();
  const kept = d.memo?.get(key);
  if (kept && (kept.holds || at - kept.at < COMMIT_REREAD_MS)) return kept.holds;
  const holds = (await d.repoHost.holdsCommit?.(repo, sha, merge)) ?? false;
  d.memo?.set(key, { holds, at });
  return holds;
}

/** The data collection items of the source that are Done and whose count hasn't started. */
export async function uncounted(pool: pg.Pool, sourceId: string): Promise<{ externalId: string; repo: string }[]> {
  return (await pool.query<{ externalId: string; repo: string }>(
    `select i.external_id as "externalId", i.repo from item i
     where i.source_id = $1 and i.state = 'Done' and i.data_collection_label and i.repo is not null
       and not exists (select from data_count c where c.source_id = i.source_id and c.repo = lower(i.repo) and c.external_id = i.external_id)`, [sourceId],
  )).rows;
}

// In SQL, whether the PBI of the data_count row `c` is Done on any board. What its code recorded still counts when its
// issue is reopened, so its count is never dropped.
const DONE = "exists (select from item i where i.external_id = c.external_id and lower(i.repo) = c.repo and i.state = 'Done')";

/**
 * Drops the count of a PBI whose issue was read as open, so that the next close starts a new one: it was closed before it
 * was finished, as by mistake, and nothing recorded since then came from its code. One that is Done keeps its count.
 */
export async function dropCount(pool: pg.Pool, p: { externalId: string; repo: string }): Promise<void> {
  await pool.query(`delete from data_count c where c.repo = lower($1) and c.external_id = $2 and not ${DONE}`, [p.repo, p.externalId]);
}

/**
 * Drops the count of each PBI the factory is at work on again, whether or not an item waits for it, and of each
 * other one that isn't Done and whose issue the poll read as open, as `isOpen` says.
 */
export async function dropReopened(pool: pg.Pool, isOpen: (p: { externalId: string; repo: string }) => boolean): Promise<void> {
  await pool.query(
    `delete from data_count c where not ${DONE}
       and exists (select from item i where i.external_id = c.external_id and lower(i.repo) = c.repo and i.state <> all($1))`, [GIVEN_UP],
  );
  const rest = (await pool.query<{ externalId: string; repo: string }>(
    `select distinct c.external_id as "externalId", c.repo from data_count c where not ${DONE}`,
  )).rows;
  for (const p of rest) if (isOpen(p)) await dropCount(pool, p);
}

/** The states a PBI rests in when the factory didn't finish it, so one whose issue is then closed as completed was finished by hand. */
const GIVEN_UP = ["Abandoned", "Failed"];

/**
 * Starts the count of a data collection PBI, unless it has started or can't yet. It starts at the time it is once all
 * of this is found, so nothing that ended before then counts, the PBI's own move to Done included. An item the factory
 * holds, on any board, must be Done, and the running commit must hold each of its merges in the factory's own repo, those of a
 * split item's children included. Code merged into another repo never runs in the factory, so it's held to no commit.
 * With the factory's repo unknown, no merge can be told to be another repo's, so a PBI with one doesn't start. `closed`
 * says its issue is closed as completed: one the factory doesn't hold, or that is Abandoned or Failed, was finished by
 * hand, so its count starts too, rather than never, once the running commit holds any merge it has.
 */
export async function startCount(d: CountingDeps, p: { externalId: string; repo: string }, closed = false): Promise<void> {
  const held = (await d.pool.query<{ id: string; state: string }>(
    "select id, state from item where external_id = $1 and lower(repo) = lower($2)", [p.externalId, p.repo],
  )).rows;
  if (!held.some((h) => h.state === "Done") && !(closed && held.every((h) => GIVEN_UP.includes(h.state)))) return;
  const merges = held.length ? (await d.pool.query<{ sha: string; url: string }>(
    `with recursive part (id) as (
       select unnest($1::uuid[])
       union
       select c.id from part x join split_child s on s.parent_id = x.id join item p on p.id = x.id
         join item c on c.source_id = p.source_id and c.external_id = s.external_id
     )
     select distinct r.merge_sha as sha, repo.url from part x join run r on r.item_id = x.id join repo on repo.id = r.repo_id where r.merge_sha is not null`,
    [held.map((h) => h.id)],
  )).rows : [];
  const repo = d.factory.repo;
  if (merges.length > 0 && !repo) return;
  const own = merges.filter((m) => repoName(m.url).toLowerCase() === repo?.toLowerCase());
  if (repo && own.length > 0) {
    const running = await d.factory.commit();
    if (!running) return;
    for (const m of own) if (!(await runs(d, repo, running.sha, m.sha))) return;
  }
  await d.pool.query(
    "insert into data_count (source_id, repo, external_id, since) values ($1, lower($2), $3, $4) on conflict do nothing",
    [d.sourceId, p.repo, p.externalId, d.now()],
  );
}

/**
 * One poll's answer to what each blocker still waits for. However many items a PBI blocks, its count is started and read
 * once, at the time `now` gives then. One that closes or reopens while the poll runs is worked out again, so an answer
 * from while it was open never frees a later item. With no `counting`, no count starts. One that is open again loses a
 * count its earlier close started.
 */
export function blockerWaits(pool: pg.Pool, now: () => Date, counting?: CountingDeps): (i: DataIssue) => Promise<DataWait | null> {
  const asked = new Map<string, Promise<DataWait | null>>();
  const read = async (i: DataIssue) => {
    if (i.open) {
      await dropCount(pool, i);
      return null;
    }
    if (counting) await startCount(counting, i, true);
    return dataWait(pool, i, now());
  };
  return async (i) => {
    if (!i.open && amountHeldTo(i) === null) return null;
    const key = `${i.repo.toLowerCase()}#${i.externalId} ${i.open ? "open" : "closed"}`;
    if (!asked.has(key)) asked.set(key, read(i));
    return asked.get(key)!;
  };
}
