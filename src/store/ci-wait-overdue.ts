// #893: the CI waits that have ended while their item still sits Queued. The scheduler logs one `ci_wait_overdue` event
// for each and keeps the latest tick's reasons, and Floor shows them.
import type pg from "pg";
import { rateLimited } from "../adapters/github/rate-limit.ts";
import type { RepoHost, ReportedCheck } from "../adapters/types.ts";
import { cancelledWaitEnds, NONE_AFTER_MS } from "../core/ci-wait.ts";
import { answerWentPast, ciOnHead, ciWaits, readOnce, requiredChecks, rerunNotShown, unfinishedOnHead, type AnsweredCi, type CiWait } from "./ci-wait.ts";
import { withTx } from "./db.ts";
import { appendEvent, type Actor } from "./events.ts";

export const CI_WAIT_OVERDUE = "ci_wait_overdue";

/** When an overdue wait ended, and what held its item back at the latest tick that didn't claim it. */
export type Overdue = { since: Date; reasons: string[] };

/**
 * A Queued item's current CI wait: the `ci_pending` transition that began it, and what is kept of it once a tick passed
 * the item over after it ended, or null before that. At address, once the PR's head moved on from the commit the stage
 * pushed, the item waits on the new head (#725), so `sha` and `since` are that head's, and its wait is one of its own (`moved`).
 * `headPr` is the PR of an item at address, whose head's rule holds it too, and null for any other.
 */
export type CurrentWait = CiWait & { waitEvent: string; overdue: Overdue | null; headPr: number | null; moved: boolean };

export async function currentWaits(c: pg.Pool | pg.PoolClient): Promise<CurrentWait[]> {
  const waits = await ciWaits(c);
  if (waits.length === 0) return [];
  const rows = (await c.query<{ id: string; wait_event: string; head_pr: number | null; head_sha: string | null; head_since: Date | null; over_event: string | null; over_sha: string | null; ended_at: Date | null; reasons: string[] | null }>(
    `select i.id, e.id as wait_event, case when r.next_stage = 'address' then r.pr_number end as head_pr, h.sha as head_sha, h.since as head_since, o.wait_event as over_event, o.sha as over_sha, o.ended_at, o.reasons
     from item i
     join lateral (select id, payload from event e where e.item_id = i.id and e.kind = 'transition' order by e.at desc, e.id desc limit 1) e on true
     join lateral (select next_stage, pr_number from run r where r.item_id = i.id and r.ended_at is null order by r.started_at desc limit 1) r on true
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
    const moved = r.head_sha !== null && r.head_since !== null && r.head_sha !== w.sha;
    const on: CiWait = moved
      ? { itemId, repo, sha: r.head_sha!, since: r.head_since!, ...(capMs === undefined ? {} : { capMs }) } : w;
    const kept = r.over_event === r.wait_event && r.over_sha === on.sha;
    return [{ ...on, waitEvent: r.wait_event, headPr: r.head_pr, moved, overdue: kept ? { since: r.ended_at!, reasons: r.reasons! } : null }];
  });
}

/**
 * When the wait ends at the latest, CI or no CI, under a pending-CI cap of `capMs`. A run a person cancelled has its hour
 * too (#1040), but only while CI on the commit still reads cancelled: a re-run is held by the cap alone, as in heldOnCi.
 * `ci` is what CI reads now. Without it, as when it can't be read, the limit is the later of the two.
 */
export function waitLimit(w: CiWait, capMs: number, ci?: CiStatus): Date {
  const cap = w.since.getTime() + capMs;
  return new Date(w.cancelledAt && (ci === undefined || ci === "cancelled") ? Math.max(cap, cancelledWaitEnds(w.since, w.cancelledAt).getTime()) : cap);
}

type EndReader = Pick<RepoHost, "checksOnSha" | "ciChecksOnSha"> & Partial<Pick<RepoHost, "reportedChecksOnSha" | "requiredChecks" | "prState">>;
type CiStatus = Awaited<ReturnType<RepoHost["checksOnSha"]>>;
type EndingWait = CiWait & Partial<Pick<CurrentWait, "headPr" | "moved">>;

/**
 * When CI ended the wait, or null while it hasn't, by the rules that let the scheduler claim the item (heldOnCi and, at
 * address, heldOnHead), whether or not the item is on Hold or blocked. It is when the last check on the commit finished,
 * or at address the last commit status too, less one a person's answer went past. One that doesn't say when it finished
 * counts as finished `now`, at the tick that first saw it. A commit with no check, or one a required check is missing on
 * where that alone doesn't hold the item to the limit, ends its wait no sooner than NONE_AFTER_MS after it began, so a
 * required status that reported late there moves the end by no more than that. A run a person cancelled ends it no sooner
 * than when its hour is up. Rules that can't be read require nothing, as for the scheduler. A read of CI that fails, or a
 * read of either that GitHub's rate limit refused, rejects. The reads that download no log come first, since a wait that
 * hasn't ended is asked about again each tick.
 */
async function ciEndedAt(w: EndingWait, host: EndReader, now: Date, answered: AnsweredCi[]): Promise<Date | null> {
  const status = await host.checksOnSha(w.repo, w.sha);
  // A head that moved on from the commit the stage pushed is held by the head's rule alone, which reads statuses itself.
  if (!w.moved && status === "pending") return null;
  const began = w.since.getTime();
  const byPerson = w.cancelledAt && status === "cancelled" ? cancelledWaitEnds(w.since, w.cancelledAt).getTime() : null;
  let from = byPerson ?? began;
  // CI's clock may run ahead of this one, so nothing that has finished finished later than now.
  const finishedAt = (x: { completedAt?: string }) => {
    const at = Date.parse(x.completedAt ?? "");
    return Number.isNaN(at) ? byPerson ?? now.getTime() : Math.min(at, now.getTime());
  };
  let statuses: ReportedCheck[] = [];
  const ends: number[] = [];
  if (byPerson === null) {
    const atAddress = w.headPr != null;
    if (atAddress && (await unfinishedOnHead(host, w.repo, w.sha, w.headPr!, answered)).length > 0) return null;
    const required = w.moved || status === "cancelled" ? [] : await requiredChecks(host, w.repo);
    if (rateLimited(required)) throw required;
    const missing = required.length > 0 && (await ciOnHead(host, w.repo, w.sha, required)).some((x) => x.kind === "missing");
    if (!w.moved && (status === "none" || missing)) from += NONE_AFTER_MS;
    if (atAddress || required.length > 0) statuses = ((await host.reportedChecksOnSha?.(w.repo, w.sha)) ?? []).filter((x) => x.status && !x.pending);
    if (atAddress) ends.push(...statuses.filter((x) => !answerWentPast(x.name, w.sha, answered)).map(finishedAt));
    else ends.push(...statuses.filter((x) => required.includes(x.name)).map((x) => Math.min(finishedAt(x), began + NONE_AFTER_MS)));
  }
  if (now.getTime() < from) return null;
  const checks = (await host.ciChecksOnSha(w.repo, w.sha)) ?? [];
  if (checks.some((x) => x.conclusion === "pending") || (w.rerunOld && rerunNotShown(w.rerunOld, checks))) return null;
  // CI has answered, but nothing it reported is listed, so the two reads disagree and a later tick asks again.
  if (checks.length === 0 && statuses.length === 0 && status !== "none") return null;
  return new Date(Math.max(from, ...ends, ...checks.map(finishedAt)));
}

/**
 * When the wait ended: when CI ended it (ciEndedAt), or at its limit under a cap of `capMs` (waitLimit) once that has
 * passed, whichever came first. Null while neither has happened. CI that can't be read hasn't ended the wait, and a
 * later tick reads it again. With no `repoHost`, as while GitHub's rate limit holds reads back, only the limit ends it.
 * `answered` holds the pending-CI questions about the commit that a person answered.
 */
export async function waitEndedAt(w: EndingWait, capMs: number, repoHost: EndReader | null, now: Date, answered: AnsweredCi[] = []): Promise<Date | null> {
  const host = repoHost && readOnce(repoHost);
  // ciEndedAt makes the same read, which readOnce answers once, and logs its failure.
  const limit = waitLimit(w, capMs, w.cancelledAt && host ? await host.checksOnSha(w.repo, w.sha).catch(() => undefined) : undefined);
  const ended = host && await ciEndedAt(w, host, now, answered).catch((e: unknown) => {
    console.error(`reading whether CI on ${w.sha} for item ${w.itemId} has finished failed, so only its limit, ${limit.toISOString()}, ends its wait:`, e);
    return null;
  });
  if (ended && ended < limit) return ended;
  return now >= limit ? limit : null;
}

/**
 * Keeps the latest tick's reasons for an overdue wait, and logs its one event the first time. The insert decides which
 * time is the first, since it waits for another worker's tick that records the same wait at once and then sees its row.
 */
export async function recordOverdue(pool: pg.Pool, actor: Actor, w: CurrentWait, o: Overdue, now: Date): Promise<void> {
  await withTx(pool, async (c) => {
    const began = await c.query(
      `insert into ci_wait_overdue (item_id, wait_event, sha, ended_at, reasons) values ($1, $2, $3, $4, $5)
       on conflict (item_id) do update set wait_event = excluded.wait_event, sha = excluded.sha, ended_at = excluded.ended_at, reasons = excluded.reasons
       where ci_wait_overdue.wait_event <> excluded.wait_event or ci_wait_overdue.sha <> excluded.sha`,
      [w.itemId, w.waitEvent, w.sha, o.since, o.reasons],
    );
    if (began.rowCount) await appendEvent(c, { ...actor, itemId: w.itemId, kind: CI_WAIT_OVERDUE, at: now, payload: { sha: w.sha, endedAt: o.since.toISOString(), reasons: o.reasons } });
    else await c.query("update ci_wait_overdue set reasons = $4 where item_id = $1 and wait_event = $2 and sha = $3", [w.itemId, w.waitEvent, w.sha, o.reasons]);
  });
}

/** Floor's read: each Queued item a tick passed over after its current CI wait ended, by id. */
export async function overdueItems(c: pg.Pool | pg.PoolClient): Promise<Map<string, Overdue>> {
  return new Map((await currentWaits(c)).flatMap((w) => (w.overdue ? [[w.itemId, w.overdue] as const] : [])));
}
