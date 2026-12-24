// #1076: the setup_cache table, where the worker records the package cache each repo's cells start from, so a restart
// keeps it. See src/worker/setup-cache.ts.
import type pg from "pg";
import type { CacheStore } from "../worker/setup-cache.ts";

export function pgCacheStore(pool: pg.Pool | pg.PoolClient): CacheStore {
  return {
    async get(repo) {
      const r = await pool.query<{ sha: string; volume: string }>("select sha, volume from setup_cache where repo = $1", [repo]);
      return r.rows[0] ?? null;
    },
    async set(repo, { sha, volume }) {
      await pool.query(
        `insert into setup_cache (repo, sha, volume) values ($1, $2, $3)
         on conflict (repo) do update set sha = excluded.sha, volume = excluded.volume, updated_at = now()`,
        [repo, sha, volume],
      );
    },
    async delete(repo) {
      await pool.query("delete from setup_cache where repo = $1", [repo]);
    },
    async all() {
      return (await pool.query<{ repo: string; sha: string; volume: string }>("select repo, sha, volume from setup_cache")).rows;
    },
  };
}
