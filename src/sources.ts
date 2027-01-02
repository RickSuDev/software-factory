// The GitHub boards, the repo host and the stored blobs the services share (2026-11-07 design §05): the API, the cell
// API and the worker each build their boards from what migrate-cli seeded, read stored transcripts and reports, and
// move runs along this image's SOP.
import { App } from "@octokit/app";
import { boardKey, githubOctokit, type GitHubRateLimits } from "./adapters/github/rate-limit.ts";
import { BlobServiceClient } from "@azure/storage-blob";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { addAbortSignal, type Readable } from "node:stream";
import type pg from "pg";
import { githubBacklog, splitFiling, type FieldMap } from "./adapters/github/backlog.ts";
import type { AppLike } from "./adapters/github/repo-host.ts";
import type { BacklogAdapter, RepoHost } from "./adapters/types.ts";
import { loadSop } from "./config/sop.ts";
import type { FileSplitDeps } from "./gate/file-split.ts";
import { workspaceBacklogs, type WorkspaceAccess } from "./watcher/workspaces.ts";

/** `file`, when set, files each valid split on this board as child issues (PBI 144). */
/**
 * `installation`, when set, is the GitHub App installation the board's calls go to, by which they're paced (#826), and
 * `board` the tracker's key for the owner's board token, when the board is a user's and its calls go on that token.
 */
export type Source = { id: string; adapter: BacklogAdapter; file?: FileSplitDeps; installation?: string; board?: string };

// The SOP this image carries. A run's first claim pins its version, and the cell API (src/cell-api/main.ts) moves
// runs along its stages.
export const sop = loadSop(readFileSync(join(import.meta.dirname, "..", "sop", "default.yml"), "utf8"));

/**
 * #826: the App to use for each installation, one per installation, each of whose requests `limits` paces by that
 * installation's rate limit (githubOctokit).
 */
export function pacedApps(limits: GitHubRateLimits, appId: string, privateKey: string): (installationId: number) => App {
  const apps = new Map<number, App>();
  return (id) => {
    let app = apps.get(id);
    if (!app) {
      app = new App({ appId, privateKey, Octokit: githubOctokit({ limits, installation: String(id) }) });
      apps.set(id, app);
    }
    return app;
  };
}

/** Stands in for a board or repo host that isn't configured yet. It answers every call with an error naming why. */
export function missing<T extends object>(why: string): T {
  return new Proxy({} as T, { get: () => async () => { throw new Error(why); } });
}

/** Reads a stored transcript or report from the blob account, or null when it isn't there. */
export function blobReader(connectionString: string): (path: string) => Promise<string | null> {
  const service = BlobServiceClient.fromConnectionString(connectionString);
  return async (path) => {
    const [container, ...rest] = path.split("/");
    try {
      return (await service.getContainerClient(container).getBlobClient(rest.join("/")).downloadToBuffer()).toString("utf8");
    } catch (e) {
      if ((e as { statusCode?: number }).statusCode === 404) return null;
      throw e;
    }
  };
}

/**
 * #1674: opens a stored blob as a stream, for one too large to hold, or gives null when it isn't there. A read still
 * going `timeoutMs` after it was opened fails, whether it waits on the answer or on the rest of the blob.
 */
export function blobOpener(connectionString: string, timeoutMs: number): (path: string) => Promise<Readable | null> {
  const service = BlobServiceClient.fromConnectionString(connectionString);
  return async (path) => {
    const [container, ...rest] = path.split("/");
    const abortSignal = AbortSignal.timeout(timeoutMs);
    try {
      const { readableStreamBody } = await service.getContainerClient(container).getBlobClient(rest.join("/")).download(0, undefined, { abortSignal });
      return addAbortSignal(abortSignal, readableStreamBody as Readable);
    } catch (e) {
      if ((e as { statusCode?: number }).statusCode === 404) return null;
      throw e;
    }
  };
}

export type GitHubSources = {
  sources: Source[];
  /** The installation of config/sources.yml's boards, or null without one. */
  installationId: number | null;
  /** #447: what the worker's poll of the Workspaces reaches GitHub through. */
  access: WorkspaceAccess;
  /** The backlog of any source, a Workspace's repo included. */
  backlogFor(sourceId: string): BacklogAdapter;
  /** Writes an accepted rewrite over the body of an issue of that source. */
  editBody(sourceId: string, externalId: string, body: string): Promise<void>;
};

/**
 * The GitHub boards migrate-cli seeded from config/sources.yml, each with the installation of the first repo it maps.
 * #826: `appFor` gives each installation's paced App, and `limits` paces the owner's board token.
 */
export async function githubSources(
  pool: pg.Pool, app: App, projectToken: string | null, appFor?: (installationId: number) => App, limits?: GitHubRateLimits,
): Promise<GitHubSources> {
  const rows = (await pool.query<{ id: string; owner_type: "user" | "org"; owner_login: string; project_number: number; field_map: FieldMap; installation_id: string | null }>(
    `select s.id, s.owner_type, s.owner_login, s.project_number, s.field_map,
       (select r.installation_id from repo r where r.id::text in (select value from jsonb_each_text(s.repo_map)) and r.installation_id is not null limit 1) as installation_id
     from backlog_source s where s.adapter = 'github' order by s.url`,
  )).rows;
  const sources = rows.filter((r) => r.installation_id !== null).map((r) => {
    const adapter = githubBacklog({
      app: appFor?.(Number(r.installation_id)) ?? app, installationId: Number(r.installation_id), owner: { type: r.owner_type, login: r.owner_login },
      projectToken, projectNumber: r.project_number, fieldMap: r.field_map, ...(limits ? { rateLimits: limits } : {}),
    });
    const board = limits && r.owner_type === "user" && projectToken ? { board: boardKey(r.owner_login) } : {};
    return { id: r.id, adapter, file: splitFiling(adapter.splitBoard, r.field_map), installation: String(r.installation_id), ...board };
  });
  const installationId = rows.find((r) => r.installation_id !== null)?.installation_id;
  // #447: a repo in a Workspace has a source of its own, found when it's first used, so one made since needs no restart.
  const access = { pool, app: workspaceApp(app, appFor), projectToken, ...(limits ? { limits } : {}) };
  const workspace = workspaceBacklogs(access);
  return {
    sources, installationId: installationId ? Number(installationId) : null, access,
    backlogFor: (id) => sources.find((s) => s.id === id)?.adapter ?? workspace.backlogFor(id),
    editBody: async (id, externalId, body) => {
      const source = sources.find((s) => s.id === id);
      if (!source) return workspace.backlogFor(id).editBody(externalId, body);
      if (!source.file?.board.editBody) throw new Error(`the board of backlog source ${id} takes no edit`);
      await source.file.board.editBody(externalId, body);
    },
  };
}

/** The App as a Workspace's repos reach it: its own credentials, and each installation's client, paced by `appFor`. */
function workspaceApp(app: App, appFor?: (installationId: number) => App): AppLike {
  return { octokit: app.octokit, getInstallationOctokit: (id) => (appFor?.(id) ?? app).getInstallationOctokit(id) } as AppLike;
}

/**
 * #447: the repo host for every repo the factory holds. Each call goes to the installation of the repo it names, read
 * from the repo's row, so a Workspace can hold repos of several installations. A repo with none known goes to
 * `fallback`, the installation of config/sources.yml, and fails when there's no such one. An installation read from a row
 * is kept until a call fails, since a caller may hold a transaction open while it asks.
 */
export function repoHosts(pool: pg.Pool, hostFor: (installationId: number) => RepoHost, fallback: number | null): RepoHost {
  const made = new Map<number, RepoHost>();
  const host = (id: number) => {
    if (!made.has(id)) made.set(id, hostFor(id));
    return made.get(id)!;
  };
  const known = new Map<string, number>();
  const installationOf = async (repo: string): Promise<number | null> => {
    const key = repo.toLowerCase();
    if (!known.has(key)) {
      const row = (await pool.query<{ installation_id: string }>(
        "select installation_id from repo where lower(url) = lower($1) and installation_id is not null limit 1", [`https://github.com/${repo}`])).rows[0];
      if (!row) return fallback;
      known.set(key, Number(row.installation_id));
    }
    return known.get(key)!;
  };
  // Every installation's host has the same methods, so any one tells which the host offers.
  const shape = host(fallback ?? 0);
  return new Proxy(shape, {
    get(target, key) {
      if (typeof Reflect.get(target, key) !== "function") return Reflect.get(target, key);
      return async (...args: unknown[]) => {
        const repo = typeof args[0] === "string" ? args[0] : (args[0] as { repo?: string } | undefined)?.repo;
        const id = repo === undefined ? fallback : await installationOf(repo);
        if (id === null) throw new Error(`the factory knows no installation of its App on ${repo ?? "the repo"} yet`);
        const to = host(id);
        try {
          return await (Reflect.get(to, key) as (...a: unknown[]) => unknown).apply(to, args);
        } catch (e) {
          if (repo !== undefined) known.delete(repo.toLowerCase());
          throw e;
        }
      };
    },
  });
}
