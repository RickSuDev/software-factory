// Step definitions for features/pbi-726-coverage-baseline.feature.
//
// `npm run coverage` is expected to run the scenario suite of the directory it's started in, the way `npm run bdd`
// does, and write reports/coverage-summary.json there. The summary is istanbul's json-summary shape: a "total" entry
// and one entry per file, each with `lines` and `branches`, and each of those with `total`, `covered` and `pct` (a
// percentage, 0 to 100). A file's key is its path from the project root with forward slashes, "src/a.ts"; an absolute
// path is read as the same file. `npm run coverage:compare -- <baseline> <new>` takes two such summaries.
//
// Practice projects. A Given writes a small project into a temp directory: a package.json whose `bdd`, `coverage` and
// `coverage:compare` scripts run this repo's scripts by their full path, a link to the repo's node_modules, its own
// src/ modules, and a practice suite under features/ whose steps load each module with a dynamic import, so a module
// no step loads is never loaded in the suite's processes. Code a child process runs, such as the practice server,
// lives in src/ too, and the launcher that starts a grandchild lives in tools/, outside src/.
//
// A coverage run takes seconds, so the scenarios whose practice suite passes share one run per cucumber-js worker: one
// practice project holding every module, support file and passing scenario the Givens can name, run once, its result
// kept in a module-level promise. Every assertion reads one file's figures, or the totals as sums over the files, so
// the files the other scenarios add don't change what a scenario checks. The Givens still name what their scenario
// needs, and the When checks the shared project holds it. The scenario whose practice suite fails has a run of its own.
//
// The compare scenarios write the two summaries into a temp directory, each file's figures out of 100 lines and 100
// branches, so a file's `pct` is its figure; a figure the scenario doesn't give is 90% for lines and 80% for branches.
// The totals are the sums over the files.
//
// The @local scenario runs `npm run coverage` in a scratch copy of the repo (PBI 390's scratchRepo), so it never
// writes over this run's reports, and reads the bdd report that copy's run writes.
//
// "the run exits 0" and "the run exits 0, with no scenario failed, ambiguous, undefined or pending" are #1072's steps
// too, so #1072's step file defines them and hands them to coverageExits0 and coverageSuiteClean here when the
// scenario ran `npm run coverage`.
import { After, AfterAll, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { cleanEnv, run, scratchRepo } from "./pbi-390.steps.ts";
import { practiceRunExitedNonZero } from "./pbi-661.steps.ts";

const repo = process.cwd();
const RUN_TIMEOUT_MS = 5 * 60_000;
const practiceStep = { timeout: RUN_TIMEOUT_MS };
/** The whole suite under coverage, in the owner's own time. */
const ownerRun = { timeout: 6 * 60 * 60_000 };

type Figure = { total: number; covered: number; pct: number };
type Entry = { lines: Figure; branches: Figure };
type Summary = Record<string, Entry>;
type Output = { status: number | null; out: string; stopped?: boolean };

type Ctx = {
  practice?: { dir: string; files: Record<string, string>; scenarios: string[] };
  run?: Output;
  /** The directory `npm run coverage` ran in, where its summary and report are. */
  ranIn?: string;
  baseline?: Summary;
  current?: Summary;
  missingPath?: string;
  compare?: Output;
  temp?: string;
  cleanup: string[];
};

function ctx(world: object): Ctx {
  const w = world as { pbi726?: Ctx };
  w.pbi726 ??= { cleanup: [] };
  return w.pbi726;
}

After(function () {
  const c = (this as { pbi726?: Ctx }).pbi726;
  if (!c) return;
  for (const p of c.cleanup) rmSync(p, { recursive: true, force: true });
});

const tail = (out: string) => out.split("\n").slice(-40).join("\n");

/** cleanEnv's environment, without an outer coverage run's setting, so an inner run measures only itself. */
function env(): NodeJS.ProcessEnv {
  const e = cleanEnv(null);
  delete e.NODE_V8_COVERAGE;
  return e;
}

// ---- the practice project ----

const FULL = `export function full(flag: boolean): string {
  if (flag) {
    return "yes";
  } else {
    return "no";
  }
}
`;

const HALF = `export function half(flag: boolean): string {
  if (flag) {
    return "yes";
  } else {
    const a = 1;
    const b = 2;
    const c = 3;
    const d = 4;
    const e = 5;
    const f = 6;
    const g = 7;
    const h = 8;
    return String(a + b + c + d + e + f + g + h);
  }
}
`;

const USED = `export function used(): number {
  const a = 1;
  return a + 1;
}
`;

const UNLOADED = `export function unloaded(): number {
  const a = 1;
  const b = 2;
  return a + b;
}
unloaded();
`;

// Runs every line when run as a program, and only that way.
const CHILD_ONLY = `function childOnly(): number {
  const a = 1;
  const b = 2;
  return a + b;
}
const total = childOnly();
process.stdout.write(String(total) + "\\n");
`;

const LAUNCH = `import { spawnSync } from "node:child_process";
const r = spawnSync(process.execPath, ["src/child-only.ts"], { stdio: "inherit" });
process.exit(r.status ?? 1);
`;

const CALLED = `export function called(): string {
  const a = "called";
  return a;
}
`;

const UNCALLED = `export function uncalled(): string {
  const a = "un";
  const b = "called";
  const c = a + b;
  const d = c.toUpperCase();
  return d.toLowerCase();
}
`;

// Prints its port once listening, and exits on SIGTERM as the BFF does, so its coverage is written.
const SERVER = `import http from "node:http";
import { called } from "./routes/called.ts";
import { uncalled } from "./routes/uncalled.ts";

const server = http.createServer((req, res) => {
  if (req.url === "/called") res.end(called());
  else if (req.url === "/uncalled") res.end(uncalled());
  else {
    res.statusCode = 404;
    res.end();
  }
});
server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  if (address && typeof address === "object") process.stdout.write("listening " + address.port + "\\n");
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => process.exit(0)));
`;

const EXTRA_SUPPORT = `import { Before } from "@cucumber/cucumber";

function outsideSrc(name: string): string {
  const shout = name.toUpperCase();
  return shout + "!";
}

Before(function ({ pickle }) {
  this.outside = outsideSrc(pickle.name);
});
`;

const PRACTICE_SUPPORT = `import { Before } from "@cucumber/cucumber";

Before(function () {
  this.started = Date.now();
});
`;

const PRACTICE_STEPS = `import { After, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";

const load = (path: string) => import(new URL("../../" + path, import.meta.url).href);

After(async function () {
  const server = this.server;
  if (!server) return;
  const exited = new Promise((r) => server.on("exit", r));
  server.kill("SIGTERM");
  await exited;
});

When("the practice scenario calls the full module both ways", async function () {
  const { full } = await load("src/full.ts");
  this.got = [full(true), full(false)];
});

When("the practice scenario calls the half module one way", async function () {
  const { half } = await load("src/half.ts");
  this.got = [half(true)];
});

When("the practice scenario calls the used module", async function () {
  const { used } = await load("src/used.ts");
  this.got = [used()];
});

When("the practice scenario runs the child-only module in a child process", function () {
  const r = spawnSync(process.execPath, ["src/child-only.ts"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  this.got = [r.stdout.trim()];
});

When("the practice scenario runs the child-only module in a child of a child process", function () {
  const r = spawnSync(process.execPath, ["tools/launch.mjs"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  this.got = [r.stdout.trim()];
});

When("the practice scenario starts the server and calls its first route", async function () {
  const server = spawn(process.execPath, ["src/server.ts"], { stdio: ["ignore", "pipe", "inherit"] });
  this.server = server;
  const port = await new Promise((resolve, reject) => {
    let out = "";
    server.stdout.on("data", (b) => {
      out += b.toString();
      const m = /listening (\\d+)/.exec(out);
      if (m) resolve(Number(m[1]));
    });
    server.on("exit", (code) => reject(new Error("the server exited with " + code)));
  });
  const res = await fetch("http://127.0.0.1:" + port + "/called");
  this.got = [await res.text()];
});

Then("the practice scenario got an answer", function () {
  assert.ok(this.got && this.got.length > 0);
});

Then("the practice scenario fails", function () {
  assert.fail("this practice scenario fails on purpose");
});
`;

const SCENARIOS: Record<string, string> = {
  full: "Scenario: The full module\n    When the practice scenario calls the full module both ways\n    Then the practice scenario got an answer\n",
  half: "Scenario: The half module\n    When the practice scenario calls the half module one way\n    Then the practice scenario got an answer\n",
  used: "Scenario: The used module\n    When the practice scenario calls the used module\n    Then the practice scenario got an answer\n",
  child: "Scenario: A child process\n    When the practice scenario runs the child-only module in a child process\n    Then the practice scenario got an answer\n",
  grandchild: "Scenario: A child of a child process\n    When the practice scenario runs the child-only module in a child of a child process\n    Then the practice scenario got an answer\n",
  server: "Scenario: The server\n    When the practice scenario starts the server and calls its first route\n    Then the practice scenario got an answer\n",
  fails: "Scenario: A failing scenario\n    When the practice scenario calls the used module\n    Then the practice scenario fails\n",
};

/** Every file and passing scenario a Given can add, the project the shared run runs. */
const SHARED_FILES: Record<string, string> = {
  "src/full.ts": FULL,
  "src/half.ts": HALF,
  "src/used.ts": USED,
  "src/unloaded.ts": UNLOADED,
  "src/child-only.ts": CHILD_ONLY,
  "src/server.ts": SERVER,
  "src/routes/called.ts": CALLED,
  "src/routes/uncalled.ts": UNCALLED,
  "features/support/extra.ts": EXTRA_SUPPORT,
  "tools/launch.mjs": LAUNCH,
};
const SHARED_SCENARIOS = ["full", "half", "used", "child", "grandchild", "server"];

let shared: Promise<{ dir: string; run: Output }> | undefined;

/** The one coverage run of the shared practice project, started on first use. */
function sharedRun(): Promise<{ dir: string; run: Output }> {
  shared ??= (async () => {
    const p = { dir: mkdtempSync(join(tmpdir(), "pbi726-shared-")), files: SHARED_FILES, scenarios: SHARED_SCENARIOS };
    writePractice(p);
    return { dir: p.dir, run: await run("npm", ["run", "coverage"], p.dir, env(), RUN_TIMEOUT_MS) };
  })();
  return shared;
}

AfterAll(async function () {
  const s = shared;
  shared = undefined;
  if (s) rmSync((await s).dir, { recursive: true, force: true });
});

function practice(world: object): NonNullable<Ctx["practice"]> {
  const c = ctx(world);
  if (!c.practice) {
    const dir = mkdtempSync(join(tmpdir(), "pbi726-practice-"));
    c.cleanup.push(dir);
    c.practice = { dir, files: {}, scenarios: [] };
  }
  return c.practice;
}

function add(world: object, files: Record<string, string>, scenarios: string[]): void {
  const p = practice(world);
  Object.assign(p.files, files);
  for (const s of scenarios) if (!p.scenarios.includes(s)) p.scenarios.push(s);
}

/** Writes the practice project out, as the Givens have built it. */
function writePractice(p: NonNullable<Ctx["practice"]>): void {
  const script = (name: string) => `node ${JSON.stringify(join(repo, "scripts", name))}`;
  const pkg = {
    name: "pbi-726-practice",
    private: true,
    type: "module",
    scripts: { bdd: script("bdd.ts"), coverage: script("coverage.ts"), "coverage:compare": script("coverage-compare.ts") },
  };
  const files: Record<string, string> = {
    "package.json": JSON.stringify(pkg, null, 2) + "\n",
    "features/practice.feature": `Feature: Practice\n\n  ${p.scenarios.map((s) => SCENARIOS[s]).join("\n  ")}`,
    "features/steps/practice.steps.ts": PRACTICE_STEPS,
    "features/support/practice.ts": PRACTICE_SUPPORT,
    ...p.files,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(p.dir, path)), { recursive: true });
    writeFileSync(join(p.dir, path), text);
  }
  if (!existsSync(join(p.dir, "node_modules"))) symlinkSync(join(repo, "node_modules"), join(p.dir, "node_modules"), "dir");
}

Given("a practice project whose src\\/ holds a module the practice suite runs every line and branch of", function () {
  add(this, { "src/full.ts": FULL }, ["full"]);
});

Given("its src\\/ holds a second module the practice suite runs half the lines of, taking one side of its one branch", function () {
  add(this, { "src/half.ts": HALF }, ["half"]);
});

Given("a practice project whose src\\/ holds a module the practice suite runs", function () {
  add(this, { "src/used.ts": USED }, ["used"]);
});

Given("its src\\/ holds a module no scenario of the practice suite loads", function () {
  add(this, { "src/unloaded.ts": UNLOADED }, []);
});

Given("the practice suite's own step definitions and support code run as well, from outside src\\/", function () {
  add(this, { "features/support/extra.ts": EXTRA_SUPPORT }, []);
});

Given("one scenario of the practice suite fails", function () {
  add(this, {}, ["fails"]);
});

Given("a practice project whose src\\/ holds a module that no step runs in the suite's own processes", function () {
  add(this, { "src/child-only.ts": CHILD_ONLY }, []);
});

Given("a practice scenario starts a child process that runs every line of that module and then exits", function () {
  add(this, {}, ["child"]);
});

Given("a practice scenario starts a child process, which starts a process of its own that runs every line of that module", function () {
  add(this, { "tools/launch.mjs": LAUNCH }, ["grandchild"]);
});

Given("a practice project whose src\\/ holds a server with two routes, which no step runs in the suite's own processes", function () {
  add(this, { "src/server.ts": SERVER, "src/routes/called.ts": CALLED, "src/routes/uncalled.ts": UNCALLED }, []);
});

Given(
  "a practice scenario starts that server as a child process, calls one of its routes, and stops the server when the scenario ends, the way a BFF scenario stops the BFF",
  function () {
    add(this, {}, ["server"]);
  },
);

When("the owner runs `npm run coverage` on the practice suite", practiceStep, async function () {
  const c = ctx(this);
  const p = practice(this);
  if (p.scenarios.every((s) => SHARED_SCENARIOS.includes(s))) {
    for (const [path, text] of Object.entries(p.files)) assert.equal(SHARED_FILES[path], text, `the shared practice project doesn't hold ${path} as the Givens wrote it`);
    const r = await sharedRun();
    c.ranIn = r.dir;
    c.run = r.run;
    return;
  }
  writePractice(p);
  c.ranIn = p.dir;
  c.run = await run("npm", ["run", "coverage"], p.dir, env(), RUN_TIMEOUT_MS);
});

When("the owner runs `npm run coverage` with no arguments", ownerRun, async function () {
  const c = ctx(this);
  const dir = scratchRepo(this);
  c.ranIn = dir;
  c.run = await run("npm", ["run", "coverage"], dir, env(), ownerRun.timeout);
  process.stdout.write(tail(c.run.out) + "\n");
});

// ---- reading the run ----

function ran(world: object): Output & { dir: string } {
  const c = ctx(world);
  assert.ok(c.run && c.ranIn, "no coverage run happened");
  return { ...c.run, dir: c.ranIn };
}

/** The run's summary, keyed by each file's path from the project root, with forward slashes. */
function summary(world: object): Summary {
  const r = ran(world);
  const file = join(r.dir, "reports", "coverage-summary.json");
  assert.ok(existsSync(file), `npm run coverage wrote no reports/coverage-summary.json (exit ${r.status}):\n${tail(r.out)}`);
  const raw = JSON.parse(readFileSync(file, "utf8")) as Summary;
  const out: Summary = {};
  for (const [key, entry] of Object.entries(raw)) {
    const name = key === "total" ? key : (isAbsolute(key) ? relative(r.dir, key) : key).split(sep).join("/");
    out[name] = entry;
  }
  return out;
}

function entry(s: Summary, file: string): Entry {
  const e = s[file];
  assert.ok(e, `the summary has no entry for ${file}; it lists ${Object.keys(s).join(", ")}`);
  assert.ok(e.lines && e.branches, `${file}'s entry doesn't give both lines and branches: ${JSON.stringify(e)}`);
  return e;
}

const files = (s: Summary) => Object.keys(s).filter((k) => k !== "total");

function assertFigure(f: Figure, what: string): void {
  for (const k of ["total", "covered", "pct"] as const) assert.equal(typeof f?.[k], "number", `${what} has no number for ${k}: ${JSON.stringify(f)}`);
}

/** Whether the scenario's run is a coverage run of this item's, so the steps it shares with #1072 read it here. */
export function coverageRan(world: object): boolean {
  return (world as { pbi726?: Ctx }).pbi726?.run !== undefined;
}

/** "the run exits 0", which #1072's steps define and hand to this item when the run is a coverage run. */
export function coverageExits0(world: object): void {
  const r = ran(world);
  assert.equal(r.status, 0, `npm run coverage exited ${r.status}${r.stopped ? " (stopped at its time limit)" : ""}:\n${tail(r.out)}`);
}

// #661's budget scenarios share this step; it judges their practice run when the scenario ran one.
Then("the run exits non-zero", function () {
  if (practiceRunExitedNonZero(this)) return;
  const r = ran(this);
  assert.ok(!r.stopped, `npm run coverage was stopped at its time limit:\n${tail(r.out)}`);
  assert.notEqual(r.status, 0, `npm run coverage exited 0 though a practice scenario failed:\n${tail(r.out)}`);
});

Then("reports\\/coverage-summary.json gives the first module 100% line coverage and 100% branch coverage", function () {
  const e = entry(summary(this), "src/full.ts");
  assert.equal(e.lines.pct, 100, `src/full.ts line coverage: ${JSON.stringify(e.lines)}`);
  assert.equal(e.branches.pct, 100, `src/full.ts branch coverage: ${JSON.stringify(e.branches)}`);
});

Then("it gives the second module less than 100% line coverage and 50% branch coverage", function () {
  const e = entry(summary(this), "src/half.ts");
  assert.ok(e.lines.pct < 100, `src/half.ts line coverage: ${JSON.stringify(e.lines)}`);
  assert.equal(e.branches.pct, 50, `src/half.ts branch coverage: ${JSON.stringify(e.branches)}`);
});

Then("it gives totals for line coverage and branch coverage across src\\/", function () {
  const s = summary(this);
  assert.ok(s.total, `the summary has no totals; it lists ${Object.keys(s).join(", ")}`);
  assertFigure(s.total.lines, "the total line coverage");
  assertFigure(s.total.branches, "the total branch coverage");
});

Then("reports\\/coverage-summary.json lists the module no scenario loads with 0% line coverage", function () {
  const e = entry(summary(this), "src/unloaded.ts");
  assert.ok(e.lines.total > 0, `src/unloaded.ts has no lines counted: ${JSON.stringify(e.lines)}`);
  assert.equal(e.lines.pct, 0, `src/unloaded.ts line coverage: ${JSON.stringify(e.lines)}`);
});

Then("the totals count that module's lines as not covered", function () {
  const s = summary(this);
  const e = entry(s, "src/unloaded.ts");
  assert.ok(s.total, "the summary has no totals");
  const sum = files(s).reduce((n, f) => n + s[f].lines.total, 0);
  assert.equal(s.total.lines.total, sum, `the total line count ${s.total.lines.total} isn't the files' ${sum}`);
  assert.ok(s.total.lines.total - s.total.lines.covered >= e.lines.total, `the totals count ${s.total.lines.total - s.total.lines.covered} lines not covered, fewer than src/unloaded.ts's ${e.lines.total}`);
});

Then("reports\\/coverage-summary.json lists only files under src\\/", function () {
  const s = summary(this);
  const listed = files(s);
  assert.ok(listed.length > 0, "the summary lists no files");
  const outside = listed.filter((f) => !f.startsWith("src/"));
  assert.deepEqual(outside, [], `the summary lists files outside src/: ${outside.join(", ")}`);
});

Then("its totals count only files under src\\/", function () {
  const s = summary(this);
  assert.ok(s.total, "the summary has no totals");
  const inSrc = files(s).filter((f) => f.startsWith("src/"));
  for (const k of ["lines", "branches"] as const) {
    const sum = inSrc.reduce((n, f) => n + s[f][k].total, 0);
    assert.equal(s.total[k].total, sum, `the total ${k} count ${s.total[k].total} isn't src/'s ${sum}`);
  }
});

/**
 * "the run exits 0, with no scenario failed, ambiguous, undefined or pending", which #1072's steps define and hand to
 * this item when the run is a coverage run.
 */
export function coverageSuiteClean(world: object): void {
  const r = ran(world);
  assert.equal(r.status, 0, `npm run coverage exited ${r.status}:\n${tail(r.out)}`);
  const report = join(r.dir, "reports", "bdd.ndjson");
  assert.ok(existsSync(report), "the run wrote no reports/bdd.ndjson, so no scenario is shown to have run");
  const bad = new Set(["FAILED", "AMBIGUOUS", "UNDEFINED", "PENDING"]);
  let started = 0;
  const found: string[] = [];
  for (const line of readFileSync(report, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const m = JSON.parse(line) as { testCaseStarted?: unknown; testStepFinished?: { testStepResult: { status: string } } };
    if (m.testCaseStarted) started++;
    const status = m.testStepFinished?.testStepResult.status;
    if (status && bad.has(status)) found.push(status);
  }
  assert.ok(started > 0, "the report shows no scenario run");
  assert.deepEqual(found, [], `steps ended ${found.join(", ")}`);
}

/** Every source file under src/ but unit tests, which no scenario is meant to run. */
function sourceFiles(dir: string, under = "src"): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(dir, under), { withFileTypes: true })) {
    const path = `${under}/${e.name}`;
    if (e.isDirectory()) out.push(...sourceFiles(dir, path));
    else if (/\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(e.name) && !/\.test\.(ts|tsx|mts|js|mjs)$/.test(e.name)) out.push(path);
  }
  return out;
}

Then("reports\\/coverage-summary.json lists every file under src\\/, each with line coverage and branch coverage", function () {
  const s = summary(this);
  const missing = sourceFiles(ran(this).dir).filter((f) => !s[f]);
  assert.deepEqual(missing, [], `the summary leaves out ${missing.length} files under src/`);
  for (const f of files(s)) {
    assertFigure(s[f].lines, `${f}'s line coverage`);
    assertFigure(s[f].branches, `${f}'s branch coverage`);
  }
});

Then("reports\\/coverage-summary.json gives that module 100% line coverage", function () {
  const e = entry(summary(this), "src/child-only.ts");
  assert.equal(e.lines.pct, 100, `src/child-only.ts line coverage: ${JSON.stringify(e.lines)}`);
});

Then("reports\\/coverage-summary.json counts the lines of the route the scenario called as covered", function () {
  const e = entry(summary(this), "src/routes/called.ts");
  assert.equal(e.lines.pct, 100, `src/routes/called.ts line coverage: ${JSON.stringify(e.lines)}`);
});

Then("it counts the lines of the route no scenario called as not covered", function () {
  const e = entry(summary(this), "src/routes/uncalled.ts");
  assert.ok(e.lines.covered < e.lines.total, `src/routes/uncalled.ts line coverage: ${JSON.stringify(e.lines)}`);
  // The uncalled route's body is most of its file; only its declaration runs when the server loads it.
  assert.ok(e.lines.pct < 50, `src/routes/uncalled.ts line coverage: ${JSON.stringify(e.lines)}`);
});

// ---- comparing summaries ----

const fig = (pct: number): Figure => ({ total: 100, covered: pct, pct });

/** A summary of `figures`, each file's lines and branches out of 100, with totals summed over the files. */
function build(figures: Record<string, { lines: number; branches: number }>): Summary {
  const s: Summary = {};
  for (const [f, v] of Object.entries(figures)) s[f] = { lines: fig(v.lines), branches: fig(v.branches) };
  const sum = (k: "lines" | "branches"): Figure => {
    const total = Object.values(s).reduce((n, e) => n + e[k].total, 0);
    const covered = Object.values(s).reduce((n, e) => n + e[k].covered, 0);
    return { total, covered, pct: Math.round((covered / total) * 10000) / 100 };
  };
  return { ...s, total: { lines: sum("lines"), branches: sum("branches") } };
}

const DEFAULT = { "src/a.ts": { lines: 90, branches: 80 }, "src/z.ts": { lines: 90, branches: 80 } };

/** The figures "src/a.ts has 60% line coverage and 50% branch coverage, src/b.ts has ..." gives, on top of `base`. */
function figures(text: string, base: Record<string, { lines: number; branches: number }>): Record<string, { lines: number; branches: number }> {
  const out = structuredClone(base);
  const clauses = text.replace(/, and every other figure is the same$/, "").split(/,\s*|\s+and\s+(?=src\/)/);
  let file: string | undefined;
  for (const clause of clauses) {
    for (const part of clause.split(/\s+and\s+/)) {
      const m = /^(?:(src\/\S+) has )?(\d+)% (line|branch) coverage$/.exec(part.trim());
      assert.ok(m, `can't read the figure "${part}" in "${text}"`);
      file = m[1] ?? file;
      assert.ok(file, `no file named before "${part}"`);
      out[file] ??= { lines: 90, branches: 80 };
      out[file][m[3] === "line" ? "lines" : "branches"] = Number(m[2]);
    }
  }
  return out;
}

const fromSummary = (s: Summary) =>
  Object.fromEntries(files(s).map((f) => [f, { lines: s[f].lines.pct, branches: s[f].branches.pct }]));

Given("a baseline coverage summary", function () {
  ctx(this).baseline = build(DEFAULT);
});

Given(/^a baseline coverage summary in which (.+)$/, function (text: string) {
  ctx(this).baseline = build(figures(text, {}));
});

Given("a new coverage summary identical to it", function () {
  const c = ctx(this);
  assert.ok(c.baseline, "no baseline summary");
  c.current = structuredClone(c.baseline);
});

Given(/^a new coverage summary in which (.+)$/, function (text: string) {
  const c = ctx(this);
  assert.ok(c.baseline, "no baseline summary");
  c.current = build(figures(text, fromSummary(c.baseline)));
});

Given("no new coverage summary at the path the comparison is given", function () {
  const c = ctx(this);
  c.missingPath = join(temp(this), "no-such-summary.json");
});

function temp(world: object): string {
  const c = ctx(world);
  if (!c.temp) {
    c.temp = mkdtempSync(join(tmpdir(), "pbi726-compare-"));
    c.cleanup.push(c.temp);
  }
  return c.temp;
}

async function compare(world: object, currentPath: string): Promise<void> {
  const c = ctx(world);
  assert.ok(c.baseline, "no baseline summary");
  const base = join(temp(world), "baseline.json");
  writeFileSync(base, JSON.stringify(c.baseline, null, 2));
  c.compare = await run("npm", ["run", "--silent", "coverage:compare", "--", base, currentPath], repo, env(), RUN_TIMEOUT_MS);
}

When("the owner runs `npm run coverage:compare` on the baseline and the new summary", practiceStep, async function () {
  const c = ctx(this);
  assert.ok(c.current, "no new summary");
  const path = join(temp(this), "new.json");
  writeFileSync(path, JSON.stringify(c.current, null, 2));
  await compare(this, path);
});

When("the owner runs `npm run coverage:compare` on the baseline and that path", practiceStep, async function () {
  const c = ctx(this);
  assert.ok(c.missingPath, "no path given");
  await compare(this, c.missingPath);
});

function compared(world: object): Output {
  const c = ctx(world).compare;
  assert.ok(c, "no comparison ran");
  return c;
}

const outputLines = (out: string) => out.split("\n");

Then("the comparison exits 0", function () {
  const r = compared(this);
  assert.equal(r.status, 0, `npm run coverage:compare exited ${r.status}:\n${tail(r.out)}`);
});

Then("the comparison exits non-zero", function () {
  const r = compared(this);
  assert.ok(!r.stopped, "npm run coverage:compare was stopped at its time limit");
  assert.notEqual(r.status, 0, `npm run coverage:compare exited 0:\n${tail(r.out)}`);
});

Then(/^its output names (src\/\S+) as dropping in (line|branch) coverage from (\d+)% to (\d+)%$/, function (file: string, kind: string, from: string, to: string) {
  const r = compared(this);
  const named = outputLines(r.out).some((l) => {
    if (!l.includes(file) || !new RegExp(`\\b${kind}`, "i").test(l)) return false;
    const a = l.indexOf(`${from}%`);
    const b = l.indexOf(`${to}%`, a + 1);
    return a >= 0 && b > a;
  });
  assert.ok(named, `no line of the output names ${file} dropping in ${kind} coverage from ${from}% to ${to}%:\n${tail(r.out)}`);
});

Then("its output doesn't say src\\/a.ts dropped in line coverage", function () {
  const r = compared(this);
  const said = outputLines(r.out).filter((l) => l.includes("src/a.ts") && /\bline/i.test(l) && !/\bbranch/i.test(l));
  assert.deepEqual(said, [], "the output says src/a.ts dropped in line coverage");
});

Then("its output doesn't name src\\/c.ts", function () {
  const r = compared(this);
  assert.ok(!r.out.includes("src/c.ts"), `the output names src/c.ts:\n${tail(r.out)}`);
});

Then("its output names the path it couldn't read", function () {
  const r = compared(this);
  const c = ctx(this);
  assert.ok(c.missingPath && r.out.includes(c.missingPath), `the output doesn't name ${c.missingPath}:\n${tail(r.out)}`);
});
