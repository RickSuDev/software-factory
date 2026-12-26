// PBI 515: the Queued items the factory passes over while CI on the commit their stage pushed is still running.
import type pg from "pg";
import { rateLimited, type RateLimited } from "../adapters/github/rate-limit.ts";
import type { RepoHost } from "../adapters/types.ts";
import { ciPendingCapMs } from "../config/repo-config.ts";
import { cancelledWaitEnds, NONE_AFTER_MS, PENDING_CI_CAP_MS, type CarriedRerun } from "../core/ci-wait.ts";
import { repoName, runBranch } from "./runs.ts";

/**
 * A Queued item whose stage ended its claim while CI on `sha` was still running, from `since`, still within the cap.
 * PBI 853: `capMs` is the cap the cell waited under, from the run's pinned config, as its ci_pending transition recorded
 * it. A transition from before the cell recorded one has none, and the repo's config on main gives the cap instead.
 * #974: `rerunOld` is each check's run before the re-run the stage asked for just before it ended its claim, as its
 * ci_pending transition's `rerun.old` names it, so the item is held until CI shows each re-run, as its claim would.
 * #1040: `cancelledAt` is when a person cancelled the run on `sha` while the run's branch, `branch`, still pointed at
 * it, as the ci_pending transition names it. Such a wait is held while CI on `sha` stays cancelled and nothing newer was
 * pushed to the branch, for the hour from the earlier of `since` and `cancelledAt`.
 */
export type CiWait = {
  itemId: string; repo: string; sha: string; since: Date; capMs?: number; rerunOld?: NonNullable<CarriedRerun["old"]>;
  cancelledAt?: Date; branch?: string;
};

/**
 * Every Queued item whose last transition is `ci_pending` (PBI 515), whatever its wait. waitingOnCi keeps those within
 * their cap. One past it is claimable again, so its claim reads CI once more and, when CI still runs, asks the
 * pending-CI question (PBI 234, PBI 853).
 */
export async function ciWaits(c: pg.Pool | pg.PoolClient): Promise<CiWait[]> {
  const rows = (await c.query<{ id: string; sha: string; since: Date; cap_minutes: string | null; rerun_old: unknown; repo_url: string;
    cancelled_at: string | null; branch: string | null; external_id: string; run_number: number | null }>(
    `select i.id, e.payload->>'sha' as sha, (e.payload->>'since')::timestamptz as since, e.payload->>'capMinutes' as cap_minutes,
       e.payload->'rerun'->'old' as rerun_old, repo.url as repo_url, e.payload->>'cancelledAt' as cancelled_at,
       r.branch, i.external_id, r.run_number
     from item i
     join lateral (select payload from event e where e.item_id = i.id and e.kind = 'transition' order by e.at desc, e.id desc limit 1) e on true
     join lateral (select repo_id, branch, run_number from run r where r.item_id = i.id and r.ended_at is null order by r.started_at desc limit 1) r on true
     join repo on repo.id = r.repo_id
     where i.state = 'Queued' and e.payload->>'event' = 'ci_pending'`,
  )).rows;
  return rows.map((r) => {
    const cap = r.cap_minutes === null ? NaN : Number(r.cap_minutes);
    const old = Array.isArray(r.rerun_old) ? (r.rerun_old as NonNullable<CarriedRerun["old"]>).filter((o) => o && typeof o.name === "string") : [];
    const cancelledAt = r.cancelled_at === null ? null : new Date(r.cancelled_at);
    const cancelled = cancelledAt && !Number.isNaN(cancelledAt.getTime()) && r.run_number !== null
      ? { cancelledAt, branch: runBranch({ branch: r.branch, externalId: r.external_id, runNumber: r.run_number }) } : {};
    return { itemId: r.id, repo: repoName(r.repo_url), sha: r.sha, since: r.since, ...(Number.isInteger(cap) && cap > 0 ? { capMs: cap * 60_000 } : {}),
      ...(old.length ? { rerunOld: old } : {}), ...cancelled };
  });
}

type ConfigReader = Partial<Pick<RepoHost, "readFile">>;

/**
 * PBI 853: each repo's pending-CI cap in milliseconds, its config.yml's `ci_pending_minutes` on main, read once per
 * repo and all at once. A key that's missing or wrong, a repo without a config, a host that reads no files or a read
 * that fails leaves the repo at PENDING_CI_CAP_MS, the 60 minutes every repo had before the key.
 */
export async function capsOf(repos: string[], host: ConfigReader): Promise<Map<string, number>> {
  const unique = [...new Set(repos)];
  return new Map(await Promise.all(unique.map(async (repo): Promise<[string, number]> => {
    if (!host.readFile) return [repo, PENDING_CI_CAP_MS];
    try {
      return [repo, ciPendingCapMs(await host.readFile(repo, "main", ".factory/config.yml"))];
    } catch (e) {
      console.error(`reading ci_pending_minutes for ${repo} failed, so its items wait on CI for ${PENDING_CI_CAP_MS / 60_000} minutes:`, e);
      return [repo, PENDING_CI_CAP_MS];
    }
  })));
}

/**
 * PBI 853: the waits whose cap hasn't passed since their stage began waiting. A wait's own `capMs`, the one its cell
 * waited under, comes first, so the scheduler frees the item when the cell would ask, even when main's config has
 * changed since the run pinned its own. `caps`, from main, serves only a wait that recorded none.
 * #1040: a wait on a run a person cancelled is kept while either limit has time left: the pending-CI cap from `since`,
 * or its hour, PENDING_CI_CAP_MS from the earlier of `since` and `cancelledAt`, whatever the repo's cap. Which one
 * holds it depends on what CI reads now, so heldOnCi chooses: the hour while CI stays cancelled, the cap for a re-run.
 * Such a wait comes back with the cap it got here as its `capMs`, for heldOnCi to apply.
 */
export function withinCap(waits: CiWait[], caps: Map<string, number>, now: Date): CiWait[] {
  return waits.flatMap((w) => {
    const capMs = w.capMs ?? caps.get(w.repo) ?? PENDING_CI_CAP_MS;
    if (!w.cancelledAt) return now.getTime() - w.since.getTime() < capMs ? [w] : [];
    return withinPendingCap({ ...w, capMs }, now) || withinCancelledHour(w, now) ? [{ ...w, capMs }] : [];
  });
}

const withinPendingCap = (w: CiWait, now: Date) => now.getTime() - w.since.getTime() < (w.capMs ?? PENDING_CI_CAP_MS);
const withinCancelledHour = (w: CiWait, now: Date) => !!w.cancelledAt && now.getTime() < cancelledWaitEnds(w.since, w.cancelledAt).getTime();

type CiReader = Pick<RepoHost, "checksOnSha" | "ciChecksOnSha"> & Partial<Pick<RepoHost, "requiredChecks" | "reportedChecksOnSha" | "commitsAfter" | "onBranch">>;
type CiCheck = NonNullable<Awaited<ReturnType<RepoHost["ciChecksOnSha"]>>>[number];

/**
 * #974: whether a re-run check still shows its old run, as the cell's rerunShown tells: a check shows its re-run once
 * it reads at a new URL, or has finished again after its old run finished. A check with neither is taken as it reads.
 */
export function rerunNotShown(old: NonNullable<CarriedRerun["old"]>, now: CiCheck[]): boolean {
  return old.some((o) => !now.some((c) => c.name === o.name && (
    (!!o.url && c.url !== o.url) ||
    (c.conclusion !== "pending" && !!o.completedAt && !!c.completedAt && Date.parse(c.completedAt) > Date.parse(o.completedAt)) ||
    (!o.url && !o.completedAt))));
}

/**
 * The items of ciWaits, within their repo's cap (PBI 853), on whose commit CI is still running, as the repo host answers now. CI that passed or
 * failed lets the item be claimed, and its claim reads the answer, as does CI that was cancelled, apart from the #1040
 * case below. No checks on the commit yet holds the item for
 * NONE_AFTER_MS from when its stage began waiting, as the cell API reads them as pending that long. A host that can't
 * answer doesn't hold the item back: its claim reads CI itself, and ends again if CI still runs.
 * A failure while other checks on the commit still run is CI still running too: the host answers failure as soon as
 * one check fails, and the claim waits for every check to finish before it re-runs the failed ones.
 * #974: so is a failure on a commit whose re-run CI doesn't show yet: a wait with `rerunOld` is held while any re-run
 * check still shows its old run, by the same URL and no later finish, as its claim counts that as CI still running.
 * #759: CI that passed or failed while a check the repo requires on main has no check run or commit status on the
 * commit yet counts as no checks yet, so it holds the item for NONE_AFTER_MS too. A fast check that finished first,
 * such as lint, no longer frees the item before `ci` has started. A host that can't tell the required checks, or whose
 * read of them fails, requires none. A read GitHub's rate limit refused holds the item within NONE_AFTER_MS (#826).
 * PBI 853: a wait is held by the cap its cell recorded on its ci_pending transition. Only for a wait that recorded none
 * does `caps` read the repo's config.yml on main for its `ci_pending_minutes`. The scheduler and Floor pass their repo
 * host. Without it such a wait gets PENDING_CI_CAP_MS and the host is asked only about CI.
 * #1040: CI that was cancelled holds a wait whose stage ended its claim on a run a person cancelled, within its hour,
 * while nothing newer was pushed to the run's branch. A re-run still running holds it as CI still running does, under
 * the pending-CI cap from `since`, as the cell reads it.
 */
export async function waitingOnCi(c: pg.Pool | pg.PoolClient, repoHost: CiReader | undefined, now: Date, caps?: ConfigReader): Promise<Set<string>> {
  if (!repoHost) return new Set();
  const waits = await ciWaits(c);
  if (waits.length === 0) return new Set();
  const uncapped = waits.filter((w) => w.capMs === undefined).map((w) => w.repo);
  return heldOnCi(withinCap(waits, uncapped.length ? await capsOf(uncapped, caps ?? {}) : new Map(), now), repoHost, now);
}

/**
 * What CI on one commit says for the items waiting on it: still running, no checks yet, cancelled (#1040), failed with
 * every check finished (and the checks as read, for a wait on a re-run), passed, or neither (or unread). #759: "passed" and
 * failed are what the checks that reported say, before the required ones are looked for.
 */
type CiOnCommit = "running" | "none" | "cancelled" | "free" | "passed" | { failed: CiCheck[] };

/** #759: the hold acts only in the short gap before a required check reports, so the worker prints this once as it starts, as its live evidence. */
export const REQUIRED_CHECKS_LINE = `worker: an item waiting on CI is passed over until every check its repo requires on main has reported on its commit, for at most ${NONE_AFTER_MS / 60_000} minutes (#759)`;

/**
 * PBI 728: the items of `waits` that CI holds back. Every commit is read at once, once per repo and commit however many
 * items wait on it, so a slow host costs about one answer, not one per item. A read that fails frees only the items on
 * its commit. #759: a commit whose CI passed or failed while a required check is absent counts as having no checks
 * yet. That holds a wait only within NONE_AFTER_MS, so the required checks are read only for a commit with a wait that
 * young, and each repo's at most once.
 */
export async function heldOnCi(waits: CiWait[], repoHost: CiReader, now: Date): Promise<Set<string>> {
  const required = new Map<string, Promise<string[] | RateLimited>>();
  const requiredOf = (repo: string) => {
    if (!required.has(repo)) required.set(repo, requiredChecks(repoHost, repo));
    return required.get(repo)!;
  };
  const byCommit = new Map<string, CiWait[]>();
  for (const w of waits) {
    const key = `${w.repo}@${w.sha}`;
    byCommit.set(key, [...(byCommit.get(key) ?? []), w]);
  }
  const answers = await Promise.all([...byCommit.values()].map(async (ws) => ({ ws, ci: await ciOn(repoHost, ws[0]!.repo, ws[0]!.sha, ws.map((w) => w.itemId)) })));
  const young = (w: CiWait) => now.getTime() - w.since.getTime() < NONE_AFTER_MS;
  const judged = await Promise.all(answers.map(async (a) => {
    const ask = (a.ci === "passed" || typeof a.ci === "object") && a.ws.some(young);
    return { ...a, absent: ask && await requiredAbsent(repoHost, a.ws, await requiredOf(a.ws[0]!.repo)) };
  }));
  // #1040: then the branches of the items on a cancelled run within its hour, all at once too.
  const onCancelled = answers.flatMap(({ ws, ci }) => ci === "cancelled" ? ws.filter((w) => withinCancelledHour(w, now)) : []);
  const still = new Set((await Promise.all(onCancelled.map(async (w) => await branchStill(repoHost, w) ? [w.itemId] : []))).flat());
  const out = new Set<string>();
  for (const { ws, ci, absent } of judged) {
    for (const w of ws) {
      if (ci === "cancelled") {
        if (still.has(w.itemId)) out.add(w.itemId);
        continue;
      }
      // #1040: a wait on a run a person cancelled whose CI reads anything else, as a re-run, is held by the pending-CI
      // cap from `since`, as the cell reads it, not by the cancelled run's hour.
      if (w.cancelledAt && !withinPendingCap(w, now)) continue;
      if (ci === "running" || ((ci === "none" || absent) && young(w))) out.add(w.itemId);
      else if (typeof ci === "object" && w.rerunOld && rerunNotShown(w.rerunOld, ci.failed)) out.add(w.itemId);
    }
  }
  return out;
}

/**
 * #759: the checks `repo` requires on main before a merge, or none when the host can't tell them or the read fails. A
 * read GitHub's rate limit refused answers its RateLimited, so the caller holds the items within NONE_AFTER_MS (#826).
 */
async function requiredChecks(repoHost: CiReader, repo: string): Promise<string[] | RateLimited> {
  if (!repoHost.requiredChecks) return [];
  try {
    return await repoHost.requiredChecks(repo, "main");
  } catch (e) {
    if (rateLimited(e)) return e;
    console.error(`reading the checks ${repo} requires failed, so its items aren't held back for them:`, e);
    return [];
  }
}

/**
 * #1040: whether the run's branch still points at the commit a person cancelled CI on, so nothing newer was pushed. A
 * host that can't read the branch, or a read that fails, frees the item: its claim reads the branch itself.
 * `commitsAfter` is empty both when the commit is the branch's head and when it isn't on the branch at all, as after a
 * force-push, so `onBranch` tells the two apart: a commit the branch no longer holds frees the item, as the cell would
 * find its run superseded.
 */
async function branchStill(repoHost: CiReader, w: CiWait): Promise<boolean> {
  if (!repoHost.commitsAfter || !repoHost.onBranch || !w.branch) return false;
  try {
    const [after, on] = await Promise.all([repoHost.commitsAfter(w.repo, w.branch, w.sha), repoHost.onBranch(w.repo, w.branch, w.sha)]);
    return after.length === 0 && on;
  } catch (e) {
    if (rateLimited(e)) return true;
    console.error(`reading ${w.branch} after ${w.sha} for item ${w.itemId} failed, so it isn't held back on its cancelled run:`, e);
    return false;
  }
}

async function ciOn(repoHost: CiReader, repo: string, sha: string, items: string[]): Promise<CiOnCommit> {
  const who = `item${items.length > 1 ? "s" : ""} ${items.join(", ")}`;
  try {
    const status = await repoHost.checksOnSha(repo, sha);
    if (status === "pending") return "running";
    if (status === "none") return "none";
    if (status === "cancelled") return "cancelled";
    if (status !== "failure") return "passed";
  } catch (e) {
    // #826: GitHub's rate limit refused the read, so CI is taken as still running: the items are passed over, not claimed.
    if (rateLimited(e)) return "running";
    console.error(`reading CI on ${sha} for ${who} failed, so it isn't held back for it:`, e);
    return "free";
  }
  try {
    const checks = await repoHost.ciChecksOnSha(repo, sha);
    return checks?.some((x) => x.conclusion === "pending") ? "running" : checks ? { failed: checks } : "free";
  } catch (e) {
    if (rateLimited(e)) return "running";
    console.error(`reading the checks on ${sha} for ${who} failed, so it isn't held back for them:`, e);
    return "free";
  }
}

/**
 * #759: whether one of the repo's `required` checks hasn't reported yet on the commit `ws` wait on, as a check run or a
 * commit status. A read that fails finds none absent. #826: a read GitHub's rate limit refused, this one or the one of
 * `required`, can't tell that every check reported, so it counts as one absent.
 */
async function requiredAbsent(repoHost: CiReader, ws: CiWait[], required: string[] | RateLimited): Promise<boolean> {
  if (rateLimited(required)) return true;
  if (required.length === 0) return false;
  const { repo, sha } = ws[0]!;
  const who = `item${ws.length > 1 ? "s" : ""} ${ws.map((w) => w.itemId).join(", ")}`;
  try {
    const names = new Set(repoHost.reportedChecksOnSha
      ? await repoHost.reportedChecksOnSha(repo, sha)
      : (await repoHost.ciChecksOnSha(repo, sha) ?? []).map((c) => c.name));
    return required.some((r) => !names.has(r));
  } catch (e) {
    if (rateLimited(e)) return true;
    console.error(`reading the checks on ${sha} for ${who} failed, so it isn't held back for a required one:`, e);
    return false;
  }
}
