import assert from "node:assert/strict";
import { test } from "node:test";
import type pg from "pg";
import type { RepoHost } from "./adapters/types.ts";
import { repoHosts } from "./sources.ts";

/** A database that knows these repos' installations, in lower case. */
const poolOf = (installations: Record<string, number>, asked: string[] = []) => ({
  query: async (_sql: string, [url]: [string]) => {
    asked.push(url);
    const id = installations[url.replace("https://github.com/", "").toLowerCase()];
    return { rows: id === undefined ? [] : [{ installation_id: String(id) }] };
  },
}) as unknown as pg.Pool;

const hostFor = (id: number) => ({
  defaultBranchSha: async (repo: string) => `${id}:${repo}`,
  commitFiles: async (p: { repo: string }) => {
    if (id === 9) throw new Error("gone");
    return `${id}:${p.repo}`;
  },
}) as unknown as RepoHost;

test("each call goes to the installation of the repo it names, and to the sources file's for any other (#447)", async () => {
  const asked: string[] = [];
  const host = repoHosts(poolOf({ "acme/widgets": 1, "globex/gears": 2 }, asked), hostFor, 7);
  assert.equal(await host.defaultBranchSha("acme/widgets"), "1:acme/widgets");
  assert.equal(await host.defaultBranchSha("Globex/Gears"), "2:Globex/Gears");
  assert.equal(await host.commitFiles({ repo: "globex/gears", branch: "b", message: "m", files: [] }), "2:globex/gears");
  assert.equal(await host.defaultBranchSha("other/repo"), "7:other/repo");
  assert.equal(asked.filter((u) => /gears/i.test(u)).length, 1, "a repo's installation is read once");
  assert.equal(host.searchIssues, undefined, "a method the host hasn't got isn't made up");
});

test("with no sources file, a repo with no known installation fails, and one that fails is looked up again (#447)", async () => {
  const installations: Record<string, number> = { "acme/widgets": 9 };
  const host = repoHosts(poolOf(installations), hostFor, null);
  await assert.rejects(host.defaultBranchSha("other/repo"), /no installation of its App on other\/repo/);
  const commit = () => host.commitFiles({ repo: "acme/widgets", branch: "b", message: "m", files: [] });
  await assert.rejects(commit(), /gone/);
  installations["acme/widgets"] = 3;
  assert.equal(await commit(), "3:acme/widgets");
});
