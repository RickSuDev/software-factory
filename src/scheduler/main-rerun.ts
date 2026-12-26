// #1019: before the factory records a break of main, it re-runs once, on the merge commit, each check that failed there
// where the first parent passed or never ran. The merge broke main only when the check fails again on that re-run. While
// the re-run runs, nothing is charged and no break is recorded. When it passes, each test the first run's log named is
// filed as a flaky-test issue, or commented on the open one that names it (#1065's fileFlaky).
//
// Each re-run is a row of main_rerun, keyed by the repo, the merge commit and the check, so a check is re-run once at
// most on a merge commit, however often its CI is read, and a restarted control plane doesn't re-run it again. The row
// keeps the first run's URL and the tests its log named, since GitHub's re-run replaces both.
import type pg from "pg";
import { githubFailed } from "../adapters/github/errors.ts";
import { rateLimited } from "../adapters/github/rate-limit.ts";
import type { CheckRun, RepoHost } from "../adapters/types.ts";
import { failingTests } from "../core/failing-tests.ts";
import { fileFlaky, type FlakyRerun, type FlakyTracker } from "../control/flaky-filing.ts";
import { withTx } from "../store/db.ts";

/** A re-run of a main check is rare, so the worker prints this line as it starts, as the item's live evidence. */
export const MAIN_RERUN_LINE = "worker: a main check that failed where the first parent passed is re-run once on the merge commit before a break is recorded, and a re-run that passes files its tests as flaky (#1019)";

/**
 * How long after the ask a re-run check still showing its first, failed run is waited for. GitHub may show the old run
 * for a while after it accepts a re-run, and may accept one and never start it; past this, the check is judged as it reads.
 */
export const MAIN_RERUN_DEADLINE_MS = 30 * 60_000;

export type MainRerun = { check: string; firstUrl: string; tests: string[]; requestedAt: Date; refused: boolean; flakyFiled: boolean };

type Commit = { repo_id: string; merge_sha: string };

/** The checks the factory re-ran, or asked to, on the merge commit. */
export async function rerunsOf(pool: pg.Pool, c: Commit): Promise<MainRerun[]> {
  const r = await pool.query<{ check_name: string; first_url: string; tests: string[]; requested_at: Date; refused: boolean; flaky_filed_at: Date | null }>(
    "select check_name, first_url, tests, requested_at, refused, flaky_filed_at from main_rerun where repo_id = $1 and merge_sha = $2",
    [c.repo_id, c.merge_sha],
  );
  return r.rows.map((x) => ({ check: x.check_name, firstUrl: x.first_url, tests: x.tests, requestedAt: x.requested_at, refused: x.refused, flakyFiled: x.flaky_filed_at !== null }));
}

type AskDeps = { pool: pg.Pool; repoHost: RepoHost; now: Date };

/**
 * Asks the repo host to re-run `checks`, the failed runs on the merge commit that were never re-run there, once. Each is
 * recorded first, with its first run's URL and the tests its log names, so no later read asks again. Answers whether any
 * re-run started: a check the host refused, or a host that can't re-run, leaves the first run standing as it failed.
 * GitHub failing or its rate limit refusing the ask throws, with nothing recorded, so the next pass asks again.
 */
export async function askRerun(d: AskDeps, c: Commit, repo: string, checks: CheckRun[]): Promise<boolean> {
  if (!d.repoHost.rerunChecksOnSha || !checks.length) return false;
  const rows: { name: string; url: string; tests: string[] }[] = [];
  for (const run of checks) {
    const log = await d.repoHost.checkLog(repo, c.merge_sha, run.name).catch((e) => {
      console.error(`scheduler: reading the log of ${run.name} on ${c.merge_sha} before its re-run failed, so its tests go unnamed:`, e);
      return null;
    });
    rows.push({ name: run.name, url: run.url, tests: failingTests(log) });
  }
  const claimed = (await d.pool.query<{ check_name: string }>(
    `insert into main_rerun (repo_id, merge_sha, check_name, first_url, tests, requested_at)
     select $1, $2, x.name, x.url, x.tests, $4 from jsonb_to_recordset($3::jsonb) as x(name text, url text, tests jsonb)
     on conflict do nothing returning check_name`,
    [c.repo_id, c.merge_sha, JSON.stringify(rows), d.now],
  )).rows.map((r) => r.check_name);
  if (!claimed.length) return false;
  let rerun: string[] = [];
  try {
    rerun = (await d.repoHost.rerunChecksOnSha(repo, c.merge_sha, claimed)).rerun;
  } catch (e) {
    if (githubFailed(e) || rateLimited(e)) {
      await d.pool.query("delete from main_rerun where repo_id = $1 and merge_sha = $2 and check_name = any($3)", [c.repo_id, c.merge_sha, claimed]);
      throw e;
    }
    console.error(`scheduler: re-running ${claimed.join(", ")} on ${c.merge_sha} failed, so the red CI stands:`, e);
  }
  const refused = claimed.filter((n) => !rerun.includes(n));
  if (refused.length) {
    await d.pool.query("update main_rerun set refused = true where repo_id = $1 and merge_sha = $2 and check_name = any($3)", [c.repo_id, c.merge_sha, refused]);
  }
  if (rerun.length) console.log(`scheduler: re-running ${rerun.join(", ")} on ${c.merge_sha} once before recording a break of main (#1019)`);
  return rerun.length > 0;
}

/**
 * Whether a check re-run on the merge commit hasn't shown its re-run yet: it still shows the failed first run, by that
 * run's URL, less than MAIN_RERUN_DEADLINE_MS after the ask.
 */
export function rerunNotShown(reruns: MainRerun[], failed: CheckRun[], now: Date): boolean {
  return reruns.some((r) => !r.refused && now.getTime() - r.requestedAt.getTime() < MAIN_RERUN_DEADLINE_MS &&
    failed.some((f) => f.name === r.check && f.url === r.firstUrl));
}

type FlakyDeps = { pool: pg.Pool; repoHost: RepoHost; flakyTracker?: FlakyTracker | undefined; now: Date };

/**
 * Files the tests of each check re-run on the merge commit that passed there, not yet filed, as flaky in `repo`, the
 * item's repo, with `item` as `#<n>`. `runs` are the commit's check runs, read here when not given. A filing GitHub
 * refuses is logged; GitHub failing throws, so the next pass tries again, and fileFlaky's markers file nothing twice.
 */
export async function fileFlakyReruns(d: FlakyDeps, c: Commit, repo: string, item: string, runs?: CheckRun[]): Promise<void> {
  if (!d.flakyTracker) return;
  const due = (await rerunsOf(d.pool, c)).filter((r) => !r.refused && !r.flakyFiled);
  if (!due.length) return;
  runs ??= await d.repoHost.checkRuns(repo, c.merge_sha);
  const passed: FlakyRerun[] = due.flatMap((r) => {
    const run = runs!.find((x) => x.name === r.check && x.status === "success");
    return run ? [{ check: r.check, sha: c.merge_sha, firstRunUrl: r.firstUrl, rerunUrl: run.url, tests: r.tests }] : [];
  });
  if (!passed.length) return;
  const tracker = d.flakyTracker;
  await withTx(d.pool, async (tx) => {
    // The cell API files flaky tests under the same lock, so the two never file one test twice at once.
    await tx.query("select pg_advisory_xact_lock(1065, hashtext($1))", [repo]);
    for (const o of await fileFlaky(tracker, repo, item, passed)) {
      if ("error" in o) console.error(`scheduler: the flaky issue for the test "${o.test}" on ${c.merge_sha} couldn't be filed in ${repo}: ${o.error}`);
    }
    await tx.query("update main_rerun set flaky_filed_at = $4 where repo_id = $1 and merge_sha = $2 and check_name = any($3)",
      [c.repo_id, c.merge_sha, passed.map((p) => p.check), d.now]);
  });
}
