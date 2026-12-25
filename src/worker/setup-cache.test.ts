import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { CacheFillJob } from "../scheduler/launcher.ts";
import { dockerCacheFill } from "../scheduler/launcher.ts";
import { memoryCacheStore, repoHostCacheSource, setupCacheKeeper, setupCacheLine, type CacheStore, type SetupCacheDeps } from "./setup-cache.ts";

const repo = { repo: "acme/app", folder: ".npm-cache", setup: "npm ci" };

function world(over: Partial<SetupCacheDeps> = {}) {
  const jobs: CacheFillJob[] = [];
  const lines: string[] = [];
  const removed: string[] = [];
  let head = "aaa111";
  let changed: string[] = [];
  let finish: (() => void) | null = null;
  let failWith: string | null = null;
  const store = memoryCacheStore();
  const keeper = setupCacheKeeper({
    repos: async () => [repo],
    mainHead: async () => head,
    changedFiles: async () => changed,
    store,
    fill: (job) => {
      jobs.push(job);
      return new Promise<void>((resolve, reject) => { finish = () => (failWith ? reject(new Error(failWith)) : resolve()); });
    },
    remove: async (v) => void removed.push(v),
    log: (l) => void lines.push(l),
    ...over,
  });
  const settle = async () => { finish?.(); finish = null; await new Promise((r) => setImmediate(r)); };
  return {
    keeper, jobs, lines, removed, store, settle,
    set head(v: string) { head = v; }, set changed(v: string[]) { changed = v; }, set failWith(v: string | null) { failWith = v; },
  };
}

describe("setupCacheKeeper (PBI 1076)", () => {
  test("fills an empty cache from main's head without waiting, and the repo's cells mount it only once it's filled", async () => {
    const w = world();
    await w.keeper.poll();
    assert.deepEqual(w.jobs, [{ ...repo, sha: "aaa111", volume: "factory-cache-acme-app-aaa111" }]);
    assert.equal(await w.keeper.volumeFor("acme/app"), null);
    await w.keeper.poll();
    assert.equal(w.jobs.length, 1, "a poll while a fill runs starts no second one");
    await w.settle();
    assert.equal(await w.keeper.volumeFor("acme/app"), "factory-cache-acme-app-aaa111");
  });

  test("refills when a lockfile in any folder changes on main, and leaves the cache when none does", async () => {
    const w = world();
    await w.keeper.poll();
    await w.settle();
    w.head = "bbb222";
    w.changed = ["README.md"];
    await w.keeper.poll();
    assert.equal(w.jobs.length, 1);
    assert.deepEqual(await w.store.get("acme/app"), { sha: "bbb222", volume: "factory-cache-acme-app-aaa111" });
    w.head = "ccc333";
    w.changed = ["web/package-lock.json"];
    await w.keeper.poll();
    assert.equal(w.jobs.at(-1)!.sha, "ccc333");
    await w.settle();
    assert.equal(await w.keeper.volumeFor("acme/app"), "factory-cache-acme-app-ccc333");
    await w.keeper.poll();
    assert.deepEqual(w.removed, ["factory-cache-acme-app-aaa111"], "the replaced volume is removed at the next poll");
  });

  test("a failed refill keeps the old cache, logs its reason and is tried again at the next poll", async () => {
    const w = world();
    await w.keeper.poll();
    await w.settle();
    w.head = "bbb222";
    w.changed = ["package-lock.json"];
    w.failWith = "npm error ENOTFOUND registry.npmjs.org";
    await w.keeper.poll();
    await w.settle();
    assert.equal(await w.keeper.volumeFor("acme/app"), "factory-cache-acme-app-aaa111");
    assert.ok(w.lines.some((l) => /refill.*failed.*ENOTFOUND registry\.npmjs\.org/.test(l)), w.lines.join("\n"));
    await w.keeper.poll();
    assert.equal(w.jobs.filter((j) => j.sha === "bbb222").length, 2);
  });

  test("a repo that drops commands.setup_cache gets no cache mount, and its volume is removed", async () => {
    let repos = [repo];
    const w = world({ repos: async () => repos });
    await w.keeper.poll();
    await w.settle();
    assert.equal(await w.keeper.volumeFor("acme/app"), "factory-cache-acme-app-aaa111");
    repos = [];
    await w.keeper.poll();
    assert.equal(await w.keeper.volumeFor("acme/app"), null);
    assert.equal(await w.store.get("acme/app"), null);
    assert.deepEqual(w.removed, ["factory-cache-acme-app-aaa111"]);
  });

  test("removes cache volumes no listed repo mounts and no fill writes, such as one a previous run left", async () => {
    const onHost = ["factory-cache-acme-app-old000", "factory-cache-acme-app-aaa111", "other-volume"];
    const w = world({ listVolumes: async () => onHost });
    await w.keeper.poll();
    assert.deepEqual(w.removed, ["factory-cache-acme-app-old000"], "the volume a fill is writing stays");
    await w.settle();
    await w.keeper.poll();
    assert.deepEqual(w.removed, ["factory-cache-acme-app-old000", "factory-cache-acme-app-old000"], "the filled volume stays");
  });

  test("a fill that finishes while the poll lists volumes keeps its volume", async () => {
    const removed: string[] = [];
    let finish = () => {};
    let onList = async () => {};
    const keeper = setupCacheKeeper({
      repos: async () => [repo], mainHead: async () => "aaa111", changedFiles: async () => [], store: memoryCacheStore(),
      fill: () => new Promise<void>((r) => { finish = r; }),
      remove: async (v) => void removed.push(v),
      listVolumes: async () => { await onList(); return ["factory-cache-acme-app-aaa111"]; },
      log: () => {},
    });
    await keeper.poll();
    onList = async () => { finish(); await new Promise((r) => setImmediate(r)); };
    await keeper.poll();
    assert.equal(await keeper.volumeFor("acme/app"), "factory-cache-acme-app-aaa111");
    assert.deepEqual(removed, []);
  });

  test("a fill gives setup the repo's command limit", async () => {
    const w = world({ repos: async () => [{ ...repo, minutes: 90 }] });
    await w.keeper.poll();
    assert.equal(w.jobs[0]!.minutes, 90);
  });

  describe("after a restart", () => {
    const volume = "factory-cache-acme-app-aaa111";
    async function restarted(over: Partial<CacheStore> = {}, repos = [{ repo: "acme/app", folder: ".npm", setup: "npm ci" }], unread: string[] = []) {
      const store = memoryCacheStore();
      await store.set("acme/app", { sha: "aaa111", volume });
      const removed: string[] = [];
      const keeper = setupCacheKeeper({
        repos: async () => repos, unread: () => unread, mainHead: async () => "aaa111", changedFiles: async () => [], store: { ...store, ...over },
        fill: async () => {}, remove: async (v) => void removed.push(v), listVolumes: async () => [volume], log: () => {},
      });
      return { keeper, removed, store };
    }
    test("a poll that can't read the store removes no volume", async () => {
      const down = async () => { throw new Error("Connection terminated unexpectedly"); };
      const { keeper, removed } = await restarted({ get: down, all: down });
      await keeper.poll();
      assert.deepEqual(removed, []);
    });
    test("a restarted worker gives the recorded volume before its first poll", async () => {
      assert.equal(await (await restarted()).keeper.volumeFor("acme/app"), volume);
    });
    test("a repo that dropped the key while the worker was down loses its volume", async () => {
      const { keeper, removed, store } = await restarted({}, []);
      await keeper.poll();
      assert.deepEqual(removed, [volume]);
      assert.equal(await store.get("acme/app"), null);
    });
    test("a repo whose config couldn't be read keeps its volume", async () => {
      const { keeper, removed, store } = await restarted({}, [], ["acme/app"]);
      await keeper.poll();
      assert.deepEqual(removed, []);
      assert.deepEqual(await store.get("acme/app"), { sha: "aaa111", volume });
    });
    function onHost(filled: () => Promise<string[]>) {
      const store = memoryCacheStore();
      const fills: string[] = [];
      const lines: string[] = [];
      const keeper = setupCacheKeeper({
        repos: async () => [repo], mainHead: async () => "aaa111", changedFiles: async () => [], store,
        fill: async (j) => void fills.push(j.volume), filledVolumes: filled, log: (l) => void lines.push(l),
      });
      return { store, fills, lines, keeper };
    }
    test("a cache whose volume is gone from the host, or holds no fill, is filled again under a new name", async () => {
      const w = onHost(async () => []);
      await w.store.set("acme/app", { sha: "aaa111", volume });
      await w.keeper.poll();
      assert.equal(w.fills.length, 1);
      // Docker may have made the old name again, empty and unlabeled, for a cell, so the fill doesn't reuse it.
      assert.ok(w.fills[0]!.startsWith(`${volume}-`), w.fills[0]);
      await new Promise((r) => setImmediate(r));
      assert.deepEqual(await w.store.get("acme/app"), { sha: "aaa111", volume: w.fills[0] });
      assert.ok(w.lines.some((l) => l.includes("gone from the host")));
    });
    test("a cache whose volume a fill labeled is kept", async () => {
      const w = onHost(async () => [volume]);
      await w.store.set("acme/app", { sha: "aaa111", volume });
      await w.keeper.poll();
      assert.deepEqual(w.fills, []);
    });
    test("a list of filled volumes that fails changes nothing", async () => {
      const w = onHost(async () => { throw new Error("Cannot connect to the Docker daemon"); });
      await w.store.set("acme/app", { sha: "aaa111", volume });
      await w.keeper.poll();
      assert.deepEqual(w.fills, []);
      assert.ok(w.lines.some((l) => l.includes("Cannot connect to the Docker daemon")));
    });
    test("a fill that finishes after the list was read isn't filled again", async () => {
      let finish = () => {};
      const store = memoryCacheStore();
      const fills: string[] = [];
      const keeper = setupCacheKeeper({
        repos: async () => [repo], mainHead: async () => "aaa111", changedFiles: async () => [], store, log: () => {},
        fill: (j) => { fills.push(j.volume); return new Promise<void>((r) => { finish = r; }); },
        // The fill ends while the list is being read, which doesn't name its volume yet.
        filledVolumes: async () => { finish(); await new Promise((r) => setImmediate(r)); return []; },
      });
      await keeper.poll();
      await keeper.poll();
      assert.deepEqual(fills, [volume]);
    });
  });

  test("a repo that leaves command_timeout_minutes out gets a fill limit above 41 minutes", async () => {
    const yaml = "bdd:\n  parse: x\n  run: x\n  report: x\ncommands:\n  test: t\n  lint: l\n  setup: npm ci\n  setup_cache: .npm\n";
    const src = repoHostCacheSource({ repoNames: async () => ["acme/app"], repoHost: { defaultBranchSha: async () => "a1", readFile: async () => yaml } });
    let args: string[] = [];
    const fill = dockerCacheFill({ image: "i", run: async (_f, a) => { args = a; return { stdout: "" }; } });
    await setupCacheKeeper({ ...src, store: memoryCacheStore(), fill, log: () => {} }).poll();
    await new Promise((r) => setImmediate(r));
    assert.equal(args.find((a) => a.startsWith("FILL_SECONDS=")), "FILL_SECONDS=7200");
  });

  test("a main that can't be read is logged and the poll still resolves", async () => {
    const w = world({ mainHead: async () => { throw new Error("502 Bad Gateway"); } });
    await w.keeper.poll();
    assert.ok(w.lines.some((l) => l.includes("502 Bad Gateway")));
    assert.deepEqual(w.jobs, []);
  });
});

describe("repoHostCacheSource (PBI 1076)", () => {
  const config = (extra: string) => `bdd:\n  parse: x\n  run: x\n  report: x\ncommands:\n  test: t\n  lint: l\n  setup: npm ci\n${extra}`;
  test("lists the repos whose config on main sets setup_cache, reading each config once per commit", async () => {
    const reads: string[] = [];
    const files: Record<string, string | null> = {
      "acme/app@a1:.factory/config.yml": config("  setup_cache: .npm-cache\n"),
      "acme/plain@p1:.factory/config.yml": config(""),
      "acme/broken@b1:.factory/config.yml": "commands: [",
      "acme/none@n1:.factory/config.yml": null,
    };
    const heads: Record<string, string> = { "acme/app": "a1", "acme/plain": "p1", "acme/broken": "b1", "acme/none": "n1" };
    const source = repoHostCacheSource({
      repoNames: async () => Object.keys(heads),
      repoHost: { defaultBranchSha: async (r) => heads[r]!, readFile: async (r, ref, p) => { reads.push(`${r}@${ref}:${p}`); return files[`${r}@${ref}:${p}`] ?? null; } },
    });
    assert.deepEqual(await source.repos(), [{ repo: "acme/app", folder: ".npm-cache", setup: "npm ci", minutes: 15 }]);
    await source.repos();
    assert.equal(reads.length, 4, "each config is read once per commit");
  });

  test("one repo that can't be read leaves the other repos' caches kept, and keeps its own last entry", async () => {
    const lines: string[] = [];
    let gone = false;
    const source = repoHostCacheSource({
      repoNames: async () => ["acme/gone", "acme/app"],
      repoHost: {
        defaultBranchSha: async (r) => { if (r === "acme/gone" && gone) throw new Error("404 Not Found"); return "a1"; },
        readFile: async () => config("  setup_cache: .npm\n"),
      },
      log: (l) => void lines.push(l),
    });
    assert.deepEqual((await source.repos()).map((r) => r.repo), ["acme/gone", "acme/app"]);
    gone = true;
    assert.deepEqual((await source.repos()).map((r) => r.repo), ["acme/gone", "acme/app"]);
    assert.ok(lines.some((l) => l.includes("acme/gone") && l.includes("404 Not Found")), lines.join("\n"));
    assert.deepEqual(source.unread!(), [], "a repo with an earlier entry isn't unread");
    const jobs: string[] = [];
    const fresh = repoHostCacheSource({
      repoNames: async () => ["acme/gone", "acme/app"],
      repoHost: { defaultBranchSha: async (r) => { if (r === "acme/gone") throw new Error("404 Not Found"); return "a1"; }, readFile: async () => config("  setup_cache: .npm\n") },
      log: () => {},
    });
    await setupCacheKeeper({ ...fresh, store: memoryCacheStore(), fill: async (j) => void jobs.push(j.repo), log: () => {} }).poll();
    assert.deepEqual(jobs, ["acme/app"]);
    assert.deepEqual(fresh.unread!(), ["acme/gone"]);
  });

  test("the changed files are those the host's compare lists, in any folder, and a list cut short changes every lockfile", async () => {
    let complete = true;
    const source = repoHostCacheSource({
      repoNames: async () => [],
      repoHost: { defaultBranchSha: async () => "b", readFile: async () => null, changedPaths: async () => ({ paths: ["web/package-lock.json"], complete }) },
    });
    assert.deepEqual(await source.changedFiles("acme/app", "a", "b"), ["web/package-lock.json"]);
    complete = false;
    assert.ok((await source.changedFiles("acme/app", "a", "b")).includes("package-lock.json"));
  });

  test("a lockfile counts as changed when it reads differently at the two commits", async () => {
    const files: Record<string, string> = { "a:package-lock.json": "{1}", "b:package-lock.json": "{2}", "a:yarn.lock": "y", "b:yarn.lock": "y" };
    const source = repoHostCacheSource({
      repoNames: async () => [],
      repoHost: { defaultBranchSha: async () => "b", readFile: async (_r, ref, p) => files[`${ref}:${p}`] ?? null },
    });
    assert.deepEqual(await source.changedFiles("acme/app", "a", "b"), ["package-lock.json"]);
  });
});

describe("setupCacheLine (#1076)", () => {
  test("names each repo that sets setup_cache with its folder, or says none does", () => {
    assert.equal(setupCacheLine([{ repo: "acme/app", folder: ".npm" }]),
      "setup cache: the worker keeps a package cache for acme/app (~/.npm), and refills it when a lockfile changes on main");
    assert.match(setupCacheLine([]), /no repo sets commands\.setup_cache/);
  });
});
