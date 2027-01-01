// Which PR each item has, so Floor can name it beside the item's issue number (#717).
import type pg from "pg";
import type { ItemPr } from "../api/shapes.ts";

/**
 * Each item's PR: the one its newest run with a PR holds, whether that run is open or has ended. A newer run that has
 * opened no PR is passed over. A PR with a number but no address comes back as it is, since an older run's PR must not
 * stand in for it. An item whose runs never opened a PR isn't in the map.
 */
export async function itemPrs(pool: pg.Pool | pg.PoolClient, itemIds: string[]): Promise<Map<string, ItemPr>> {
  if (!itemIds.length) return new Map();
  const rows = (await pool.query<{ item_id: string; pr_number: number; pr_url: string | null }>(
    `select distinct on (item_id) item_id, pr_number, pr_url from run
     where item_id = any($1::uuid[]) and pr_number is not null
     order by item_id, run_number desc, started_at desc`,
    [itemIds],
  )).rows;
  return new Map(rows.map(({ item_id, ...pr }) => [item_id, pr]));
}
