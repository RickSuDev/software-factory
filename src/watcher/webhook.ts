// GitHub webhook intake. Only a delivery GitHub signed with the shared secret gets in, and each delivery id is
// acted on once, so a redelivery never produces a second event (spec §10).
import { createHmac, timingSafeEqual } from "node:crypto";
import type pg from "pg";
import type { FlakyTracker } from "../control/flaky-filing.ts";
import { botKey, loginKey, type BacklogAdapter, type ChangeCause, type FactoryWebhookEvent, type RepoHost } from "../adapters/types.ts";
import { mergeEvent } from "../core/states.ts";
import { withTx } from "../store/db.ts";
import { appendEvent } from "../store/events.ts";
import { IllegalTransition, transitionItem } from "../store/items.ts";
import { claimComment, CONSUMER, writeOutboxRows } from "../store/outbox.ts";
import { tryFileWorkerReruns } from "./flaky-reruns.ts";
import { fixesStandingBreak, headCiFailure, rerunLedger, sendBackForCi } from "./ci-head.ts";
import { readCloseDetail, WEBHOOK_CLOSE_READ_MS } from "./close-detail.ts";
import { dropMergeCheckBranch } from "./merge-check.ts";
import { logAttemptedMerge } from "./merge.ts";

/** True only for `sha256=` plus the hex HMAC-SHA256 of the body. A `sha1=` header or no header is false. */
export function verifySignature(secret: string, rawBody: Buffer, header: string | undefined): boolean {
  // An empty secret would accept anything signed with an empty key, so a missing secret refuses every delivery.
  if (!secret || !header?.startsWith("sha256=")) return false;
  const want = Buffer.from(`sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`);
  const got = Buffer.from(header);
  return got.length === want.length && timingSafeEqual(got, want);
}

export type WebhookDeps = {
  pool: pg.Pool;
  secret: string;
  parse: (headers: Record<string, string>, body: unknown) => FactoryWebhookEvent;
  /**
   * PBI 235: where a `checks_completed` delivery reads the PR's head and the checks CI reported on it, so a failure on
   * the head of an InReview item's PR sends the item back to address. Unset, such a delivery only records its event.
   */
  repoHost?: RepoHost;
  /** #1137: where a worker re-run that passed files its flaky test, as the poller's `flakyTracker`. Unset, nothing is filed. */
  flakyTracker?: FlakyTracker;
  /**
   * #879: the board of a backlog source, by its id, where a `pr_closed` delivery reads who closed the item's issue, and
   * with what comment, before it withdraws the item. Unset, the withdrawal records only who closed the PR.
   */
  backlogFor?: (sourceId: string) => BacklogAdapter;
  /** #879: how long that read may take before the item is withdrawn without it. WEBHOOK_CLOSE_READ_MS unless a test sets it. */
  closeReadMs?: number;
};

/**
 * 401 for a bad signature, with nothing written. 400 for a signed body with no delivery id or no JSON. Otherwise the
 * delivery id, one `webhook` event and, for a comment, its outbox rows go in together: 204 the first time, 200 with no
 * event for a redelivery. The worker runs a comment's /approve, /changes or /answer from those rows (PBI 219), so a
 * redelivery never applies the same comment twice.
 */
export async function handleWebhook(deps: WebhookDeps, req: { headers: Record<string, string | undefined>; rawBody: Buffer }): Promise<{ status: 200 | 204 | 400 | 401 }> {
  const headers = Object.fromEntries(Object.entries(req.headers).filter((e): e is [string, string] => typeof e[1] === "string").map(([k, v]) => [k.toLowerCase(), v]));
  if (!verifySignature(deps.secret, req.rawBody, headers["x-hub-signature-256"])) return { status: 401 };
  const deliveryId = headers["x-github-delivery"];
  if (!deliveryId) return { status: 400 };
  let body: unknown;
  try {
    body = JSON.parse(req.rawBody.toString("utf8"));
  } catch {
    return { status: 400 };
  }
  const c = await deps.pool.connect();
  let event: FactoryWebhookEvent;
  try {
    await c.query("begin");
    const fresh = await c.query("insert into webhook_delivery (id) values ($1) on conflict (id) do nothing", [deliveryId]);
    if (fresh.rowCount === 0) {
      await c.query("rollback");
      return { status: 200 };
    }
    event = deps.parse(headers, body);
    const eventId = await appendEvent(c, {
      actor: "system", actorId: "github", itemId: null, kind: "webhook",
      payload: { deliveryId, githubEvent: headers["x-github-event"] ?? null, event },
    });
    // A comment names items by issue number, and the same number can be an item on each of several boards, so it gets
    // one comment command row per item with that number, and none when no board has one (2026-11-07 design, §07).
    // An item a board poll already took the comment in for gets no row, so the comment is applied once (#371).
    if (event.kind === "comment") {
      const items = await c.query<{ id: string }>("select id from item where external_id = $1 order by id", [event.externalId]);
      await writeOutboxRows(c, CONSUMER.commentCommands, eventId, await claimComment(c, event.commentId, items.rows.map((r) => r.id)));
    }
    await c.query("commit");
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
  // A failed move is logged, not thrown: the delivery is already recorded, so GitHub's redelivery would be dropped,
  // and the poller's next pass catches the same merge, close or review from the PR's state.
  await applyPrEvent(deps.pool, event, deps).catch((e) => console.error(`applying ${event.kind} failed, the poller retries it:`, e));
  if (event.kind === "checks_completed" && deps.repoHost) {
    await applyChecksCompleted(deps.pool, deps.repoHost, event, deps.flakyTracker).catch((e) => console.error("applying checks_completed failed, the poller retries it:", e));
  }
  return { status: 204 };
}

const github = { actor: "system", actorId: "github" } as const;

/**
 * Plan Task 17: what a merge, a close or a review does to the item whose open run holds the PR. A merge moves InReview,
 * InProgress during address, NeedsInput (PBI 194), FeatureChangeRequest (PBI 364), Queued waiting to be claimed at any
 * stage (#596, #1340), or SignOff with the PR an unlock kept (#1340) to Accepted and records `merge_sha`; the scheduler's CI poll then decides Done or
 * Failed. A close without a merge withdraws the item, recording how its issue closed if it's
 * closed by then, and otherwise who closed the PR (#879). A changes-requested review with a summary from an allowlisted
 * login, newer than `run.reviews_seen_at`, sends an InReview item back to address (Run contract 10). An item another path moved
 * first is left alone.
 */
async function applyPrEvent(pool: pg.Pool, e: FactoryWebhookEvent, { repoHost: host, backlogFor, closeReadMs = WEBHOOK_CLOSE_READ_MS }: WebhookDeps): Promise<void> {
  if (e.kind !== "pr_merged" && e.kind !== "pr_closed" && !(e.kind === "review" && e.state === "changes_requested")) return;
  const row = (await pool.query<{ item_id: string; source_id: string; external_id: string; item_repo: string | null; state: string; run_id: string; reviews_seen_at: Date | null; trusted_bot: string | null }>(
    `select i.id as item_id, i.source_id, i.external_id, i.repo as item_repo, i.state, r.id as run_id, r.reviews_seen_at, repo.trusted_bot from run r join item i on i.id = r.item_id join repo on repo.id = r.repo_id
     where r.ended_at is null and r.pr_number = $1 and lower(repo.url) = lower($2)`,
    [e.prNumber, `https://github.com/${e.repo}`],
  )).rows[0];
  if (!row) return;
  try {
    if (e.kind === "pr_merged") {
      if (!["InReview", "InProgress", "NeedsInput", "FeatureChangeRequest", "Queued", "SignOff"].includes(row.state)) return;
      await withTx(pool, async (c) => {
        await transitionItem(c, row.item_id, mergeEvent(row.state), github);
        await c.query("update run set merge_sha = $2 where id = $1", [row.run_id, e.mergeSha]);
        // A merge the factory asked for whose answer it never got is still logged as the factory's (PBI 181).
        await logAttemptedMerge(c, row.item_id, e.prNumber, e.mergeSha, github);
      });
      // #1073: a merge check that ran when the PR merged leaves its branch, which nothing later deletes.
      await dropMergeCheckBranch(host, e.repo, e.prNumber, "merged");
    } else if (e.kind === "pr_closed") {
      // The factory's own close comes from moving the item already, so only someone else's withdraws it.
      // trusted_bot may be stored without "[bot]" (issue #79), and GitHub always sends an App's login with it.
      if (row.trusted_bot && loginKey(e.by) === botKey(row.trusted_bot)) return;
      // A person who closed the issue and then its PR is recorded here, since this delivery beats the next poll (#879).
      // With the issue open, or its read failed or too slow, whoever closed the PR, a person or a bot, closed the item.
      const detail = {
        ...(e.by ? { closedBy: e.by } : {}),
        ...(backlogFor ? await readCloseDetail(backlogFor(row.source_id), row.external_id, row.item_repo ?? e.repo, closeReadMs) : {}),
      };
      await withTx(pool, (c) => transitionItem(c, row.item_id, "withdrawn", github, detail));
      await dropMergeCheckBranch(host, e.repo, e.prNumber, "closed");
    } else {
      if (row.state !== "InReview") return;
      // The payload carries no line comments, so a review with no summary may hold nothing but a reply inside the
      // factory's own thread. The poller tells which, as it does for a review that only comments (PBI 130).
      if (!e.body.trim()) return;
      if (row.reviews_seen_at && new Date(e.submittedAt).getTime() <= row.reviews_seen_at.getTime()) return;
      const trusted = await pool.query(`select 1 from "user" where lower(github_login) = lower($1)`, [e.author]);
      if (!trusted.rowCount) return;
      await withTx(pool, async (c) => {
        // The move names its cause, the review delivered (PBI 258).
        const cause: ChangeCause = { kind: "review", author: e.author, body: e.body, submittedAt: e.submittedAt };
        await transitionItem(c, row.item_id, "changes_requested", github, { cause });
        await c.query("update run set next_stage = 'address' where id = $1", [row.run_id]);
      });
    }
  } catch (err) {
    if (!(err instanceof IllegalTransition)) throw err;
  }
}

/**
 * PBI 235: checks completed on `sha` in the repo. Each InReview item whose open run's PR in that repo has `sha` as its
 * head, as the PR is read now, and whose CI failed there, goes back to address with the failure detail, as the poller
 * sends it, a standing break's bug item included when main's head fails the same tests (PBI 618). A delivery about an
 * older commit of the PR, one the PR has since moved past, or a commit on no PR the factory holds sends nothing back.
 */
async function applyChecksCompleted(
  pool: pg.Pool, host: RepoHost, e: Extract<FactoryWebhookEvent, { kind: "checks_completed" }>, flakyTracker?: FlakyTracker,
): Promise<void> {
  // #1137: a re-run the worker asked for on this commit, on a PR's head or a merge check, that has finished files the
  // tests its passing checks' first runs failed as flaky. It reads CI only when such a re-run waits to be filed.
  await tryFileWorkerReruns(pool, host, flakyTracker, e.repo, e.sha);
  // Most deliveries are for CI that passed, so one read of the commit's checks spares reading every PR's head.
  if ((await host.checksOnSha(e.repo, e.sha)) !== "failure") return;
  const rows = (await pool.query<{ item_id: string; external_id: string; run_id: string; pr_number: number }>(
    `select i.id as item_id, i.external_id, r.id as run_id, r.pr_number from run r join item i on i.id = r.item_id join repo on repo.id = r.repo_id
     where r.ended_at is null and r.pr_number is not null and i.state = 'InReview' and lower(repo.url) = lower($1)
     order by r.pr_number`,
    [`https://github.com/${e.repo}`],
  )).rows;
  // One PR that can't be read doesn't stop the others; the poller's next pass reads it again.
  for (const row of rows) {
    try {
      const failed = await headCiFailure(host, e.repo, row.pr_number, { sha: e.sha, fixesBreak: await fixesStandingBreak(pool, row.item_id) }, rerunLedger(pool, row.run_id));
      if (failed) await sendBackForCi(pool, { itemId: row.item_id, runId: row.run_id, externalId: row.external_id }, failed, github);
    } catch (err) {
      console.error(`reading CI on PR #${row.pr_number} in ${e.repo} failed, the poller retries it:`, err);
    }
  }
}
