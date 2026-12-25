// PBI 960: an item whose PR body names live evidence is Done only once the running factory shows it. The PR body's
// "Live evidence" section names a log line the worker prints, or an API route and what its answer holds. After CI
// passes on main such an item stays Accepted until the running factory runs a commit that contains its merge and shows
// the named evidence. The item then moves to Done, and its issue gets one comment quoting the evidence. Evidence that
// hasn't shown `live_evidence_hours` (24 by default) after the factory began running a commit with the merge puts the
// item under Floor's "Waiting on you", naming the check, what the factory found and the commit it runs. Only items of
// the factory's own repo are held: a change merged into a repo the factory serves never runs in the factory, so such
// an item is Done when CI passes on main, as before.
import type pg from "pg";
import { rateLimited } from "../adapters/github/rate-limit.ts";
import type { BacklogAdapter, RepoHost } from "../adapters/types.ts";
import { DEFAULT_LIVE_EVIDENCE_HOURS, liveEvidenceHours } from "../config/repo-config.ts";
import { BASE } from "../control/cell-api.ts";
import { withTx } from "../store/db.ts";
import type { Actor } from "../store/events.ts";
import { transitionItem } from "../store/items.ts";
import { repoName } from "../store/runs.ts";

export { DEFAULT_LIVE_EVIDENCE_HOURS };

/** What a PR body's "Live evidence" section names. */
export type LiveEvidence = { kind: "log"; line: string } | { kind: "route"; route: string; holds: string };

/** A line of the worker's output, with when it was printed. */
export type OutputLine = { at: Date; text: string };

/** The factory as it runs now, which the check reads its evidence from. */
export type RunningFactory = {
  /**
   * The repo whose code the factory runs, owner/name, or null when that can't be told. Only that repo's items are held
   * for live evidence: the running factory can show nothing of a change merged into another repo.
   */
  repo: string | null;
  /** The commit the running factory runs and when it began running it, or null when that can't be told. */
  commit(): Promise<{ sha: string; since: Date } | null>;
  /**
   * When the current worker started, and the worker output its log holds. Lines an earlier worker printed, before the
   * current one started, may be among them.
   */
  workerOutput(): Promise<{ startedAt: Date; lines: OutputLine[] }>;
  /** The running factory's answer on `route`. */
  answer(route: string): Promise<{ status: number; body: string }>;
};

export type LiveEvidenceDeps = {
  pool: pg.Pool;
  repoHost: RepoHost;
  backlogFor: (sourceId: string) => BacklogAdapter;
  now: Date;
  factory: RunningFactory;
  /** What GitHub said, kept across ticks so a held item doesn't cost GitHub calls on every one. Absent, each pass reads afresh. */
  memo?: LiveEvidenceMemo;
};

/** How long a repo's `live_evidence_hours`, or a running commit found not to contain a merge, is trusted before it's read again. */
export const LIVE_EVIDENCE_REREAD_MS = 10 * 60_000;

/**
 * What the live evidence check read from GitHub, kept for the worker's life. `contains` is keyed by the running commit
 * and the merge: a running commit found to contain the merge always does, so it's never asked again, and one found not
 * to is asked again after LIVE_EVIDENCE_REREAD_MS, in case GitHub's view of main was behind. `hours` is each repo's
 * `live_evidence_hours`, with when it was read.
 */
export type LiveEvidenceMemo = {
  contains: Map<string, { contains: boolean; at: number }>;
  hours: Map<string, { hours: number; at: number }>;
  /**
   * The runs whose merged PR's body this worker has read with its parser (PBI 1034). A merged PR's body is read once
   * per worker, so a parser fix reaches the items already waiting when the worker that has it starts.
   */
  reread: Set<string>;
};

export const liveEvidenceMemo = (): LiveEvidenceMemo => ({ contains: new Map(), hours: new Map(), reread: new Set() });

/** What Floor's Waiting on you row says of an item whose evidence is overdue: the check, what was found, the commit. */
export type LiveEvidenceOverdue = { check: string; found: string; commit: string };

const system: Actor = { actor: "system", actorId: "live-evidence" };
const HOUR_MS = 3_600_000;
/** The most of an API answer a comment or Floor row quotes. */
const QUOTE_MAX = 2_000;

/**
 * The PR body's "Live evidence" section: the text under a Markdown heading "Live evidence", up to the next heading of
 * the same level or above. Null when the body has no such section.
 */
export function liveEvidenceSection(body: string): string | null {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{1,6}\s+Live evidence\s*#*\s*$/i.test(l.trim()));
  if (start < 0) return null;
  const level = /^#+/.exec(lines[start]!.trim())![0].length;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => {
    const m = /^(#{1,6})\s/.exec(l.trim());
    return m !== null && m[1]!.length <= level;
  });
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
}

/**
 * The section without the trailer the factory adds after the cell's summary (PBI 1012): a line "Refs #N" followed by
 * "Reviewed against" the review policy, which names the policy file in backticks. When "Live evidence" is the summary's
 * last section the trailer sits under its heading, and everything from it on is the factory's, not the section's.
 */
function withoutTrailer(section: string): string {
  const lines = section.split("\n");
  const at = lines.findIndex((l, i) => {
    if (!/^Refs #\d+\s*$/.test(l.trim())) return false;
    const next = lines.slice(i + 1).find((n) => n.trim() !== "");
    return next !== undefined && next.trim().startsWith("Reviewed against ");
  });
  return at < 0 ? section : lines.slice(0, at).join("\n").trim();
}

/**
 * What the PR body's "Live evidence" section names. A route is written `GET /route` in backticks, followed by what its
 * answer holds in backticks. A log line is the text in backticks on a line of its own, ahead of code the section's prose
 * names (PBI 1012), or else the first text in backticks. The factory's trailer is never read. Null when there's no
 * section, or it names neither, as a section saying the change touches no file the factory runs does: such an item is
 * Done when CI passes on main.
 */
export function parseLiveEvidence(body: string): LiveEvidence | null {
  const found = liveEvidenceSection(body);
  if (found === null) return null;
  const section = withoutTrailer(found);
  const quoted = [...section.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!.trim()).filter((q) => q !== "");
  const at = quoted.findIndex((q) => /^GET\s+\/\S*$/i.test(q));
  if (at >= 0) {
    const route = quoted[at]!.replace(/^GET\s+/i, "");
    const holds = quoted[at + 1];
    return holds === undefined ? null : { kind: "route", route, holds };
  }
  const own = section.split("\n").map((l) => /^`([^`\n]+)`$/.exec(l.trim())?.[1]?.trim()).find((q) => q);
  if (own) return { kind: "log", line: own };
  return quoted.length ? { kind: "log", line: quoted[0]! } : null;
}

/** Printed once as the worker starts, as #1012's live evidence: the reading runs only when CI passes on main. */
export const LIVE_EVIDENCE_READING_LINE = "live evidence: reads a PR's section up to the factory's trailer, and a log line quoted on its own line ahead of code its prose names (#1012)";

/** The check the evidence names, in words, as Floor and the comment say it. */
export function describeCheck(e: LiveEvidence): string {
  return e.kind === "log"
    ? `the worker log line \`${e.line}\` in the worker's output since it started`
    : `\`GET ${e.route}\` answering with a body that holds \`${e.holds}\``;
}

const quote = (s: string) => (s.length > QUOTE_MAX ? `${s.slice(0, QUOTE_MAX)}…` : s);

type Row = {
  item_id: string; run_id: string; merge_sha: string; repo_url: string; source_id: string; external_id: string;
  pr_number: number | null; live_evidence: LiveEvidence; live_evidence_since: Date | null; live_evidence_overdue: LiveEvidenceOverdue | null;
};

type Shown = { ok: true; comment: string } | { ok: false; found: string };

/**
 * Checks the live evidence of each Accepted item whose merged PR names some, which pollMergedCi recorded once CI passed
 * on main. Nothing moves while the running factory runs a commit older than the merge, or the commit it runs can't be
 * told. The worker's output is read once per pass, however many items ask about it, and only its lines since the
 * current worker started count.
 */
export async function checkLiveEvidence(d: LiveEvidenceDeps): Promise<void> {
  const rows = (await d.pool.query<Row>(
    `select i.id as item_id, r.id as run_id, r.merge_sha, r.pr_number, repo.url as repo_url, i.source_id, i.external_id,
       r.live_evidence, r.live_evidence_since, r.live_evidence_overdue
     from item i join run r on r.item_id = i.id and r.ended_at is null and r.live_evidence is not null join repo on repo.id = r.repo_id
     where i.state = 'Accepted'
     order by r.live_evidence_since nulls last`,
  )).rows;
  if (rows.length === 0) return;
  const current = await d.factory.commit();
  if (!current) return;
  let output: Promise<{ startedAt: Date; lines: OutputLine[] }> | null = null;
  const workerOutput = () => (output ??= d.factory.workerOutput());
  for (const row of rows) {
    try {
      await checkOne(d, row, current, workerOutput);
    } catch (e) {
      console.error(`live evidence: checking item ${row.item_id} failed, so it's checked again on the next pass:`, e);
    }
  }
}

/** Whether `repo` is the repo whose code the running factory runs. Repo names on GitHub ignore case. */
export function isFactoryRepo(factory: Pick<RunningFactory, "repo"> | undefined, repo: string): boolean {
  return !!factory?.repo && factory.repo.toLowerCase() === repo.toLowerCase();
}

async function checkOne(d: LiveEvidenceDeps, row: Row, current: { sha: string; since: Date },
  workerOutput: () => Promise<{ startedAt: Date; lines: OutputLine[] }>): Promise<void> {
  const repo = repoName(row.repo_url);
  if (!isFactoryRepo(d.factory, repo)) {
    // Held before the factory knew its repo, or in a repo it doesn't run: CI passed on main, so it's Done.
    await withTx(d.pool, (c) => transitionItem(c, row.item_id, "dod_verified", system));
    return;
  }
  const evidence = await currentReading(d, repo, row);
  if (evidence === null) {
    // The current parser reads no evidence in the merged PR's body, and CI passed on main, so it's Done.
    await withTx(d.pool, (c) => transitionItem(c, row.item_id, "dod_verified", system));
    return;
  }
  row = { ...row, live_evidence: evidence };
  if (!(await containsMerge(d, repo, current.sha, row.merge_sha))) return;
  // The hours count from when the factory was first seen running a commit with the merge.
  const since = row.live_evidence_since && row.live_evidence_since < current.since ? row.live_evidence_since : current.since;
  const shown = await show(d, row.live_evidence, current.sha, workerOutput);
  if (shown.ok) {
    // The comment's key is the run's, so a pass that comments and then fails to move the item comments once.
    await d.backlogFor(row.source_id).comment(row.external_id, shown.comment, `live-evidence:${row.run_id}`);
    await withTx(d.pool, async (c) => {
      await c.query("update run set live_evidence_since = $2, live_evidence_overdue = null where id = $1", [row.run_id, since]);
      await transitionItem(c, row.item_id, "dod_verified", system);
    });
    return;
  }
  const hours = await hoursOf(d, repo);
  const overdue: LiveEvidenceOverdue | null = d.now.getTime() - since.getTime() >= hours * HOUR_MS
    ? { check: describeCheck(row.live_evidence), found: shown.found, commit: current.sha }
    : null;
  await d.pool.query("update run set live_evidence_since = $2, live_evidence_overdue = $3 where id = $1", [row.run_id, since, overdue ? JSON.stringify(overdue) : null]);
}

/**
 * The evidence the current parser reads in the run's merged PR's body (PBI 1034). The factory kept what an older parser
 * read when CI passed on main, so a parser fix since may read the body otherwise: the run then keeps the current
 * reading, which the check looks for. Null when the current parser reads none. What the run kept when the run names no
 * PR, its body can't be read, or this worker read it already.
 */
async function currentReading(d: LiveEvidenceDeps, repo: string, row: Row): Promise<LiveEvidence | null> {
  if (row.pr_number === null || row.pr_number === undefined || d.memo?.reread.has(row.run_id)) return row.live_evidence;
  let body: string;
  try {
    body = (await d.repoHost.mergeView(repo, row.pr_number)).body;
  } catch (e) {
    // #826: a rate-limit refusal is thrown, so this check waits for a later tick rather than going on an old reading.
    if (rateLimited(e)) throw e;
    console.error(`live evidence: reading PR ${repo}#${row.pr_number}'s body failed, so the check looks for what it kept:`, e);
    return row.live_evidence;
  }
  const now = parseLiveEvidence(body);
  if (now && sameEvidence(now, row.live_evidence)) {
    d.memo?.reread.add(row.run_id);
    return row.live_evidence;
  }
  // The worker's output is what a log line check reads, so this line names no evidence: one naming the current reading
  // would show that evidence itself, and the item would be Done without the line the PR names ever being printed.
  console.log(now
    ? `live evidence: PR ${repo}#${row.pr_number}'s body now reads otherwise than as kept when CI passed on main, so run ${row.run_id} keeps and looks for the current reading`
    : `live evidence: PR ${repo}#${row.pr_number}'s body now names no evidence, so its item is Done, as CI passed on main`);
  if (now) {
    await d.pool.query("update run set live_evidence = $2 where id = $1", [row.run_id, JSON.stringify(now)]);
    d.memo?.reread.add(row.run_id);
  }
  return now;
}

const sameEvidence = (a: LiveEvidence, b: LiveEvidence): boolean =>
  a.kind === "log" ? b.kind === "log" && a.line === b.line : b.kind === "route" && a.route === b.route && a.holds === b.holds;

/** Printed once as the worker starts, as #1034's live evidence: a changed reading is rare once the waiting items are read. */
export const LIVE_EVIDENCE_REREAD_LINE = "live evidence: each worker reads an Accepted item's merged PR body with its own parser and looks for what it reads (#1034)";

/** Whether the running factory shows the evidence, with the comment that quotes it, or what it found instead. */
async function show(d: LiveEvidenceDeps, e: LiveEvidence, sha: string, workerOutput: () => Promise<{ startedAt: Date; lines: OutputLine[] }>): Promise<Shown> {
  if (e.kind === "log") {
    const out = await workerOutput();
    const hit = out.lines.find((l) => l.at >= out.startedAt && l.text.includes(e.line));
    if (!hit) return { ok: false, found: `The factory found no line holding \`${e.line}\` in the worker's output since the worker started at ${out.startedAt.toISOString()}.` };
    return {
      ok: true,
      comment: `Live evidence: the running factory, at commit ${sha}, printed the worker log line the PR names at ${hit.at.toISOString()}:\n\n` +
        `> ${hit.text}\n\nThe item is Done.`,
    };
  }
  const a = await d.factory.answer(e.route);
  const ok = a.status >= 200 && a.status < 300 && a.body.includes(e.holds);
  if (!ok) return { ok: false, found: `\`GET ${e.route}\` answered ${a.status} with a body that doesn't hold \`${e.holds}\`: ${quote(a.body)}` };
  return {
    ok: true,
    comment: `Live evidence: the running factory, at commit ${sha}, answered \`GET ${e.route}\` with ${a.status} and a body that holds \`${e.holds}\`:\n\n` +
      "```json\n" + quote(a.body) + "\n```\n\nThe item is Done.",
  };
}

/** Whether the running commit `sha` is the merge or after it on main, asking GitHub only when the memo can't say. */
async function containsMerge(d: LiveEvidenceDeps, repo: string, sha: string, merge: string): Promise<boolean> {
  if (sha === merge) return true;
  const key = `${repo.toLowerCase()} ${sha} ${merge}`;
  const now = d.now.getTime();
  const kept = d.memo?.contains.get(key);
  if (kept && (kept.contains || now - kept.at < LIVE_EVIDENCE_REREAD_MS)) return kept.contains;
  const contains = (await d.repoHost.commitsAfter(repo, BASE, merge)).includes(sha);
  d.memo?.contains.set(key, { contains, at: now });
  return contains;
}

/** The repo's `live_evidence_hours` from config.yml on main, 24 when it's missing or wrong or can't be read. */
async function hoursOf(d: LiveEvidenceDeps, repo: string): Promise<number> {
  const key = repo.toLowerCase();
  const now = d.now.getTime();
  const kept = d.memo?.hours.get(key);
  if (kept && now - kept.at < LIVE_EVIDENCE_REREAD_MS) return kept.hours;
  let hours = DEFAULT_LIVE_EVIDENCE_HOURS;
  try {
    hours = liveEvidenceHours(await d.repoHost.readFile(repo, BASE, ".factory/config.yml"));
  } catch (e) {
    // #826: a rate-limit refusal isn't the repo's setting, so the read is thrown and tried again on a later tick.
    if (rateLimited(e)) throw e;
    console.error(`live evidence: reading live_evidence_hours for ${repo} failed, so it waits ${DEFAULT_LIVE_EVIDENCE_HOURS} hours:`, e);
  }
  d.memo?.hours.set(key, { hours, at: now });
  return hours;
}

/**
 * The evidence the merged PR's body names, read when CI passes on main. Null when it names none, or the PR can't be
 * read: an item whose PR can't be read is Done as it was before PBI 960, so it's never held for good. A rate-limit
 * refusal (#826) is thrown instead, so the read is tried again once GitHub lets it.
 */
export async function evidenceOfPr(repoHost: RepoHost, repo: string, prNumber: number | null): Promise<LiveEvidence | null> {
  if (prNumber === null) return null;
  try {
    return parseLiveEvidence((await repoHost.mergeView(repo, prNumber)).body);
  } catch (e) {
    // #826: a rate-limit refusal is thrown, so the item stays Accepted and a later tick reads its PR again, rather
    // than going to Done unchecked.
    if (rateLimited(e)) throw e;
    console.error(`live evidence: reading PR ${repo}#${prNumber}'s body failed, so its item is Done without live evidence:`, e);
    return null;
  }
}
