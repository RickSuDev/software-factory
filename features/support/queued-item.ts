// Queues an item a real worker starts a cell for, on a factory database with no board (#1597): a test run's migrate
// seeds none. PBI 158's @local scenario queues one under `aspire run`, and src/worker/docker-wiring.test.ts, which cells
// and CI run, queues one for the worker's own process, so a change that stops such an item being claimed fails there.
import type pg from "pg";

/** Every board queueItem adds has a URL that starts with this. */
const BOARD = "queued-item:";

/**
 * Queues an item on a new fake board, which no worker polls. Its run is already pinned to a commit of a repo that isn't
 * on GitHub, so the claim asks neither a board nor GitHub about it. A test run's database outlives the run, so the
 * items earlier calls queued are abandoned first: one still InProgress would hold the only slot.
 */
export async function queueItem(db: Pick<pg.Client, "query">): Promise<{ id: string; at: Date }> {
  await db.query("update item set state = 'Abandoned' where source_id in (select id from backlog_source where url like $1 || '%')", [BOARD]);
  const source = (await db.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', $1 || gen_random_uuid()) returning id", [BOARD])).rows[0]!.id;
  const repo = (await db.query<{ id: string }>(
    `insert into repo (host_adapter, url) values ('fake', 'https://github.com/factory-test/queued-item')
     on conflict (url) do update set url = excluded.url returning id`)).rows[0]!.id;
  // The run goes in before the item is Queued, so a tick between the two can't claim the item with no pinned run.
  const id = (await db.query<{ id: string }>(
    `insert into item (source_id, external_id, title, state, backlog_rank, repo)
     values ($1, 'queued-item', 'A queued item of a test run', 'Eligible', 0, 'factory-test/queued-item') returning id`, [source])).rows[0]!.id;
  await db.query(
    "insert into run (item_id, run_number, next_stage, repo_id, config_sha, sop_version) values ($1, 1, 'understand', $2, 'feed1597', 'default@1')", [id, repo]);
  const at = (await db.query<{ at: Date }>("update item set state = 'Queued' where id = $1 returning now() as at", [id])).rows[0]!.at;
  return { id, at };
}
