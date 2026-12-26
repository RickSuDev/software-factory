// #826: the rate-limit holds GitHub announced to any of the factory's processes, kept in Postgres so the worker, the API
// and the cell API each keep to them (src/adapters/github/rate-limit.ts's HoldStore).
import type pg from "pg";
import type { HoldStore, RateLimitHold } from "../adapters/github/rate-limit.ts";

/** The hold store on `pool`'s github_rate_hold table. A key's row keeps the later of two holds. */
export function pgHoldStore(pool: pg.Pool): HoldStore {
  return {
    save: (h: RateLimitHold) => saveHold(pool, h),
    async load(now: Date) {
      const rows = (await pool.query<{ key: string; until: Date; remaining: number | null; limit: number | null }>(
        `select key, until, remaining, "limit" from github_rate_hold where until > $1 order by key`, [now],
      )).rows;
      return rows.map((r) => ({ installation: r.key, until: r.until, remaining: r.remaining, limit: r.limit }));
    },
  };
}

/**
 * Saves `h` on `q`'s github_rate_hold table, keeping the later of two holds for a key. #1166: the cell API saves a hold
 * a cell reports on its route's own transaction client, so it never waits on a second pool client while it holds one.
 */
export async function saveHold(q: Pick<pg.ClientBase, "query">, h: RateLimitHold): Promise<void> {
  await q.query(
    `insert into github_rate_hold (key, until, remaining, "limit") values ($1, $2, $3, $4)
     on conflict (key) do update set until = excluded.until, remaining = excluded.remaining, "limit" = excluded."limit"
     where github_rate_hold.until < excluded.until`,
    [h.installation, h.until, h.remaining, h.limit],
  );
}
