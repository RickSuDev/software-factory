import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { CacheFillJob } from "../scheduler/launcher.ts";
import { memoryCacheStore, repoHostCacheSource, setupCacheKeeper, type SetupCacheDeps } from "./setup-cache.ts";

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
    assert.deepEqual(await source.repos(), [{ repo: "acme/app", folder: ".npm-cache", setup: "npm ci" }]);
    await source.repos();
    assert.equal(reads.length, 4, "each config is read once per commit");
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
