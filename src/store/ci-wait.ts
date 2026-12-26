// PBI 515: the Queued items the factory passes over while CI on the commit their stage pushed is still running.
import type pg from "pg";
import { rateLimited } from "../adapters/github/rate-limit.ts";
import type { RepoHost } from "../adapters/types.ts";
import { ciPendingCapMs } from "../config/repo-config.ts";
import { NONE_AFTER_MS, PENDING_CI_CAP_MS, type CarriedRerun } from "../core/ci-wait.ts";
import { repoName } from "./runs.ts";

/**
 * A Queued item whose stage ended its claim while CI on `sha` was still running, from `since`, still within the cap.
 * PBI 853: `capMs` is the cap the cell waited under, from the run's pinned config, as its ci_pending transition recorded
 * it. A transition from before the cell recorded one has none, and the repo's config on main gives the cap instead.
 * #974: `rerunOld` is each check's run before the re-run the stage asked for just before it ended its claim, as its
 * ci_pending transition's `rerun.old` names it, so the item is held until CI shows each re-run, as its claim would.
 */
export type CiWait = { itemId: string; repo: string; sha: string; since: Date; capMs?: number; rerunOld?: NonNullable<CarriedRerun["old"]> };

/**
 * Every Queued item whose last transition is `ci_pending` (PBI 515), whatever its wait. waitingOnCi keeps those within
 * their cap. One past it is claimable again, so its claim reads CI once more and, when CI still runs, asks the
 * pending-CI question (PBI 234, PBI 853).
 */
export async function ciWaits(c: pg.Pool | pg.PoolClient): Promise<CiWait[]> {
  const rows = (await c.query<{ id: string; sha: string; since: Date; cap_minutes: string | null; rerun_old: unknown; repo_url: string }>(
    `select i.id, e.payload->>'sha' as sha, (e.payload->>'since')::timestamptz as since, e.payload->>'capMinutes' as cap_minutes,
       e.payload->'rerun'->'old' as rerun_old, repo.url as repo_url
     from item i
     join lateral (select payload from event e where e.item_id = i.id and e.kind = 'transition' order by e.at desc, e.id desc limit 1) e on true
     join lateral (select repo_id from run r where r.item_id = i.id and r.ended_at is null order by r.started_at desc limit 1) r on true
     join repo on repo.id = r.repo_id
     where i.state = 'Queued' and e.payload->>'event' = 'ci_pending'`,
  )).rows;
  return rows.map((r) => {
    const cap = r.cap_minutes === null ? NaN : Number(r.cap_minutes);
    const old = Array.isArray(r.rerun_old) ? (r.rerun_old as NonNullable<CarriedRerun["old"]>).filter((o) => o && typeof o.name === "string") : [];
    return { itemId: r.id, repo: repoName(r.repo_url), sha: r.sha, since: r.since, ...(Number.isInteger(cap) && cap > 0 ? { capMs: cap * 60_000 } : {}),
      ...(old.length ? { rerunOld: old } : {}) };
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
 */
export function withinCap(waits: CiWait[], caps: Map<string, number>, now: Date): CiWait[] {
  return waits.filter((w) => now.getTime() - w.since.getTime() < (w.capMs ?? caps.get(w.repo) ?? PENDING_CI_CAP_MS));
}

type CiReader = Pick<RepoHost, "checksOnSha" | "ciChecksOnSha"> & Partial<Pick<RepoHost, "requiredChecks" | "reportedChecksOnSha">>;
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
 * The items of ciWaits, within their repo's cap (PBI 853), on whose commit CI is still running, as the repo host answers now. CI that passed, failed or
 * was cancelled lets the item be claimed, and its claim reads the answer. No checks on the commit yet holds the item for
 * NONE_AFTER_MS from when its stage began waiting, as the cell API reads them as pending that long. A host that can't
 * answer doesn't hold the item back: its claim reads CI itself, and ends again if CI still runs.
 * A failure while other checks on the commit still run is CI still running too: the host answers failure as soon as
 * one check fails, and the claim waits for every check to finish before it re-runs the failed ones.
 * #974: so is a failure on a commit whose re-run CI doesn't show yet: a wait with `rerunOld` is held while any re-run
 * check still shows its old run, by the same URL and no later finish, as its claim counts that as CI still running.
 * #759: CI that passed or was cancelled while a check the repo requires on main has no check run on the commit yet
 * counts as no checks yet, so it holds the item for NONE_AFTER_MS too. A fast check that passed first, such as lint,
 * no longer frees the item before `ci` has started. A host that can't tell the required checks, or whose read of them
 * fails, requires none.
 * PBI 853: a wait is held by the cap its cell recorded on its ci_pending transition. Only for a wait that recorded none
 * does `caps` read the repo's config.yml on main for its `ci_pending_minutes`. The scheduler and Floor pass their repo
 * host. Without it such a wait gets PENDING_CI_CAP_MS and the host is asked only about CI.
 */
export async function waitingOnCi(c: pg.Pool | pg.PoolClient, repoHost: CiReader | undefined, now: Date, caps?: ConfigReader): Promise<Set<string>> {
  if (!repoHost) return new Set();
  const waits = await ciWaits(c);
  if (waits.length === 0) return new Set();
  const uncapped = waits.filter((w) => w.capMs === undefined).map((w) => w.repo);
  return heldOnCi(withinCap(waits, uncapped.length ? await capsOf(uncapped, caps ?? {}) : new Map(), now), repoHost, now);
}

/**
 * What CI on one commit says for the items waiting on it: still running, no checks yet, failed with every check
 * finished (and the checks as read, for a wait on a re-run), passed or cancelled (#759: before its required checks are
 * looked at), or neither (or unread).
 */
type CiOnCommit = "running" | "none" | "free" | "passed" | { failed: CiCheck[] };

/**
 * PBI 728: the items of `waits` that CI holds back. Every commit is read at once, once per repo and commit however many
 * items wait on it, so a slow host costs about one answer, not one per item. A read that fails frees only the items on
 * its commit. #759: each repo's required checks are read at most once, and only once a commit's CI otherwise passed, so
 * a commit missing one counts as having no checks yet.
 */
export async function heldOnCi(waits: CiWait[], repoHost: CiReader, now: Date): Promise<Set<string>> {
  const required = new Map<string, Promise<string[]>>();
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
  const judged = await Promise.all(answers.map(async (a) => (a.ci === "passed" && (await requiredAbsent(repoHost, a.ws, await requiredOf(a.ws[0]!.repo))) ? { ...a, ci: "none" as const } : a)));
  const out = new Set<string>();
  for (const { ws, ci } of judged) {
    for (const w of ws) {
      if (ci === "running" || (ci === "none" && now.getTime() - w.since.getTime() < NONE_AFTER_MS)) out.add(w.itemId);
      else if (typeof ci === "object" && w.rerunOld && rerunNotShown(w.rerunOld, ci.failed)) out.add(w.itemId);
    }
  }
  return out;
}

/** #759: the checks `repo` requires on main before a merge, or none when the host can't tell them or the read fails. */
async function requiredChecks(repoHost: CiReader, repo: string): Promise<string[]> {
  if (!repoHost.requiredChecks) return [];
  try {
    return await repoHost.requiredChecks(repo, "main");
  } catch (e) {
    console.error(`reading the checks ${repo} requires failed, so its items aren't held back for them:`, e);
    return [];
  }
}

async function ciOn(repoHost: CiReader, repo: string, sha: string, items: string[]): Promise<CiOnCommit> {
  const who = `item${items.length > 1 ? "s" : ""} ${items.join(", ")}`;
  try {
    const status = await repoHost.checksOnSha(repo, sha);
    if (status === "pending") return "running";
    if (status === "none") return "none";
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
 * #759: whether a check of `required` hasn't reported yet on the commit `ws` wait on, as a check run or a commit
 * status. A read that fails finds none absent.
 */
async function requiredAbsent(repoHost: CiReader, ws: CiWait[], required: string[]): Promise<boolean> {
  if (required.length === 0) return false;
  const { repo, sha } = ws[0]!;
  const who = `item${ws.length > 1 ? "s" : ""} ${ws.map((w) => w.itemId).join(", ")}`;
  try {
    const names = new Set(repoHost.reportedChecksOnSha
      ? await repoHost.reportedChecksOnSha(repo, sha)
      : (await repoHost.ciChecksOnSha(repo, sha) ?? []).map((c) => c.name));
    return required.some((r) => !names.has(r));
  } catch (e) {
    console.error(`reading the checks on ${sha} for ${who} failed, so it isn't held back for a required one:`, e);
    return false;
  }
}
