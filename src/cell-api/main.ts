// The cell API as its own service (redesign step 4a, 2026-11-07 design §06 and §12). It answers cells on port 7401:
// today's cell routes under /internal/cells and the model gateway under /internal/model, and on the local platform
// PBI 2's probes. Today's control plane, src/main.ts, no longer serves the cell routes or the gateway. A cell reaches
// this service through the egress proxy, and nothing else of the factory's (step 4b). The worker mirrors the
// transitions its routes commit from their outbox rows (PBI 219).
import { GitHubRateLimits, jwtApp } from "../adapters/github/rate-limit.ts";
import { GitHubRequestCounts } from "../adapters/github/request-counts.ts";
import { GITHUB_ETAG_CACHE } from "../adapters/github/timed.ts";
import { loadAppKey } from "../adapters/github/app-key.ts";
import type { Server } from "node:http";
import type pg from "pg";
import { githubRepoHost, type GitHubClient } from "../adapters/github/repo-host.ts";
import { githubFlakyTracker } from "../adapters/github/retro-tracker.ts";
import type { FlakyTracker } from "../control/flaky-filing.ts";
import type { BacklogAdapter, RepoHost } from "../adapters/types.ts";
import { parseRepoConfig } from "../config/repo-config.ts";
import { stageAfter } from "../config/sop.ts";
import { blobUploadUrl, cellApi, type CellRateLimits } from "../control/cell-api.ts";
import { apiKeyFirst } from "../control/model-gateway.ts";
import { platformProbes } from "../control/probes.ts";
import { startServer, type Handler } from "../http/server.ts";
import { blobOpener, githubSources, missing, pacedApps, repoHosts, sop, type Source } from "../sources.ts";
import { createPool } from "../store/db.ts";
import { pgHoldStore } from "../store/rate-holds.ts";

/** The cell API's port when PORT doesn't set one (design §10). */
export const CELL_API_PORT = 7401;

/** #1674: how long a claim's context waits for a stored report, well inside the 90 seconds a cell waits for the answer. */
const READ_REPORT_MS = 20_000;

/** #1674: opens a run's stored reports in the blob account, each read to its end within READ_REPORT_MS. */
export const reportOpener = (connectionString: string) => blobOpener(connectionString, READ_REPORT_MS);

export type CellApiDeps = {
  pool: pg.Pool;
  sources: Source[];
  /** #447: the backlog of a source `sources` doesn't hold, such as a Workspace's repo. Unset, there's none. */
  backlogFor?: (sourceId: string) => BacklogAdapter;
  repoHost: RepoHost;
  /** Signs each cell's run token (CELL_SECRET). */
  secret: string;
  /** The subscription's token, which only the model gateway sends upstream. Without it, `claudeApiKey` pays for everything. */
  claudeToken?: string;
  /** An Anthropic API key the model gateway spends before the owner's subscription. Without one, the subscription pays for everything. */
  claudeApiKey?: string;
  /** Where the model gateway sends a cell's model request: https://api.anthropic.com outside a test. */
  modelUpstream: string;
  uploadUrl: (path: string) => Promise<string>;
  /** #1674: opens a run's stored reports, for the red and green results a claim's context holds. */
  openBlob: (path: string) => Promise<AsyncIterable<Uint8Array> | null>;
  /** On the local platform, the cell API serves PBI 2's probes as well (redesign step 4b). Off by default. */
  local?: boolean;
  /** #826: the rate-limit tracker and the installation of config/sources.yml, for a run whose repo's row names none (#447). */
  rateLimits?: CellRateLimits;
  /** #1065: the issue host flaky-test issues are filed through, the App's installation on GitHub. */
  flakyTracker?: FlakyTracker;
};

/** The cell routes and the model gateway as one handler. Anything else falls through, so the server answers 404. */
export function cellApiHandler(d: CellApiDeps): Handler {
  return cellApi({
    pool: d.pool, secret: d.secret, repoHost: d.repoHost,
    backlogFor: (id) => d.sources.find((s) => s.id === id)?.adapter ?? d.backlogFor?.(id) ?? missing<BacklogAdapter>(`no backlog source ${id}`),
    boardOf: (id) => d.sources.find((s) => s.id === id)?.board,
    stageAfter: (_version, stageId) => stageAfter(sop, stageId),
    uploadUrl: d.uploadUrl,
    openBlob: d.openBlob,
    gateway: { upstream: d.modelUpstream, ownerToken: () => d.claudeToken || null, ...(d.claudeApiKey ? { apiKey: apiKeyFirst(d.claudeApiKey, {}, !d.claudeToken) } : {}) },
    webToolsOf: (text) => parseRepoConfig(text).webTools,
    ...(d.rateLimits ? { rateLimits: d.rateLimits } : {}),
    ...(d.flakyTracker ? { flakyTracker: d.flakyTracker } : {}),
  });
}

/** The cell API's handlers on `port`, once its settings are read. */
export async function serveCellApi(d: CellApiDeps, port: number): Promise<{ server: Server; stop(): Promise<void> }> {
  // PBI 2's probes come first, so the ping is answered before the cell routes ask for a run token.
  const handlers = d.local ? [platformProbes(d), cellApiHandler(d)] : [cellApiHandler(d)];
  // Bound on every interface, as the control plane is, so a cell reaches it over IPv4 or IPv6.
  const server = await startServer(handlers, { port, host: "::" });
  return {
    server,
    async stop() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/**
 * Reads the cell API's settings from `env` and serves it on PORT, or 7401 when PORT isn't set. Every setting is
 * checked before anything connects or listens, so a missing one stops it with nothing started.
 */
export async function main(env: Record<string, string | undefined>): Promise<{ stop(): Promise<void> }> {
  loadAppKey(env);
  const names = ["FACTORY_DB_URI", "FACTORY_BLOB", "CELL_SECRET", "GITHUB_APP_ID", "GITHUB_APP_KEY"];
  const unset = names.filter((name) => !env[name]);
  if (unset.length) throw new Error(`refusing to start the cell API: ${unset.join(", ")} ${unset.length === 1 ? "is" : "are"} not set`);
  const [dbUri, blob, secret, appId, appKey] = names.map((name) => env[name]!);
  // Trimmed for a pasted line ending. Anything else a header can't hold would fail every message sent on the key.
  const claudeApiKey = env.CLAUDE_API_KEY?.trim();
  const claudeToken = env.CLAUDE_CODE_OAUTH_TOKEN;
  if (!claudeToken && !claudeApiKey) throw new Error("refusing to start the cell API: neither CLAUDE_CODE_OAUTH_TOKEN nor CLAUDE_API_KEY is set, and it needs one of them");
  if (claudeApiKey && !/^[\x21-\x7e]+$/.test(claudeApiKey)) throw new Error("refusing to start the cell API: CLAUDE_API_KEY holds a character an API key can't have. Paste the key again");
  const port = env.PORT ? Number(env.PORT) : CELL_API_PORT;
  if (!Number.isInteger(port) || port <= 0) throw new Error(`refusing to start the cell API: PORT ${env.PORT} isn't a port`);

  const pool = createPool(dbUri);
  let stopCounting = () => {};
  try {
    // #826: the installation's requests go through an App paced by the rate-limit tracker, so once GitHub says the
    // limit is reached, a cell's call gets 503 naming the reset rather than reaching GitHub. The holds are shared with
    // the worker and the API through the database.
    // #1318: the requests the tracker's clients send are counted by route, and logged each hour, at a stop and at the limit.
    const counts = new GitHubRequestCounts({ process: "cell API", etag: GITHUB_ETAG_CACHE });
    stopCounting = counts.start();
    const limits = new GitHubRateLimits({ store: pgHoldStore(pool), counts });
    const appFor = pacedApps(limits, appId, appKey);
    const { sources, installationId, backlogFor } = await githubSources(pool, jwtApp(appId, appKey), env.GITHUB_PROJECT_TOKEN || null, appFor, limits);
    const repoHost = repoHosts(pool, (id) => githubRepoHost(appFor(id), id), installationId);
    // #1065: flaky-test issues are filed through the same paced installation.
    const flakyTracker = installationId === null ? undefined
      : githubFlakyTracker(() => appFor(installationId).getInstallationOctokit(installationId) as unknown as Promise<GitHubClient>);
    const served = await serveCellApi({
      pool, sources, backlogFor, repoHost, flakyTracker, secret, claudeToken, modelUpstream: "https://api.anthropic.com",
      claudeApiKey,
      rateLimits: { limits, installation: installationId === null ? null : String(installationId) },
      uploadUrl: blobUploadUrl(blob, env.CELL_BLOB_HOST), local: env.FACTORY_ENV === "local",
      openBlob: reportOpener(blob),
    }, port);
    console.log(`The cell API answers on port ${port}.`);
    console.log(!claudeApiKey ? "Cells run on the subscription. No CLAUDE_API_KEY is set."
      : claudeToken ? "Cells spend the API key's credit first, then the subscription." : "Cells run on the API key alone. No CLAUDE_CODE_OAUTH_TOKEN is set.");
    return {
      async stop() {
        stopCounting();
        await served.stop();
        await pool.end();
      },
    };
  } catch (e) {
    stopCounting();
    await pool.end();
    throw e;
  }
}

if (import.meta.main) {
  main(process.env).catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
