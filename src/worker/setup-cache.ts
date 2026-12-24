// PBI 1076: the worker keeps one filled package cache per repo that sets `commands.setup_cache`. At each poll it fills
// an empty cache from the newest commit on main, and refills one whose lockfiles changed on main since its fill. A fill
// runs `commands.setup` in a container of its own (dockerCacheFill) onto a fresh volume, and the repo's cells mount that
// volume only once the fill succeeded, so a refill that fails leaves the old cache whole. It's logged with its reason
// and tried again at the next poll. A poll never waits for a fill, so no cell waits for one either.
import type { RepoHost } from "../adapters/types.ts";
import { ConfigError, parseRepoConfig } from "../config/repo-config.ts";
import { CACHE_VOLUME_PREFIX, cacheVolume, type CacheFill } from "../scheduler/launcher.ts";

/** The files whose change on main makes a refill. */
export const LOCKFILES = ["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml"] as const;

/** Live evidence (DoD): the worker prints this once as it starts, so a running factory shows the keeper is wired. */
export const SETUP_CACHE_LINE = "setup cache: the worker keeps a package cache for each repo that sets commands.setup_cache, and refills it when a lockfile changes on main";

/** A repo that sets `commands.setup_cache`, with its `commands.setup`. */
export type CacheRepo = { repo: string; folder: string; setup: string };

/**
 * The fill a repo's cells mount now: the volume it's on, and the newest commit on main whose lockfiles match it, the
 * commit it was filled from until main moves on without changing a lockfile.
 */
export type FilledCache = { sha: string; volume: string };

export type CacheStore = {
  get(repo: string): Promise<FilledCache | null>;
  set(repo: string, filled: FilledCache): Promise<void>;
  delete(repo: string): Promise<void>;
};

/** A store that lives as long as the worker. After a restart each repo's cache is filled afresh at the first poll. */
export function memoryCacheStore(): CacheStore {
  const m = new Map<string, FilledCache>();
  return { get: async (repo) => m.get(repo) ?? null, set: async (repo, filled) => void m.set(repo, filled), delete: async (repo) => void m.delete(repo) };
}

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
  /**
   * Removes a volume a refill replaced. It rejects while a running cell still mounts it, and the keeper tries again at
   * each poll. Absent, replaced volumes stay.
   */
  remove?: (volume: string) => Promise<void>;
  /**
   * Lists every cache volume on the host, those named with `CACHE_VOLUME_PREFIX`. With `remove`, each poll removes the
   * ones no listed repo's cells mount and no fill is writing, so a volume a previous run of the worker made, or one a
   * failed fill left, doesn't stay on the host's disk. Absent, only the volumes this run replaced are removed.
   */
  listVolumes?: () => Promise<string[]>;
  log: (line: string) => void;
};

export type SetupCacheKeeper = {
  /** Starts the fills the repos need, and resolves without waiting for them. */
  poll(): Promise<void>;
  /** The volume a cell of `repo` mounts read-only, or null while the repo has no filled cache. */
  volumeFor(repo: string): Promise<string | null>;
};

const isLockfile = (path: string) => (LOCKFILES as readonly string[]).includes(path.split("/").at(-1)!);
const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function setupCacheKeeper(d: SetupCacheDeps): SetupCacheKeeper {
  const name = d.volume ?? cacheVolume;
  /** The repos with a fill under way, so a poll that comes while one runs starts no second fill. */
  const filling = new Set<string>();
  /** Volumes a refill replaced that couldn't be removed yet. */
  const retired = new Set<string>();
  /** The volumes fills under way are writing to. */
  const writing = new Set<string>();
  /** The repos the latest poll listed. Only their cells mount a cache, so a repo that drops setup_cache gets none. */
  let listed = new Set<string>();

  const startFill = (r: CacheRepo, sha: string, old: FilledCache | null) => {
    const volume = name(r.repo, sha);
    const what = old ? "refill" : "fill";
    filling.add(r.repo);
    writing.add(volume);
    d.log(`setup cache: ${what} of ${r.repo}'s cache from main at ${sha} started`);
    void d.fill({ repo: r.repo, sha, setup: r.setup, folder: r.folder, volume })
      .then(async () => {
        await d.store.set(r.repo, { sha, volume });
        d.log(`setup cache: ${what} of ${r.repo}'s cache from main at ${sha} finished; its cells now start from ${volume}`);
        if (old && old.volume !== volume) retired.add(old.volume);
      })
      .catch((e) => d.log(`setup cache: ${what} of ${r.repo}'s cache from main at ${sha} failed, so its cells keep ${old ? `the cache from ${old.sha}` : "starting without one"} and the next poll tries again: ${reasonOf(e)}`))
      .finally(() => { filling.delete(r.repo); writing.delete(volume); });
  };

  const pollRepo = async (r: CacheRepo) => {
    if (filling.has(r.repo)) return;
    const head = await d.mainHead(r.repo);
    const filled = await d.store.get(r.repo);
    if (filled?.sha === head) return;
    if (filled) {
      const changed = await d.changedFiles(r.repo, filled.sha, head);
      if (!changed.some(isLockfile)) {
        // Main moved on without changing a lockfile, so the cache still matches it.
        await d.store.set(r.repo, { sha: head, volume: filled.volume });
        return;
      }
    }
    startFill(r, head, filled);
  };

  return {
    async poll() {
      let repos: CacheRepo[];
      try {
        repos = await d.repos();
      } catch (e) {
        d.log(`setup cache: the repos that set commands.setup_cache couldn't be read, so no cache is filled at this poll: ${reasonOf(e)}`);
        return;
      }
      const now = new Set(repos.map((r) => r.repo));
      for (const gone of listed) {
        if (now.has(gone)) continue;
        // The repo no longer sets commands.setup_cache: its cells stop mounting the cache, and its volume goes.
        const old = await d.store.get(gone).catch(() => null);
        await d.store.delete(gone).catch(() => {});
        if (old) retired.add(old.volume);
        d.log(`setup cache: ${gone} no longer sets commands.setup_cache, so its cells start without a cache`);
      }
      listed = now;
      for (const r of repos) {
        try {
          await pollRepo(r);
        } catch (e) {
          d.log(`setup cache: ${r.repo}'s main couldn't be read, so its cache is checked again at the next poll: ${reasonOf(e)}`);
        }
      }
      if (d.remove) {
        const inUse = new Set<string>();
        for (const r of repos) {
          const v = (await d.store.get(r.repo).catch(() => null))?.volume;
          if (v) inUse.add(v);
        }
        if (d.listVolumes) {
          const all = await d.listVolumes().catch((e) => {
            d.log(`setup cache: the cache volumes couldn't be listed, so stale ones are looked for again at the next poll: ${reasonOf(e)}`);
            return [] as string[];
          });
          for (const v of all) if (v.startsWith(CACHE_VOLUME_PREFIX) && !inUse.has(v) && !writing.has(v)) retired.add(v);
        }
        for (const v of [...retired]) {
          if (inUse.has(v)) { retired.delete(v); continue; }
          if (writing.has(v)) continue;
          await d.remove(v).then(() => retired.delete(v), () => {});
        }
      }
    },
    async volumeFor(repo) {
      if (!listed.has(repo)) return null;
      return (await d.store.get(repo))?.volume ?? null;
    },
  };
}

/**
 * PBI 1076: `repos`, `mainHead` and `changedFiles` read through the repo host. The repos are those whose config on main
 * sets both `commands.setup` and `commands.setup_cache`. A commit's lockfiles are compared by reading each at both
 * commits, at the repo's root, so only those count as changed. Each config is read once per commit of main.
 */
export function repoHostCacheSource(d: {
  /** Every configured repo, as owner/name. */
  repoNames(): Promise<string[]>;
  repoHost: Pick<RepoHost, "defaultBranchSha" | "readFile">;
}): Pick<SetupCacheDeps, "repos" | "mainHead" | "changedFiles"> {
  const configs = new Map<string, CacheRepo | null>();
  return {
    async repos() {
      const out: CacheRepo[] = [];
      for (const repo of await d.repoNames()) {
        const sha = await d.repoHost.defaultBranchSha(repo);
        const key = `${repo}@${sha}`;
        if (!configs.has(key)) {
          let found: CacheRepo | null = null;
          try {
            const { commands } = parseRepoConfig(await d.repoHost.readFile(repo, sha, ".factory/config.yml"));
            if (commands.setupCache && commands.setup) found = { repo, folder: commands.setupCache, setup: commands.setup };
          } catch (e) {
            // A repo with no config, or a wrong one, gets no cache; the readiness check reports the config itself.
            if (!(e instanceof ConfigError)) throw e;
          }
          for (const k of configs.keys()) if (k.startsWith(`${repo}@`)) configs.delete(k);
          configs.set(key, found);
        }
        const found = configs.get(key);
        if (found) out.push(found);
      }
      return out;
    },
    mainHead: (repo) => d.repoHost.defaultBranchSha(repo),
    async changedFiles(repo, from, to) {
      const changed: string[] = [];
      for (const f of LOCKFILES) {
        const [a, b] = await Promise.all([d.repoHost.readFile(repo, from, f), d.repoHost.readFile(repo, to, f)]);
        if (a !== b) changed.push(f);
      }
      return changed;
    },
  };
}
