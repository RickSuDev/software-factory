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

/**
 * Live evidence (DoD): the line the worker prints once as it starts, naming each repo that sets
 * `commands.setup_cache` with its folder, or saying that none does.
 */
export function setupCacheLine(repos: { repo: string; folder: string }[]): string {
  if (repos.length === 0) return "setup cache: no repo sets commands.setup_cache, so every cell starts without a package cache";
  const named = repos.map((r) => `${r.repo} (~/${r.folder})`).join(", ");
  return `setup cache: the worker keeps a package cache for ${named}, and refills it when a lockfile changes on main`;
}

/**
 * A repo that sets `commands.setup_cache`, with its `commands.setup` and its `command_timeout_minutes`, the limit its
 * fill gives setup as a cell does.
 */
export type CacheRepo = { repo: string; folder: string; setup: string; minutes?: number };

/**
 * The fill a repo's cells mount now: the volume it's on, and the newest commit on main whose lockfiles match it, the
 * commit it was filled from until main moves on without changing a lockfile.
 */
export type FilledCache = { sha: string; volume: string };

export type CacheStore = {
  get(repo: string): Promise<FilledCache | null>;
  set(repo: string, filled: FilledCache): Promise<void>;
  delete(repo: string): Promise<void>;
  /**
   * Every repo the store holds with its fill, so a volume isn't removed while the store still names it, and a repo that
   * dropped `setup_cache` while the worker was down is still found.
   */
  all?(): Promise<(FilledCache & { repo: string })[]>;
};

/**
 * A store that lives as long as the keeper, for tests. The worker keeps its store in the database (pgCacheStore), so a
 * restart keeps each repo's filled cache.
 */
export function memoryCacheStore(): CacheStore {
  const m = new Map<string, FilledCache>();
  return {
    get: async (repo) => m.get(repo) ?? null, set: async (repo, filled) => void m.set(repo, filled), delete: async (repo) => void m.delete(repo),
    all: async () => [...m].map(([repo, f]) => ({ repo, ...f })),
  };
}

export type SetupCacheDeps = {
  /** The repos that set `commands.setup_cache`. */
  repos(): Promise<CacheRepo[]>;
  /**
   * The repos the last `repos()` call couldn't read and has no earlier entry for. Neither listed nor known to have
   * dropped `setup_cache`, they keep the cache the store names.
   */
  unread?(): string[];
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
  /**
   * Lists the cache volumes on the host that a fill made, those carrying `CACHE_FILLED_LABEL`. A repo whose recorded
   * volume isn't among them, gone after a prune or a Docker reset, or made empty by Docker for a cell that mounted it
   * while it was gone, is filled again. Absent, or when it fails, the recorded volumes are taken as they are.
   */
  filledVolumes?: () => Promise<string[]>;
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
  /**
   * The repos the latest poll listed. Only their cells mount a cache, so a repo that drops setup_cache gets none. Null
   * until the first poll has listed them: till then a cell gets the cache the store names, so the cells a restart
   * claims again don't start without one.
   */
  let listed: Set<string> | null = null;
  /**
   * The volumes fills finished since this poll listed the filled volumes. A fill labels its volume as it creates it, so
   * one that finished before the list is on it, and one that finished after is here.
   */
  const recent = new Set<string>();

  const startFill = (r: CacheRepo, sha: string, old: FilledCache | null) => {
    let volume = name(r.repo, sha);
    // A fill of a volume that's gone from the host, at the commit it was recorded at. Docker may have made the name
    // again, empty and without the label, for a cell, and a fill onto it wouldn't label it, so the fill takes a new name.
    if (old && old.volume === volume) volume = `${volume}-${Date.now().toString(36)}`;
    const what = old ? "refill" : "fill";
    filling.add(r.repo);
    writing.add(volume);
    d.log(`setup cache: ${what} of ${r.repo}'s cache from main at ${sha} started`);
    void d.fill({ repo: r.repo, sha, setup: r.setup, folder: r.folder, volume, ...(r.minutes ? { minutes: r.minutes } : {}) })
      .then(async () => {
        await d.store.set(r.repo, { sha, volume });
        recent.add(volume);
        d.log(`setup cache: ${what} of ${r.repo}'s cache from main at ${sha} finished; its cells now start from ${volume}`);
        if (old && old.volume !== volume) retired.add(old.volume);
      })
      .catch((e) => d.log(`setup cache: ${what} of ${r.repo}'s cache from main at ${sha} failed, so its cells keep ${old ? `the cache from ${old.sha}` : "starting without one"} and the next poll tries again: ${reasonOf(e)}`))
      .finally(() => { filling.delete(r.repo); writing.delete(volume); });
  };

  const pollRepo = async (r: CacheRepo, filledOnHost: Set<string> | null) => {
    if (filling.has(r.repo)) return;
    const head = await d.mainHead(r.repo);
    const filled = await d.store.get(r.repo);
    if (filled && filledOnHost && !filledOnHost.has(filled.volume) && !recent.has(filled.volume)) {
      // The recorded volume holds no filled cache, so it counts as empty. Its cells keep mounting it till the fill
      // ends, as with any refill, and it goes once the fill has replaced it.
      d.log(`setup cache: ${r.repo}'s cache volume ${filled.volume} is gone from the host or holds no fill, so it's filled again`);
      startFill(r, head, filled);
      return;
    }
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
      const unread = new Set(d.unread?.() ?? []);
      // A store that can't be read this poll doesn't say which volumes are in use, so no volume is removed till it can.
      let storeRead = true;
      const storeFailed = (e: unknown) => {
        if (storeRead) d.log(`setup cache: the recorded caches couldn't be read, so no cache volume is removed at this poll: ${reasonOf(e)}`);
        storeRead = false;
      };
      // The store's repos as well as the last poll's, so a repo that dropped the key while the worker was down is found.
      const known = new Set(listed ?? []);
      if (d.store.all) {
        try {
          for (const f of await d.store.all()) known.add(f.repo);
        } catch (e) {
          storeFailed(e);
        }
      }
      for (const gone of known) {
        if (now.has(gone) || unread.has(gone)) continue;
        // The repo no longer sets commands.setup_cache: its cells stop mounting the cache, and its volume goes.
        let old: FilledCache | null;
        try {
          old = await d.store.get(gone);
          await d.store.delete(gone);
        } catch (e) {
          // Kept in the store, it's found again at the next poll.
          storeFailed(e);
          continue;
        }
        if (old) retired.add(old.volume);
        d.log(`setup cache: ${gone} no longer sets commands.setup_cache, so its cells start without a cache`);
      }
      listed = now;
      recent.clear();
      const filledOnHost = d.filledVolumes
        ? await d.filledVolumes().then((v) => new Set(v), (e) => {
          d.log(`setup cache: the filled cache volumes couldn't be listed, so the recorded ones are taken as they are at this poll: ${reasonOf(e)}`);
          return null;
        })
        : null;
      for (const r of repos) {
        try {
          await pollRepo(r, filledOnHost);
        } catch (e) {
          d.log(`setup cache: ${r.repo}'s main couldn't be read, so its cache is checked again at the next poll: ${reasonOf(e)}`);
        }
      }
      if (d.remove) {
        const all = d.listVolumes
          ? await d.listVolumes().catch((e) => {
            d.log(`setup cache: the cache volumes couldn't be listed, so stale ones are looked for again at the next poll: ${reasonOf(e)}`);
            return [] as string[];
          })
          : [];
        // Read after the list and before the store: a fill records its volume in the store before it leaves `writing`,
        // so a fill that finishes while the volumes are listed is in one or the other.
        const busy = new Set(writing);
        const inUse = new Set<string>();
        for (const r of repos) {
          try {
            const v = (await d.store.get(r.repo))?.volume;
            if (v) inUse.add(v);
          } catch (e) {
            storeFailed(e);
          }
        }
        // A repo whose config couldn't be read this poll isn't listed, but the store still names its volume.
        if (d.store.all) {
          try {
            for (const f of await d.store.all()) inUse.add(f.volume);
          } catch (e) {
            storeFailed(e);
          }
        }
        if (!storeRead) return;
        for (const v of all) if (v.startsWith(CACHE_VOLUME_PREFIX) && !inUse.has(v) && !busy.has(v)) retired.add(v);
        for (const v of [...retired]) {
          if (inUse.has(v)) { retired.delete(v); continue; }
          if (busy.has(v)) continue;
          await d.remove(v).then(() => retired.delete(v), () => {});
        }
      }
    },
    async volumeFor(repo) {
      if (listed && !listed.has(repo)) return null;
      return (await d.store.get(repo))?.volume ?? null;
    },
  };
}

/**
 * PBI 1076: `repos`, `mainHead` and `changedFiles` read through the repo host. The repos are those whose config on main
 * sets both `commands.setup` and `commands.setup_cache`. Each config is read once per commit of main. A repo that can't
 * be read is logged and keeps the entry its last read gave, so it neither stops the other repos' caches nor counts as
 * one that dropped `setup_cache`. The changed files are those the host's compare of the two commits lists, in any
 * folder. A host with no compare has each lockfile read at both commits, at the repo's root.
 */
export function repoHostCacheSource(d: {
  /** Every configured repo, as owner/name. */
  repoNames(): Promise<string[]>;
  repoHost: Pick<RepoHost, "defaultBranchSha" | "readFile" | "changedPaths">;
  log?: (line: string) => void;
}): Pick<SetupCacheDeps, "repos" | "unread" | "mainHead" | "changedFiles"> {
  const configs = new Map<string, CacheRepo | null>();
  let unread: string[] = [];
  const lastOf = (repo: string) => {
    for (const [k, v] of configs) if (k.startsWith(`${repo}@`)) return v;
    return null;
  };
  const read = async (repo: string): Promise<CacheRepo | null> => {
    const sha = await d.repoHost.defaultBranchSha(repo);
    const key = `${repo}@${sha}`;
    if (!configs.has(key)) {
      let found: CacheRepo | null = null;
      try {
        const config = parseRepoConfig(await d.repoHost.readFile(repo, sha, ".factory/config.yml"));
        const { commands } = config;
        if (commands.setupCache && commands.setup) {
          found = { repo, folder: commands.setupCache, setup: commands.setup, ...(config.commandTimeoutMinutes ? { minutes: config.commandTimeoutMinutes } : {}) };
        }
      } catch (e) {
        // A repo with no config, or a wrong one, gets no cache; the readiness check reports the config itself.
        if (!(e instanceof ConfigError)) throw e;
      }
      for (const k of configs.keys()) if (k.startsWith(`${repo}@`)) configs.delete(k);
      configs.set(key, found);
    }
    return configs.get(key) ?? null;
  };
  return {
    async repos() {
      const out: CacheRepo[] = [];
      const missed: string[] = [];
      for (const repo of await d.repoNames()) {
        let found: CacheRepo | null;
        try {
          found = await read(repo);
        } catch (e) {
          found = lastOf(repo);
          if (!found) missed.push(repo);
          (d.log ?? console.log)(`setup cache: ${repo}'s config on main couldn't be read, so its cache is kept as it was and checked again at the next poll: ${reasonOf(e)}`);
        }
        if (found) out.push(found);
      }
      unread = missed;
      return out;
    },
    unread: () => unread,
    mainHead: (repo) => d.repoHost.defaultBranchSha(repo),
    async changedFiles(repo, from, to) {
      if (d.repoHost.changedPaths) {
        const { paths, complete } = await d.repoHost.changedPaths(repo, from, to);
        // A list cut short may leave out a lockfile that changed, so it counts as changing them all.
        return complete ? paths : [...paths, ...LOCKFILES];
      }
      const changed: string[] = [];
      for (const f of LOCKFILES) {
        const [a, b] = await Promise.all([d.repoHost.readFile(repo, from, f), d.repoHost.readFile(repo, to, f)]);
        if (a !== b) changed.push(f);
      }
      return changed;
    },
  };
}
