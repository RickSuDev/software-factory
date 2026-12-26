// #1137: a CI re-run the worker asks for itself, on the head of an InReview item's PR (PBI 233, PBI 235) or on a merge
// check (#1073), names the flaky test it proves, as a stage's re-run does since #1065. When the worker asks for the
// re-run, `ci_rerun` records each re-run check's first run: its URL and the tests its log named. Once every re-run check
// has finished, each one that passed had a flaky first run, so each test that first run named is filed as a flaky-test
// issue in the item's repo, or commented on in the open one naming it (src/control/flaky-filing.ts). A first run that
// named no test files nothing, and the worker logs a line naming the check and the commit. A check that failed again is
// a real failure, so nothing is filed for it.
//
// `ci_rerun.flaky_filed_at` is set in the filing's transaction, so the poller and a webhook delivery reading the same
// re-run file once between them, and a later read files nothing, even after the issue was closed. Filing that GitHub
// refuses is logged, and not tried again. GitHub failing or out of reach rolls the mark back, so the next read tries again, and the
// markers fileFlaky leaves keep that retry from filing twice.
import type pg from "pg";
import type { CiCheck, RepoHost } from "../adapters/types.ts";
import { githubFailed } from "../adapters/github/errors.ts";
import { rateLimited } from "../adapters/github/rate-limit.ts";
import type { FirstRun } from "../cell/ci-rerun.ts";
import { withTx } from "../store/db.ts";
import { fileFlaky, MAX_FLAKY_TESTS, type FlakyRerun, type FlakyTracker } from "../control/flaky-filing.ts";

/**
 * #1137: the worker prints this as it starts. A worker re-run that passes is rare, so the line is the live evidence that
 * the running worker files flaky-test issues for one.
 */
export const WORKER_FLAKY_RERUN_LINE =
  "poller: files flaky-test issues for the CI re-runs it asks for on a PR in review and on a merge check, naming each test a first run failed once its re-run goes green (#1137)";

/** A re-run the worker asked for and hasn't filed for: the item it belongs to, its checks, when it was asked, and their first runs. */
type Row = { run_id: string; external_id: string; checks: string[]; requested_at: Date; first_runs: FirstRun[] };

/**
 * Whether the re-run of `name` has finished: GitHub lists it, none of its runs is pending, and a failed run finished
 * after the ask, since GitHub may still show the old failed run for a while after it. A run with no finish time is taken
 * as it reads, as afterRerun takes it.
 */
function settled(name: string, checks: CiCheck[], requestedAt: Date): boolean {
  const mine = checks.filter((c) => c.name === name);
  if (!mine.length || mine.some((c) => c.conclusion === "pending")) return false;
  return !mine.some((c) => c.conclusion !== "success" && !!c.completedAt && Date.parse(c.completedAt) <= requestedAt.getTime());
}

const passed = (name: string, checks: CiCheck[]) => {
  const mine = checks.filter((c) => c.name === name);
  return mine.length > 0 && mine.every((c) => c.conclusion === "success");
};

/** The re-run checks of `row` that passed on `sha`, each with its first run, as fileFlaky takes them. */
export function passedWorkerReruns(sha: string, row: Pick<Row, "checks" | "first_runs">, checks: CiCheck[]): FlakyRerun[] {
  return row.checks.filter((n) => passed(n, checks)).map((name) => {
    const f = row.first_runs.find((x) => x.name === name);
    return {
      check: name, sha, firstRunUrl: f?.url ?? "", rerunUrl: checks.find((c) => c.name === name && c.url)?.url ?? "", tests: [...(f?.tests ?? [])],
      ...(f?.logUnread ? { logUnread: true } : {}),
    };
  });
}

/**
 * Files the flaky tests of each re-run the worker asked for on `sha` in `repo` that has finished and hasn't been filed
 * for, whichever item's run asked for it. Reads CI on `sha` only when such a re-run is recorded. Never throws for a
 * filing GitHub refuses, which it logs and doesn't try again; GitHub failing or out of reach throws, and the mark is
 * rolled back so the next read tries again.
 */
export async function fileWorkerReruns(pool: pg.Pool, host: RepoHost, tracker: FlakyTracker | undefined, repo: string, sha: string): Promise<void> {
  if (!tracker) return;
  const rows = (await pool.query<Row>(
    `select cr.run_id, i.external_id, cr.checks, cr.requested_at, cr.first_runs
     from ci_rerun cr join run r on r.id = cr.run_id join item i on i.id = r.item_id join repo on repo.id = r.repo_id
     where cr.sha = $2 and cr.first_runs is not null and cr.flaky_filed_at is null and lower(repo.url) = lower($1)
     order by i.external_id`,
    [`https://github.com/${repo}`, sha],
  )).rows;
  if (!rows.length) return;
  const checks = await host.ciChecksOnSha(repo, sha);
  if (!checks) return;
  for (const row of rows) {
    if (!row.checks.every((n) => settled(n, checks, row.requested_at))) continue;
    await withTx(pool, (c) => fileOne(c, tracker, repo, sha, row, checks));
  }
}

/**
 * Marks `row`'s re-run filed and files it, in one transaction under the cell API's per-repo lock on flaky filing, so
 * two runs that hit the same flake at once file one issue. GitHub failing or out of reach throws, which rolls the
 * mark back for the next read to try again.
 */
async function fileOne(c: pg.PoolClient, tracker: FlakyTracker, repo: string, sha: string, row: Row, checks: CiCheck[]): Promise<void> {
  const took = await c.query(
    "update ci_rerun set flaky_filed_at = now() where run_id = $1 and sha = $2 and flaky_filed_at is null",
    [row.run_id, sha],
  );
  if (took.rowCount !== 1) return;
  const item = row.external_id;
  const reruns = passedWorkerReruns(sha, row, checks);
  for (const r of reruns.filter((x) => !x.tests.length)) {
    console.log(r.logUnread
      ? `poller: the re-run of the check "${r.check}" on ${sha} passed for item ${item}, but its first run's log couldn't be read, so it named no failing test and no flaky issue was filed`
      : `poller: the re-run of the check "${r.check}" on ${sha} passed for item ${item}, but its first run's log named no failing test, so no flaky issue was filed`);
  }
  // As the cell API's route, at most MAX_FLAKY_TESTS tests of one check run are filed, and the log says so of the rest.
  const named = reruns.filter((x) => x.tests.length).map((x) => ({ ...x, tests: x.tests.slice(0, MAX_FLAKY_TESTS) }));
  for (const r of reruns.filter((x) => x.tests.length > MAX_FLAKY_TESTS)) {
    console.error(`poller: the check "${r.check}" on ${sha} named ${r.tests.length} failing tests for item ${item}, and only the first ${MAX_FLAKY_TESTS} are filed as flaky`);
  }
  if (!named.length) return;
  await c.query("select pg_advisory_xact_lock(1065, hashtext($1))", [repo]);
  try {
    for (const o of await fileFlaky(tracker, repo, `#${item}`, named)) {
      const of = named.filter((x) => x.tests.includes(o.test)).map((x) => `"${x.check}"`).join(", ");
      if ("error" in o) console.error(`poller: the flaky issue for the test "${o.test}" of ${of} on ${sha} couldn't be filed in ${repo} for item ${item}: ${o.error}`);
      else if (o.action !== "already") console.log(`poller: ${o.action === "filed" ? "filed" : "commented on"} flaky issue #${o.issue} in ${repo} for the test "${o.test}" of ${of} on ${sha}, for item ${item}`);
    }
  } catch (e) {
    if (githubFailed(e) || rateLimited(e)) throw e;
    console.error(`poller: the flaky issues for the re-run on ${sha} couldn't be filed in ${repo} for item ${item}:`, e);
  }
}
