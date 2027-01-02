// Step definitions for features/pbi-536-out-of-scope-test-changes.feature.
//
// Each scenario runs the real cell engine (runCell) in a scratch git repo of its own, with a scripted agent and a fake
// BDD runner. One claim runs Red, and a second claim, in a fresh clone of the branch as a real one has, runs Green. The
// engine reports through the real cell client to the real cell API on the shared test database, and its uploads land in
// a blob store of the scenario's. "The item page" is the SPA's Run detail, rendered from what the real orchestrator API
// answers a viewer, which reads the same database and blob store. So these steps don't say where the factory works out
// an attempt's changes or keeps them, only what the page shows.
//
// What the scripted runs do:
// - Each attempt's agent makes its changes and commits them. The files it modifies, deletes or renames are on the
//   default branch from the start, unless the item's Red stage created them.
// - The agent's messages go through the real foldMessages, so the transcript is one a real agent leaves: a tool call for
//   each file, naming its path, then what it said before its end, then its final message as a text and as its result. An
//   attempt "ended with no final message" has no result and no text after its tool calls.
// - A Red or Green attempt that another follows fails its gate, as does one that "then failed". The cell stops as the
//   attempt after the last scripted one starts.
// - The factory merges the default branch just before Green when the claim follows an answer to a question that blamed
//   the base (PBI 754), so that scenario's Green claim carries such an answer.
//
// The contract the Thens read, on Run detail:
// - An attempt is its row of the Stages table, by its Stage and Attempt cells, with any rows right after it that have
//   fewer cells than the table has columns, such as one cell that spans them all.
// - Its warning badge is a Badge (data-slot="badge") in there whose text says "out-of-scope", in any case.
// - Its list is the first <ul> in there after an element whose whole text is "Out-of-scope test changes".
// - Each file is one <li>, which holds its whole path in a <code>, its change type as one of the words "added",
//   "modified" and "deleted", and the words "explained" or "not explained". For a file another item owns it holds an <a>
//   reading "PBI #<number>" to that item's issue.
import { After, Before, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fakeBacklog, fakeRepoHost } from "../../src/adapters/fake.ts";
import { foldMessages, type AgentArgs, type AgentResult } from "../../src/agent/run.ts";
import { apiApp } from "../../src/api/main.ts";
import { httpCellApi, type HttpCellApi, type StageReport } from "../../src/cell/api-client.ts";
import { runCell } from "../../src/cell/engine.ts";
import { shellGit } from "../../src/cell/git.ts";
import { loadSop } from "../../src/config/sop.ts";
import { cellApi, runToken } from "../../src/control/cell-api.ts";
import { parseCriteria } from "../../src/policy/policy.ts";
import { callApi, renderPage, TEST_AUDIENCE, TEST_ISSUER, testBearer } from "../support/split-services.ts";
import { answers } from "../support/structured-answer.ts";
import { serveCells } from "./pbi-140.steps.ts";
import { all, parse, section, text, type El } from "./pbi-279.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const REPO = process.cwd();
const SECRET = "pbi-536-cell-secret";
const STOP = "pbi-536: every scripted attempt has run, so the cell stops";
const BLOBS = "http://blob.test/";
const TITLE = "Out-of-scope test changes";
const CHANGES = ["added", "modified", "deleted"] as const;

type Change = { kind: (typeof CHANGES)[number]; path: string } | { kind: "renamed"; path: string; to: string };
type Attempt = { changes: Change[]; fails: boolean; earlier: string[]; final: string | null };
type Stage = "red" | "green";

type Ctx = {
  title: string; item: number; repo: string;
  red: Attempt[]; green: Attempt[];
  /** The files the default branch modified before the factory merged it into the item's branch, just before Green. */
  merged: string[];
  root?: string; server?: Server; runId?: string; itemId?: string;
  blobs: Map<string, string>;
  page?: El;
};

function ctx(world: object): Ctx {
  const c = (world as { pbi536?: Ctx }).pbi536;
  assert.ok(c, "no PBI was set up");
  return c;
}

Before({ tags: "@pbi-536", ...long }, async function () {
  const d = await testDb();
  assert.ok(d, "src/store/test-db.ts doesn't exist");
  await d.pool.query('truncate item, event, backlog_source, repo, "user", override cascade');
});

After({ tags: "@pbi-536", ...long }, async function () {
  const c = (this as { pbi536?: Ctx }).pbi536;
  if (c?.server) {
    c.server.closeAllConnections();
    await new Promise<void>((resolve) => c.server!.close(() => resolve()));
  }
  if (c?.root) rmSync(c.root, { recursive: true, force: true });
});

// ---- Given: what each attempt did ----

const attempt = (changes: Change[]): Attempt => ({ changes, fails: false, earlier: [], final: "The work is done." });
const modified = (...paths: string[]): Change[] => paths.map((path) => ({ kind: "modified", path }));

/** Scripts the stage's attempt `n`, the one after those scripted so far. */
function script(world: object, stage: Stage, n: number, changes: Change[]): Attempt {
  const list = ctx(world)[stage];
  assert.equal(list.length, n - 1, `${stage} attempt ${n} is scripted out of order`);
  const a = attempt(changes);
  list.push(a);
  return a;
}

function green(world: object, n: number): Attempt {
  const a = ctx(world).green[n - 1];
  assert.ok(a, `Green attempt ${n} wasn't scripted`);
  return a;
}

Given("a PBI {string}, tracked as issue {int} of {string}, whose Red stage created {string} and modified {string}",
  function (title: string, item: number, repo: string, created: string, changed: string) {
    (this as { pbi536?: Ctx }).pbi536 = {
      title, item, repo, red: [attempt([{ kind: "added", path: created }, ...modified(changed)])], green: [], merged: [], blobs: new Map(),
    };
  });

Given("the item's Red stage had a second attempt, which modified {string}", function (path: string) {
  script(this, "red", 2, modified(path));
});

Given(/^Green attempt (\d+) (added|modified|deleted) "([^"]+)"$/, function (n: string, kind: (typeof CHANGES)[number], path: string) {
  script(this, "green", Number(n), [{ kind, path }]);
});

Given("Green attempt {int} modified {string} and {string}", function (n: number, a: string, b: string) {
  script(this, "green", n, modified(a, b));
});

Given("Green attempt {int} modified {string}, {string} and {string}", function (n: number, a: string, b: string, c: string) {
  script(this, "green", n, modified(a, b, c));
});

Given("Green attempt {int} modified {string} and then failed", function (n: number, path: string) {
  script(this, "green", n, modified(path)).fails = true;
});

Given("Green attempt {int} renamed {string} to {string}", function (n: number, path: string, to: string) {
  script(this, "green", n, [{ kind: "renamed", path, to }]);
});

Given("the factory merged the default branch, which had modified {string}, into the item's branch just before Green attempt 1", function (path: string) {
  ctx(this).merged.push(path);
});

Given("the final message of Green attempt {int} is {string}", function (n: number, message: string) {
  green(this, n).final = message;
});

Given("Green attempt {int} said {string} before its final message", function (n: number, message: string) {
  green(this, n).earlier.push(message);
});

Given("Green attempt {int} ended with no final message", function (n: number) {
  green(this, n).final = null;
});

// ---- the scratch repo ----

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=factory", "-c", "user.email=factory@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args],
    { cwd, encoding: "utf8" }).trim();

function put(dir: string, path: string, body: string) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), body);
}

function commit(dir: string, message: string) {
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
}

const branchOf = (c: Ctx) => `factory/pbi-${c.item}-r1`;
const featureOf = (c: Ctx) => `features/pbi-${c.item}-checkout.feature`;
const SCENARIO = "The checkout shows its total";

/** A file long enough that git sees a rename of it as one. */
const original = (path: string) => `// ${path}\n${Array.from({ length: 20 }, (_, i) => `export const line${i} = ${i};`).join("\n")}\n`;

/** A Cucumber Messages report of the item's one scenario, which passes, or fails on its Then. */
function report(c: Ctx, passes: boolean): string {
  const result = (ok: boolean) => (ok ? { status: "PASSED" } : { status: "FAILED", message: "AssertionError" });
  return [
    { pickle: { id: "p", name: SCENARIO, tags: [{ name: `@pbi-${c.item}` }, { name: "@ac-1" }],
      steps: [{ id: "sa", type: "Action", text: "the checkout opens" }, { id: "sb", type: "Outcome", text: "it shows its total" }] } },
    { testCase: { id: "c", pickleId: "p", testSteps: [{ id: "ta", pickleStepId: "sa" }, { id: "tb", pickleStepId: "sb" }] } },
    { testCaseStarted: { id: "r", testCaseId: "c" } },
    { testStepFinished: { testCaseStartedId: "r", testStepId: "ta", testStepResult: result(true) } },
    { testStepFinished: { testCaseStartedId: "r", testStepId: "tb", testStepResult: result(passes) } },
  ].map((m) => `${JSON.stringify(m)}\n`).join("");
}

/** Makes the origin, with every file the scripted attempts need on main, and the item's branch at its lock commit. */
function makeRepo(c: Ctx): { lockSha: string } {
  const root = (c.root = mkdtempSync(join(tmpdir(), "pbi536-")));
  const seed = join(root, "seed");
  git(root, "init", "-q", "--bare", "-b", "main", join(root, "origin.git"));
  git(root, "init", "-q", "-b", "main", seed);
  put(seed, ".gitignore", "reports/\n");
  const made = new Set<string>();
  const needed = new Set(c.merged);
  for (const a of [...c.red, ...c.green]) for (const x of a.changes) {
    if (x.kind === "added") made.add(x.path);
    else if (!made.has(x.path)) needed.add(x.path);
  }
  for (const path of needed) put(seed, path, original(path));
  commit(seed, "init");
  git(seed, "remote", "add", "origin", join(root, "origin.git"));
  git(seed, "push", "-q", "origin", "main");
  git(seed, "checkout", "-q", "-b", branchOf(c));
  put(seed, featureOf(c), [`@pbi-${c.item}`, "Feature: Checkout", "", "  @ac-1", `  Scenario: ${SCENARIO}`, "    When the checkout opens", "    Then it shows its total", ""].join("\n"));
  commit(seed, "specify");
  git(seed, "push", "-q", "origin", branchOf(c));
  const lockSha = git(seed, "rev-parse", "HEAD");
  put(root, "fixtures/parse.ndjson", report(c, false));
  put(root, "fixtures/run.ndjson", report(c, false));
  return { lockSha };
}

/** Makes one attempt's changes in the cell's clone, and commits them. */
function change(dir: string, stage: Stage, n: number, changes: Change[]) {
  for (const x of changes) {
    if (x.kind === "renamed") {
      mkdirSync(dirname(join(dir, x.to)), { recursive: true });
      git(dir, "mv", x.path, x.to);
      continue;
    }
    assert.equal(existsSync(join(dir, x.path)), x.kind !== "added", `${x.path} can't be ${x.kind} by ${stage} attempt ${n}`);
    if (x.kind === "added") put(dir, x.path, original(x.path));
    else if (x.kind === "deleted") rmSync(join(dir, x.path));
    else appendFileSync(join(dir, x.path), `// changed by ${stage} attempt ${n}\n`);
  }
  commit(dir, `${stage}: attempt ${n}`);
}

// ---- the cell ----

/** What the attempt's agent wrote, as the SDK streams it. */
async function* messages(name: string, a: Attempt): AsyncGenerator<SDKMessage> {
  let id = 0;
  const says = (content: unknown) => ({
    type: "assistant", parent_tool_use_id: null, session_id: name, message: { id: `msg_${name}_${++id}`, role: "assistant", content: [content] },
  }) as unknown as SDKMessage;
  for (const said of a.earlier) yield says({ type: "text", text: said });
  for (const x of a.changes) {
    const tool = `toolu_${name}_${id}`;
    yield says({ type: "tool_use", id: tool, name: "Edit", input: { file_path: x.path } });
    yield { type: "user", parent_tool_use_id: null, session_id: name, message: { role: "user", content: [{ type: "tool_result", tool_use_id: tool, content: "done" }] } } as unknown as SDKMessage;
  }
  if (a.final === null) return;
  yield says({ type: "text", text: a.final });
  yield { type: "result", subtype: "success", is_error: false, result: a.final, session_id: name, modelUsage: {} } as unknown as SDKMessage;
}

/** Runs one claim of the item from `stage`, in a fresh clone, until each of the stage's scripted attempts has ended. */
async function claim(c: Ctx, stage: Stage, lockSha: string, real: HttpCellApi): Promise<void> {
  const dir = join(c.root!, stage);
  const fixtures = join(c.root!, "fixtures").replaceAll("\\", "/");
  git(c.root!, "clone", "-q", "-b", branchOf(c), join(c.root!, "origin.git"), dir);
  git(dir, "config", "user.email", "cell@example.com");
  git(dir, "config", "user.name", "cell");
  const scripted = c[stage];
  const past = (b: { stageId: string; attempt: number }) => b.stageId !== stage || b.attempt > scripted.length;
  const api: HttpCellApi = {
    ...real,
    async lease() { return { stop: false }; },
    async stage(b: StageReport) {
      if (!past(b)) return real.stage(b);
      if (b.status === "started") throw new Error(STOP);
    },
    async upload(b) { if (!past(b)) await real.upload(b); },
    async transition() {},
    async policyResults() {},
    async release() {},
  };
  let n = 0;
  const agent = async (a: AgentArgs): Promise<AgentResult> => {
    const act = scripted[n++];
    assert.ok(act, `the cell called an agent ${stage} doesn't script`);
    if (stage === "green" && c.merged.length) git(dir, "merge-base", "--is-ancestor", "origin/main", "HEAD");
    change(dir, stage, n, act.changes);
    // Green fails with its scenario red, and Red with its scenario green.
    const fails = act.fails || n < scripted.length;
    writeFileSync(join(c.root!, "fixtures/run.ndjson"), report(c, (stage === "green") !== fails));
    return { ...(await foldMessages(messages(`${stage}-${n}`, act), a.onMessage, a.model)), model: a.model };
  };
  // A dry run reports every step SKIPPED, as cucumber-js does. The arguments the engine adds to bdd.run land after it.
  const run = `sh -c 'mkdir -p reports && if [ "$0" = --dry-run ]; then sed -E "s/\\"status\\":\\"[A-Z]+\\"/\\"status\\":\\"SKIPPED\\"/g" "${fixtures}/run.ndjson" > reports/bdd.ndjson; else cp "${fixtures}/run.ndjson" reports/bdd.ndjson; fi'`;
  const policy = (name: string, body: string) => ({ name, source: "repo", sha: name, text: body, criteria: name === "scenarios" || name === "risk" ? [] : parseCriteria(body) });
  try {
    await runCell({
      api: api as never,
      ctx: {
        externalId: String(c.item), title: c.title, acceptanceCriteria: ["The checkout shows its total"],
        nextStage: stage, decision: stage === "green" && c.merged.length ? { kind: "answer", text: "The default branch is fixed.", baseFailure: true } : null,
        lockSha, lockedFiles: [featureOf(c)], prNumber: null, repo: c.repo, base: "main", branch: branchOf(c), configSha: "c0ffee", sopVersion: "0.1.0",
        dodVerdicts: [], dodCheckedSha: null, effort: "medium", trustedComments: [], stageAttempts: stage === "green" ? { red: c.red.length } : {},
      } as never,
      agent: answers(agent),
      git: shellGit(dir, branchOf(c)),
      dir,
      repoHost: {} as never,
      sop: loadSop(readFileSync(join(REPO, "sop/default.yml"), "utf8")),
      config: { sensitivePaths: [], reviewers: ["owner"], webTools: [],
        bdd: { parse: `mkdir -p reports && cp "${fixtures}/parse.ndjson" reports/bdd.ndjson`, run, report: "reports/bdd.ndjson" }, commands: { test: "true", lint: "true" } } as never,
      policies: { scenarios: policy("scenarios", "Write in business language.\n"), prReview: policy("pr-review", "- [ ] Code is readable.\n"),
        risk: policy("risk", "Low by default.\n"), dod: policy("dod", "- [ ] Typecheck passes. `run: true`\n") } as never,
      now: () => new Date(),
      sleep: async () => {},
    });
  } catch (e) {
    if (!(e instanceof Error && e.message === STOP)) throw e;
  }
}

/** Stores the item with a run of it at Red, and serves the real cell API for that run. */
async function startRun(c: Ctx): Promise<HttpCellApi> {
  const pool = need().pool;
  const one = async (sql: string, values: unknown[] = []) => (await pool.query<{ id: string }>(sql, values)).rows[0]!.id;
  const source = await one("insert into backlog_source (adapter, url) values ('fake', 'test:' || gen_random_uuid()) returning id");
  c.itemId = await one(
    `insert into item (source_id, external_id, title, repo, state, lease_generation, lease_owner, lease_expires)
     values ($1, $2, $3, $4, 'InProgress', 1, 'pbi-536-cell', '2100-01-01T00:00:00Z') returning id`, [source, String(c.item), c.title, c.repo]);
  c.runId = await one("insert into run (item_id, next_stage, execution_name, branch, sop_version) values ($1, 'red', 'pbi-536-cell', $2, '0.1.0') returning id",
    [c.itemId, branchOf(c)]);
  c.server = await serveCells(cellApi({
    pool, secret: SECRET, repoHost: fakeRepoHost() as never, backlogFor: () => fakeBacklog().adapter as never,
    stageAfter: () => null, uploadUrl: async (path) => `${BLOBS}${path}`,
    gateway: { upstream: "http://model.test", ownerToken: () => "unused" }, webToolsOf: () => [],
  }));
  const controlUrl = `http://127.0.0.1:${(c.server.address() as AddressInfo).port}`;
  const send: typeof fetch = async (input, init) => {
    const url = String(input);
    if (!url.startsWith(BLOBS)) return fetch(input, init);
    c.blobs.set(url.slice(BLOBS.length), String(init?.body));
    return new Response(null, { status: 201 });
  };
  return httpCellApi({ controlUrl, runId: c.runId, runToken: runToken(SECRET, c.runId, 1), generation: 1 }, { sleep: async () => {}, fetch: send });
}

/** Runs the item's Red and Green as scripted, and checks that each attempt ended as the scenario says. */
async function runItem(c: Ctx): Promise<void> {
  const { lockSha } = makeRepo(c);
  const api = await startRun(c);
  await claim(c, "red", lockSha, api);
  if (c.merged.length) {
    const seed = join(c.root!, "seed");
    git(seed, "checkout", "-q", "main");
    for (const path of c.merged) appendFileSync(join(seed, path), "// changed on the default branch\n");
    commit(seed, "another item's change");
    git(seed, "push", "-q", "origin", "main");
  }
  await claim(c, "green", lockSha, api);
  const ended = await need().pool.query<{ stage_id: string; attempt: number; status: string }>(
    "select stage_id, attempt, status from stage_run where run_id = $1 order by started_at, attempt", [c.runId]);
  const want = (["red", "green"] as const).flatMap((s) => c[s].map((a, i) => `${s} ${i + 1} ${a.fails || i + 1 < c[s].length ? "failed" : "passed"}`));
  assert.deepEqual(ended.rows.map((r) => `${r.stage_id} ${r.attempt} ${r.status}`), want, "the scripted attempts didn't end as scripted");
}

// ---- When: the item page ----

When("the item page of {string} is shown", long, async function (title: string) {
  const c = ctx(this);
  assert.equal(title, c.title, `no PBI "${title}" was set up`);
  await runItem(c);
  const pool = need().pool;
  await pool.query(`insert into "user" (issuer, subject, github_login, role) values ($1, 'viewer', 'viewer', 'viewer')`, [TEST_ISSUER]);
  const api = apiApp({
    pool, issuer: TEST_ISSUER, audience: TEST_AUDIENCE, webhookSecret: "pbi-536", env: {}, verify: testBearer,
    readBlob: async (path) => c.blobs.get(path) ?? null,
  });
  try {
    const r = await callApi(api.app, pool, "viewer", "GET", `/v1/items/${c.itemId}`);
    assert.equal(r.status, 200, `the item page's read answered ${r.status}: ${r.text.slice(0, 300)}`);
    c.page = parse(await renderPage("item", r.json));
  } finally {
    await api.close();
  }
});

// ---- Then: what it shows ----

const cells = (row: El) => row.children.filter((k): k is El => typeof k !== "string" && (k.tag === "td" || k.tag === "th"));

/** All that the Stages table shows for Green attempt `n`. */
function shown(world: object, n: number): El {
  const page = ctx(world).page;
  assert.ok(page, "no item page was shown");
  const [head, ...rows] = all(section(page, "Stages")).filter((e) => e.tag === "tr");
  assert.ok(head, "the Stages section has no table");
  const width = cells(head).length;
  const at = rows.findIndex((r) => cells(r).length === width && text(cells(r)[0]!) === "green" && text(cells(r)[1]!) === String(n));
  assert.ok(at >= 0, `the Stages table has no row for Green attempt ${n}: ${JSON.stringify(rows.map(text))}`);
  const next = rows.findIndex((r, i) => i > at && cells(r).length === width);
  return { tag: "#section", attrs: {}, children: rows.slice(at, next < 0 ? undefined : next), parent: null };
}

const titled = (scope: El) => all(scope).findIndex((e) => text(e) === TITLE);
const badges = (scope: El) => all(scope).filter((e) => e.attrs["data-slot"] === "badge" && /out-of-scope/i.test(text(e)));

/** The entries of Green attempt `n`'s list. */
function entries(world: object, n: number): El[] {
  const scope = shown(world, n);
  const at = titled(scope);
  assert.ok(at >= 0, `Green attempt ${n} shows no "${TITLE}" list: ${JSON.stringify(text(scope))}`);
  const list = all(scope).slice(at).find((e) => e.tag === "ul");
  assert.ok(list, `Green attempt ${n} shows "${TITLE}" with no list after it: ${JSON.stringify(text(scope))}`);
  return all(list).filter((e) => e.tag === "li");
}

function pathOf(entry: El): string {
  const codes = all(entry).filter((e) => e.tag === "code").map(text);
  assert.equal(codes.length, 1, `an entry doesn't hold one path: ${JSON.stringify(text(entry))}`);
  return codes[0]!;
}

/** What an entry says beside its path. */
const beside = (entry: El) => text(entry).replace(pathOf(entry), " ");

function changeOf(entry: El): string {
  const words = beside(entry).match(/\b(?:added|modified|deleted)\b/gi) ?? [];
  assert.equal(words.length, 1, `an entry doesn't name one change type: ${JSON.stringify(text(entry))}`);
  return words[0]!.toLowerCase();
}

function entryFor(world: object, n: number, path: string): El {
  const hits = entries(world, n).filter((e) => pathOf(e) === path);
  assert.equal(hits.length, 1, `Green attempt ${n}'s list has ${hits.length} entries for ${path}`);
  return hits[0]!;
}

Then("the Out-of-scope test changes list of Green attempt {int} holds exactly:", function (n: number, table: DataTable) {
  const got = entries(this, n).map((e) => `${pathOf(e)} ${changeOf(e)}`).sort();
  assert.deepEqual(got, table.hashes().map((r) => `${r.path} ${r.change}`).sort());
});

Then("the entry for {string} under Green attempt {int} links {string} to {string}", function (path: string, n: number, label: string, href: string) {
  const links = all(entryFor(this, n, path)).filter((e) => e.tag === "a").map((a) => ({ label: text(a), href: a.attrs.href }));
  assert.deepEqual(links.filter((l) => l.label === label), [{ label, href }], `the entry's links are ${JSON.stringify(links)}`);
});

Then("the entry for {string} under Green attempt {int} links to no PBI", function (path: string, n: number) {
  const links = all(entryFor(this, n, path)).filter((e) => e.tag === "a" && (/\bPBI\b/.test(text(e)) || /\/issues\/\d+/.test(e.attrs.href ?? "")));
  assert.deepEqual(links.map((a) => a.attrs.href), [], `the entry for ${path} links to a PBI`);
});

function showsOneBadge(world: object, n: number) {
  const scope = shown(world, n);
  assert.equal(badges(scope).length, 1, `Green attempt ${n} doesn't show one warning badge: ${JSON.stringify(text(scope))}`);
}

Then("Green attempt {int} shows one warning badge", function (n: number) {
  showsOneBadge(this, n);
});

Then("Green attempt {int} shows an Out-of-scope test changes list and a warning badge", function (n: number) {
  assert.ok(entries(this, n).length > 0, `Green attempt ${n}'s list is empty`);
  showsOneBadge(this, n);
});

Then("Green attempt {int} shows no Out-of-scope test changes list and no warning badge", function (n: number) {
  const scope = shown(this, n);
  assert.equal(titled(scope), -1, `Green attempt ${n} shows an "${TITLE}" list: ${JSON.stringify(text(scope))}`);
  assert.equal(badges(scope).length, 0, `Green attempt ${n} shows a warning badge: ${JSON.stringify(text(scope))}`);
});

Then(/^the entry for "([^"]+)" under Green attempt (\d+) is marked as (not explained|explained)$/, function (path: string, n: string, mark: string) {
  const entry = entryFor(this, Number(n), path);
  const marks = beside(entry).match(/\b(?:not )?explained\b/gi) ?? [];
  assert.deepEqual(marks.map((m) => m.toLowerCase()), [mark], `the entry reads ${JSON.stringify(text(entry))}`);
});
