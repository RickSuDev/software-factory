// PBI 1076: the worker keeps one filled package cache per repo that sets `commands.setup_cache`. At each poll it fills
// an empty cache from the newest commit on main, and refills one whose lockfiles changed on main since its fill. A fill
// runs `commands.setup` in a container of its own (dockerCacheFill) onto a fresh volume, and the repo's cells mount that
// volume only once the fill succeeded, so a refill that fails leaves the old cache whole. It's logged with its reason
// and tried again at the next poll. A poll never waits for a fill, so no cell waits for one either.
import type { CacheFill } from "../scheduler/launcher.ts";

/** The files whose change on main makes a refill. */
export const LOCKFILES = ["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml"] as const;

/** A repo that sets `commands.setup_cache`, with its `commands.setup`. */
export type CacheRepo = { repo: string; folder: string; setup: string };

/** The fill a repo's cells mount now: the commit it was filled from and the volume it's on. */
export type FilledCache = { sha: string; volume: string };

export type CacheStore = {
  get(repo: string): Promise<FilledCache | null>;
  set(repo: string, filled: FilledCache): Promise<void>;
};

export type SetupCacheDeps = {
  /** The repos that set `commands.setup_cache`. */
  repos(): Promise<CacheRepo[]>;
  /** The newest commit on the repo's main. */
  mainHead(repo: string): Promise<string>;
  /** The paths that differ between two commits of the repo. */
  changedFiles(repo: string, from: string, to: string): Promise<string[]>;
  store: CacheStore;
  fill: CacheFill;
  /** Names the fresh volume a fill of `repo` at `sha` writes to. Defaults to `cacheVolume`. */
  volume?: (repo: string, sha: string) => string;
  log: (line: string) => void;
};

export type SetupCacheKeeper = {
  /** Starts the fills the repos need, and resolves without waiting for them. */
  poll(): Promise<void>;
  /** The volume a cell of `repo` mounts read-only, or null while the repo has no filled cache. */
  volumeFor(repo: string): Promise<string | null>;
};

export function setupCacheKeeper(_d: SetupCacheDeps): SetupCacheKeeper {
  return {
    async poll() {
      // Red: no behaviour yet.
    },
    async volumeFor() {
      return null;
    },
  };
}
