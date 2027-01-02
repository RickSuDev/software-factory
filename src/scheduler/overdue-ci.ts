// #893: at the end of each tick, says why each item whose CI wait has ended wasn't claimed.
import type pg from "pg";
import type { RateLimitHold } from "../adapters/github/rate-limit.ts";
import type { RepoHost } from "../adapters/types.ts";
import { PENDING_CI_CAP_MS } from "../core/ci-wait.ts";
import { waitLine, type DataWait } from "../core/data-wait.ts";
import { currentWaits, recordOverdue, waitEndedAt, waitLimit, type CurrentWait } from "../store/ci-wait-overdue.ts";
import { answeredCi, capsOf, waitingOnCi } from "../store/ci-wait.ts";
import type { Actor } from "../store/events.ts";
import { CLAIM_KEYS, mainIsRed, prWork } from "../store/items.ts";
import { activeOverrides } from "../store/overrides.ts";
import type { GoneItems } from "../store/pr-gone.ts";

/** What a tick found and did as it claimed, for its overdue items' reasons. */
export type Claiming = {
  /** The `ci_pending` transition of each wait that stood as the tick began. It had no chance to claim an item that began one since. */
  before?: Set<string>;
  /** The items a free WIP slot was kept for, when it got as far as sharing the slots. One it didn't claim left its slot empty. */
  kept?: string[];
  /** The items it passed over for CI, when it got as far as reading CI. */
  waiting?: Set<string>;
  /** The items whose PR merged or closed, when it got as far as reading them. */
  gone?: GoneItems;
  /** Each item it claimed, in order. */
  claimed: string[];
  /** The order it claims in, read before its first claim, since a claim changes what the order is read from. */
  order?: ClaimOrder;
  /** The lenders it claimed into the slot their borrower handed back, ahead of the claim order. */
  returned?: string[];
  /** True once a pin or a start failed, which ends the tick's claims. */
  halted: boolean;
  /** The message of the error that ended the tick, if one did. */
  failed?: string;
};

/** The items by id, in claim order: every one that waits for a claim, and the PR work, which has an order of its own (`prWork`). */
export type ClaimOrder = { queue: string[]; prWork: string[] };

/**
 * How an item the tick claimed got a WIP slot that another item didn't: it sorts ahead of it (`order`), it took back
 * the slot it had lent (`returned`), or the slot was kept for it as PR work, which the other item isn't (`kept`).
 * `other` is any other way, such as a slot on loan that the other item may not take.
 */
export type Via = "order" | "returned" | "kept" | "other";

/** How `claimed` got its slot, as seen by `item`. Two items that are both PR work are compared in the order of the PR work. */
export function claimedVia(item: string, claimed: string, order: ClaimOrder, returned: string[]): Via {
  const isPrWork = (id: string) => order.prWork.includes(id);
  const both = isPrWork(item) && isPrWork(claimed) ? order.prWork : order.queue;
  const at = both.indexOf(claimed);
  if (at >= 0 && at < both.indexOf(item)) return "order";
  if (returned.includes(claimed)) return "returned";
  return isPrWork(claimed) && !isPrWork(item) ? "kept" : "other";
}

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
 * its reason names who has that slot: the item it's lent to, or else the items running without a PR, which keep no slot
 * themselves, save one on loan from an item that isn't running, which has its lender's. The items the tick claimed
 * (`claimed`, each with how it got its slot) and those a free slot is kept for are reasons beside it, and the PR items
 * running are named only when nothing else is. Only an item that sorts ahead of this one is called ahead of it.
 * `prWork` is an item with a PR, or one such an item depends on, which review capacity doesn't hold back. `kept` names the other items a free slot is kept for though they can't be claimed
 * now, such as one in SignOff with its PR open. None when a slot is free for any item and review capacity isn't reached.
 */
export function slotReasons(
  item: { id: string; pr: boolean; prWork: boolean }, running: Running[], claimed: Map<string, Via>, policy: { wip: number; openPrs: number; capacity: number },
  kept: string[] = [],
): string[] {
  const out: string[] = [];
  const full = running.length + kept.length >= policy.wip;
  const via = (...how: Via[]) => (full ? running.filter((r) => how.includes(claimed.get(r.id)!)) : []);
  const [first, returned, keptFor] = [via("order"), via("returned"), via("kept")];
  const explained = [...first, ...returned, ...keptFor];
  if (item.pr) {
    const lent = full ? running.filter((r) => r.lentBy === item.id) : [];
    if (lent.length) out.push(`Its kept slot is lent to ${names(lent.map((r) => r.ext))}`);
    else if (full) {
      const inLenders = (r: Running) => r.lentBy !== null && !running.some((l) => l.id === r.lentBy);
      let taker = running.filter((r) => !inLenders(r) && (claimed.has(r.id) ? !explained.includes(r) : !r.pr));
      if (!taker.length && !explained.length && !kept.length) taker = [running.filter((r) => r.lentBy === null), running].find((rs) => rs.length > 0) ?? [];
      if (taker.length) out.push(`Its kept slot is taken by ${names(taker.map((r) => r.ext))}`);
    }
  } else if (full && running.length) out.push(`${kept.length ? "The other WIP slots are" : "Every WIP slot is"} taken, by ${names(running.map((r) => r.ext))}`);
  if (full && kept.length) out.push(`The free WIP ${kept.length === 1 ? "slot is" : "slots are"} kept for ${names(kept)}, which can't be claimed now`);
  if (first.length) out.push(`${names(first.map((r) => r.ext))} ${first.length === 1 ? "is" : "are"} ahead of it in the claim order`);
  if (returned.length) out.push(`${names(returned.map((r) => r.ext))} took back the WIP ${returned.length === 1 ? "slot it" : "slots they"} had lent`);
  for (const pr of [true, false]) {
    const ids = keptFor.filter((r) => r.pr === pr).map((r) => r.ext);
    const why = pr ? (ids.length === 1 ? "which has an open factory PR" : "which have open factory PRs") : "which an item with an open factory PR depends on";
    if (ids.length) out.push(`The free WIP ${ids.length === 1 ? "slot was" : "slots were"} kept for ${names(ids)}, ${why}`);
  }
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
  const empty = (await d.pool.query<{ id: string; ext: string }>(
    "select id, external_id as ext from item where id = any($1::uuid[]) and state <> 'InProgress' order by external_id",
    [(seen.kept ?? []).filter((id) => !seen.claimed.includes(id))])).rows;
  const items = (await d.pool.query<{ id: string; held: boolean; blocked_by: string[]; waits_for_data: DataWait[]; start_now: boolean }>(
    `${CLAIM_KEYS} select i.id, i.held, i.blocked_by, i.waits_for_data, k.sn as start_now from item i join claim_key k on k.id = i.id where i.id = any($1::uuid[])`, [over.map((w) => w.itemId)])).rows;
  return new Map(items.map((i) => {
    const own: string[] = [];
    if (i.held) own.push("The item is on Hold");
    if (i.blocked_by.length) own.push(`The item waits on ${names(i.blocked_by)}, still open`);
    own.push(...i.waits_for_data.map(waitLine));
    const gone = seen.gone?.get(i.id);
    if (gone) own.push(gone === "merged" ? "The item's PR has merged, and the factory hasn't moved the item on yet" : "The item's PR was closed without a merge");
    // While GitHub's reads are held back, every item waiting on CI is passed over unread, which the hold's reason says.
    if (!d.readsHeld && seen.waiting?.has(i.id)) own.push("CI on its commit runs again, or couldn't be read");
    // An item held back by a cause of its own takes no slot, so who has the slots isn't what stops it.
    // Nor is it for one startNext claims over the WIP limit and past review capacity: a standing break's bug item while
    // main is red, and a Start now item while no standing break has a bug item. With main not red, a break's bug item
    // needs a free slot, a kept one included, but still goes past review capacity.
    const bug = factory.bugs.includes(i.id);
    const pastLimits = bug ? factory.red !== null : i.start_now && factory.bugs.length === 0;
    const claimed = new Map(seen.claimed.map((id) => [id, claimedVia(i.id, id, seen.order ?? { queue: [], prWork: [] }, seen.returned ?? [])]));
    const slots = own.length || pastLimits ? [] : slotReasons({ id: i.id, pr: work.get(i.id) === true, prWork: bug || work.has(i.id) }, running, claimed, { ...policy, openPrs },
      bug ? [] : empty.filter((k) => k.id !== i.id).map((k) => k.ext));
    const red = factory.red && !bug ? [factory.red] : [];
    const reasons = [...own, ...factory.all, ...red, ...slots];
    if (!reasons.length) reasons.push(seen.halted ? "Another item's cell failed to start, which ended the tick's claims" : "The scheduler found no cause: a WIP slot is free, and nothing it checks holds the item back");
    return [i.id, reasons];
  }));
}

/**
 * Logs one `ci_wait_overdue` event for each wait that has ended with its item still Queued after the tick, and keeps the
 * tick's reasons for Floor. A wait ends once, so one already logged isn't read again, and CI running again on its commit
 * doesn't take it back. CI is read only for a wait not logged yet. That the scheduler doesn't hold the item for CI isn't
 * enough before the wait's limit: a read that failed, a hold or a dependency frees it too, so `waitEndedAt` reads the
 * commit again and the wait is logged only once CI on it has finished. While GitHub's reads are held back, only a wait
 * past its limit is known to have ended. A wait that began during the tick is left to the next one.
 */
export async function reportOverdueWaits(d: ReportDeps, seen: Claiming, actor: Actor): Promise<void> {
  const before = seen.before;
  if (!before) return;
  const read = async () => (await currentWaits(d.pool)).filter((w) => before.has(w.waitEvent));
  let waits = await read();
  const isNew = (w: CurrentWait) => w.overdue === null;
  let held = seen.waiting;
  if (!d.readsHeld && !held && waits.some(isNew)) {
    held = await waitingOnCi(d.pool, d.repoHost, d.now, d.repoHost);
    // That read may have seen a PR's head move on, which begins a wait of its own.
    waits = await read();
  }
  // Nearly every wait records its cap. One that didn't has the repo's own, or PENDING_CI_CAP_MS while reads are held back.
  const uncapped = d.readsHeld ? [] : waits.filter((w) => isNew(w) && w.capMs === undefined).map((w) => w.repo);
  const caps = uncapped.length ? await capsOf(uncapped, d.repoHost) : new Map<string, number>();
  const capOf = (w: CurrentWait) => w.capMs ?? caps.get(w.repo) ?? PENDING_CI_CAP_MS;
  const ends = new Map(waits.flatMap((w) => (w.overdue ? [[w.itemId, w.overdue.since] as const] : [])));
  const toDate = waits.filter((w) => isNew(w) && (d.now >= waitLimit(w, capOf(w)) || !(d.readsHeld || held!.has(w.itemId))));
  const answers = await answeredCi(d.pool, toDate.filter((w) => w.headPr !== null).map((w) => w.itemId));
  await Promise.all(toDate.map(async (w) => {
    const answered = (answers.get(w.itemId) ?? []).filter((a) => a.sha === w.sha);
    const ended = await waitEndedAt(w, capOf(w), d.readsHeld ? null : d.repoHost, d.now, answered);
    if (ended) ends.set(w.itemId, ended);
  }));
  const over = waits.filter((w) => ends.has(w.itemId));
  if (over.length === 0) return;
  const reasons = await reasonsOf(d, seen, over);
  for (const w of over) {
    const why = reasons.get(w.itemId);
    if (!why || (w.overdue && JSON.stringify(w.overdue.reasons) === JSON.stringify(why))) continue;
    await recordOverdue(d.pool, actor, w, { since: ends.get(w.itemId)!, reasons: why }, d.now);
  }
}
