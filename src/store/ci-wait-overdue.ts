// #893: the CI waits that have ended while their item still sits Queued. The scheduler logs one `ci_wait_overdue` event
// for each and keeps the latest tick's reasons, and Floor shows them.
import type pg from "pg";
import type { RepoHost } from "../adapters/types.ts";
import { cancelledWaitEnds, NONE_AFTER_MS } from "../core/ci-wait.ts";
import { ciOnHead, ciWaits, rerunNotShown, type CiWait } from "./ci-wait.ts";
import { withTx } from "./db.ts";
import { appendEvent, type Actor } from "./events.ts";

export const CI_WAIT_OVERDUE = "ci_wait_overdue";

/** When an overdue wait ended, and what held its item back at the latest tick that didn't claim it. */
export type Overdue = { since: Date; reasons: string[] };

/**
 * A Queued item's current CI wait: the `ci_pending` transition that began it, and what is kept of it once a tick passed
 * the item over after it ended, or null before that. At address, once the PR's head moved on from the commit the stage
 * pushed, the item waits on the new head (#725), so `sha` and `since` are that head's, and its wait is one of its own.
 */
export type CurrentWait = CiWait & { waitEvent: string; overdue: Overdue | null };

export async function currentWaits(c: pg.Pool | pg.PoolClient): Promise<CurrentWait[]> {
  const waits = await ciWaits(c);
  if (waits.length === 0) return [];
  const rows = (await c.query<{ id: string; wait_event: string; head_sha: string | null; head_since: Date | null; over_event: string | null; over_sha: string | null; ended_at: Date | null; reasons: string[] | null }>(
    `select i.id, e.id as wait_event, h.sha as head_sha, h.since as head_since, o.wait_event as over_event, o.sha as over_sha, o.ended_at, o.reasons
     from item i
     join lateral (select id, payload from event e where e.item_id = i.id and e.kind = 'transition' order by e.at desc, e.id desc limit 1) e on true
     join lateral (select next_stage from run r where r.item_id = i.id and r.ended_at is null order by r.started_at desc limit 1) r on true
     left join head_wait h on h.item_id = i.id and r.next_stage = 'address' and h.queued_at = (e.payload->>'since')::timestamptz
     left join ci_wait_overdue o on o.item_id = i.id
     where i.id = any($1::uuid[]) and e.payload->>'event' = 'ci_pending'`,
    [waits.map((w) => w.itemId)],
  )).rows;
  const byId = new Map(rows.map((r) => [r.id, r]));
  return waits.flatMap((w): CurrentWait[] => {
    const r = byId.get(w.itemId);
    if (!r) return [];
    const { itemId, repo, capMs } = w;
    // What the transition says of a re-run or a cancelled run is about the commit the stage pushed, not the new head.
    const on: CiWait = r.head_sha && r.head_since && r.head_sha !== w.sha
      ? { itemId, repo, sha: r.head_sha, since: r.head_since, ...(capMs === undefined ? {} : { capMs }) } : w;
    const kept = r.over_event === r.wait_event && r.over_sha === on.sha;
    return [{ ...on, waitEvent: r.wait_event, overdue: kept ? { since: r.ended_at!, reasons: r.reasons! } : null }];
  });
}

/** When the wait ends at the latest, CI or no CI, under a pending-CI cap of `capMs`. A run a person cancelled has its hour too (#1040). */
export function waitLimit(w: CiWait, capMs: number): Date {
  const cap = w.since.getTime() + capMs;
  return new Date(w.cancelledAt ? Math.max(cap, cancelledWaitEnds(w.since, w.cancelledAt).getTime()) : cap);
}

type EndReader = Pick<RepoHost, "ciChecksOnSha"> & Partial<Pick<RepoHost, "reportedChecksOnSha" | "requiredChecks">>;

/**
 * When a wait that is over ended. CI ended it when the last check on the commit finished, if that was before `limit`. A
 * commit no check ever reported on ended it NONE_AFTER_MS after it began, and a run a person cancelled when its hour
 * was up. Any other wait ended at `limit`, or `now` when that hasn't come, such as one whose CI can't be read. With no
 * `host`, as while GitHub's rate limit holds reads back, CI isn't read.
 */
export async function waitEndedAt(w: CiWait, limit: Date, host: EndReader | null, now: Date): Promise<Date> {
  const latest = Math.min(now.getTime(), limit.getTime());
  const at = (ms: number) => new Date(Math.max(w.since.getTime(), Math.min(ms, latest)));
  if (!host) return at(latest);
  try {
    const required = (await host.requiredChecks?.(w.repo, "main")) ?? [];
    const checks = (await host.ciChecksOnSha(w.repo, w.sha)) ?? [];
    const unfinished = await ciOnHead(host, w.repo, w.sha, required);
    if (checks.length === 0 && unfinished.every((x) => x.kind === "missing")) return at(w.since.getTime() + NONE_AFTER_MS);
    if (unfinished.length > 0 || checks.some((x) => x.conclusion === "pending")) return at(latest);
    if (w.rerunOld && rerunNotShown(w.rerunOld, checks)) return at(latest);
    if (w.cancelledAt && checks.some((x) => x.conclusion === "cancelled")) return at(cancelledWaitEnds(w.since, w.cancelledAt).getTime());
    const finished = checks.map((x) => Date.parse(x.completedAt ?? "")).filter((t) => !Number.isNaN(t));
    return at(finished.length ? Math.max(...finished) : latest);
  } catch (e) {
    console.error(`reading when CI on ${w.sha} for item ${w.itemId} finished failed, so its wait counts as ended ${at(latest).toISOString()}:`, e);
    return at(latest);
  }
}

/** Keeps the latest tick's reasons for an overdue wait, and logs its one event the first time. */
export async function recordOverdue(pool: pg.Pool, actor: Actor, w: CurrentWait, o: Overdue, now: Date): Promise<void> {
  await withTx(pool, async (c) => {
    const again = await c.query("update ci_wait_overdue set reasons = $4 where item_id = $1 and wait_event = $2 and sha = $3", [w.itemId, w.waitEvent, w.sha, o.reasons]);
    if (again.rowCount) return;
    await c.query(
      `insert into ci_wait_overdue (item_id, wait_event, sha, ended_at, reasons) values ($1, $2, $3, $4, $5)
       on conflict (item_id) do update set wait_event = excluded.wait_event, sha = excluded.sha, ended_at = excluded.ended_at, reasons = excluded.reasons`,
      [w.itemId, w.waitEvent, w.sha, o.since, o.reasons],
    );
    await appendEvent(c, { ...actor, itemId: w.itemId, kind: CI_WAIT_OVERDUE, at: now, payload: { sha: w.sha, endedAt: o.since.toISOString(), reasons: o.reasons } });
  });
}

/** Floor's read: each Queued item a tick passed over after its current CI wait ended, by id. */
export async function overdueItems(c: pg.Pool | pg.PoolClient): Promise<Map<string, Overdue>> {
  return new Map((await currentWaits(c)).flatMap((w) => (w.overdue ? [[w.itemId, w.overdue] as const] : [])));
}
