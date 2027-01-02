// #447: the Workspaces' PBI sources. A Workspace is a named set of repos with one PBI source: a GitHub Project board,
// a label of its own, or every issue with the factory's opt-in label. The worker polls them beside the boards
// config/sources.yml names. Each poll reads the Workspaces afresh, so a change on the dashboard needs no restart.
//
// Each repo in a Workspace is one backlog source, whichever Workspaces it's in, so an issue two of them match is one
// item. A poll first stores which Workspaces match which issues (workspace_match), which a claim picks the item's owner
// from, and then runs pollOnce over the repo, as it runs over a board.
import type pg from "pg";
import { githubBacklog, type GitHubBacklog } from "../adapters/github/backlog.ts";
import { boardKey, type GitHubRateLimits } from "../adapters/github/rate-limit.ts";
import { hasLabel, repoBacklog, type RepoBacklog } from "../adapters/github/repo-backlog.ts";
import type { AppLike } from "../adapters/github/repo-host.ts";
import type { BacklogAdapter, FactoryItem } from "../adapters/types.ts";
import { withTx } from "../store/db.ts";
import { repoName } from "../store/runs.ts";
import { OPT_IN_LABEL, OWNED, parseBoard, REPO_SOURCE, repoSource, WORKSPACE_FIELD_MAP, type WorkspaceSource } from "../store/workspaces.ts";
import { pollOnce, type PollDeps } from "./poller.ts";

/** How the Workspaces' issues and boards are reached on GitHub. */
export type WorkspaceAccess = {
  pool: pg.Pool;
  /** The factory's GitHub App. A Workspace's repos can be in several of its installations. */
  app: AppLike;
  /** GITHUB_PROJECT_TOKEN, which reads a user's board, or null when it isn't set. */
  projectToken: string | null;
  /** #826: paces a user's board token, and holds a poll back while GitHub's rate limit holds its installation. */
  limits?: GitHubRateLimits;
};

export type WorkspacesDeps = Omit<PollDeps, "adapter" | "sourceId" | "rateLimits" | "takes"> & WorkspaceAccess;

export type Workspaces = {
  /** One pass over every Workspace's PBI source, as pollOnce is one over a board. */
  poll(): Promise<void>;
  /** The backlog of an item a Workspace took, by the item's `source_id`, or undefined for any other source. */
  backlogFor(sourceId: string): BacklogAdapter | undefined;
  /** Learns the sources earlier polls made, so `backlogFor` knows them before this process's first poll. */
  load?(): Promise<void>;
};

/** One Workspace as it takes PBIs from one repo. */
type Taker = { id: string; name: string; source: WorkspaceSource };
type Repo = { id: string; name: string; takers: Taker[] };

const labelOf = (source: WorkspaceSource): string => (source.kind === "label" ? source.value! : OPT_IN_LABEL);

/** The installation of the App on a repo or an account, asked with the App's own credentials. */
async function installationOf(app: AppLike, route: string, params: Record<string, unknown>): Promise<number> {
  return ((await app.octokit.request(route, params)).data as { id: number }).id;
}

/** Each board as one repo's issues stand on it, or as a whole when `repo` is null. One adapter is kept per board and repo. */
function boards(d: WorkspaceAccess): (address: string, repo: string | null) => Promise<GitHubBacklog> {
  const made = new Map<string, Promise<GitHubBacklog>>();
  const make = async (address: string, repo: string | null) => {
    const board = parseBoard(address);
    if (!board) throw new Error(`${address} isn't a GitHub Project's address`);
    const { type, login } = board.owner;
    if (type === "user" && !d.projectToken) throw new Error(`reading ${address} needs GITHUB_PROJECT_TOKEN, since a user owns the board`);
    // A user's board is read on the owner's token, so the App needs no installation there.
    const installationId = type === "org" ? await installationOf(d.app, "GET /orgs/{org}/installation", { org: login }) : 0;
    return githubBacklog({
      app: d.app, installationId, owner: board.owner, projectToken: d.projectToken, projectNumber: board.number, fieldMap: WORKSPACE_FIELD_MAP,
      ...(d.limits ? { rateLimits: d.limits } : {}), ...(repo ? { repo } : {}),
    });
  };
  return (address, repo) => {
    const key = `${address} ${repo ?? ""}`;
    if (!made.has(key)) {
      // One whose making or any later call fails isn't kept, so the next call looks the installation up again, as after
      // the App was installed anew on the board's org.
      const drop = () => {
        if (made.get(key) === making) made.delete(key);
      };
      const making = make(address, repo).then((adapter) => onFailure(adapter, drop));
      made.set(key, making);
      making.catch(drop);
    }
    return made.get(key)!;
  };
}

/** `board` as it is, calling `failed` whenever one of its calls, or its splitBoard's, rejects. */
function onFailure<T extends object>(board: T, failed: () => void): T {
  return new Proxy(board, {
    get(target, key) {
      const v: unknown = Reflect.get(target, key);
      if (key === "splitBoard") return onFailure(v as object, failed);
      if (typeof v !== "function") return v;
      return (...args: unknown[]) => {
        const answer: unknown = v.apply(target, args);
        if (answer instanceof Promise) answer.catch(failed);
        return answer;
      };
    },
  });
}

export type WorkspaceBacklogs = {
  /** The backlog of any source a Workspace's repo has. Its calls fail for another source's id. */
  backlogFor(sourceId: string): RepoBacklog;
};

/**
 * The backlogs of the Workspaces' repos by source id, for a process that doesn't poll them. A source another process
 * makes later is found when it's first used, so none needs a restart.
 */
export function workspaceBacklogs(d: WorkspaceAccess, boardAt = boards(d)): WorkspaceBacklogs {
  // Kept until a call fails, as one does once the repo's App installation has changed, and then made from the row again.
  // A caller may hold a transaction open, so most calls take no second connection from the pool.
  const made = new Map<string, Promise<RepoBacklog>>();
  const make = async (sourceId: string): Promise<RepoBacklog> => {
    const row = (await d.pool.query<{ url: string; installation_id: string | null }>(
      `select r.url, r.installation_id from backlog_source s join repo r on r.id::text in (select value from jsonb_each_text(s.repo_map))
       where s.id = $1 and s.adapter = $2`, [sourceId, REPO_SOURCE])).rows[0];
    if (!row) throw new Error(`no backlog source ${sourceId}`);
    if (row.installation_id === null) throw new Error(`the factory knows no installation of its App on ${repoName(row.url)} yet`);
    const repo = repoName(row.url);
    return repoBacklog({
      app: d.app, installationId: Number(row.installation_id), repo, fieldMap: WORKSPACE_FIELD_MAP,
      // A released item's last owner still counts here: its board shows how the item ended.
      async boardOf(externalId) {
        const address = (await d.pool.query<{ source_value: string }>(
          `select w.source_value from item i join workspace w on w.id = i.workspace_id
           where i.source_id = $1 and i.external_id = $2 and w.source_kind = 'board'`, [sourceId, externalId])).rows[0]?.source_value;
        return address ? boardAt(address, repo) : null;
      },
      async filing() {
        const w = (await d.pool.query<{ source_kind: WorkspaceSource["kind"]; source_value: string | null }>(
          `select w.source_kind, w.source_value from workspace w join workspace_repo wr on wr.workspace_id = w.id join repo r on r.id = wr.repo_id
           where r.url = $1 order by w.created_at, w.id limit 1`, [row.url])).rows[0];
        if (!w) return { label: OPT_IN_LABEL, board: null };
        return {
          label: labelOf({ kind: w.source_kind, ...(w.source_value === null ? {} : { value: w.source_value }) }),
          board: w.source_kind === "board" ? await boardAt(w.source_value!, repo) : null,
        };
      },
    });
  };
  return {
    // Each call waits for the adapter, so a caller gets one at once whatever it takes to make.
    backlogFor: (sourceId) => new Proxy({ capabilities: { webhooks: true } } as RepoBacklog, {
      get(target, key) {
        if (key === "capabilities") return target.capabilities;
        // Not a promise, so an await of the adapter itself answers it.
        if (key === "then") return undefined;
        return async (...args: unknown[]) => {
          if (!made.has(sourceId)) made.set(sourceId, make(sourceId));
          const making = made.get(sourceId)!;
          try {
            const adapter = await making as unknown as Record<PropertyKey, (...a: unknown[]) => unknown>;
            return await adapter[key]!(...args);
          } catch (e) {
            if (made.get(sourceId) === making) made.delete(sourceId);
            throw e;
          }
        };
      },
    }),
  };
}

export function workspaces(deps: WorkspacesDeps): Workspaces {
  const { pool, app, projectToken, limits, ...polling } = deps;
  const boardAt = boards(deps);
  const backlogs = workspaceBacklogs(deps, boardAt);
  const known = new Set<string>();

  /** Every repo in a Workspace, and every repo out of them all that still has an item to look after. */
  const repos = async (): Promise<Repo[]> => {
    const rows = (await pool.query<{ id: string; url: string; takers: { id: string; name: string; kind: WorkspaceSource["kind"]; value: string | null }[] }>(
      `select r.id, r.url, coalesce(json_agg(json_build_object('id', w.id, 'name', w.name, 'kind', w.source_kind, 'value', w.source_value) order by w.created_at, w.id)
           filter (where w.id is not null), '[]') as takers
       from repo r left join workspace_repo wr on wr.repo_id = r.id left join workspace w on w.id = wr.workspace_id
       where w.id is not null or exists (select from backlog_source s join item i on i.source_id = s.id
         where s.adapter = $1 and s.repo_map->>(replace(r.url, 'https://github.com/', '')) = r.id::text
           and (i.state not in ('Done', 'Abandoned') or ${OWNED}))
       group by r.id, r.url order by r.url`, [REPO_SOURCE])).rows;
    return rows.map((r) => ({
      id: r.id, name: repoName(r.url),
      takers: r.takers.map((t) => ({ id: t.id, name: t.name, source: { kind: t.kind, ...(t.value === null ? {} : { value: t.value }) } })),
    }));
  };

  /** Stores the repo's installation and, where the repo's row has none, the App's own login, whose comments are the factory's. */
  const access = async (repo: Repo): Promise<number> => {
    const [owner, name] = repo.name.split("/");
    const id = await installationOf(app, "GET /repos/{owner}/{repo}/installation", { owner, repo: name });
    const row = (await pool.query<{ trusted_bot: string | null }>("update repo set installation_id = $2 where id = $1 returning trusted_bot", [repo.id, id])).rows[0];
    if (row && row.trusted_bot === null) {
      const { slug } = (await app.octokit.request("GET /app")).data as { slug?: string };
      if (slug) await pool.query("update repo set trusted_bot = $2 where id = $1 and trusted_bot is null", [repo.id, `${slug}[bot]`]);
    }
    return id;
  };

  /**
   * The issues each of the repo's Workspaces matches, with the issues themselves, by number. A source that couldn't be
   * read gives null, and what it matched last stands.
   */
  const match = async (repo: Repo, adapter: RepoBacklog, board: (address: string) => Promise<FactoryItem[]>) => {
    const found = new Map<string, FactoryItem>();
    const byTaker = new Map<Taker, Set<string> | null>();
    const lists = new Map<string, Promise<FactoryItem[]>>();
    const labelled = (label: string) => {
      const key = label.toLowerCase();
      if (!lists.has(key)) lists.set(key, adapter.labelled(label));
      return lists.get(key)!;
    };
    for (const t of repo.takers) {
      try {
        const list = t.source.kind === "board"
          ? (await board(t.source.value!)).filter((i) => i.repo?.toLowerCase() === repo.name.toLowerCase() && !i.closed && hasLabel(i.labels, OPT_IN_LABEL))
          : await labelled(labelOf(t.source));
        byTaker.set(t, new Set(list.map((i) => i.externalId)));
        // A board's copy of an issue has its Priority too, so it's the one kept. The repo goes by the factory's name for it.
        for (const i of list) if (t.source.kind === "board" || !found.has(i.externalId)) found.set(i.externalId, { ...i, repo: repo.name });
      } catch (e) {
        byTaker.set(t, null);
        console.error(`poller: reading the PBI source of the Workspace "${t.name}" for ${repo.name} failed, retrying next poll:`, e);
      }
    }
    return { found, byTaker };
  };

  /**
   * Stores what each Workspace matched, unless its source or its repos changed since they were read, and answers every
   * match that stands, as `<issue> <Workspace>`. An issue that left a board is dropped only once two reads in a row leave
   * it out, since GitHub now and then leaves one out of a read (#520, #583).
   */
  const store = (repo: Repo, sourceId: string, byTaker: Map<Taker, Set<string> | null>): Promise<Set<string>> => withTx(pool, async (c) => {
    const current: string[] = [];
    for (const [t, matched] of byTaker) {
      const same = await c.query(
        `select 1 from workspace w join workspace_repo wr on wr.workspace_id = w.id and wr.repo_id = $2
         where w.id = $1 and w.source_kind = $3 and w.source_value is not distinct from $4 for share`,
        [t.id, repo.id, t.source.kind, t.source.value ?? null]);
      if (!same.rowCount) continue;
      current.push(t.id);
      if (!matched) continue;
      const ids = [...matched];
      await c.query(
        "delete from workspace_match where source_id = $1 and workspace_id = $2 and external_id <> all($3) and (missed or not $4)",
        [sourceId, t.id, ids, t.source.kind === "board"]);
      await c.query("update workspace_match set missed = external_id <> all($3) where source_id = $1 and workspace_id = $2", [sourceId, t.id, ids]);
      await c.query(
        `insert into workspace_match (source_id, external_id, workspace_id) select $1, unnest($3::text[]), $2 on conflict do nothing`, [sourceId, t.id, ids]);
    }
    return new Set((await c.query<{ key: string }>(
      "select external_id || ' ' || workspace_id as key from workspace_match where source_id = $1 and workspace_id = any($2)", [sourceId, current])).rows.map((r) => r.key));
  });

  const pollRepo = async (repo: Repo, board: (address: string) => Promise<FactoryItem[]>): Promise<void> => {
    const installation = String(await access(repo));
    if (limits?.backgroundHold(installation)) return;
    const sourceId = await repoSource(pool, repo.id, repo.name);
    known.add(sourceId);
    const adapter = backlogs.backlogFor(sourceId);
    const { found, byTaker } = await match(repo, adapter, board);
    const matches = await store(repo, sourceId, byTaker);
    const owned = new Map((await pool.query<{ external_id: string; label: string; live: boolean }>(
      `select i.external_id, i.workspace_label as label, i.state not in ('Done', 'Abandoned', 'Failed', 'Split') as live from item i where i.source_id = $1 and ${OWNED}`, [sourceId])).rows.map((r) => [r.external_id, r]));
    const matchedBy = (ext: string, t: Taker) => matches.has(`${ext} ${t.id}`);
    // The Workspace that owns an item took it by a label, and only taking that label off withdraws it. An item no one owns
    // is judged on its labels too, so an issue one listing left out isn't withdrawn for it.
    const takes = (fi: FactoryItem): boolean => {
      const owner = owned.get(fi.externalId);
      if (owner) return hasLabel(fi.labels, owner.label);
      return repo.takers.some((t) => hasLabel(fi.labels, labelOf(t.source)) && (t.source.kind !== "board" || matchedBy(fi.externalId, t)));
    };
    // An owned item another Workspace still matches is left out once its owner's label is off, or returnWithdrawn would
    // bring it back on each poll for this one to withdraw it again.
    const items = [...found.values()].filter((fi) => takes(fi) && repo.takers.some((t) => matchedBy(fi.externalId, t)));
    // An item its owner's source no longer matches is listed too, so the poll takes in its title and its on-hold and
    // start-now labels as it does any other's.
    for (const [ext, { live }] of owned) {
      if (!live || items.some((fi) => fi.externalId === ext)) continue;
      const fi = await adapter.getItem(ext).catch((e: unknown) => void console.error(`poller: reading issue ${ext} in ${repo.name} failed:`, e));
      if (fi && !fi.closed && takes(fi)) items.push(fi);
    }
    // An issue read by its label or its number has no Priority. Only one a board matches too may have one there, which
    // this poll couldn't read, so the stored one stands. Any other is on no Workspace's board, and has none.
    const onBoard = (ext: string) => repo.takers.some((t) => t.source.kind === "board" && matchedBy(ext, t));
    for (const fi of items) if (fi.priorityUnread && !onBoard(fi.externalId)) delete fi.priorityUnread;
    await pollOnce({
      ...polling, pool, sourceId, takes,
      // Every matched issue is listed on every poll, not only those changed since the last one: a Workspace made or
      // changed since then matches issues that are older.
      adapter: new Proxy(adapter, { get: (t, k) => (k === "listEligible" ? async () => ({ items, cursor: "" }) : Reflect.get(t, k)) }),
      ...(limits ? { rateLimits: { limits, installation } } : {}),
    });
    await release(sourceId, adapter);
  };

  /**
   * Lets go of each finished item whose issue has closed, so another Workspace can claim it once it's reopened and
   * re-queued. An item still being worked is let go once the poll has withdrawn it or its work is Done.
   */
  const release = async (sourceId: string, adapter: RepoBacklog): Promise<void> => {
    const rows = (await pool.query<{ id: string; external_id: string; repo: string | null }>(
      `select i.id, i.external_id, i.repo from item i where i.source_id = $1 and i.state in ('Done', 'Abandoned', 'Failed') and ${OWNED}`, [sourceId])).rows;
    for (const row of rows) {
      try {
        if ((await adapter.readIssue!(row.external_id, row.repo)).closed) await pool.query("update item set workspace_released_at = now() where id = $1", [row.id]);
      } catch (e) {
        console.error(`poller: reading whether issue ${row.external_id} in ${row.repo} closed failed, retrying next poll:`, e);
      }
    }
  };

  const pass = async (): Promise<void> => {
    // Each board is read once a pass, however many Workspaces and repos share it.
    const read = new Map<string, Promise<FactoryItem[]>>();
    const board = (address: string) => {
      const key = address.toLowerCase();
      if (!read.has(key)) {
        read.set(key, (async () => {
          const owner = parseBoard(address)?.owner;
          const hold = owner?.type === "user" ? limits?.backgroundHold(boardKey(owner.login)) : undefined;
          if (hold) throw new Error(`GitHub's rate limit holds the reads of ${address} until ${hold.until.toISOString()}`);
          return (await (await boardAt(address, null)).listEligible(null)).board ?? [];
        })());
      }
      return read.get(key)!;
    };
    await limits?.refresh();
    for (const repo of await repos()) {
      try {
        await pollRepo(repo, board);
      } catch (e) {
        console.error(`poller: polling ${repo.name} for its Workspaces failed, retrying next poll:`, e);
      }
    }
  };

  let last: Promise<unknown> = Promise.resolve();
  return {
    // One pass at a time: an accepted rewrite's recheck can ask for one while the regular poll runs.
    poll() {
      const run = last.then(pass);
      last = run.catch(() => {});
      return run;
    },
    backlogFor: (sourceId) => (known.has(sourceId) ? backlogs.backlogFor(sourceId) : undefined),
    async load() {
      for (const { id } of (await pool.query<{ id: string }>("select id from backlog_source where adapter = $1", [REPO_SOURCE])).rows) known.add(id);
    },
  };
}
