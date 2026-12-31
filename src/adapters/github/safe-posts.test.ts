import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { GitHubClient } from "./repo-host.ts";
import { safePosts } from "./safe-posts.ts";

/** A client that records the params of each call as they were sent. */
function recorded() {
  const sent: unknown[] = [];
  const raw: GitHubClient = {
    request: async (_route, params) => { sent.push(params); return { data: null }; },
    graphql: async (_query, vars) => { sent.push(vars); return null as any; },
  };
  return { sent, gh: safePosts(raw) };
}

test("a write no adapter makes today is made safe too, over REST and GraphQL (#1560)", async () => {
  const { sent, gh } = recorded();
  await gh.request("POST /a/new/kind", { title: "t", body: "@ac-1", comments: [{ line: 3, body: "@ac-2" }] });
  await gh.graphql("mutation", { thread: "T", body: "@ac-3" });
  await gh.request("GET /app");
  assert.deepEqual(sent, [{ title: "t", body: "`@ac-1`", comments: [{ line: 3, body: "`@ac-2`" }] }, { thread: "T", body: "`@ac-3`" }, undefined]);
});

test("a login named in mentions stays bare, and a body sent asWritten goes as given (#1560)", async () => {
  const { sent, gh } = recorded();
  await gh.request("POST /x", { body: "@sam: see @ac-1" }, { mentions: ["sam"] });
  await gh.request("PATCH /x", { body: "@sam: see @ac-1" }, { asWritten: true });
  assert.deepEqual(sent, [{ body: "@sam: see `@ac-1`" }, { body: "@sam: see @ac-1" }]);
});

test("each adapter that writes to GitHub takes its client from safe-posts.ts, and only editBody and openOrUpdatePr can send a body as written (#1560)", () => {
  const files = readdirSync(import.meta.dirname).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "safe-posts.ts")
    .map((f) => ({ f, text: readFileSync(join(import.meta.dirname, f), "utf8").replace(/^\s*\/\/.*$/gm, "") }));
  const writers = files.filter(({ text }) => /["'`](?:POST|PUT|PATCH) \/|\bmutation\b\s*[({]/.test(text));
  assert.ok(writers.length >= 3, "the check no longer finds the adapters' writes");
  assert.deepEqual(writers.filter(({ text }) => !/\bsafe(?:Posts|Request)\(|\.then\(safePosts\)/.test(text)).map(({ f }) => f), []);
  assert.deepEqual(files.flatMap(({ f, text }) => [...text.matchAll(/\{ asWritten\b/g)].map(() => f)), ["backlog.ts", "repo-host.ts"]);
});
