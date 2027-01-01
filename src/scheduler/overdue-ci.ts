// #893: at the end of each tick, says why each item whose CI wait has ended wasn't claimed.
import type pg from "pg";
import type { RateLimitHold } from "../adapters/github/rate-limit.ts";
import type { RepoHost } from "../adapters/types.ts";
import { PENDING_CI_CAP_MS } from "../core/ci-wait.ts";
import { currentWaits, recordOverdue, waitEndedAt, waitLimit, type CurrentWait } from "../store/ci-wait-overdue.ts";
import { capsOf, waitingOnCi } from "../store/ci-wait.ts";
import type { Actor } from "../store/events.ts";
import { mainIsRed, prWork } from "../store/items.ts";
import { activeOverrides } from "../store/overrides.ts";
import type { GoneItems } from "../store/pr-gone.ts";

/** What a tick found and did as it claimed, for its overdue items' reasons. */
export type Claiming = {
  /** The items it passed over for CI, when it got as far as reading CI. */
  waiting?: Set<string>;
  /** The items whose PR merged or closed, when it got as far as reading them. */
  gone?: GoneItems;
  /** Each item it claimed, in order. */
  claimed: string[];
  /** True once a pin or a start failed, which ends the tick's claims. */
  halted: boolean;
  /** The message of the error that ended the tick, if one did. */
  failed?: string;
};

export type ReportDeps = {
  pool: pg.Pool; repoHost: RepoHost; now: Date; killFlag: boolean;
  /** The hold GitHub's rate limit puts on claims, and whether it holds reads back too. */
  hold: RateLimitHold | null; readsHeld: boolean;
};

const utc = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;

function names(ids: string[]): string {
  const r = ids.map((id) => `#${id}`);
  return r.length <= 1 ? r.join("") : `${r.slice(0, -1).join(", ")} and ${r.at(-1)}`;
}

/** An item in a WIP slot: its issue number, whether it has an open factory PR, and the item that lent it the slot. */
export type Running = { id: string; ext: string; pr: boolean; lentBy: string | null };

/**
 * Why no WIP slot took an item that could be claimed. An item with an open factory PR (`pr`) keeps a slot of its own, so
 * its reason names who has that slot: the item it's lent to, an item the tick claimed first, or else the items running
 * without a PR, which keep no slot themselves. `prWork` is an item with a PR, or one such an item depends on, which
 * review capacity doesn't hold back. None when a slot is free and review capacity isn't reached.
 */
export function slotReasons(
  item: { id: string; pr: boolean; prWork: boolean }, running: Running[], claimed: string[], policy: { wip: number; openPrs: number; capacity: number },
): string[] {
  const out: string[] = [];
  const full = running.length >= policy.wip;
  const first = full ? running.filter((r) => claimed.includes(r.id)) : [];
  if (item.pr) {
    const lent = full ? running.filter((r) => r.lentBy === item.id) : [];
    if (lent.length) out.push(`Its kept slot is lent to ${names(lent.map((r) => r.ext))}`);
    else if (full && !first.length) {
      const own = running.filter((r) => r.lentBy === null);
      const taker = [own.filter((r) => !r.pr), own, running].find((rs) => rs.length > 0) ?? [];
      out.push(`Its kept slot is taken by ${names(taker.map((r) => r.ext))}`);
    }
  } else if (full) out.push(`Every WIP slot is taken, by ${names(running.map((r) => r.ext))}`);
  if (first.length) out.push(`${names(first.map((r) => r.ext))} ${first.length === 1 ? "is" : "are"} ahead of it in the claim order`);
  if (!item.prWork && policy.openPrs >= policy.capacity) out.push(`The open factory PRs are at review capacity, ${policy.openPrs} of ${policy.capacity}`);
  return out;
}

/** What holds every item back, and, apart from it, a red main, which the break's own bug item gets past. */
async function factoryReasons(d: ReportDeps, seen: Claiming): Promise<{ all: string[]; red: string | null; bugs: string[] }> {
  const overrides = await activeOverrides(d.pool, d.now);
  const on = (kind: string) => overrides.some((o) => o.scope === "factory" && o.kind === kind);
  const all: string[] = [];
  if (d.killFlag || on("kill")) all.push("The kill switch is on");
  if (on("pause")) all.push("The factory is paused");
  if (on("drain")) all.push("The factory is draining");
  if (on("restart")) all.push("The factory is preparing to restart");
  if (d.hold) all.push(`GitHub's rate limit holds the factory back until ${utc(d.hold.until)}`);
  const until = (await d.pool.query<{ until: Date | null }>("select usage_paused_until as until from wip_policy limit 1")).rows[0]?.until;
  if (until && until > d.now) all.push(`Usage is paused until ${utc(until)}`);
  const resuming = (await d.pool.query<{ ext: string; at: Date }>(
    "select i.external_id as ext, r.resume_at as at from run r join item i on i.id = r.item_id where r.ended_at is null and r.resume_at > $1 order by r.resume_at, i.id", [d.now])).rows;
  for (const r of resuming) all.push(`The run of #${r.ext} waits for its usage reset at ${utc(r.at)}`);
  if (seen.failed !== undefined) all.push(`The scheduler's tick failed: ${seen.failed}`);
  const bugs = (await d.pool.query<{ id: string; ext: string }>(
    "select i.id, i.external_id as ext from main_break b join item i on i.id = b.bug_item_id where b.cleared_at is null order by b.at")).rows;
  const red = (await mainIsRed(d.pool)) ? `Main is red, so only the break's bug item is claimed${bugs.length ? `: ${names(bugs.map((b) => b.ext))}` : ""}` : null;
  return { all, red, bugs: bugs.map((b) => b.id) };
}

async function reasonsOf(d: ReportDeps, seen: Claiming, over: CurrentWait[]): Promise<Map<string, string[]>> {
  const factory = await factoryReasons(d, seen);
  const policy = (await d.pool.query<{ wip: number; capacity: number }>("select current_wip as wip, review_capacity as capacity from wip_policy limit 1")).rows[0]!;
  const work = new Map((await prWork(d.pool)).map((w) => [w.id, w.pr]));
  const running = (await d.pool.query<{ id: string; ext: string; lent_by: string | null }>(
    `select id, external_id as ext, case when lent_generation = lease_generation then lent_by end as lent_by
     from item where state = 'InProgress' order by external_id`)).rows.map((r): Running => ({ id: r.id, ext: r.ext, pr: work.get(r.id) === true, lentBy: r.lent_by }));
  const openPrs = [...work.values()].filter(Boolean).length;
  const items = (await d.pool.query<{ id: string; held: boolean; blocked_by: string[] }>(
    "select id, held, blocked_by from item where id = any($1::uuid[])", [over.map((w) => w.itemId)])).rows;
  return new Map(items.map((i) => {
    const own: string[] = [];
    if (i.held) own.push("The item is on Hold");
    if (i.blocked_by.length) own.push(`The item waits on ${names(i.blocked_by)}, still open`);
    const gone = seen.gone?.get(i.id);
    if (gone) own.push(gone === "merged" ? "The item's PR has merged, and the factory hasn't moved the item on yet" : "The item's PR was closed without a merge");
    // While GitHub's reads are held back, every item waiting on CI is passed over unread, which the hold's reason says.
    if (!d.readsHeld && seen.waiting?.has(i.id)) own.push("CI on its commit runs again, or couldn't be read");
    // An item held back by a cause of its own takes no slot, so who has the slots isn't what stops it.
    const slots = own.length ? [] : slotReasons({ id: i.id, pr: work.get(i.id) === true, prWork: work.has(i.id) }, running, seen.claimed, { ...policy, openPrs });
    const red = factory.red && !factory.bugs.includes(i.id) ? [factory.red] : [];
    const reasons = [...own, ...factory.all, ...red, ...slots];
    if (!reasons.length) reasons.push(seen.halted ? "Another item's cell failed to start, which ended the tick's claims" : "The scheduler found no cause: a WIP slot is free, and nothing it checks holds the item back");
    return [i.id, reasons];
  }));
}

/**
 * Logs one `ci_wait_overdue` event for each wait that has ended with its item still Queued after the tick, and keeps the
 * tick's reasons for Floor. A wait ends once, so one already logged isn't read again, and CI running again on its commit
 * doesn't take it back. CI is read only for a wait not logged yet, and only when the tick hasn't read it already. While
 * GitHub's reads are held back, only a wait past its limit is known to have ended.
 */
export async function reportOverdueWaits(d: ReportDeps, seen: Claiming, actor: Actor): Promise<void> {
  let waits = await currentWaits(d.pool);
  const isNew = (w: CurrentWait) => w.overdue === null;
  let held = seen.waiting;
  if (!d.readsHeld && !held && waits.some(isNew)) {
    held = await waitingOnCi(d.pool, d.repoHost, d.now, d.repoHost);
    // That read may have seen a PR's head move on, which begins a wait of its own.
    waits = await currentWaits(d.pool);
  }
  // Nearly every wait records its cap. One that didn't has the repo's own, or PENDING_CI_CAP_MS while reads are held back.
  const uncapped = d.readsHeld ? [] : waits.filter((w) => isNew(w) && w.capMs === undefined).map((w) => w.repo);
  const caps = uncapped.length ? await capsOf(uncapped, d.repoHost) : new Map<string, number>();
  const limits = new Map(waits.map((w) => [w.itemId, waitLimit(w, w.capMs ?? caps.get(w.repo) ?? PENDING_CI_CAP_MS)]));
  const over = waits.filter((w) => !isNew(w) || d.now >= limits.get(w.itemId)! || (!d.readsHeld && !held!.has(w.itemId)));
  if (over.length === 0) return;
  const reasons = await reasonsOf(d, seen, over);
  for (const w of over) {
    const why = reasons.get(w.itemId);
    if (!why || (w.overdue && JSON.stringify(w.overdue.reasons) === JSON.stringify(why))) continue;
    const since = w.overdue?.since ?? await waitEndedAt(w, limits.get(w.itemId)!, d.readsHeld ? null : d.repoHost, d.now);
    await recordOverdue(d.pool, actor, w, { since, reasons: why }, d.now);
  }
}
