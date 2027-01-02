// #447: the Workspaces an owner keeps on the Configuration page, and which of them owns an item. A Workspace is a named
// set of repos with one PBI source. The worker's poll (src/watcher/workspaces.ts) reads them afresh each time, so a
// change needs no restart.
import type pg from "pg";
import type { FieldMap } from "../adapters/github/backlog.ts";
import { boardKey } from "../adapters/github/rate-limit.ts";
import { withTx } from "./db.ts";
import { appendEvent } from "./events.ts";
import { repoName } from "./runs.ts";

/** The label that opts an issue in to the factory, for a Workspace whose source is a board or "all labelled". */
export const OPT_IN_LABEL = "factory";

/** The `adapter` of the backlog_source row each repo in a Workspace has of its own. */
export const REPO_SOURCE = "github-repo";

/** How the factory reads and writes a Workspace's issues and its board, whose columns have GitHub's default names. */
export const WORKSPACE_FIELD_MAP: FieldMap = {
  acceptanceCriteriaHeading: "Acceptance criteria", statusField: "Status", optInLabel: OPT_IN_LABEL, sprintField: null, readinessFields: [],
  statusFor: {
    Eligible: "Backlog", NotReady: "Backlog", Queued: "Ready", InProgress: "In progress", SignOff: "In progress", NeedsInput: "In progress",
    InReview: "In review", FeatureChangeRequest: "In review", Accepted: "In review", Done: "Done", Failed: "Backlog", Abandoned: "Backlog", Split: null,
  },
};

/** Where a Workspace takes its PBIs from. `value` is a board's address or a label, and absent for "all". */
export type WorkspaceSource = { kind: "board" | "label" | "all"; value?: string };
export type Workspace = { id: string; name: string; source: WorkspaceSource; repos: string[] };

/** A change the factory turned down, with the message the page shows. */
export type TurnedDown = { status: 400 | 404 | 409; message: string };
export type WorkspaceOutcome = { id: string } | TurnedDown;

const down = (status: TurnedDown["status"], message: string): TurnedDown => ({ status, message });
const NO_NAME = down(400, "Give the Workspace a name.");
const UNKNOWN = down(404, "No such Workspace.");

export type Board = { owner: { type: "user" | "org"; login: string }; number: number };

/** The GitHub Project an address names, one of its views included, or null when it's no project's address. */
export function parseBoard(address: string): Board | null {
  const m = /^https:\/\/github\.com\/(orgs|users)\/([A-Za-z0-9-]+)\/projects\/([1-9]\d{0,8})(?:\/views\/\d+)?\/?(?:\?[^\s#]*)?$/i.exec(address.trim());
  return m ? { owner: { type: m[1]!.toLowerCase() === "orgs" ? "org" : "user", login: m[2]! }, number: Number(m[3]) } : null;
}

/** A PBI source as sent, checked and in the form it's kept in, or why it's turned down. */
export function checkSource(sent: unknown): { kind: WorkspaceSource["kind"]; value: string | null } | TurnedDown {
  const { kind, value } = (sent ?? {}) as { kind?: unknown; value?: unknown };
  const given = typeof value === "string" ? value.trim() : "";
  if (kind === "all") return { kind, value: null };
  if (kind === "label") return given ? { kind, value: given } : down(400, "Give the label this Workspace takes PBIs by.");
  if (kind === "board") {
    const b = parseBoard(given);
    if (!b) return down(400, "Give the address of a GitHub Project, such as https://github.com/orgs/acme/projects/7.");
    return { kind, value: `https://github.com/${b.owner.type === "org" ? "orgs" : "users"}/${b.owner.login}/projects/${b.number}` };
  }
  return down(400, "A Workspace's PBI source is a board, a label or all labelled.");
}

/** Every Workspace by name, each with its repos by name. */
export async function listWorkspaces(c: pg.Pool | pg.PoolClient): Promise<Workspace[]> {
  const rows = (await c.query<{ id: string; name: string; source_kind: WorkspaceSource["kind"]; source_value: string | null; urls: string[] }>(
    `select w.id, w.name, w.source_kind, w.source_value,
       array(select r.url from workspace_repo wr join repo r on r.id = wr.repo_id where wr.workspace_id = w.id order by lower(r.url)) as urls
     from workspace w order by lower(w.name)`,
  )).rows;
  return rows.map((r) => ({
    id: r.id, name: r.name, source: { kind: r.source_kind, ...(r.source_value === null ? {} : { value: r.source_value }) }, repos: r.urls.map(repoName),
  }));
}

/** A PBI source in words, as Activity shows it. */
const inWords = (kind: WorkspaceSource["kind"], value: string | null): string =>
  kind === "board" ? `the board ${value}` : kind === "label" ? `the label "${value}"` : `every issue labelled ${OPT_IN_LABEL}`;

type Change = { change: "create" | "rename" | "source" | "add-repo" | "remove-repo"; workspaceId: string; name: string; from?: string; to?: string };

/** Logs an owner's change to a Workspace: the name it has then, and what the change took away (`from`) and put there (`to`). */
const log = (c: pg.PoolClient, userId: string, payload: Change) =>
  appendEvent(c, { actor: "human", actorId: userId, itemId: null, kind: "workspace", payload });

/** Runs `write`, which sets a Workspace's name, and answers the clash when another Workspace has it. */
async function named(name: string, write: () => Promise<WorkspaceOutcome>): Promise<WorkspaceOutcome> {
  if (!name) return NO_NAME;
  try {
    return await write();
  } catch (e) {
    const { code, constraint } = e as { code?: string; constraint?: string };
    if (code === "23505" && constraint === "workspace_name") return down(409, `A Workspace named "${name}" already exists.`);
    throw e;
  }
}

export async function createWorkspace(pool: pg.Pool, userId: string, sent: { name: string; source: unknown }): Promise<WorkspaceOutcome> {
  const name = sent.name.trim();
  if (!name) return NO_NAME;
  const source = checkSource(sent.source);
  if ("message" in source) return source;
  return named(name, () => withTx(pool, async (c) => {
    const id = (await c.query<{ id: string }>(
      "insert into workspace (name, source_kind, source_value) values ($1, $2, $3) returning id", [name, source.kind, source.value])).rows[0]!.id;
    await log(c, userId, { change: "create", workspaceId: id, name, to: inWords(source.kind, source.value) });
    return { id };
  }));
}

export async function renameWorkspace(pool: pg.Pool, userId: string, id: string, sent: string): Promise<WorkspaceOutcome> {
  const name = sent.trim();
  return named(name, () => withTx(pool, async (c) => {
    const old = (await c.query<{ name: string }>("select name from workspace where id = $1 for update", [id])).rows[0];
    if (!old) return UNKNOWN;
    await c.query("update workspace set name = $2 where id = $1", [id, name]);
    await log(c, userId, { change: "rename", workspaceId: id, name, from: old.name, to: name });
    return { id };
  }));
}

/** Changes the source. What the old one matched goes with it, so the Workspace claims nothing the new one doesn't match. */
export async function changeWorkspaceSource(pool: pg.Pool, userId: string, id: string, sent: unknown): Promise<WorkspaceOutcome> {
  const source = checkSource(sent);
  if ("message" in source) return source;
  return withTx(pool, async (c) => {
    const old = (await c.query<{ name: string; source_kind: WorkspaceSource["kind"]; source_value: string | null }>(
      "select name, source_kind, source_value from workspace where id = $1 for update", [id])).rows[0];
    if (!old) return UNKNOWN;
    await c.query("update workspace set source_kind = $2, source_value = $3 where id = $1", [id, source.kind, source.value]);
    await c.query("delete from workspace_match where workspace_id = $1", [id]);
    await log(c, userId, { change: "source", workspaceId: id, name: old.name, from: inWords(old.source_kind, old.source_value), to: inWords(source.kind, source.value) });
    return { id };
  });
}

/**
 * Adds a repo by its owner/name. One the factory holds already, in any letter case, keeps the name it has, since GitHub
 * tells no two apart by case. A new one gets its `repo` row here, and its App installation from the next poll.
 */
export async function addWorkspaceRepo(pool: pg.Pool, userId: string, id: string, sent: string): Promise<WorkspaceOutcome> {
  const given = sent.trim();
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*)\/(?!\.{1,2}$)[A-Za-z0-9._-]+$/.test(given)) return down(400, "Give the repo as owner/name, such as acme/widgets.");
  const url = `https://github.com/${given}`;
  return withTx(pool, async (c) => {
    const w = (await c.query<{ name: string }>("select name from workspace where id = $1 for update", [id])).rows[0];
    if (!w) return UNKNOWN;
    // Two owners adding a new repo at once would each insert it, in two letter cases.
    await c.query("select pg_advisory_xact_lock(447, hashtext(lower($1)))", [url]);
    const held = (await c.query<{ id: string; url: string }>("select id, url from repo where lower(url) = lower($1) order by url limit 1", [url])).rows[0]
      ?? (await c.query<{ id: string; url: string }>("insert into repo (host_adapter, url) values ('github', $1) returning id, url", [url])).rows[0]!;
    const repo = repoName(held.url);
    const added = await c.query("insert into workspace_repo (workspace_id, repo_id) values ($1, $2) on conflict do nothing", [id, held.id]);
    if (!added.rowCount) return down(409, `${repo} is already in this Workspace.`);
    await log(c, userId, { change: "add-repo", workspaceId: id, name: w.name, to: repo });
    return { id };
  });
}

/** Takes a repo out of the Workspace, which takes no new PBI from it. An item it claimed there stays its own. */
export async function removeWorkspaceRepo(pool: pg.Pool, userId: string, id: string, sent: string): Promise<WorkspaceOutcome> {
  const url = `https://github.com/${sent.trim()}`;
  return withTx(pool, async (c) => {
    const w = (await c.query<{ name: string }>("select name from workspace where id = $1 for update", [id])).rows[0];
    if (!w) return UNKNOWN;
    const gone = (await c.query<{ url: string }>(
      `delete from workspace_repo wr using repo r where wr.workspace_id = $1 and r.id = wr.repo_id and lower(r.url) = lower($2) returning r.url`, [id, url])).rows[0];
    if (!gone) return down(404, `${sent.trim() || "That repo"} isn't in this Workspace.`);
    await c.query(
      `delete from workspace_match m using backlog_source s where m.workspace_id = $1 and s.id = m.source_id and s.adapter = $2 and s.url = $3`,
      [id, REPO_SOURCE, repoSourceUrl(repoName(gone.url))]);
    await log(c, userId, { change: "remove-repo", workspaceId: id, name: w.name, from: repoName(gone.url) });
    return { id };
  });
}

/** The `url` of the repo's own backlog_source row. */
export const repoSourceUrl = (repo: string): string => `https://github.com/${repo}/issues`;

/**
 * The repo's own backlog source, made when it has none yet. Its `repo_map` names the repo, by the same name the `repo`
 * row has.
 */
export async function repoSource(pool: pg.Pool, repoId: string, repo: string): Promise<string> {
  return (await pool.query<{ id: string }>(
    `insert into backlog_source (adapter, url, field_map, repo_map) values ($1, $2, $3, $4)
     on conflict (url) do update set field_map = excluded.field_map returning id`,
    [REPO_SOURCE, repoSourceUrl(repo), JSON.stringify(WORKSPACE_FIELD_MAP), JSON.stringify({ [repo]: repoId })],
  )).rows[0]!.id;
}

/** `i`'s row belongs to a Workspace now: one claimed it, and its issue hasn't closed since. */
export const OWNED = "(i.workspace_id is not null and i.workspace_released_at is null)";

/**
 * An item any Workspace may claim: one from a board in config/sources.yml, one a Workspace owns already, or one that a
 * Workspace matched at the last poll.
 */
export const WORKSPACE_CLAIMABLE = `(${OWNED} or not exists (select from backlog_source s where s.id = i.source_id and s.adapter = '${REPO_SOURCE}')
       or exists (select from workspace_match m where m.source_id = i.source_id and m.external_id = i.external_id))`;

/**
 * Gives a claimed item to the Workspace that matched it first, unless one owns it. Part of the claim's transaction, so
 * an item has one owner however many Workspaces match it. False when the item is from a Workspace's repo and none owns or
 * matches it any more, so it can't be claimed.
 */
export async function ownAtClaim(c: pg.PoolClient, itemId: string): Promise<boolean> {
  await c.query(
    `update item i set workspace_released_at = null, workspace_id = f.id, workspace_label = f.label
     from (select w.id, case when w.source_kind = 'label' then w.source_value else $2 end as label
           from item x join workspace_match m on m.source_id = x.source_id and m.external_id = x.external_id join workspace w on w.id = m.workspace_id
           where x.id = $1 order by m.matched_at, w.created_at, w.id limit 1) f
     where i.id = $1 and not ${OWNED}`,
    [itemId, OPT_IN_LABEL],
  );
  return (await c.query(
    `select 1 from item i join backlog_source s on s.id = i.source_id where i.id = $1 and (s.adapter <> $2 or ${OWNED})`, [itemId, REPO_SOURCE])).rowCount === 1;
}

/**
 * Every budget the factory's work can spend, as the rate-limit tracker names them: each installation a repo is in, and
 * the board token of each user whose board a Workspace takes PBIs from.
 */
export async function rateLimitKeys(pool: pg.Pool): Promise<{ installations: string[]; boards: string[] }> {
  const installations = (await pool.query<{ id: string }>(
    "select distinct installation_id::text as id from repo where installation_id is not null order by id")).rows.map((r) => r.id);
  const addresses = (await pool.query<{ address: string }>(
    "select distinct source_value as address from workspace where source_kind = 'board' order by address")).rows;
  const owners = addresses.flatMap(({ address }) => parseBoard(address)?.owner ?? []);
  return { installations, boards: [...new Set(owners.filter((o) => o.type === "user").map((o) => boardKey(o.login)))] };
}

/** The name of the Workspace that owns the item, or null. */
export async function owningWorkspace(pool: pg.Pool, itemId: string): Promise<string | null> {
  return (await pool.query<{ name: string }>(
    `select w.name from item i join workspace w on w.id = i.workspace_id where i.id = $1 and ${OWNED}`, [itemId])).rows[0]?.name ?? null;
}
