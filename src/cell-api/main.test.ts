import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { fakeBacklog, fakeRepoHost } from "../adapters/fake.ts";
import { boardKey, GitHubRateLimits } from "../adapters/github/rate-limit.ts";
import { runToken } from "../control/cell-api.ts";
import { withTx } from "../store/db.ts";
import { claimNext } from "../store/items.ts";
import { dbTest, startTestDb } from "../store/test-db.ts";
import { openHeld } from "../testing/held-blobs.ts";
import { slowBlobStore } from "../testing/slow-blob-store.ts";
import { main, reportOpener, serveCellApi } from "./main.ts";

const secret = "cell-secret";

describe("the cell API service at startup", () => {
  test("refuses to start without CELL_SECRET, naming it, before it connects or listens", async () => {
    const env = {
      FACTORY_DB_URI: "postgres://nobody@127.0.0.1:1/none", FACTORY_BLOB: "UseDevelopmentStorage=true",
      GITHUB_APP_ID: "1", GITHUB_APP_KEY: "k", CLAUDE_CODE_OAUTH_TOKEN: "t", PORT: "0",
    };
    await assert.rejects(main(env), /CELL_SECRET is not set/);
  });

  test("refuses an API key no header can hold, without printing it", async () => {
    const env = {
      FACTORY_DB_URI: "postgres://nobody@127.0.0.1:1/none", FACTORY_BLOB: "UseDevelopmentStorage=true", CELL_SECRET: "s",
      GITHUB_APP_ID: "1", GITHUB_APP_KEY: "k", CLAUDE_CODE_OAUTH_TOKEN: "t", CLAUDE_API_KEY: "sk-ant-\u200bcanary",
    };
    await assert.rejects(main(env), (e: Error) => /CLAUDE_API_KEY holds a character/.test(e.message) && !e.message.includes("canary"));
  });

  test("names every setting it lacks", async () => {
    await assert.rejects(main({}), /FACTORY_DB_URI, FACTORY_BLOB, CELL_SECRET, GITHUB_APP_ID, GITHUB_APP_KEY are not set/);
  });

  test("needs a subscription token or an API key, and either one is enough", async () => {
    // A port that isn't one is refused after the credentials are checked, and before anything connects.
    const env = { FACTORY_DB_URI: "postgres://nobody@127.0.0.1:1/none", FACTORY_BLOB: "UseDevelopmentStorage=true", CELL_SECRET: "s", GITHUB_APP_ID: "1", GITHUB_APP_KEY: "k", PORT: "none" };
    await assert.rejects(main(env), /neither CLAUDE_CODE_OAUTH_TOKEN nor CLAUDE_API_KEY is set/);
    await assert.rejects(main({ ...env, CLAUDE_API_KEY: " " }), /neither CLAUDE_CODE_OAUTH_TOKEN nor CLAUDE_API_KEY is set/);
    await assert.rejects(main({ ...env, CLAUDE_API_KEY: "a" }), /PORT none isn't a port/);
    await assert.rejects(main({ ...env, CLAUDE_CODE_OAUTH_TOKEN: "t" }), /PORT none isn't a port/);
  });
});

test("a stored report's read fails well inside the 90 seconds a cell waits for its context (#1674)", async (t) => {
  const store = await slowBlobStore(t);
  const limits: number[] = [];
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms: number) => { limits.push(ms); return timeout(50); });
  await assert.rejects(reportOpener(store)("reports/run/red-1.ndjson"), { name: "AbortError" });
  assert.ok(limits.length > 0 && limits.every((ms) => ms <= 45_000), `limits: ${limits}`);
});

describe("the cell API service", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  let upstream: Server;
  let seen: string[];
  let served: Awaited<ReturnType<typeof serveCellApi>>;
  let base: string;
  let repoHost: ReturnType<typeof fakeRepoHost>;
  let run: { runId: string; generation: number };
  const blobs = new Map<string, string>();

  before(async () => {
    db = await startTestDb();
    seen = [];
    upstream = createServer((req, res) => {
      seen.push(String(req.headers.authorization));
      req.resume();
      req.on("end", () => res.writeHead(200, { "content-type": "application/json" }).end(`{"ok":true}`));
    });
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
    const board = fakeBacklog();
    const sourceId = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'cell-api-main') returning id")).rows[0].id;
    await board.seed({ externalId: "A" });
    await db.pool.query("insert into item (source_id, external_id, title, state) values ($1, 'A', 'a', 'Queued')", [sourceId]);
    const claim = await withTx(db.pool, (c) => claimNext(c, "cell-a", new Date()));
    assert.ok(claim);
    run = claim;
    // The gateway reads the run's repo config for its web tools, so the run has a repo and a config sha.
    await db.pool.query("insert into repo (host_adapter, url, trusted_bot) values ('github', 'https://github.com/octo/repo', 'factory[bot]')");
    await db.pool.query("update run set repo_id = (select id from repo where url = 'https://github.com/octo/repo'), sop_version = 'default@1', config_sha = 'cfg1234' where id = $1", [run.runId]);
    repoHost = fakeRepoHost();
    repoHost.files.set("octo/repo@cfg1234:.factory/config.yml", "bdd:\n  parse: p\n  run: r\n  report: out.ndjson\ncommands:\n  test: t\n  lint: l\n");
    served = await serveCellApi({
      pool: db.pool, sources: [{ id: sourceId, adapter: board.adapter }], repoHost, secret,
      claudeToken: "owner-secret", modelUpstream: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
      uploadUrl: async (path) => `http://blob.test/${path}`, openBlob: openHeld(blobs),
    }, 0);
    base = `http://127.0.0.1:${(served.server.address() as AddressInfo).port}`;
  });
  after(async () => {
    await served.stop();
    await new Promise<void>((r) => upstream.close(() => r()));
    await db.stop();
  });

  test("serves a cell route with the run's token, and fences a token from another generation with 409", async () => {
    const ok = await fetch(`${base}/internal/cells/${run.runId}/lease`, {
      method: "POST", body: JSON.stringify({ generation: run.generation }),
      headers: { authorization: `Bearer ${runToken(secret, run.runId, run.generation)}`, "content-type": "application/json" },
    });
    assert.equal(ok.status, 200);
    const stale = await fetch(`${base}/internal/cells/${run.runId}/lease`, {
      method: "POST", body: JSON.stringify({ generation: run.generation + 1 }),
      headers: { authorization: `Bearer ${runToken(secret, run.runId, run.generation + 1)}`, "content-type": "application/json" },
    });
    assert.equal(stale.status, 409);
  });

  test("a claim's context holds the results of the run's stored reports, read through the service's own reader (#1674)", async () => {
    const call = async (method: string, path: string, body?: object) => {
      const r = await fetch(`${base}/internal/cells/${run.runId}${path}`, {
        method, ...(body ? { body: JSON.stringify({ generation: run.generation, ...body }) } : {}),
        headers: { authorization: `Bearer ${runToken(secret, run.runId, run.generation)}`, "content-type": "application/json" },
      });
      const answer = await r.json();
      assert.equal(r.status, 200, JSON.stringify(answer));
      return answer as { url: string; storedResults?: object };
    };
    for (const [stageId, status] of [["red", "FAILED"], ["green", "PASSED"]]) {
      const attempt = { stageId, attempt: 1, model: "m", effort: "medium", tokensIn: 0, tokensOut: 0, costUsd: 0 };
      await call("POST", "/stage", { ...attempt, status: "started" });
      await call("POST", "/stage", { ...attempt, status: "passed" });
      const { url } = await call("POST", "/upload-url", { kind: "report", stageId, attempt: 1 });
      blobs.set(url.slice("http://blob.test/".length), [
        { pickle: { id: "p", name: "It works", tags: [{ name: "@pbi-A" }], steps: [{ id: "s", type: "Outcome", text: "it works" }] } },
        { testCase: { id: "c", pickleId: "p", testSteps: [{ id: "t", pickleStepId: "s" }] } },
        { testCaseStarted: { id: "r", testCaseId: "c" } },
        { testStepFinished: { testCaseStartedId: "r", testStepId: "t", testStepResult: { status } } },
      ].map((m) => JSON.stringify(m)).join("\n"));
    }
    assert.deepEqual((await call("GET", "/context")).storedResults, { red: [["It works", "red"]], green: [["It works", "green"]] });
  });

  test("passes a model request on with the owner's token", async () => {
    const r = await fetch(`${base}/internal/model/v1/messages`, {
      method: "POST", body: "{}",
      headers: { authorization: `Bearer sk-ant-oat01-${run.runId}.${run.generation}.${runToken(secret, run.runId, run.generation)}`, "content-type": "application/json" },
    });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
    assert.deepEqual(seen, ["Bearer owner-secret"]);
  });

  test("with an API key set, passes a model request on with that key", async () => {
    const keyed = await serveCellApi({
      pool: db.pool, sources: [], repoHost, secret, claudeToken: "owner-secret", claudeApiKey: "api-key",
      modelUpstream: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`, uploadUrl: async (path) => path, openBlob: async () => null,
    }, 0);
    try {
      seen.length = 0;
      const r = await fetch(`http://127.0.0.1:${(keyed.server.address() as AddressInfo).port}/internal/model/v1/messages`, {
        method: "POST", body: "{}",
        headers: { "x-claude-code-session-id": "s1", authorization: `Bearer sk-ant-oat01-${run.runId}.${run.generation}.${runToken(secret, run.runId, run.generation)}`, "content-type": "application/json" },
      });
      assert.equal(r.status, 200);
      assert.deepEqual(seen, ["Bearer api-key"]);
    } finally {
      await keyed.stop();
    }
  });

  test("with no subscription token, passes every model request on with the API key", async () => {
    const keyed = await serveCellApi({
      pool: db.pool, sources: [], repoHost, secret, claudeApiKey: "api-key",
      modelUpstream: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`, uploadUrl: async (path) => path, openBlob: async () => null,
    }, 0);
    try {
      seen.length = 0;
      for (const path of ["messages", "messages/count_tokens"]) {
        const r = await fetch(`http://127.0.0.1:${(keyed.server.address() as AddressInfo).port}/internal/model/v1/${path}`, {
          method: "POST", body: "{}",
          headers: { authorization: `Bearer sk-ant-oat01-${run.runId}.${run.generation}.${runToken(secret, run.runId, run.generation)}`, "content-type": "application/json" },
        });
        assert.equal(r.status, 200);
      }
      assert.deepEqual(seen, ["Bearer api-key", "Bearer api-key"]);
    } finally {
      await keyed.stop();
    }
  });

  test("serves PBI 2's probes on the local platform, without a token, and only there", async () => {
    await db.pool.query("create table if not exists probe_runs (id serial primary key, at timestamptz not null default now())");
    await db.pool.query("insert into probe_runs default values");
    const local = await serveCellApi({
      pool: db.pool, sources: [], repoHost: fakeRepoHost(), secret, claudeToken: "owner-secret", modelUpstream: "http://127.0.0.1:1",
      uploadUrl: async (path) => `http://blob.test/${path}`, openBlob: async () => null, local: true,
    }, 0);
    try {
      const at = `http://127.0.0.1:${(local.server.address() as AddressInfo).port}`;
      assert.equal((await fetch(`${at}/internal/cells/ping`, { method: "POST" })).status, 204);
      const sas = (await (await fetch(`${at}/probe/sas`)).json()) as { url: string };
      assert.match(sas.url, /^http:\/\/blob\.test\/probe\/[0-9a-f-]{36}$/);
      const names = (await (await fetch(`${at}/probe/env`)).json()) as string[];
      assert.ok(Array.isArray(names) && names.includes("PATH"));
      assert.deepEqual(await (await fetch(`${at}/probe/runs`)).json(), { count: 1 });
      // The cell routes are still the cell routes, with the run token's checks.
      assert.equal((await fetch(`${at}/internal/cells/${run.runId}/context`)).status, 401);
    } finally {
      await local.stop();
    }
    // Outside the local platform there are none.
    for (const [method, path] of [["POST", "/internal/cells/ping"], ["GET", "/probe/sas"], ["GET", "/probe/env"], ["GET", "/probe/runs"]]) {
      const r = await fetch(`${base}${path}`, { method });
      await r.text();
      assert.equal(r.status, 404, path);
    }
  });

  test("answers 404 for the dashboard's paths", async () => {
    for (const path of ["/", "/webhooks/github", "/internal/cells/ping"]) {
      const r = await fetch(`${base}${path}`, { method: path === "/" ? "GET" : "POST", redirect: "manual" });
      await r.text();
      assert.equal(r.status, 404, path);
    }
  });
});

describe("the cell API and the owner's board token's rate limit (#826)", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  before(async () => { db = await startTestDb(); });
  after(() => db.stop());

  test("a cell's context read during the board token's short hold gets 503 naming the reset, and nothing is slept out", async () => {
    const slept: number[] = [];
    const limits = new GitHubRateLimits({ log: () => {}, sleep: async (ms) => { slept.push(ms); } });
    const board = fakeBacklog();
    const source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'board-hold') returning id")).rows[0].id;
    await board.seed({ externalId: "482" });
    await db.pool.query("insert into item (source_id, external_id, title, state) values ($1, '482', 't', 'Queued')", [source]);
    const run = (await withTx(db.pool, (c) => claimNext(c, "cell-a", new Date())))!;
    await db.pool.query("insert into repo (host_adapter, url) values ('github', 'https://github.com/octo/board-hold')");
    await db.pool.query("update run set repo_id = (select id from repo where url = 'https://github.com/octo/board-hold'), sop_version = 'default@1', config_sha = 'c1' where id = $1", [run.runId]);
    const served = await serveCellApi({
      pool: db.pool, sources: [{ id: source, adapter: board.adapter, installation: "826", board: boardKey("octo") }], repoHost: fakeRepoHost(), secret,
      claudeToken: "t", modelUpstream: "http://127.0.0.1:1", uploadUrl: async (p) => p, openBlob: async () => null, rateLimits: { limits, installation: "826" },
    }, 0);
    try {
      limits.record(boardKey("octo"), { status: 429, headers: { "retry-after": "45" } });
      const base = `http://127.0.0.1:${(served.server.address() as AddressInfo).port}`;
      const res = await fetch(`${base}/internal/cells/${run.runId}/context`, { headers: { authorization: `Bearer ${runToken(secret, run.runId, run.generation)}` } });
      assert.equal(res.status, 503);
      const body = await res.json() as { error: string; resetAt: string };
      assert.match(body.error, /rate limit/);
      assert.ok(body.resetAt);
      assert.deepEqual(slept, []);
    } finally {
      await served.stop();
    }
  });

  for (const configured of ["826", null]) {
    test(`a cell's refusal holds the installation its own repo is in, not the sources file's (${configured}) (#447)`, async () => {
      const limits = new GitHubRateLimits({ log: () => {} });
      const name = `own-hold-${configured}`;
      const board = fakeBacklog();
      const source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', $1) returning id", [name])).rows[0].id;
      await board.seed({ externalId: "447" });
      await db.pool.query("insert into item (source_id, external_id, title, state) values ($1, '447', 't', 'Queued')", [source]);
      const run = (await withTx(db.pool, (c) => claimNext(c, "cell-o", new Date())))!;
      const repo = (await db.pool.query<{ id: string }>("insert into repo (host_adapter, url, installation_id) values ('github', $1, 4471) returning id", [`https://github.com/globex/${name}`])).rows[0].id;
      await db.pool.query("update run set repo_id = $2, sop_version = 'default@1', config_sha = 'c1' where id = $1", [run.runId, repo]);
      const served = await serveCellApi({
        pool: db.pool, sources: [{ id: source, adapter: board.adapter }], repoHost: fakeRepoHost(), secret,
        claudeToken: "t", modelUpstream: "http://127.0.0.1:1", uploadUrl: async (p) => p, openBlob: async () => null, rateLimits: { limits, installation: configured },
      }, 0);
      try {
        const call = async (method: string, path: string, body?: object) => fetch(`http://127.0.0.1:${(served.server.address() as AddressInfo).port}/internal/cells/${run.runId}${path}`, {
          method, ...(body ? { body: JSON.stringify(body) } : {}),
          headers: { authorization: `Bearer ${runToken(secret, run.runId, run.generation)}`, "content-type": "application/json" },
        });
        const held = async () => (await (await call("GET", "/rate-limit")).json() as { hold: unknown }).hold;
        limits.record("826", { status: 429, headers: { "retry-after": "45" } });
        assert.equal(await held(), null, "another installation's hold isn't this run's");
        assert.equal((await call("POST", "/rate-limit", { status: 429, headers: { "retry-after": "300" } })).status, 200);
        assert.ok(await held());
        assert.ok(limits.limitReached("4471"));
        assert.deepEqual((await db.pool.query("delete from github_rate_hold returning key")).rows, [{ key: "4471" }]);
        assert.equal((await call("POST", "/github-token")).status, 503);
      } finally {
        await served.stop();
      }
    });
  }

  test("#1556: with no search left, a search asks GitHub nothing and is never slept out, and other calls still go", async () => {
    const slept: number[] = [];
    const asked: string[] = [];
    const now = new Date("2026-12-24T14:10:00Z");
    const limits = new GitHubRateLimits({ now: () => now, log: () => {}, sleep: async (ms) => { slept.push(ms); } });
    const board = fakeBacklog();
    const source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'search-hold') returning id")).rows[0].id;
    await db.pool.query("insert into item (source_id, external_id, title, state) values ($1, '1556', 't', 'Queued')", [source]);
    const run = (await withTx(db.pool, (c) => claimNext(c, "cell-s", new Date())))!;
    await db.pool.query("insert into repo (host_adapter, url) values ('github', 'https://github.com/octo/search-hold')");
    await db.pool.query("update run set repo_id = (select id from repo where url = 'https://github.com/octo/search-hold'), sop_version = 'default@1', config_sha = 'c1' where id = $1", [run.runId]);
    const repoHost = Object.assign(fakeRepoHost(), {
      issue: async () => { asked.push("issue"); return null; },
      issueComments: async () => [],
      searchIssues: async () => { asked.push("search"); return { issues: [], total: 0, incomplete: false }; },
    });
    const served = await serveCellApi({
      pool: db.pool, sources: [{ id: source, adapter: board.adapter, installation: "826" }], repoHost, secret,
      claudeToken: "t", modelUpstream: "http://127.0.0.1:1", uploadUrl: async (p) => p, openBlob: async () => null, rateLimits: { limits, installation: "826" },
    }, 0);
    try {
      const reset = String(now.getTime() / 1000 + 45);
      limits.record("826", { status: 200, headers: { "x-ratelimit-resource": "search", "x-ratelimit-limit": "30", "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset } });
      const get = async (path: string) => {
        const res = await fetch(`http://127.0.0.1:${(served.server.address() as AddressInfo).port}/internal/cells/${run.runId}${path}`, { headers: { authorization: `Bearer ${runToken(secret, run.runId, run.generation)}` } });
        return (await res.json() as { answer: string }).answer;
      };
      assert.match(await get("/issues?text=VAT"), /couldn't be read now/);
      assert.match(await get("/issue?number=12"), /^12 is no issue/);
      assert.deepEqual(asked, ["issue"]);
      assert.deepEqual(slept, []);
    } finally {
      await served.stop();
    }
  });
});
