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
import type { BacklogAdapter } from "./adapters/types.ts";
import { loadSop } from "./config/sop.ts";
import type { FileSplitDeps } from "./gate/file-split.ts";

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

/**
 * The GitHub boards migrate-cli seeded from config/sources.yml, each with the installation of the first repo it maps.
 * #826: `appFor` gives each installation's paced App, and `limits` paces the owner's board token.
 */
export async function githubSources(
  pool: pg.Pool, app: App, projectToken: string | null, appFor?: (installationId: number) => App, limits?: GitHubRateLimits,
): Promise<{ sources: Source[]; installationId: number | null }> {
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
  // ponytail: one GitHub App installation serves every repo in Phase 0. Key the repo host by installation when that changes.
  const installationId = rows.find((r) => r.installation_id !== null)?.installation_id;
  return { sources, installationId: installationId ? Number(installationId) : null };
}
