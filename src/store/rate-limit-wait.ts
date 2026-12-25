// #1167: the Queued items the factory passes over until the reset GitHub named when its rate limit stopped their stage.
import type pg from "pg";

/**
 * Every Queued item whose last transition is `rate_limited` and whose `until`, the reset GitHub gave for the call its
 * cell was refused on every try, is still ahead of `now`. The scheduler passes those over, as it does an item waiting on
 * CI, so no new cell is started while the installation's limit is still reached: its clone would be refused the token
 * too, and its cell would die before opening an attempt, a death that counts toward Failed. Once the reset passes, the
 * item is claimed as any Queued item. A transition with no readable `until` holds nothing.
 */
export async function waitingOnRateLimit(c: pg.Pool | pg.PoolClient, now: Date): Promise<Set<string>> {
  const rows = (await c.query<{ id: string }>(
    `select i.id
     from item i
     join lateral (select payload from event e where e.item_id = i.id and e.kind = 'transition' order by e.at desc, e.id desc limit 1) e on true
     where i.state = 'Queued' and e.payload->>'event' = 'rate_limited'
       and e.payload->>'until' ~ '^\\d{4}-\\d{2}-\\d{2}T' and (e.payload->>'until')::timestamptz > $1`,
    [now],
  )).rows;
  return new Set(rows.map((r) => r.id));
}
