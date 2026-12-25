// #1168: what ownClients counts as a module making its own GitHub API client, on scratch src/ folders.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { ownClients } from "./own-clients.ts";

const TRACKER = `import { Octokit } from "@octokit/core";
export class GitHubRateLimits {}
export function githubOctokit() { return Octokit.defaults({}); }
export const TimedOctokit = Octokit.defaults({});
export function timedOctokit() { return Octokit.defaults({}); }
`;

/** A scratch `src/` holding the tracker's module and `files`, by path under src/. */
function src(files: Record<string, string>): string {
  const root = join(mkdtempSync(join(tmpdir(), "own-clients-")), "src");
  for (const [path, text] of Object.entries({ "adapters/github/rate-limit.ts": TRACKER, ...files })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function check(files: Record<string, string>): string[] {
  const root = src(files);
  try {
    return ownClients(root);
  } finally {
    rmSync(dirname(root), { recursive: true, force: true });
  }
}

test("the tracker's module may make clients", () => {
  assert.deepEqual(check({}), []);
});

test("a module that imports Octokit from @octokit/core is named", () => {
  assert.deepEqual(check({ "watcher/a.ts": `import { Octokit } from "@octokit/core";\nexport const k = new Octokit();\n` }), ["src/watcher/a.ts"]);
});

test("other Octokit client packages count too", () => {
  const found = check({
    "a.ts": `import { Octokit } from "@octokit/rest";\n`,
    "b.ts": `import { Octokit } from "octokit";\n`,
    "c.ts": `import { graphql } from "@octokit/graphql";\n`,
    "d.ts": `import { request } from "@octokit/request";\n`,
  });
  assert.deepEqual(found, ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"]);
});

test("a type-only import makes no client", () => {
  assert.deepEqual(check({ "a.ts": `import type { Octokit } from "@octokit/core";\nexport type K = Octokit;\n` }), []);
});

test("an import named only in a comment makes no client", () => {
  assert.deepEqual(check({ "a.ts": `// import { Octokit } from "@octokit/core";\n/* new App({ appId }) */\nexport const x = 1;\n` }), []);
});

test("an App on the tracker's module's client class isn't named", () => {
  const text = `import { App } from "@octokit/app";
import { TimedOctokit, githubOctokit } from "../adapters/github/rate-limit.ts";
export const a = new App({ appId: 1, privateKey: "", Octokit: TimedOctokit });
export const b = new App({ appId: 1, privateKey: "", Octokit: githubOctokit({ installation: "1" }) });
`;
  assert.deepEqual(check({ "worker/main.ts": text }), []);
});

test("an App on a client class from anywhere else is named", () => {
  const text = `import { App } from "@octokit/app";
import { TimedOctokit } from "../adapters/github/timed.ts";
export const a = new App({ appId: 1, privateKey: "", Octokit: TimedOctokit });
`;
  assert.deepEqual(check({ "worker/main.ts": text }), ["src/worker/main.ts"]);
});

test("an App with no client class of its own makes Octokit's default and is named", () => {
  const text = `import { App as GitHubApp } from "@octokit/app";\nexport const a = new GitHubApp({ appId: 1, privateKey: "" });\n`;
  assert.deepEqual(check({ "api/main.ts": text }), ["src/api/main.ts"]);
});

test("test files aren't read, and the found modules come sorted", () => {
  const own = `import { Octokit } from "@octokit/core";\n`;
  assert.deepEqual(check({ "z.ts": own, "a/b/c.ts": own, "z.test.ts": own }), ["src/a/b/c.ts", "src/z.ts"]);
});

test("a module that builds a client on the tracker's module's unpaced class is named (#1168 review)", () => {
  const found = check({
    "watcher/bypass.ts": `import { TimedOctokit } from "../adapters/github/rate-limit.ts";\nexport const k = new TimedOctokit({ auth: process.env.GITHUB_TOKEN });\n`,
    "watcher/alias.ts": `import { TimedOctokit as Kit } from "../adapters/github/rate-limit.ts";\nexport const K = Kit;\n`,
    "watcher/made.ts": `import { timedOctokit } from "../adapters/github/rate-limit.ts";\nconst Kit = timedOctokit();\nexport const k = new Kit();\n`,
    "watcher/everything.ts": `import * as rl from "../adapters/github/rate-limit.ts";\nexport const k = new rl.TimedOctokit();\n`,
  });
  assert.deepEqual(found, ["src/watcher/alias.ts", "src/watcher/bypass.ts", "src/watcher/everything.ts", "src/watcher/made.ts"]);
});

test("an unpaced class named as an option outside an App is named", () => {
  const text = `import { App } from "@octokit/app";
import { TimedOctokit } from "../adapters/github/rate-limit.ts";
export const a = new App({ appId: 1, privateKey: "", Octokit: TimedOctokit });
export const opts = { Octokit: TimedOctokit };
`;
  assert.deepEqual(check({ "worker/main.ts": text }), ["src/worker/main.ts"]);
});

test("an App on timedOctokit(...) isn't named", () => {
  const text = `import { App } from "@octokit/app";
import { timedOctokit } from "../adapters/github/rate-limit.ts";
export const a = new App({ appId: 1, privateKey: "", Octokit: timedOctokit({ baseUrl: "x" }) });
`;
  assert.deepEqual(check({ "worker/main.ts": text }), []);
});

test("a module that re-exports an unpaced class is named", () => {
  const found = check({
    "a.ts": `export { TimedOctokit } from "./adapters/github/rate-limit.ts";\n`,
    "b.ts": `export * from "./adapters/github/rate-limit.ts";\n`,
    "c.ts": `export { githubOctokit } from "./adapters/github/rate-limit.ts";\n`,
  });
  assert.deepEqual(found, ["src/a.ts", "src/b.ts"]);
});
