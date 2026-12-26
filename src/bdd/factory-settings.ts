// Each scenario on the shared test database starts from a new factory database's settings (#1248). The factory
// settings live in the one wip_policy row: the WIP limits and the current WIP, the WIP mode, the review capacity, the
// usage pause and the effort. The scenarios of one cucumber worker share one test database (PBI 8's testDb), so without
// this a setting one scenario changed held for every scenario after it. PBI 8's testDb hands the database to
// sharedTestDbSettings as it starts, just after its migrations, and features/support/wip-policy-reset.ts's Before hook
// puts that row back as each scenario starts. A scenario's Background and Givens then set what it needs on top.
import type pg from "pg";

/** The wip_policy row, every column, as Postgres's to_jsonb gives it. */
export type FactorySettings = Record<string, unknown>;

/** The one wip_policy row as it is now. */
export async function readFactorySettings(db: Pick<pg.Pool, "query">): Promise<FactorySettings> {
  const r = await db.query<{ s: FactorySettings }>("select to_jsonb(w) as s from wip_policy w");
  if (r.rows.length !== 1) throw new Error(`the factory database holds ${r.rows.length} settings rows, not one`);
  return r.rows[0]!.s;
}

/** Puts the wip_policy table back to `settings`, its one row, whatever a scenario changed, added or deleted. */
export async function restoreFactorySettings(pool: pg.Pool, settings: FactorySettings): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("delete from wip_policy");
    await c.query("insert into wip_policy select * from jsonb_populate_record(null::wip_policy, $1::jsonb)", [JSON.stringify(settings)]);
    await c.query("commit");
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/** The shared test database of this process, once one started, and the settings it started with. */
export class SharedTestDbSettings {
  #db: pg.Pool | undefined;
  #fresh: FactorySettings | undefined;

  /** Records `db` as the shared test database, just after its migrations, with the settings it holds then. */
  async started(db: pg.Pool): Promise<void> {
    this.#fresh = await readFactorySettings(db);
    this.#db = db;
  }

  /** Puts the shared test database's settings back to how it started, and says whether one had started. */
  async reset(): Promise<boolean> {
    if (!this.#db || !this.#fresh) return false;
    await restoreFactorySettings(this.#db, this.#fresh);
    return true;
  }
}

export const sharedTestDbSettings = new SharedTestDbSettings();
