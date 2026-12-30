// #1548: the labels on an item's issue that show and set its hold and its Start now. The item row keeps each label as the
// factory last knew it on GitHub. A board poll that reads something else found a change someone made there, and takes it
// in when an operator or an owner made it (takeInLabels). The scheduler's tick writes each label that doesn't match its
// control (writeLabels). So a label anyone else changed is known to be as they left it, and the next tick puts it back.
import type pg from "pg";
import { loginKey, type BacklogAdapter, type FactoryItem, type LabelChange } from "../adapters/types.ts";
import { withTx } from "./db.ts";
import { ANSWERED } from "./items.ts";
import { clearItemOverrides, setOverride } from "./overrides.ts";

export const ON_HOLD_LABEL = "on-hold";
export const START_NOW_LABEL = "start-now";

type Control = "hold" | "start_now";
const LABELS: { control: Control; label: string; column: "on_hold_label" | "start_now_label" }[] = [
  { control: "hold", label: ON_HOLD_LABEL, column: "on_hold_label" },
  { control: "start_now", label: START_NOW_LABEL, column: "start_now_label" },
];

const active = "o.scope = 'item' and o.target_id = i.id and o.cleared_at is null and (o.expires_at is null or o.expires_at > now())";
// An item is on hold when its latest hold or unhold override says so, since a tick has yet to apply one just set in the
// web app, and otherwise when `held` does.
const ON: Record<Control, string> = {
  hold: `coalesce((select o.kind = 'hold' from override o where ${active} and o.kind in ('hold', 'unhold') order by o.created_at desc, o.id desc limit 1), i.held)`,
  start_now: `exists (select from override o where ${active} and o.kind = 'start_now')`,
};
/** The items Start now fits, as the web app offers it (`selectable` in src/api/reads.ts). */
const STARTABLE = `(i.state in ('Eligible', 'NotReady', 'Queued') or ${ANSWERED})`;

/**
 * How long after an issue's last change GitHub's board read and its issue events may still disagree about a label. Past
 * that, the label changed with no event, as when it was deleted from the repo's label list, so nobody can be named.
 */
const EVENTS_SETTLE = "5 minutes";

/** How long one tick may go on starting label writes. The next tick sends the rest. */
const WRITES_MS = 30_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * The label writes GitHub refused and hasn't taken since, by item and label, kept in the worker's memory: the value each
 * was to write, how many times in a row it was refused, and when it may be tried again.
 */
export type LabelRefusals = Map<string, { on: boolean; count: number; retryAt: number }>;

/** The wait after the `count`th refusal in a row: none after the first, so the next tick retries, then 1 minute, doubling up to an hour. */
const retryWait = (count: number) => (count < 2 ? 0 : Math.min(MINUTE_MS * 2 ** (count - 2), HOUR_MS));

/** GitHub matches label names without regard to case, so this does too. */
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The database's time now, to the microsecond, for a poll to take before it reads the board. */
export async function labelClock(pool: pg.Pool): Promise<string> {
  return (await pool.query<{ at: string }>("select clock_timestamp()::text as at")).rows[0].at;
}

/**
 * Takes in the labels a board read found on each of `board`'s items the factory holds. `began` is labelClock's time from
 * before that read: a label the factory wrote since is left alone, since the read may be older than the write. An item
 * whose labels are as the factory last knew them costs no request, and neither does one whose label already matches its
 * control. One that differs from both has its label changes read once, to tell who made the last one. When they don't show
 * the change EVENTS_SETTLE after the issue last changed, nobody made it, so the next tick puts the label back. An item missing
 * from the read keeps its hold and its Start now.
 */
export async function takeInLabels(
  d: { pool: pg.Pool; adapter: BacklogAdapter; sourceId: string; began: string }, board: Iterable<FactoryItem>,
): Promise<void> {
  const held = new Map((await d.pool.query<{ id: string; external_id: string; on_hold_label: boolean; start_now_label: boolean }>(
    "select id, external_id, on_hold_label, start_now_label from item where source_id = $1", [d.sourceId],
  )).rows.map((r) => [r.external_id, r]));
  for (const fi of board) {
    const row = held.get(fi.externalId);
    if (!row) continue;
    let changes: Promise<LabelChange[]> | undefined;
    for (const l of LABELS) {
      const seen = fi.labels.some((x) => same(x, l.label));
      if (seen === row[l.column]) continue;
      try {
        await takeIn(d, row.id, fi, l, seen, () => (changes ??= d.adapter.labelChanges(fi.externalId, fi.repo)));
      } catch (e) {
        console.error(`poller: taking in the ${l.label} label of item ${fi.externalId} failed, retrying next poll:`, e);
      }
    }
  }
}

type Standing = { known: boolean; on: boolean; written: boolean; startable: boolean };

async function standing(c: pg.Pool | pg.PoolClient, itemId: string, l: (typeof LABELS)[number], began: string): Promise<Standing> {
  return (await c.query<Standing>(
    `select i.${l.column} as known, ${ON[l.control]} as "on", coalesce(i.${l.column}_written_at > $2::timestamptz, false) as written, ${STARTABLE} as startable
     from item i where i.id = $1`, [itemId, began],
  )).rows[0];
}

async function takeIn(
  d: { pool: pg.Pool; began: string }, itemId: string, fi: FactoryItem, l: (typeof LABELS)[number], seen: boolean, changes: () => Promise<LabelChange[]>,
): Promise<void> {
  const before = await standing(d.pool, itemId, l, d.began);
  if (before.written || before.known === seen) return;
  let by: { id: string; login: string } | null = null;
  const asked = before.on !== seen;
  if (asked) {
    const last = (await changes()).findLast((c) => same(c.label, l.label));
    const shown = last?.change === (seen ? "added" : "removed");
    if (!shown) {
      // The label has changed again since the board read, or GitHub doesn't show its change yet, and the next poll looks
      // again. Once the issue has been quiet for a while, the change has no event and never will.
      const { settled } = (await d.pool.query<{ settled: boolean }>(
        `select greatest($1::timestamptz, $2::timestamptz) < $3::timestamptz - interval '${EVENTS_SETTLE}' as settled`, [last?.at ?? null, fi.updatedAt, d.began],
      )).rows[0];
      if (!settled) return;
    }
    by = !shown || !last || last.login === null ? null : (await d.pool.query<{ id: string; login: string }>(
      `select id, github_login as login from "user" where lower(github_login) = $1 and role in ('operator', 'owner')`, [loginKey(last.login)],
    )).rows[0] ?? null;
  }
  await withTx(d.pool, async (c) => {
    // The factory may have written the label, or a person used the control, while GitHub answered.
    await c.query("select 1 from item where id = $1 for update", [itemId]);
    const now = await standing(c, itemId, l, d.began);
    if (now.written || now.known === seen || (now.on !== seen && !asked)) return;
    if (now.on !== seen && by) await setControl(c, itemId, l, seen, by.id, now.startable);
    await c.query(`update item set ${l.column} = $2 where id = $1`, [itemId, seen]);
    if (now.on !== seen) console.log(`poller: ${by ? by.login : "someone the factory can't name as an operator or an owner"} ${seen ? "added" : "removed"} the ${l.label} label of item ${fi.externalId}`);
  });
}

/** Sets or ends the control as the operator whose user id is `by` asked with its label. `held` changes at once, so this poll keeps to it. */
async function setControl(
  c: pg.PoolClient, itemId: string, l: (typeof LABELS)[number], on: boolean, by: string, startable: boolean,
): Promise<void> {
  const reason = `${l.label} label ${on ? "added" : "removed"} on GitHub`;
  const set = (kind: "hold" | "unhold" | "start_now") => setOverride(c, {
    scope: "item", targetId: itemId, kind, reason, createdBy: by, expiresAt: null,
  });
  if (l.control === "hold") {
    // The unhold stays for the next tick to use up, as one from the web app does: a tick under way may yet apply the hold.
    await set(on ? "hold" : "unhold");
    await c.query("update item set held = $2 where id = $1", [itemId, on]);
  } else if (!on) {
    await clearItemOverrides(c, itemId, ["start_now"], by, reason);
  } else if (startable) {
    await set("start_now");
  }
}

/**
 * Writes each label that doesn't match its item's hold or Start now, once the tick has applied the overrides. A finished
 * item, Done, Abandoned or Split, gets no on-hold label. A write GitHub refuses is logged and holds nothing else up: the
 * label stays unmatched, so the next tick tries again, and with `refusals` each further refusal waits longer (retryWait).
 * On a deleted issue the adapter's write does nothing, so the label is recorded as matching and isn't tried again. No
 * write starts once WRITES_MS have passed, so a GitHub that doesn't answer can't keep the tick from claiming items.
 */
export async function writeLabels(d: {
  pool: pg.Pool; backlogFor: (sourceId: string) => BacklogAdapter; stop?: () => boolean; refusals?: LabelRefusals;
  /** The time in milliseconds, Date.now when left out. */
  now?: () => number;
}): Promise<void> {
  const now = d.now ?? Date.now;
  const began = now();
  for (const l of LABELS) {
    const due = (await d.pool.query<{ id: string; source_id: string; external_id: string; repo: string | null; on: boolean }>(
      `select * from (select i.id, i.source_id, i.external_id, i.repo, i.state, i.${l.column} as known, ${ON[l.control]} as "on" from item i) x
       where x."on" <> x.known and not (x."on" and x.state in ('Done', 'Abandoned', 'Split')) order by x.external_id`,
    )).rows;
    // A label that needs no write any more, or now needs the other one, starts over.
    const wanted = new Map(due.map((row) => [`${row.id} ${l.label}`, row.on]));
    for (const [key, r] of d.refusals ?? []) if (key.endsWith(` ${l.label}`) && wanted.get(key) !== r.on) d.refusals!.delete(key);
    for (const row of due) {
      const key = `${row.id} ${l.label}`;
      const refused = d.refusals?.get(key);
      if (refused && now() < refused.retryAt) continue;
      // GitHub's rate limit may have stopped the writes part way, or they've run too long: the next tick sends the rest.
      if (d.stop?.() || now() - began >= WRITES_MS) return;
      try {
        const adapter = d.backlogFor(row.source_id);
        if (row.on) await adapter.addLabel(row.external_id, l.label, row.repo);
        else await adapter.removeLabel(row.external_id, l.label, row.repo);
        await d.pool.query(`update item set ${l.column} = $2, ${l.column}_written_at = clock_timestamp() where id = $1`, [row.id, row.on]);
        d.refusals?.delete(key);
      } catch (e) {
        const count = (refused?.count ?? 0) + 1;
        const wait = d.refusals ? retryWait(count) : 0;
        d.refusals?.set(key, { on: row.on, count, retryAt: now() + wait });
        console.error(`scheduler: ${row.on ? "adding" : "removing"} the ${l.label} label of item ${row.external_id} failed, retrying ${wait ? `in ${wait / MINUTE_MS} min` : "next tick"}:`, e);
      }
    }
  }
}
