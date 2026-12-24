// Step definitions for features/pbi-961-red-runs-only-the-items-scenarios.feature.
//
// Every scenario runs PBI 18's engine harness from the Background's run (pbi-18.steps.ts): a real temporary git repo
// cloned from a bare origin, a recording cell API, the scripted agent and a fake repo host. On top of it:
//
// - The fake shell. The engine runs every command through it, by its `shell` dependency. It records each command with
//   the stage it ran at. A command that runs `npm run bdd` or `npx cucumber-js` runs the suite's plan as cucumber-js
//   would: every `--tags <expression>` in the command must select a scenario for it to run, as cucumber-js ANDs them,
//   and `--dry-run` reports each selected scenario with every step SKIPPED. It writes a Cucumber Messages report to the
//   repo's report path and exits 1 when a scenario fails. A scenario that runs past the repo's command time limit stops
//   the run there, as the cell's `sh` does: the report ends with that scenario still running, and the fake clock moves
//   on by the limit. Any other command exits 0.
// - The plan: item 482's scenarios, which PBI 185's "item 482 has these scenarios:" and its verdict steps hold on its
//   context, then any extra scenario in item 482's feature file, then item 470's scenarios on main. bdd.parse is
//   `npm run bdd -- --dry-run`, which lists every one of them, as this repo's does.
// - The repo's bdd.run is the one PBI 389's "the repo's \"bdd.run\" is" step sets, on PBI 389's context, which this
//   file starts for @pbi-961.
// - The cell stops once Green starts, since only Red is judged.
//
// "The command Red ran" is the last command Red gave the fake shell that runs the suite for real: not bdd.parse, and
// not a dry run. "The scenarios that ran at Red" are the ones any real run at Red ran. Red's verdict is read from what
// the engine sent, as PBI 185 reads it: Red passed when its last attempt was reported passed, and its findings are the
// lines of the needs_input question it blocks with. It goes into PBI 14's gate, so PBI 14's "Red passes" and PBI 185's
// "Red fails with only the finding" and "Red reports no finding about" judge it.
//
// Run detail runs the real cell API on a free port, over PBI 4's shared test database, and reads the item from the
// orchestrator API in process, rendering the SPA's own Run detail from its answer, as PBI 190's steps do. Every report
// Red's attempts sent to /stage goes through that cell API, as the run's cell would send it. "Red's stage" is the rows
// of the "Stages" section whose Stage column is "red".
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import parseTags from "@cucumber/tag-expressions";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fakeBacklog, fakeRepoHost } from "../../src/adapters/fake.ts";
import { apiApp } from "../../src/api/main.ts";
import { cellApi, runToken } from "../../src/control/cell-api.ts";
import { callApi, renderPage, TEST_AUDIENCE, TEST_ISSUER, testBearer } from "../support/split-services.ts";
import { mine as p185 } from "./pbi-185.steps.ts";
import { runTheCell, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { mine as m389, start as start389 } from "./pbi-389.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const STOP = "pbi-961: the scenario stops the cell once Green starts";
const PARSE = "npm run bdd -- --dry-run";
const REPORT = "reports/bdd.ndjson";
const T0 = Date.parse("2026-12-19T09:00:00Z");
const SECRET = "pbi-961-cell-secret";
const REPO_URL = "https://github.com/acme/app";

type Verdict = "red" | "green" | "crash";
/** A scenario of the suite as the fake shell runs it. */
type Planned = { name: string; tags: string[]; uri: string; verdict: Verdict; hangs: boolean };
type Ran = { command: string; stage: string; dry: boolean; ran: string[] };
type Gate = { ok: boolean; findings: string[] };

type Mine = {
  /** Scenarios in item 482's feature file that don't carry its tag. */
  extra: Planned[];
  /** Item 470's scenarios, in its feature file on main. */
  others: Planned[];
  /** Item 482's scenarios that crash in their Given at Red, by name. */
  crashes: Set<string>;
  commands: Ran[];
  t: number;
  /** The scenario the last "Red's finding names the scenario" step named. */
  named: string | null;
  servers: Server[];
  closers: (() => Promise<void>)[];
  page?: { status: number; html: string };
};

function mine(world: object): Mine {
  const w = world as { pbi961?: Mine };
  assert.ok(w.pbi961, "this isn't a PBI 961 scenario");
  return w.pbi961;
}

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

Before({ tags: "@pbi-961" }, function () {
  start389(this);
  (this as { pbi961?: Mine }).pbi961 = { extra: [], others: [], crashes: new Set(), commands: [], t: T0, named: null, servers: [], closers: [] };
});

After({ tags: "@pbi-961" }, async function () {
  const m = (this as { pbi961?: Mine }).pbi961;
  if (!m) return;
  for (const c of m.closers) await c();
  for (const s of m.servers) {
    s.closeAllConnections();
    await new Promise<void>((r) => s.close(() => r()));
  }
});

// ---- the plan and the fake shell ----

const itemUri = (item: number) => `features/pbi-${item}.feature`;

/** Item 482's scenarios, as PBI 185's steps hold them, with this file's crashes. */
function itemScenarios(world: object): Planned[] {
  const m = mine(world);
  const c = p185(world);
  return c.scenarios.map((s) => ({
    name: s.name, tags: s.tags, uri: itemUri(c.item), verdict: m.crashes.has(s.name) ? "crash" : s.verdict, hangs: false,
  }));
}

function plan(world: object): Planned[] {
  const m = mine(world);
  return [...itemScenarios(world), ...m.extra, ...m.others];
}

function named(world: object, name: string): Planned {
  const m = mine(world);
  const other = [...m.extra, ...m.others].find((s) => s.name === name);
  if (other) return other;
  const s = p185(world).scenarios.find((x) => x.name === name);
  assert.ok(s, `no scenario is named "${name}"`);
  return s as unknown as Planned;
}

/** A command's words, as sh splits them: quotes group and are dropped, and a backslash escapes the next character. */
function words(command: string): string[] {
  const out: string[] = [];
  let cur = "";
  let has = false;
  let quote: string | null = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"' && i + 1 < command.length) cur += command[++i];
      else cur += ch;
    } else if (ch === "'" || ch === '"') { quote = ch; has = true; }
    else if (ch === "\\" && i + 1 < command.length) { cur += command[++i]; has = true; }
    else if (/\s/.test(ch)) { if (has || cur) out.push(cur); cur = ""; has = false; }
    else { cur += ch; has = true; }
  }
  if (has || cur) out.push(cur);
  return out;
}

/** The arguments cucumber-js gets from a command that runs the suite, or null for any other command. */
function cucumberArgs(command: string): string[] | null {
  const w = words(command);
  if (w[0] === "npm" && w[1] === "run" && w[2] === "bdd") {
    const dash = w.indexOf("--");
    return dash < 0 ? [] : w.slice(dash + 1);
  }
  if (w[0] === "npx" && w[1] === "cucumber-js") return w.slice(2);
  return null;
}

function tagFilters(args: string[]): string[] {
  const out: string[] = [];
  args.forEach((a, i) => {
    if (a === "--tags" && i + 1 < args.length) out.push(args[i + 1]!);
    else if (a.startsWith("--tags=")) out.push(a.slice("--tags=".length));
  });
  return out;
}

function shell(world: object) {
  return async (command: string, cwd: string, limitMs: number) => {
    const m = mine(world);
    const c = cell(world);
    const args = cucumberArgs(command);
    if (args === null) {
      m.commands.push({ command, stage: c.stage, dry: false, ran: [] });
      return { code: 0, out: "", all: "" };
    }
    const dry = args.includes("--dry-run");
    const filters = tagFilters(args).map((t) => parseTags(t));
    const chosen = plan(world).filter((s) => filters.every((f) => f.evaluate(s.tags)));
    const lines: object[] = [{ testRunStarted: { timestamp: { seconds: 0, nanos: 0 } } }];
    const ran: string[] = [];
    let failed = false;
    let stopped = false;
    for (const [i, s] of chosen.entries()) {
      const steps = [
        { id: `s${i}a`, type: "Context", text: "the thing is set up", astNodeIds: [] },
        { id: `s${i}b`, type: "Action", text: "the thing runs", astNodeIds: [] },
        { id: `s${i}c`, type: "Outcome", text: "it works", astNodeIds: [] },
      ];
      lines.push(
        { pickle: { id: `p${i}`, uri: s.uri, name: s.name, language: "en", astNodeIds: [], tags: s.tags.map((name) => ({ name, astNodeId: "" })), steps } },
        { testCase: { id: `c${i}`, pickleId: `p${i}`, testSteps: steps.map((x) => ({ id: `t${x.id}`, pickleStepId: x.id })) } },
      );
    }
    for (const [i, s] of chosen.entries()) {
      lines.push({ testCaseStarted: { id: `r${i}`, testCaseId: `c${i}`, attempt: 0 } });
      if (!dry) ran.push(s.name);
      if (!dry && s.hangs) { stopped = true; break; }
      const status = (step: "a" | "b" | "c") => {
        if (dry) return { status: "SKIPPED" };
        if (step === "a" && s.verdict === "crash") return { status: "FAILED", message: "Error: the set-up crashed" };
        if (step === "c" && s.verdict === "red") return { status: "FAILED", message: "AssertionError: it didn't work" };
        if (step !== "a" && s.verdict === "crash") return { status: "SKIPPED" };
        return { status: "PASSED" };
      };
      for (const step of ["a", "b", "c"] as const) {
        lines.push({ testStepFinished: { testCaseStartedId: `r${i}`, testStepId: `ts${i}${step}`, testStepResult: status(step) } });
      }
      lines.push({ testCaseFinished: { testCaseStartedId: `r${i}`, willBeRetried: false } });
      if (!dry && s.verdict !== "green") failed = true;
    }
    if (!stopped) lines.push({ testRunFinished: { success: !failed } });
    mkdirSync(join(cwd, "reports"), { recursive: true });
    writeFileSync(join(cwd, REPORT), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    m.commands.push({ command, stage: c.stage, dry: dry || command === PARSE, ran });
    if (stopped) {
      m.t += limitMs;
      return { code: 143, out: `${ran.at(-1)} was still running\n`, all: `${ran.at(-1)} was still running\n`, stopped: true };
    }
    const out = `${chosen.length} scenarios\n`;
    return { code: failed ? 1 : 0, out, all: out };
  };
}

/** Runs the engine from Red, with the fake shell and the repo's bdd.run, and stops it once Green starts. */
async function runRed(world: object, item: number): Promise<void> {
  const m = mine(world);
  const c = cell(world);
  assert.equal(p185(world).item, item, `the scenarios set up are item ${p185(world).item}'s`);
  const bddRun = m389(world).bddRun;
  m.commands = [];
  c.nextStage = "red";
  c.now = () => new Date(m.t);
  c.sleep = async (ms: number) => { m.t += ms; };
  c.deps = { ...c.deps, shell: shell(world) };
  c.editConfig = (config) => {
    config.bdd = { parse: PARSE, run: bddRun, report: REPORT };
  };
  c.apiExtra = {
    ...c.apiExtra,
    async stage(b: Record<string, any>) {
      c.calls.push({ route: "/stage", body: b, at: m.t });
      if (b.status === "started") c.stage = b.stageId;
      if (b.stageId === "green" && b.status === "started") throw new Error(STOP);
    },
  };
  await runTheCell(world);
  if (c.error instanceof Error && c.error.message === STOP) c.error = null;
  setGate(world, redVerdict(c));
}

/** Red's verdict, from what the engine sent: its last attempt's status and the findings it blocked with. */
function redVerdict(c: CellCtx): Gate {
  assert.equal(c.error, null, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  const reds = c.calls.filter((x) => x.route === "/stage" && x.body.stageId === "red" && x.body.status !== "started");
  assert.ok(reds.length > 0, "Red never ended");
  if (reds.at(-1)!.body.status === "passed") return { ok: true, findings: [] };
  const blocked = c.calls.filter((x) => x.route === "/transition" && x.body.event === "blocked").at(-1);
  const body = String(blocked?.body.question?.body ?? "");
  return { ok: false, findings: body.split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2)) };
}

/** PBI 14's gate, which its "Red passes" step and PBI 185's verdict steps read. */
function setGate(world: object, gate: Gate) {
  const w = world as { pbi14?: { gate?: Gate | null } };
  w.pbi14 ??= {};
  w.pbi14.gate = gate;
}

function gate(world: object): Gate {
  const g = (world as { pbi14?: { gate?: Gate | null } }).pbi14?.gate;
  assert.ok(g, "Red never ran");
  return g;
}

/** The commands Red gave the fake shell that ran the suite for real. */
function realRuns(world: object): Ran[] {
  return mine(world).commands.filter((r) => r.stage === "red" && !r.dry && cucumberArgs(r.command) !== null);
}

function ranAtRed(world: object): string[] {
  return [...new Set(realRuns(world).flatMap((r) => r.ran))];
}

const unescape = (s: string) => s.replace(/\\"/g, '"');

// ---- Given ----

Given("item {int}'s feature file on main has the scenario {string}", function (item: number, name: string) {
  mine(this).others.push({ name, tags: [`@pbi-${item}`], uri: itemUri(item), verdict: "green", hangs: false });
});

Given("item {int}'s feature file also holds the scenario {string} tagged {string}", function (item: number, name: string, tag: string) {
  mine(this).extra.push({ name, tags: [tag], uri: itemUri(item), verdict: "red", hangs: false });
});

Given("at Red, {string} and {string} fail on an assertion in their Then", function (a: string, b: string) {
  for (const name of [a, b]) {
    named(this, name).verdict = "red";
    mine(this).crashes.delete(name);
  }
});

Given("at Red, {string} fails on an assertion in its Then", function (name: string) {
  named(this, name).verdict = "red";
  mine(this).crashes.delete(name);
});

Given("at Red, {string} passes", function (name: string) {
  named(this, name).verdict = "green";
  mine(this).crashes.delete(name);
});

Given("at Red, {string} crashes in its Given", function (name: string) {
  named(this, name);
  mine(this).crashes.add(name);
});

Given("at Red, every scenario the cell runs passes", function () {
  for (const s of p185(this).scenarios) s.verdict = "green";
  for (const s of mine(this).extra) s.verdict = "green";
  mine(this).crashes.clear();
});

Given("{string} fails on main", function (name: string) {
  named(this, name).verdict = "red";
});

Given("{string} runs past the repo's command time limit", function (name: string) {
  named(this, name).hangs = true;
});

Given("Red has run for item {int} and passed", long, async function (item: number) {
  await runRed(this, item);
  assert.deepEqual(gate(this), { ok: true, findings: [] }, "Red didn't pass");
});

Given("Red has run for item {int} and failed", long, async function (item: number) {
  await runRed(this, item);
  assert.equal(gate(this).ok, false, "Red passed");
});

// ---- When ----

When("Red runs for item {int}", long, async function (item: number) {
  await runRed(this, item);
});

When("a person opens item {int}'s Run detail", long, async function (item: number) {
  const m = mine(this);
  const c = cell(this);
  await testDb();
  const pool = need().pool;
  await pool.query('truncate item, event, backlog_source, repo, "user", override cascade');
  const source = (await pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'pbi-961:' || gen_random_uuid()) returning id")).rows[0]!.id;
  const itemId = (await pool.query<{ id: string }>(
    `insert into item (source_id, external_id, title, state, lease_generation, lease_owner, lease_expires)
     values ($1, $2, $3, 'InProgress', 1, 'cell-a', now() + interval '5 minutes') returning id`,
    [source, String(item), `Item ${item}`],
  )).rows[0]!.id;
  const repoId = (await pool.query<{ id: string }>("insert into repo (host_adapter, url, trusted_bot) values ('github', $1, 'factory[bot]') returning id", [REPO_URL])).rows[0]!.id;
  const runId = (await pool.query<{ id: string }>(
    `insert into run (item_id, run_number, next_stage, branch, repo_id, config_sha, sop_version)
     values ($1, 1, 'red', $2, $3, 'c0ffee', '0.1.0') returning id`,
    [itemId, `factory/pbi-${item}-r1`, repoId],
  )).rows[0]!.id;

  // Red's attempts report themselves through the real cell API, as the run's cell does.
  const api = cellApi({
    pool, secret: SECRET, repoHost: fakeRepoHost(), backlogFor: () => fakeBacklog().adapter, stageAfter: () => null,
    uploadUrl: async (path: string) => path, gateway: { upstream: "http://127.0.0.1:1", ownerToken: () => "owner-secret" }, webToolsOf: () => [],
  });
  const s = createServer((req, res) => {
    api(req, res).then(
      (took) => { if (!took && !res.headersSent) res.writeHead(404).end(); },
      (e) => { if (!res.headersSent) res.writeHead(500).end(String(e)); },
    );
  });
  await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", () => resolve()));
  m.servers.push(s);
  const origin = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  const reports = c.calls.filter((x) => x.route === "/stage" && x.body.stageId === "red");
  assert.ok(reports.length > 0, "Red sent no stage report");
  for (const r of reports) {
    const answer = await fetch(`${origin}/internal/cells/${runId}/stage`, {
      method: "POST", headers: { authorization: `Bearer ${runToken(SECRET, runId, 1)}`, "content-type": "application/json" }, body: JSON.stringify(r.body),
    });
    assert.equal(answer.status, 200, `the cell API answered ${answer.status}: ${await answer.text()}`);
  }

  await pool.query(
    `insert into "user" (issuer, subject, github_login, role) values ($1, 'viewer', 'viewer', 'viewer') on conflict on constraint user_issuer_subject do nothing`,
    [TEST_ISSUER],
  );
  const app = apiApp({ pool, issuer: TEST_ISSUER, audience: TEST_AUDIENCE, webhookSecret: "pbi-961", readBlob: async () => null, env: {}, verify: testBearer });
  m.closers.push(app.close);
  const r = await callApi(app.app, pool, "viewer", "GET", `/v1/items/${itemId}`);
  m.page = { status: r.status, html: r.status === 200 ? await renderPage("item", r.json) : r.text };
});

// ---- Then ----

Then("the command Red ran is {string}", function (expected: string) {
  const runs = realRuns(this);
  assert.ok(runs.length > 0, "Red ran no suite command");
  assert.equal(runs.at(-1)!.command, unescape(expected));
});

Then("the scenarios that ran at Red are {string} and {string}", function (a: string, b: string) {
  assert.deepEqual(ranAtRed(this).sort(), [a, b].sort());
});

Then("the scenarios that ran at Red are {string}", function (a: string) {
  assert.deepEqual(ranAtRed(this), [a]);
});

Then("the scenario {string} didn't run at Red", function (name: string) {
  assert.ok(realRuns(this).length > 0, "Red ran no suite command");
  assert.ok(!ranAtRed(this).includes(name), `"${name}" ran at Red: ${realRuns(this).map((r) => r.command).join("; ")}`);
});

Then("Red fails", function () {
  assert.equal(gate(this).ok, false, "Red passed");
});

Then("Red's finding names the scenario {string} as a regression scenario that doesn't pass before the build", function (name: string) {
  const g = gate(this);
  assert.equal(g.ok, false, "Red passed");
  assert.ok(g.findings.some((f) => f.includes(name) && /regression scenario doesn't pass before the build/.test(f)),
    `no finding names "${name}" as a regression scenario that doesn't pass: ${JSON.stringify(g.findings)}`);
  mine(this).named = name;
});

Then("Red's findings name no other scenario", function () {
  const m = mine(this);
  const others = plan(this).map((s) => s.name).filter((n) => n !== m.named);
  const naming = gate(this).findings.filter((f) => others.some((n) => f.includes(n)));
  assert.deepEqual(naming, [], "Red's findings name another scenario");
});

Then("Red's findings say {string}", function (finding: string) {
  const g = gate(this);
  assert.ok(g.findings.includes(finding), `findings were ${JSON.stringify(g.findings)}`);
});

Then("Red reports no finding that bdd.run was stopped", function () {
  const stopped = gate(this).findings.filter((f) => /bdd\.run/.test(f) && /stopped|still running/i.test(f));
  assert.deepEqual(stopped, [], "Red reported that bdd.run was stopped");
});

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&#x27;": "'", "&nbsp;": " " };
const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&[a-z#0-9]+;/gi, (e) => ENTITIES[e] ?? e).replace(/\s+/g, " ").trim();

Then("Red's stage names the command {string}", function (expected: string) {
  const m = mine(this);
  assert.ok(m.page, "no page came back");
  assert.equal(m.page.status, 200, `the page answered ${m.page.status}: ${m.page.html.slice(0, 300)}`);
  const parts = m.page.html.split(/<h2\b[^>]*>/i).slice(1).map((p) => {
    const end = p.search(/<\/h2>/i);
    return { name: text(p.slice(0, end)), body: p.slice(end + 5) };
  });
  const stages = parts.find((x) => x.name === "Stages");
  assert.ok(stages, `the page has no "Stages" section; it has: ${parts.map((x) => x.name).join(", ")}`);
  const rows = [...stages.body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((x) => x[1]!).filter((r) => !/<th\b/i.test(r));
  const red = rows.filter((r) => text([...r.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)][0]?.[1] ?? "") === "red").map(text);
  assert.ok(red.length > 0, `the "Stages" section has no row for Red: ${JSON.stringify(rows.map(text))}`);
  const command = unescape(expected);
  assert.ok(red.some((r) => r.includes(command)), `no row of Red's stage names ${command}: ${JSON.stringify(red)}`);
});
