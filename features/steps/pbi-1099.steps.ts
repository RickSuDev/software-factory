// Step definitions for features/pbi-1099-scenario-time-check.feature.
//
// Each scenario runs `node scripts/suite-time.ts <report>` (src/bdd/time-check.ts holds its work) as CI would. The
// scenarios expect:
// - SUITE_LIMIT_MS in src/bdd/time-check.ts is the suite's limit, in whole minutes;
// - a scenario's own time runs from its testCaseStarted to its testCaseFinished. Its steps' durations add up to the same;
// - a GitHub warning is a `::warning::` line, with or without properties, on stdout or stderr. GitHub's %0A escapes are
//   read back. It names a time as a number with its unit, such as "121 minutes", "2 h 1 min" or "31 seconds";
// - a report it can't use gets a line that says "scenario report" and "missing", or "scenario report" and "can't be read";
// - the run is read from the variables GitHub Actions sets: GITHUB_REF_NAME, GITHUB_REPOSITORY, GITHUB_SERVER_URL and
//   GITHUB_RUN_ID. The token is in GH_TOKEN, and GitHub's REST API is at GITHUB_API_URL.
//
// The stand-in GitHub is an HTTP server on a port of the scenario's own. It lists a repository's issues by state and
// label and opens an issue for a request with the token. It refuses anything else and keeps what it refused, which a
// failed assertion shows.
//
// The reports are in the shape cucumber-js 13.3.0 writes: four workers run scenarios at once, and a joined report is four
// machines' whole reports one after another, where each lists every pickle under ids of its own and runs its share.
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SUITE_LIMIT_MS } from "../../src/bdd/time-check.ts";

const SCRIPT = join(process.cwd(), "scripts", "suite-time.ts");
const REPO = "practice-owner/practice-repo";
const TOKEN = "stand-in-token";
const RUN_ID = "7001";
const EARLIER_RUN_ID = "6001";
const MINUTE = 60_000;

type Timed = { name: string; uri: string; ms: number };
type Issue = { number: number; title: string; body: string; labels: string[]; state: "open" | "closed" };
type Ran = { status: number | null; out: string };
type Ctx = {
  dir?: string;
  server?: Server;
  child?: ChildProcess;
  /** The report's total and the scenarios a step names in it. Scenarios of less than 30 seconds make up the rest. */
  totalMs?: number;
  named: Timed[];
  /** The report's text when a step writes it itself, or null when there is no report. */
  text?: string | null;
  twelve?: Timed[];
  pair?: { scenarios: Timed[]; texts: string[] };
  branch: string;
  token: boolean;
  issues: Issue[];
  /** The issues the time check opened for an earlier run. */
  earlier: Issue[];
  /** How many issues there were when the scenario's own run started. */
  before: number;
  refused: string[];
  runs: Ran[];
};

function ctx(world: object): Ctx {
  const w = world as { pbi1099?: Ctx };
  return (w.pbi1099 ??= { named: [], branch: "add-search", token: true, issues: [], earlier: [], before: 0, refused: [], runs: [] });
}

After({ tags: "@pbi-1099" }, async function () {
  const { child, server, dir } = ctx(this);
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  }
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }
  if (dir) rmSync(dir, { recursive: true, force: true });
});

// ---- The reports ---------------------------------------------------------------------------------------------------

const sum = (scenarios: Timed[]) => scenarios.reduce((a, s) => a + s.ms, 0);

/** `named`, and as many scenarios of less than 30 seconds as bring the total to `totalMs`. */
function scenariosOf(totalMs: number, named: Timed[] = []): Timed[] {
  const scenarios = [...named];
  const times = [19_750, 8_125, 24_500, 250];
  let left = totalMs - sum(named);
  assert.ok(left >= 0, "the scenarios a step names take longer than the report's total");
  for (let i = 0; left > 0; i++) {
    const ms = Math.min(left, times[i % times.length]!);
    scenarios.push({ name: `Filler ${i}`, uri: `features/filler-${i % 7}.feature`, ms });
    left -= ms;
  }
  return scenarios;
}

const START = Date.UTC(2027, 0, 1, 8);
const stamp = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 });

/** One machine's report, as lines: every scenario's pickle, and the runs of those `mine` picks, in four workers. */
function machineReport(scenarios: Timed[], mine: (index: number) => boolean = () => true): string[] {
  const head: object[] = [{ meta: { protocolVersion: "34.2.1", implementation: { version: "13.3.0", name: "cucumber-js" }, cpu: { name: "x64" }, os: { name: "linux" }, runtime: { name: "node.js", version: "26.13.0" } } }];
  const pickles = scenarios.map((s) => ({ ...s, id: randomUUID(), node: randomUUID(), step: randomUUID(), stepNode: randomUUID(), line: 0 }));
  for (const uri of new Set(scenarios.map((s) => s.uri))) {
    const own = pickles.filter((p) => p.uri === uri);
    own.forEach((p, i) => (p.line = 2 + i * 2));
    const data = `Feature: ${uri}\n${own.map((p) => `  Scenario: ${p.name}\n    Given a step\n`).join("")}`;
    head.push({ source: { data, uri, mediaType: "text/x.cucumber.gherkin+plain" } });
    const children = own.map((p) => ({
      scenario: {
        id: p.node, tags: [], location: { line: p.line, column: 3 }, keyword: "Scenario", name: p.name, description: "", examples: [],
        steps: [{ id: p.stepNode, location: { line: p.line + 1, column: 5 }, keyword: "Given ", keywordType: "Context", text: "a step" }],
      },
    }));
    head.push({ gherkinDocument: { feature: { tags: [], location: { line: 1, column: 1 }, language: "en", keyword: "Feature", name: uri, description: "", children }, comments: [], uri } });
    for (const p of own) {
      head.push({ pickle: { id: p.id, uri, location: { line: p.line, column: 3 }, astNodeIds: [p.node], tags: [], name: p.name, language: "en", steps: [{ id: p.step, text: "a step", type: "Context", astNodeIds: [p.stepNode] }] } });
    }
  }
  const definition = randomUUID();
  const hook = randomUUID();
  const run = randomUUID();
  head.push({ stepDefinition: { id: definition, pattern: { source: "a step", type: "CUCUMBER_EXPRESSION" }, sourceReference: { uri: "features/steps/practice.steps.ts", location: { line: 1 } } } });
  head.push({ hook: { id: hook, type: "AFTER_TEST_CASE", sourceReference: { uri: "features/steps/practice.steps.ts", location: { line: 2 } } } });
  head.push({ testRunStarted: { id: run, timestamp: stamp(START) } });

  const events: { at: number; message: object }[] = [];
  const workers = [START, START, START, START];
  for (const p of pickles.filter((_, i) => mine(i))) {
    const worker = workers.indexOf(Math.min(...workers));
    const from = workers[worker]!;
    const to = from + p.ms;
    // The next scenario on this worker starts a little later, so the workers' busy time isn't the run's whole time.
    workers[worker] = to + 40;
    const testCaseId = randomUUID();
    const testCaseStartedId = randomUUID();
    const parts = [
      { id: randomUUID(), own: { pickleStepId: p.step, stepDefinitionIds: [definition], stepMatchArgumentsLists: [{ stepMatchArguments: [] }] }, ms: p.ms - Math.floor(p.ms / 5) },
      { id: randomUUID(), own: { hookId: hook }, ms: Math.floor(p.ms / 5) },
    ];
    head.push({ testCase: { testRunStartedId: run, pickleId: p.id, id: testCaseId, testSteps: parts.map((s) => ({ id: s.id, ...s.own })) } });
    events.push({ at: from, message: { testCaseStarted: { attempt: 0, testCaseId, id: testCaseStartedId, timestamp: stamp(from), workerId: String(worker) } } });
    let at = from;
    for (const s of parts) {
      events.push({ at, message: { testStepStarted: { testCaseStartedId, testStepId: s.id, timestamp: stamp(at) } } });
      at += s.ms;
      events.push({ at, message: { testStepFinished: { testCaseStartedId, testStepId: s.id, testStepResult: { duration: stamp(s.ms), status: "PASSED" }, timestamp: stamp(at) } } });
    }
    events.push({ at: to, message: { testCaseFinished: { testCaseStartedId, timestamp: stamp(to), willBeRetried: false } } });
  }
  // As the workers wrote them, in order of time. The sort is stable, so one scenario's messages keep their order.
  events.sort((a, b) => a.at - b.at);
  const tail = { testRunFinished: { testRunStartedId: run, timestamp: stamp(Math.max(...workers)), success: true } };
  return [...head, ...events.map((e) => e.message), tail].map((m) => JSON.stringify(m));
}

const asText = (lines: string[]) => `${lines.join("\n")}\n`;

/** The report of four machines that ran at once, each a fourth of the scenarios, joined as CI's `ci` job does. */
const joinedReport = (scenarios: Timed[]) => [0, 1, 2, 3].map((m) => asText(machineReport(scenarios, (i) => i % 4 === m))).join("");

function setTotal(world: object, totalMs: number): void {
  const c = ctx(world);
  assert.equal(c.totalMs, undefined, "the scenario already set up a report");
  c.totalMs = totalMs;
}

Given("a scenario report whose total is {int} minute below the suite's limit", function (minutes: number) {
  setTotal(this, SUITE_LIMIT_MS - minutes * MINUTE);
});

Given("a scenario report whose total is {int} minute over the suite's limit", function (minutes: number) {
  setTotal(this, SUITE_LIMIT_MS + minutes * MINUTE);
});

Given("the scenario {string} in {string} took {int} seconds in that report", function (name: string, uri: string, seconds: number) {
  ctx(this).named.push({ name, uri, ms: seconds * 1000 });
});

const WORDS = ["Apple", "Banana", "Cherry", "Damson", "Elderberry", "Fig", "Grape", "Hazelnut", "Jackfruit", "Kiwi", "Lemon", "Mango"];

Given("a scenario report of {int} scenarios, each with a different time, whose total is {int} minute over the suite's limit", function (count: number, minutes: number) {
  assert.ok(count <= WORDS.length, `the step knows ${WORDS.length} names, not ${count}`);
  const c = ctx(this);
  const totalMs = SUITE_LIMIT_MS + minutes * MINUTE;
  setTotal(this, totalMs);
  // Times a second apart, dealt out of order, so neither the first ten nor the last ten are the slowest.
  const ranks = WORDS.slice(0, count).map((_, i) => (i * 5) % count);
  assert.equal(new Set(ranks).size, count, "the step can't deal that many different times");
  const base = Math.floor((totalMs - sum(ranks.map((r) => ({ name: "", uri: "", ms: r * 1000 })))) / count);
  const scenarios = ranks.map((rank, i) => ({ name: `Weigh one ${WORDS[i]}`, uri: `features/practice-${i % 3}.feature`, ms: base + rank * 1000 }));
  // What the division left over goes to the slowest, so every time stays different.
  scenarios[ranks.indexOf(count - 1)]!.ms += totalMs - sum(scenarios);
  c.named = c.twelve = scenarios;
});

Given("a scenario report from a single machine whose total is {int} minute over the suite's limit", function (minutes: number) {
  const scenarios = scenariosOf(SUITE_LIMIT_MS + minutes * MINUTE);
  ctx(this).pair = { scenarios, texts: [asText(machineReport(scenarios))] };
});

Given("a report with the same scenarios and times, joined from the reports of four machines that ran at once", function () {
  const { pair } = ctx(this);
  assert.ok(pair, "there is no single machine's report to match");
  pair.texts.push(joinedReport(pair.scenarios));
});

Given("there is no scenario report", function () {
  ctx(this).text = null;
});

Given("a scenario report that is an empty file", function () {
  ctx(this).text = "";
});

Given("a scenario report that is text that isn't a scenario report", function () {
  ctx(this).text = "The runner ran out of disk space.\nNothing else was written.\n";
});

Given("a scenario report that is cut off in the middle of a line", function () {
  // Cut in the last scenario's end, when the scenarios before it are already over the suite's limit.
  const lines = machineReport(scenariosOf(SUITE_LIMIT_MS + 5 * MINUTE));
  const last = lines.findLastIndex((l) => l.startsWith('{"testCaseFinished"'));
  ctx(this).text = [...lines.slice(0, last), lines[last]!.slice(0, 40)].join("\n");
});

// ---- The run and the stand-in GitHub -------------------------------------------------------------------------------

Given("the run is on {string}", function (branch: string) {
  ctx(this).branch = branch;
});

Given("there is no token in the environment", function () {
  ctx(this).token = false;
});

Given("the stand-in GitHub holds an open issue labelled {string} with the title {string}", function (label: string, title: string) {
  addIssue(ctx(this), { title, body: "", labels: [label] });
});

/** Runs the time check for an earlier run on main. Whether it opened an issue is for the Then steps to judge. */
async function earlierRun(c: Ctx): Promise<void> {
  // Another total than this run's, so the check can't know its issue by the total.
  const text = asText(machineReport(scenariosOf(SUITE_LIMIT_MS + 3 * MINUTE)));
  const from = c.issues.length;
  await timeCheck(c, text, { branch: "main", token: true, runId: EARLIER_RUN_ID });
  c.earlier = c.issues.slice(from);
}

Given("the time check opened an issue for an earlier run on \"main\", which has since been closed", async function () {
  const c = ctx(this);
  await earlierRun(c);
  for (const i of c.earlier) i.state = "closed";
});

Given("the time check opened an issue for an earlier run on \"main\", which is still open", async function () {
  await earlierRun(ctx(this));
});

function addIssue(c: Ctx, i: { title: string; body: string; labels: string[] }): Issue {
  const issue: Issue = { number: 101 + c.issues.length, state: "open", ...i };
  c.issues.push(issue);
  return issue;
}

const shown = (i: Issue) => ({
  number: i.number, title: i.title, body: i.body, state: i.state, labels: i.labels.map((name) => ({ name })),
  html_url: `https://github.com/${REPO}/issues/${i.number}`, user: { login: "github-actions[bot]", type: "Bot" },
});

const LISTED_BY = new Set(["state", "labels", "per_page", "page", "sort", "direction"]);

async function answer(c: Ctx, req: IncomingMessage, res: ServerResponse): Promise<void> {
  let body = "";
  for await (const part of req.setEncoding("utf8")) body += part;
  const send = (status: number, data: unknown) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(data));
  };
  const refuse = (status: number, message: string) => {
    c.refused.push(`${req.method} ${req.url}: ${status} ${message}`);
    send(status, { message });
  };
  const url = new URL(req.url ?? "/", "http://stand-in");
  const authorized = [`Bearer ${TOKEN}`, `token ${TOKEN}`].includes(req.headers.authorization ?? "");
  if (!authorized) return refuse(401, "Requires authentication");
  if (url.pathname !== `/repos/${REPO}/issues`) return refuse(404, "Not Found");
  if (req.method === "GET") {
    const unknown = [...url.searchParams.keys()].filter((k) => !LISTED_BY.has(k));
    if (unknown.length) return refuse(422, `the stand-in GitHub doesn't filter issues by ${unknown.join(", ")}`);
    const state = url.searchParams.get("state") ?? "open";
    const labels = (url.searchParams.get("labels") ?? "").split(",").filter(Boolean);
    const size = Number(url.searchParams.get("per_page") ?? 30);
    const page = Number(url.searchParams.get("page") ?? 1);
    const found = c.issues.filter((i) => (state === "all" || i.state === state) && labels.every((l) => i.labels.includes(l))).reverse();
    return send(200, found.slice((page - 1) * size, page * size).map(shown));
  }
  if (req.method === "POST") {
    let sent: { title?: unknown; body?: unknown; labels?: unknown };
    try {
      sent = JSON.parse(body) as typeof sent;
    } catch {
      return refuse(400, "Problems parsing JSON");
    }
    if (typeof sent.title !== "string" || !sent.title) return refuse(422, "Validation Failed: title");
    const labels = (Array.isArray(sent.labels) ? sent.labels : []).map((l: unknown) => (typeof l === "string" ? l : String((l as { name?: unknown }).name)));
    return send(201, shown(addIssue(c, { title: sent.title, body: typeof sent.body === "string" ? sent.body : "", labels })));
  }
  return refuse(404, "Not Found");
}

async function githubUrl(c: Ctx): Promise<string> {
  if (!c.server) {
    c.server = createServer((req, res) => {
      answer(c, req, res).catch((e: unknown) => res.destroy(e instanceof Error ? e : undefined));
    });
    c.server.listen(0, "127.0.0.1");
    await once(c.server, "listening");
  }
  return `http://127.0.0.1:${(c.server.address() as AddressInfo).port}`;
}

// ---- The time check ------------------------------------------------------------------------------------------------

/** Runs the time check on a report that holds `text`, or on a path with no file when it's null. */
async function timeCheck(c: Ctx, text: string | null, run: { branch: string; token: boolean; runId: string }): Promise<Ran> {
  c.dir ??= mkdtempSync(join(tmpdir(), "pbi-1099-"));
  const report = join(c.dir, `report-${randomUUID()}.ndjson`);
  if (text !== null) writeFileSync(report, text);
  // None of this machine's own GitHub variables or tokens, as this suite may itself run in GitHub Actions.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GITHUB|GH|ACTIONS|RUNNER)_/i.test(k)));
  const child = (c.child = spawn(process.execPath, [SCRIPT, report], {
    env: {
      ...env,
      CI: "true",
      GITHUB_ACTIONS: "true",
      GITHUB_API_URL: await githubUrl(c),
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_REPOSITORY: REPO,
      GITHUB_REF: `refs/heads/${run.branch}`,
      GITHUB_REF_NAME: run.branch,
      GITHUB_RUN_ID: run.runId,
      ...(run.token ? { GH_TOKEN: TOKEN } : {}),
    },
    stdio: ["ignore", "pipe", "pipe"],
  }));
  let stdout = "";
  let stderr = "";
  child.stdout!.setEncoding("utf8").on("data", (d: string) => (stdout += d));
  child.stderr!.setEncoding("utf8").on("data", (d: string) => (stderr += d));
  const [status] = (await once(child, "close")) as [number | null];
  return { status, out: `${stdout}\n${stderr}` };
}

When("the time check runs", async function () {
  const c = ctx(this);
  let text = c.text;
  if (text === undefined) {
    assert.ok(c.totalMs !== undefined, "the scenario set up no report");
    const scenarios = scenariosOf(c.totalMs, c.named);
    assert.equal(sum(scenarios), c.totalMs);
    text = asText(machineReport(scenarios));
  }
  c.before = c.issues.length;
  c.runs = [await timeCheck(c, text, { branch: c.branch, token: c.token, runId: RUN_ID })];
});

When("the time check runs on each of the two reports", async function () {
  const c = ctx(this);
  assert.equal(c.pair?.texts.length, 2, "the scenario set up no two reports");
  for (const text of c.pair.texts) c.runs.push(await timeCheck(c, text, { branch: c.branch, token: c.token, runId: RUN_ID }));
});

// ---- What it printed -----------------------------------------------------------------------------------------------

const UNITS = [
  { ms: 3_600_000, words: "hours|hour|hrs|hr|h" },
  { ms: 60_000, words: "minutes|minute|mins|min|m" },
  { ms: 1000, words: "seconds|second|secs|sec|s" },
];
const part = (words: string) => String.raw`(?:(\d+(?:\.\d+)?)[\s-]?(?:${words})(?![a-z]))`;
const JOIN = String.raw`(?:\s+and\s+|\s*)`;
const DURATION = new RegExp(String.raw`(?<![\d.])(?=\d)${part(UNITS[0]!.words)}?${JOIN}${part(UNITS[1]!.words)}?${JOIN}${part(UNITS[2]!.words)}?`, "gi");

/** The times `text` names, in milliseconds: "2 h 1 min" is one time, and "121 minutes, 1 minute over" is two. */
function times(text: string): number[] {
  return [...text.matchAll(DURATION)]
    .filter((m) => m.slice(1).some((n) => n !== undefined))
    .map((m) => Math.round(UNITS.reduce((a, u, i) => a + Number(m[i + 1] ?? 0) * u.ms, 0)));
}

function theRun(c: Ctx): Ran {
  assert.equal(c.runs.length, 1, "the time check didn't run once");
  return c.runs[0]!;
}

/** The GitHub warnings a run printed, each with its properties and its escapes read back. */
function warnings(run: Ran): string[] {
  return run.out.split(/\r?\n/).filter((l) => /^\s*::warning(?: [^\n]*?)?::/.test(l))
    .map((l) => l.replace(/%(0A|0D|3A|2C|25)/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))));
}

const totalOf = (c: Ctx): number => {
  assert.ok(c.totalMs !== undefined, "the scenario's report has no total");
  return c.totalMs;
};

const MISSING = /\bscenario report\b.*\bmissing\b|\bmissing\b.*\bscenario report\b/i;
const UNREADABLE = /\bscenario report\b.*\bcan['’]t be read\b|\bcan['’]t read\b.*\bscenario report\b/i;
const said = (run: Ran, what: RegExp) => run.out.split("\n").some((l) => what.test(l));

Then("the time check exits 0", function () {
  const run = theRun(ctx(this));
  assert.equal(run.status, 0, `the time check exited ${run.status}:\n${run.out}`);
});

Then("the time check prints no warning", function () {
  const run = theRun(ctx(this));
  assert.deepEqual(warnings(run), []);
  // Silence because it never read the report would prove nothing about the limits.
  assert.ok(!said(run, MISSING) && !said(run, UNREADABLE), `the time check didn't read the report:\n${run.out}`);
});

Then("the time check prints a GitHub warning that names the suite's limit and the report's total", function () {
  const c = ctx(this);
  const run = theRun(c);
  const total = totalOf(c);
  assert.ok(
    warnings(run).some((w) => times(w).includes(SUITE_LIMIT_MS) && times(w).includes(total)),
    `no warning names the limit of ${SUITE_LIMIT_MS / MINUTE} minutes and the total of ${total / MINUTE} minutes:\n${run.out}`,
  );
});

Then("the time check prints a GitHub warning that names {string}, {string} and {int} seconds", function (name: string, uri: string, seconds: number) {
  const run = theRun(ctx(this));
  assert.ok(
    warnings(run).some((w) => w.includes(name) && w.includes(uri) && times(w).includes(seconds * 1000)),
    `no warning names "${name}", ${uri} and ${seconds} seconds:\n${run.out}`,
  );
});

Then("the time check prints no warning about the suite's total", function () {
  const c = ctx(this);
  const total = totalOf(c);
  const about = warnings(theRun(c)).filter((w) => times(w).some((t) => t === total || t === SUITE_LIMIT_MS) || !c.named.some((s) => w.includes(s.name)));
  assert.deepEqual(about, []);
});

Then("each of the two warnings names the same total, which is the sum of the scenarios' times", function () {
  const c = ctx(this);
  const total = sum(c.pair!.scenarios);
  assert.equal(c.runs.length, 2);
  // The suite's warning is the one that names its limit. Whatever other times it names, both runs name the same ones.
  const named = c.runs.map((run) => {
    const suite = warnings(run).filter((w) => times(w).includes(SUITE_LIMIT_MS));
    assert.equal(suite.length, 1, `the time check should print one warning about the suite:\n${run.out}`);
    return times(suite[0]!);
  });
  assert.ok(named[0]!.includes(total), `the single machine's warning doesn't name the total of ${total / MINUTE} minutes:\n${c.runs[0]!.out}`);
  assert.deepEqual(named[1], named[0], "the joined report's warning names other times than the single machine's");
});

Then("the time check says the scenario report is missing", function () {
  const run = theRun(ctx(this));
  assert.ok(said(run, MISSING), `the time check doesn't say the scenario report is missing:\n${run.out}`);
});

Then("the time check says the scenario report can't be read", function () {
  const run = theRun(ctx(this));
  assert.ok(said(run, UNREADABLE), `the time check doesn't say the scenario report can't be read:\n${run.out}`);
});

// ---- What the stand-in GitHub holds --------------------------------------------------------------------------------

/** What the time check said and what the stand-in GitHub refused, for a failed assertion. */
const evidence = (c: Ctx) => `${c.runs.map((r) => r.out).join("\n")}\nrefused by the stand-in GitHub: ${c.refused.join("; ") || "nothing"}`;

function newIssue(c: Ctx): Issue {
  const added = c.issues.slice(c.before);
  assert.equal(added.length, 1, `the run opened ${added.length} issues, not one:\n${evidence(c)}`);
  return added[0]!;
}

const issueText = (i: Issue) => `${i.title}\n${i.body}`;

Then("the stand-in GitHub holds one new issue, labelled {string}", function (label: string) {
  const issue = newIssue(ctx(this));
  assert.ok(issue.labels.includes(label), `the new issue's labels are ${JSON.stringify(issue.labels)}`);
  assert.equal(issue.state, "open");
});

Then("the new issue names the suite's limit, the report's total and the run's URL", function () {
  const c = ctx(this);
  const text = issueText(newIssue(c));
  assert.ok(times(text).includes(SUITE_LIMIT_MS), `the issue doesn't name the limit of ${SUITE_LIMIT_MS / MINUTE} minutes:\n${text}`);
  assert.ok(times(text).includes(totalOf(c)), `the issue doesn't name the total of ${totalOf(c) / MINUTE} minutes:\n${text}`);
  const url = `https://github.com/${REPO}/actions/runs/${RUN_ID}`;
  assert.ok(text.includes(url), `the issue doesn't name ${url}:\n${text}`);
});

Then("the new issue names the ten slowest scenarios and neither of the other two", function () {
  const c = ctx(this);
  const text = issueText(newIssue(c));
  const slowestFirst = [...c.twelve!].sort((a, b) => b.ms - a.ms).map((s) => s.name);
  assert.equal(slowestFirst.length, 12);
  assert.deepEqual(slowestFirst.filter((n) => text.includes(n)), slowestFirst.slice(0, 10), `the issue names other scenarios than the ten slowest:\n${text}`);
});

Then("the stand-in GitHub holds only the issue the earlier run opened", function () {
  const c = ctx(this);
  assert.equal(c.earlier.length, 1, `the earlier run opened ${c.earlier.length} issues, not one:\n${evidence(c)}`);
  assert.deepEqual(c.issues, c.earlier, evidence(c));
});

Then("the stand-in GitHub holds no issue", function () {
  const c = ctx(this);
  assert.deepEqual(c.issues, [], evidence(c));
});
