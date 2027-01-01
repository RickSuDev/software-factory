// Step definitions for features/pbi-1674-pr-description-shows-stored-red-and-green-results.feature.
//
// Every scenario runs PBI 18's harness, the cell engine in a real temporary git checkout with a scripted agent, on PBI
// 128's fake repo host and PR reviewer. What one claim keeps for the next goes through the real cell API over HTTP and
// PBI 8's shared test database, as in #1535's steps. So how the results reach the claim that writes the description is
// left to the code, and nothing here names a field for them.
//
// - Each claim has a lease generation of its own. "Red ran in an earlier claim" is a claim that reports the attempt the
//   way a cell does: `started`, its end, then its Cucumber Messages report, PUT to the URL `POST /upload-url` answers.
//   The store keeps it under the blob path the cell API made, and the cell API reads it back through `openBlob`.
// - Green runs the whole suite, so its stored report also holds another item's scenario, which the table never lists.
// - "Self-review passed in an earlier claim on its round N" runs the engine at Self-review, whose reviewer holds a finding
//   open for the rounds before N, which the builder rebuts. That claim ends at the boundary after Self-review.
// - "A new claim starts at <stage>" runs the engine from that stage with the context `GET /context` answers. At open-pr
//   and green the repo host holds no PR yet.
// - "An earlier claim opened the PR" is a passed Open PR attempt, whose description listed each scenario with "in the
//   run's red report" and "in the run's green report", then a PR review attempt that stopped on pending CI, which hands
//   the same on. For address, octo's thread is open on the PR and that wait never happened.
// - The table is read from every description the claim wrote, since the PR shows each of them until the next.
import { After, Given, Then, When } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fakeBacklog } from "../../src/adapters/fake.ts";
import { ADDRESS_DONE } from "../../src/cell/address-end.ts";
import { httpCellApi, type HttpCellApi, type StageReport } from "../../src/cell/api-client.ts";
import { NEW_SUMMARY_KEY, SUMMARY_THREADS_KEY } from "../../src/cell/pr-body.ts";
import { cellApi, runToken } from "../../src/control/cell-api.ts";
import { openHeld } from "../../src/testing/held-blobs.ts";
import { runTheCell, setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { ctx as pr128 } from "./pbi-128.steps.ts";
import { need, testDb } from "./pbi-8.steps.ts";

const REPO = "acme/app";
const BRANCH = "factory/pbi-482-r1";
const PR = 57;
const LONG = { timeout: 180_000 };
const SECRET = "pbi-1674-cell-secret";
const PERSON = "octo";
const THREAD = "PT-1";
const IN_RED = "in the run's red report";
const IN_GREEN = "in the run's green report";
const SUMMARY = "## Problem\n\nOrders over 100 items time out.";
const NEW_SUMMARY = "## Problem\n\nOrders over 100 items time out, so they're saved in batches of 50.";
const FINDING = "- app.txt:1: the batch size isn't explained.";

type Verdict = "red" | "green";
type Stored = { name: string; tags: string[]; verdict: Verdict };
type Mine = {
  origin: string; server: Server; runId: string; itemId: string; generation: number;
  /** The blob store, by blob path. */
  blobs: Map<string, string>;
  regression: string | null;
};

const worlds = new WeakMap<object, Mine>();

function mine(world: object): Mine {
  const m = worlds.get(world);
  assert.ok(m, "no run was set up");
  return m;
}

function cell(world: object): CellCtx {
  const c = (world as { pbi18?: CellCtx }).pbi18;
  assert.ok(c, "no run was set up");
  return c;
}

After(async function () {
  const m = worlds.get(this);
  if (!m) return;
  m.server.closeAllConnections();
  await new Promise<void>((r) => m.server.close(() => r()));
});

/** A Cucumber Messages report, each scenario with one Action and one Outcome step. A red one fails on its Outcome. */
function report(scenarios: Stored[]): string {
  return scenarios.flatMap((s, i) => [
    { pickle: { id: `p${i}`, name: s.name, tags: s.tags.map((name) => ({ name })),
      steps: [{ id: `s${i}a`, type: "Action", text: "the thing runs" }, { id: `s${i}b`, type: "Outcome", text: "it works" }] } },
    { testCase: { id: `c${i}`, pickleId: `p${i}`, testSteps: [{ id: `t${i}a`, pickleStepId: `s${i}a` }, { id: `t${i}b`, pickleStepId: `s${i}b` }] } },
    { testCaseStarted: { id: `r${i}`, testCaseId: `c${i}` } },
    { testStepFinished: { testCaseStartedId: `r${i}`, testStepId: `t${i}a`, testStepResult: { status: "PASSED" } } },
    { testStepFinished: { testCaseStartedId: `r${i}`, testStepId: `t${i}b`,
      testStepResult: s.verdict === "red" ? { status: "FAILED", message: "AssertionError" } : { status: "PASSED" } } },
  ].map((m) => JSON.stringify(m))).concat(JSON.stringify({ testRunFinished: { success: scenarios.every((s) => s.verdict === "green") } })).join("\n") + "\n";
}

async function bodyOf(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const p of req) parts.push(p as Buffer);
  return Buffer.concat(parts).toString("utf8");
}

/** The run as the control plane holds it, behind the real cell API, with a store its reports are PUT to. */
async function control(world: object): Promise<void> {
  const c = cell(world);
  const { host } = pr128(world);
  await testDb();
  const { pool } = need();
  await pool.query('truncate item, event, backlog_source, repo, "user", override cascade');
  const id = async (sql: string, values: unknown[] = []) => (await pool.query<{ id: string }>(sql, values)).rows[0]!.id;
  const source = await id("insert into backlog_source (adapter, url) values ('fake', 'pbi-1674:' || gen_random_uuid()) returning id");
  const itemId = await id(
    `insert into item (source_id, external_id, title, state, lease_generation, lease_owner, lease_expires)
     values ($1, '482', 'Item 482', 'InProgress', 1, 'cell-a', now() + interval '1 day') returning id`, [source]);
  const repoId = await id("insert into repo (host_adapter, url, trusted_bot) values ('github', 'https://github.com/acme/app', 'factory[bot]') returning id");
  await pool.query(`insert into "user" (issuer, subject, github_login, role) values ('https://unsigned.test/dev', $1, $1, 'operator')`, [PERSON]);
  const runId = await id(
    `insert into run (item_id, run_number, next_stage, branch, repo_id, config_sha, sop_version, features_lock_sha, locked_files)
     values ($1, 1, 'red', $2, $3, 'c0ffee', '0.1.0', $4, $5) returning id`, [itemId, BRANCH, repoId, c.lockSha, c.lockedFiles]);
  const criteria = Array.from({ length: c.criteria }, (_, i) => `Criterion ${i + 1} holds`);
  const backlog = { ...fakeBacklog().adapter, getItem: async () => ({ title: "Item 482", acceptanceCriteria: criteria }) };
  const blobs = new Map<string, string>();
  let origin = "";
  const api = cellApi({
    pool, secret: SECRET, repoHost: host, backlogFor: () => backlog as never, stageAfter: () => null,
    uploadUrl: async (path) => `${origin}/store/${path}`, openBlob: openHeld(blobs),
    gateway: { upstream: "http://127.0.0.1:1", ownerToken: () => "owner-secret" }, webToolsOf: () => [],
  });
  const server = createServer((req, res) => {
    void (async () => {
      if (req.method === "PUT" && req.url?.startsWith("/store/")) {
        blobs.set(req.url.slice("/store/".length), await bodyOf(req));
        res.writeHead(201).end();
      } else if (!(await api(req, res)) && !res.headersSent) res.writeHead(404).end();
    })().catch((e: unknown) => { if (!res.headersSent) res.writeHead(500).end(String(e)); });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  worlds.set(world, { origin, server, runId, itemId, generation: 0, blobs, regression: null });
}

/** A new claim of the run at `stage`, as its cell reaches the cell API. */
async function claim(world: object, stage: string): Promise<HttpCellApi> {
  const m = mine(world);
  const { pool } = need();
  m.generation++;
  await pool.query(
    "update item set state = 'InProgress', lease_generation = $2, lease_owner = 'cell-a', lease_expires = now() + interval '1 day' where id = $1", [m.itemId, m.generation]);
  await pool.query("update run set next_stage = $2 where id = $1", [m.runId, stage]);
  return httpCellApi({ controlUrl: m.origin, runId: m.runId, runToken: runToken(SECRET, m.runId, m.generation), generation: m.generation });
}

const COSTS = { model: "claude-test", effort: "medium", tokensIn: 10, tokensOut: 5, costUsd: 0.5 } as const;

/** An attempt an earlier claim ran, reported as a cell reports one, with its report stored when it has one. */
async function attempt(http: HttpCellApi, stageId: string, n: number, end: Partial<StageReport> & { status: "passed" | "failed" | "stopped" }, stored?: string): Promise<void> {
  await http.stage({ stageId, attempt: n, status: "started", ...COSTS, tokensIn: 0, tokensOut: 0, costUsd: 0 });
  await http.stage({ stageId, attempt: n, ...COSTS, ...end, ...(end.status === "failed" ? { failureReason: "the gate failed" } : {}) });
  if (stored !== undefined) await http.upload({ kind: "report", stageId, attempt: n, body: stored });
}

/** Runs `stage` in a claim of its own. `results` are the item's scenarios its stored report holds. */
async function ran(world: object, stage: "red" | "green", results: Map<string, Verdict>, n = 1, status: "passed" | "failed" = "passed"): Promise<void> {
  const c = cell(world);
  const m = mine(world);
  const held: Stored[] = c.scenarios.filter((s) => results.has(s.name)).map((s) => ({ ...s, verdict: results.get(s.name)! }));
  assert.equal(held.length, results.size, `the report holds a scenario the item doesn't have: ${[...results.keys()].join(", ")}`);
  if (stage === "green") held.push({ name: "Invoices are printed", tags: ["@pbi-7", "@ac-1"], verdict: "green" });
  // A report with none of the item's scenarios holds another item's, so it's stored and can be read, not empty.
  if (!held.length) held.push({ name: "Invoices are printed", tags: ["@pbi-7", "@ac-1"], verdict: "red" });
  await attempt(await claim(world, stage), stage, n, { status }, report(held));
  assert.ok(m.blobs.has(`reports/${m.runId}/${stage}-${n}.ndjson`), `${stage} attempt ${n}'s report isn't stored: ${[...m.blobs.keys()].join(", ")}`);
}

/** Every scenario of the item with the result Red is meant to give it, and `change` on top. */
function redResults(world: object, change: Record<string, Verdict> = {}): Map<string, Verdict> {
  const m = mine(world);
  assert.ok(m.regression, "the item has no regression scenario");
  return new Map(cell(world).scenarios.map((s) => [s.name, change[s.name] ?? (s.name === m.regression ? "green" : "red")]));
}
const greenResults = (world: object, change: Record<string, Verdict> = {}): Map<string, Verdict> =>
  new Map(cell(world).scenarios.map((s) => [s.name, change[s.name] ?? "green"]));

function tableResults(table: DataTable): Map<string, Verdict> {
  return new Map(table.hashes().map((r) => {
    assert.ok(r.result === "red" || r.result === "green", `"${r.result}" is no result`);
    return [r.scenario!, r.result];
  }));
}

/** Runs the engine in a new claim at `stage`, on the context the cell API gives it, and fails unless it went well. */
async function runClaim(world: object, stage: string, o: { endsAfter?: string; agent?: CellCtx["agent"] } = {}): Promise<void> {
  const c = cell(world);
  const http = await claim(world, stage);
  Object.assign(c, { nextStage: stage, calls: [], agentCalls: [], prBodies: [], stage: "", result: null, error: null, agent: o.agent });
  c.context = { ...await http.context() };
  let over = false;
  const sent = <T>(route: string, send: (b: T) => Promise<void>) => async (b: T) => {
    c.calls.push({ route, body: b as Record<string, any> });
    await send(b);
  };
  c.apiExtra = {
    async lease() {
      c.calls.push({ route: "/lease", body: {} });
      return { stop: false, ...(over ? { restarting: true } : {}) };
    },
    async release() { c.calls.push({ route: "/release", body: {} }); },
    stage: sent<StageReport>("/stage", async (b) => {
      if (b.status === "started") c.stage = b.stageId;
      await http.stage(b);
      if (b.status === "passed" && b.stageId === o.endsAfter) over = true;
    }),
    policyResults: sent("/policy-results", http.policyResults),
    pr: sent("/pr", http.pr),
    upload: sent("/upload-url", http.upload),
  };
  await runTheCell(world);
  assert.equal(c.error, null, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  const ends = c.calls.filter((x) => x.route === "/stage" && x.body.status !== "started").map((x) => `${x.body.stageId} ${x.body.status}`);
  assert.ok(ends.every((e) => e.endsWith(" passed")), `the claim's attempts ended ${ends.join(", ")}`);
  if (o.endsAfter) assert.equal(ends.at(-1), `${o.endsAfter} passed`);
  else assert.equal(c.result, "done", `the claim ended ${c.result} after ${ends.join(", ")}`);
}

/** The claim that opens the run's PR. */
async function opensPr(world: object, stage: "open-pr" | "green"): Promise<void> {
  const c = cell(world);
  pr128(world).host.prs.length = 0;
  c.prNumber = null;
  await runClaim(world, stage);
  assert.ok(c.calls.some((x) => x.route === "/pr"), "the claim opened no PR");
}

// ---- reading the description ----

/** Every description the claim wrote, oldest first. */
function descriptions(world: object): string[] {
  const { prBodies } = cell(world);
  assert.ok(prBodies.length > 0, "the factory wrote no description");
  return prBodies;
}

/** The scenario table's rows, its heading row first and its divider left out. */
function scenarioTable(body: string): string[][] {
  const ls = body.split(/\r?\n/);
  const at = ls.indexOf("## Scenarios");
  assert.ok(at >= 0, `the description has no scenario table:\n${body}`);
  const end = ls.findIndex((l, i) => i > at && l.startsWith("## "));
  const rows = ls.slice(at + 1, end < 0 ? undefined : end).filter((l) => l.startsWith("|"))
    .map((l) => l.split(/(?<!\\)\|/).slice(1, -1).map((x) => x.trim().replaceAll("\\|", "|")));
  return rows.filter((r) => !r.every((x) => /^:?-+:?$/.test(x)));
}

// ---- Given ----

Given("a run whose item has the scenarios {string} and {string}", LONG, async function (a: string, b: string) {
  const c = setUp(this, "red", true);
  c.criteria = 2;
  c.scenarios = [{ name: a, tags: ["@pbi-482", "@ac-1"] }, { name: b, tags: ["@pbi-482", "@ac-2"] }];
  await control(this);
});

Given("the item also has the regression scenario {string}", function (name: string) {
  const c = cell(this);
  c.scenarios.push({ name, tags: ["@pbi-482", "@ac-1", "@regression"] });
  mine(this).regression = name;
  // What `bdd.parse` lists, and what a claim past Green finds `bdd.run` writing.
  writeFileSync(join(c.fixtures, "parse.ndjson"), report(c.scenarios.map((s) => ({ ...s, verdict: "red" }))));
  writeFileSync(join(c.fixtures, "run.ndjson"), report(c.scenarios.map((s) => ({ ...s, verdict: "green" }))));
});

Given("Red ran in an earlier claim, and its stored report holds these results:", LONG, async function (table: DataTable) {
  await ran(this, "red", tableResults(table));
});

Given("Red ran in an earlier claim, and its stored report holds none of the item's scenarios", LONG, async function () {
  await ran(this, "red", new Map());
});

Given(/^Red ran in (?:an earlier|the run's first) claim, and its stored report shows both new scenarios red and the regression scenario green$/, LONG, async function () {
  await ran(this, "red", redResults(this));
  assert.equal(mine(this).generation, 1);
});

Given(/^Green ran in (an earlier|the run's second) claim, and its stored report shows every scenario green$/, LONG, async function (which: string) {
  await ran(this, "green", greenResults(this));
  if (which !== "an earlier") assert.equal(mine(this).generation, 2);
});

Given(/^(Red|Green)'s first attempt failed in an earlier claim, and its stored report shows "([^"]+)" (red|green)$/, LONG, async function (stage: string, name: string, result: Verdict) {
  const all = stage === "Red" ? redResults : greenResults;
  assert.ok(all(this).has(name), `the item has no scenario "${name}"`);
  await ran(this, stage === "Red" ? "red" : "green", all(this, { [name]: result }), 1, "failed");
});

Given("Red's second attempt passed in an earlier claim, and its stored report shows both new scenarios red and the regression scenario green", LONG, async function () {
  await ran(this, "red", redResults(this), 2);
});

Given("Green's second attempt passed in an earlier claim, and its stored report shows every scenario green", LONG, async function () {
  await ran(this, "green", greenResults(this), 2);
});

Given("Red and Green passed in an earlier claim, and their reports are stored", LONG, async function () {
  await ran(this, "red", redResults(this));
  await ran(this, "green", greenResults(this));
});

Given("self-review passed in an earlier claim on its round {int}", LONG, async function (rounds: number) {
  let round = 0;
  await runClaim(this, "self-review", {
    endsAfter: "self-review",
    agent: async (a, base) => {
      const r = await base(a);
      if (a.agent !== "factory-self-reviewer") return r;
      return ++round >= rounds ? r : { ...r, text: r.text.replace(/\nAPPROVED$/, `\n${FINDING}\nOPEN: 1`) };
    },
  });
  assert.equal(round, rounds, `self-review passed on round ${round}`);
});

Given("an earlier claim opened the PR, and its description's scenario table only points at the run's red and green reports", LONG, async function () {
  const c = cell(this);
  const { host } = pr128(this);
  const pr = host.prs.find((p) => p.repo === REPO && p.number === PR);
  assert.ok(pr, `the repo host holds no PR ${PR}`);
  const reasons = ["the fake classifier's call"];
  pr.body = [
    SUMMARY, "Refs #482", "Reviewed against the factory's default `pr-review.md`.",
    `## Scenarios\n\n| Scenario | Red | Green |\n|---|---|---|\n${c.scenarios.map((s) => `| ${s.name} | ${IN_RED} | ${IN_GREEN} |`).join("\n")}`,
    `## Definition of Done\n\nThe factory checked these lines at ${c.startHead}.\n\n- [x] Typecheck passes.`,
    `## Shadow risk tier\n\n**Low**. Recorded only, so a person still approves this PR.\n\n- ${reasons[0]}`,
  ].join("\n\n");
  c.prNumber = PR;
  const http = await claim(this, "open-pr");
  await http.stage({ stageId: "open-pr", attempt: 1, status: "started", ...COSTS });
  await http.pr({ prNumber: PR, prUrl: `https://github.com/${REPO}/pull/${PR}` });
  await http.stage({ stageId: "open-pr", attempt: 1, status: "passed", ...COSTS, prWrittenFrom: writtenFrom(c) });
});

/** What the earlier claim wrote the PR's description from: each scenario only points at the run's reports. */
function writtenFrom(c: CellCtx) {
  return { summary: SUMMARY, tier: "Low" as const, reasons: ["the fake classifier's call"], selfReviewRounds: 0,
    scenarios: c.scenarios.map((s): [string, string | null, string] => [s.name, null, IN_GREEN]) };
}

// ---- When ----

When("a new claim starts at open-pr and the factory opens the PR", LONG, async function () {
  await opensPr(this, "open-pr");
});

When("a third claim starts at open-pr and the factory opens the PR", LONG, async function () {
  await opensPr(this, "open-pr");
  assert.equal(mine(this).generation, 3);
});

When("a new claim starts at green, every scenario passes there, and the factory opens the PR", LONG, async function () {
  await opensPr(this, "green");
});

When("a new claim starts at pr-review, the review passes, and the factory writes the description again", LONG, async function () {
  const c = cell(this);
  // The claim that opened the PR ended on pending CI at PR review, handing on what it wrote the description from.
  await attempt(await claim(this, "pr-review"), "pr-review", 1,
    { status: "stopped", reason: "CI pending", ciPending: { sha: c.startHead, since: new Date().toISOString(), pr: writtenFrom(c) } });
  await runClaim(this, "pr-review");
  assert.ok(pr128(this).reviewerCalls.length > 0, "the PR reviewer never ran");
  descriptions(this);
});

When("a new claim starts at address, the PR addresser writes a new summary, the review passes, and the factory writes the description again", LONG, async function () {
  const c = pr128(this);
  const key = `${REPO}#${PR}`;
  const body = "Say how large a batch is.";
  c.host.reviewComments.set(key, [...c.host.reviewComments.get(key) ?? [],
    { threadId: THREAD, path: "app.txt", line: 1, author: PERSON, body, submittedAt: new Date().toISOString() }]);
  c.personThreads.push({ threadId: THREAD, body });
  let wrote = false;
  await runClaim(this, "address", {
    agent: async (a, base) => {
      if (a.agent !== "factory-pr-addresser") return base(a);
      const replyFile = /reply file is `([^`]+)`/.exec(a.prompt)?.[1];
      assert.ok(replyFile, "the PR addresser's brief names no reply file");
      appendFileSync(replyFile, `${JSON.stringify({ threadId: THREAD, fixed: true })}\n${JSON.stringify({ [NEW_SUMMARY_KEY]: NEW_SUMMARY, [SUMMARY_THREADS_KEY]: [THREAD] })}\n`);
      wrote = true;
      return { ok: true, text: `Wrote a new summary.\n${ADDRESS_DONE}`, costUsd: 0.5, tokensIn: 10, tokensOut: 5, model: a.model, limit: null, usage: null, transcript: "{}\n", sessionId: "addresser-1" };
    },
  });
  assert.ok(wrote, "the PR addresser never ran");
  assert.ok(c.reviewerCalls.length > 0, "the PR reviewer never ran");
  descriptions(this);
});

// ---- Then ----

Then("the scenario table in the PR's description is:", function (table: DataTable) {
  for (const body of descriptions(this)) assert.deepEqual(scenarioTable(body), table.raw(), `the PR's description is:\n${body}`);
});

Then("no row of the scenario table holds {string} or {string}", function (a: string, b: string) {
  for (const body of descriptions(this)) {
    const holds = scenarioTable(body).filter((r) => r.some((x) => x.includes(a) || x.includes(b)));
    assert.deepEqual(holds, [], `the PR's description is:\n${body}`);
  }
});

Then("the PR's description has the line {string}", function (line: string) {
  for (const body of descriptions(this)) assert.ok(body.split(/\r?\n/).includes(line), `the PR's description has no line "${line}":\n${body}`);
});

Then("the PR's description starts with the PR addresser's new summary", function () {
  for (const body of descriptions(this)) assert.ok(body.startsWith(`${NEW_SUMMARY}\n`), `the PR's description is:\n${body}`);
});
