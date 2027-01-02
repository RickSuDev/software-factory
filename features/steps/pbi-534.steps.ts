// Step definitions for features/pbi-534-green-project-wide-checks-first.feature.
//
// The scenarios run PBI 18's engine harness, started at Green by #535's "the cell runs green once": one green attempt,
// then the claim ends, since the cell API says a restart is being prepared once the attempt has started. This file's
// Background step scripts Green's agent, the cell API's CI and lease, the clock and the shell the cell runs commands in.
//
// The contract these steps read:
// - The repo's check definitions are the `project_checks` list of .factory/config.yml, each entry a `rule` and a
//   `command`, which parseRepoConfig gives as `projectChecks`. The steps commit the file to the repo and hand the cell
//   what parseRepoConfig reads from it, as src/cell/main.ts does, each time a claim starts.
// - The "Project-wide rules" block is the section of Green's prompt under the one heading `## Project-wide rules`, up to
//   the next heading of its level. It has a line for each check, `` - <rule>: `<command>` ``, and no other list item.
// - The cell runs a check through CellDeps.shell, as its command followed by the changed files' paths. A check exits
//   non-zero when it fails, and prints each violation as `<file>:<line>: <message>`, as scripts/prose-lint.mjs does.
// - Green's agent is told of a failure in a further prompt of the same attempt. Each violation has a line of its own
//   that holds its rule and `<file>:<line>`. A check that names no violation is told by its rule and its output.
// - A Green attempt's report holds `projectChecks`, one entry for each run of all the checks: `result`, "passed" or
//   "failed", and `ms`, its time on the cell's clock (CellDeps.now).
// - The Retro's record of the attempt says it in words: "the project-wide checks failed after 4 seconds, then passed
//   after 3 seconds".
//
// "The full test suite" is the repo's bdd.run and commands.test. "Green's commit" is the commit its agent hands over.
// The fake checks read the files they're given: check:address looks for a full web address, and check:header wants
// HEADER on the first line of a .ts file. The scratch copy of this repo runs its own checks for real.
import { After, Before, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import YAML from "yaml";
import { fakeBacklog, fakeRepoHost } from "../../src/adapters/fake.ts";
import { httpCellApi, type ProjectChecksRun, type StageReport } from "../../src/cell/api-client.ts";
import { sh, type Shell, type ShResult } from "../../src/cell/engine.ts";
import type { PushEvent } from "../../src/cell/push.ts";
import { parseRepoConfig, type ProjectCheck } from "../../src/config/repo-config.ts";
import { cellApi, runToken } from "../../src/control/cell-api.ts";
import { stageRecords, type RetroRecord } from "../../src/control/retro.ts";
import { type Ctx as CellCtx, runTheCell } from "./pbi-18.steps.ts";
import { serveCells } from "./pbi-140.steps.ts";
import type { Ctx as Pbi535 } from "./pbi-535.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const REPO = process.cwd();
const CONFIG = ".factory/config.yml";
const SECRET = "pbi-534-cell-secret";
const UNIT_TESTS = "npm test";
const HEADER = "// Copyright Acme";
const FULL_ADDRESS = "https://example.com/pages/1";
const ADDRESS_RULE = "The web code names no full web address";
const HEADER_RULE = "Every source file starts with a header";

type Violation = { rule: string; file: string; line: number };
/** What happened in the claim, in order. `head` is the checkout's commit as a command ran. */
type Event =
  | { kind: "check"; rule: string; files: string[]; head: string; passed: boolean }
  | { kind: "suite"; command: "bdd.run" | "commands.test"; head: string }
  | { kind: "push"; sha: string }
  | { kind: "ci"; sha: string }
  | { kind: "green ended" };

type Ctx = {
  checks: ProjectCheck[];
  /** Whether the checkout holds a copy of the factory's own repo, whose own definitions and checks are used. */
  scratch: boolean;
  /** The files of Green's first commit, by path. */
  files: Map<string, string>;
  onTold: "fix" | "nothing";
  suite: "passes" | "fails";
  ci: "passes" | "fails";
  /** What a check's command prints as it breaks, by command. */
  broken: Map<string, string>;
  /** The seconds each run of the checks takes, in order. */
  seconds: number[];
  /** The commits whose checks ran, in order, so each run takes its own time. */
  checked: string[];
  t: number;
  bddRun: string;
  claim: number;
  prompts: { claim: number; attempt: number; text: string }[];
  /** The commits Green's agent made in this claim, in order. */
  commits: string[];
  events: Event[];
  server?: Server;
  itemId?: string;
  records?: RetroRecord[];
};

type World = { pbi18?: CellCtx; pbi534?: Ctx; pbi535?: Pbi535 };

function mine(world: object): Ctx {
  const m = (world as World).pbi534;
  assert.ok(m, "this isn't a #534 scenario");
  return m;
}

function cell(world: object): CellCtx {
  const c = (world as World).pbi18;
  assert.ok(c, "no run was set up");
  return c;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function write(cwd: string, path: string, text: string): void {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), text);
}

Before({ tags: "@pbi-534" }, function () {
  const w = this as World;
  w.pbi534 = {
    checks: [], scratch: false, files: new Map(), onTold: "nothing", suite: "passes", ci: "passes", broken: new Map(), seconds: [], checked: [],
    t: Date.parse("2027-01-04T10:00:00Z"), bddRun: "", claim: 1, prompts: [], commits: [], events: [],
  };
  // #535's "the cell runs green once" and "names no CI check" read its context. This file's own agent and lease stand in
  // for the ones #535 would set up.
  w.pbi535 = { labels: new Map(), implementationLabel: null, acts: [], staged: new Map(), greenCalls: 0, lastStage: null, greenRow: null };
});

After({ tags: "@pbi-534", ...long }, async function () {
  const { server } = mine(this);
  if (!server) return;
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

// ---- The repo ----

/** Commits what's in the checkout, as the base's newest commit too, so the item's branch changes nothing in it. */
function commitToBase(c: CellCtx, message: string): void {
  git(c.dir, "add", "-A");
  git(c.dir, "commit", "-q", "-m", message);
  git(c.dir, "push", "-q", "origin", "HEAD", "HEAD:main");
  c.startHead = git(c.dir, "rev-parse", "HEAD");
}

/** Commits the repo's .factory/config.yml with the checks `m` holds as its definitions. */
function define(world: object): void {
  const c = cell(world);
  const m = mine(world);
  write(c.dir, CONFIG, YAML.stringify({
    bdd: { parse: "true", run: "true", report: "reports/bdd.ndjson" }, commands: { test: UNIT_TESTS, lint: "true" },
    ...(m.checks.length ? { project_checks: m.checks } : {}),
  }));
  commitToBase(c, "Define the repo's project-wide checks");
}

/** A source file that breaks no rule, with a full web address on each of `addresses`, its lines counted from 1. */
function source({ addresses = [], header = true }: { addresses?: number[]; header?: boolean } = {}): string {
  const lines = Array.from({ length: 45 }, (_, i) => `export const line${i + 1} = ${i + 1};`);
  if (header) lines[0] = HEADER;
  for (const n of addresses) lines[n - 1] = `export const line${n} = "${FULL_ADDRESS}";`;
  return `${lines.join("\n")}\n`;
}

// ---- The fakes ----

const argsOf = (text: string) => [...text.matchAll(/'([^']*)'|"([^"]*)"|(\S+)/g)].map((m) => (m[1] ?? m[2] ?? m[3])!).filter((a) => a !== "--");

/** What the fake check of `rule` finds in `files`. */
function violations(cwd: string, rule: string, files: string[]): Violation[] {
  return files.flatMap((file) => {
    if (!file.endsWith(".ts") || !existsSync(join(cwd, file))) return [];
    const lines = readFileSync(join(cwd, file), "utf8").split("\n");
    if (rule === HEADER_RULE) return lines[0] === HEADER ? [] : [{ rule, file, line: 1 }];
    if (rule === ADDRESS_RULE) return lines.flatMap((l, i) => (/https?:\/\//.test(l) ? [{ rule, file, line: i + 1 }] : []));
    return [];
  });
}

const result = (code: number, text = ""): ShResult => ({ code, out: text, all: text });

/** Runs the cell's commands: the suite's unit tests and the repo's checks are fakes, and every other command is real. */
function shellOf(world: object): Shell {
  const c = cell(world);
  const m = mine(world);
  return async (command, cwd, limitMs, signal, onOutput) => {
    const head = git(cwd, "rev-parse", "HEAD");
    if (command === m.bddRun) m.events.push({ kind: "suite", command: "bdd.run", head });
    if (command === UNIT_TESTS) {
      m.events.push({ kind: "suite", command: "commands.test", head });
      return m.suite === "passes" ? result(0) : result(1, "not ok 1 - totals add up");
    }
    const check = m.checks.find((x) => command === x.command || command.startsWith(`${x.command} `));
    if (!check || cwd !== c.dir) return sh(command, cwd, limitMs, signal, onOutput);
    const files = argsOf(command.slice(check.command.length));
    if (!m.checked.includes(head)) {
      m.checked.push(head);
      m.t += (m.seconds[m.checked.length - 1] ?? 0) * 1000;
    }
    const broken = m.broken.get(check.command);
    const found = violations(cwd, check.rule, files);
    const r = m.scratch ? await sh(command, cwd, limitMs, signal, onOutput)
      : broken !== undefined ? result(1, `${broken}\n`)
        : result(found.length ? 1 : 0, found.map((v) => `${v.file}:${v.line}: breaks the rule\n`).join(""));
    m.events.push({ kind: "check", rule: check.rule, files, head, passed: r.code === 0 });
    return r;
  };
}

/** Wires the fakes into PBI 18's harness, with the repo's scenarios passing in bdd.run's report. */
function wire(world: object): void {
  const c = cell(world);
  const m = mine(world);
  // PBI 18's report of the item's scenarios has each one failing. The suite's verdict is the unit tests', a fake.
  const passing = readFileSync(join(c.fixtures, "parse.ndjson"), "utf8").replace(/"status":"FAILED"(,"message":"[^"]*")?/g, '"status":"PASSED"');
  writeFileSync(join(c.fixtures, "run.ndjson"), passing);
  c.now = () => new Date(m.t);
  c.sleep = async (ms) => { m.t += ms; };
  c.editConfig = (config) => {
    m.bddRun = config.bdd.run;
    config.commands.test = UNIT_TESTS;
    // As src/cell/main.ts does, each claim reads the definitions from the repo's config.
    const parsed = parseRepoConfig(readFileSync(join(c.dir, CONFIG), "utf8"));
    config.projectChecks = parsed.projectChecks;
    if (m.scratch) m.checks = parsed.projectChecks ?? [];
  };
  c.deps = { ...c.deps, shell: shellOf(world), onPush: (e: PushEvent) => { if (e.kind === "push" && e.outcome === "pushed") m.events.push({ kind: "push", sha: e.sha }); } };
  c.checks = (async (sha: string) => {
    m.events.push({ kind: "ci", sha });
    return m.ci === "passes" ? "success"
      : { status: "failure", failedChecks: [{ name: "ci", url: "https://github.com/acme/app/actions/runs/7", log: "not ok 1 - totals add up" }] };
  }) as unknown as CellCtx["checks"];
  const greenStarts = () => c.calls.filter((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status === "started");
  c.apiExtra = {
    ...c.apiExtra,
    async stage(b: Record<string, any>) {
      c.calls.push({ route: "/stage", body: b, at: m.t });
      if (b.status === "started") c.stage = b.stageId;
      else if (b.stageId === "green") m.events.push({ kind: "green ended" });
    },
    async ciChecks() {
      return [{ name: "ci", conclusion: m.ci === "passes" ? "success" : "failure", url: "https://github.com/acme/app/actions/runs/7", failingTests: [] }];
    },
    async lease() {
      c.calls.push({ route: "/lease", body: {} });
      return { stop: false, restarting: greenStarts().length > 0 };
    },
    async release() { c.calls.push({ route: "/release", body: {} }); },
  };
  c.agent = async (a, base) => {
    const own = c.stage === "green" && !a.agent && a.mode !== "judge" && !String(a.prompt).startsWith("# Definition of Done");
    if (!own) return base(a);
    const attempt = Number(greenStarts().at(-1)!.body.attempt);
    const told = m.prompts.some((p) => p.claim === m.claim && p.attempt === attempt);
    m.prompts.push({ claim: m.claim, attempt, text: String(a.prompt) });
    if (!told) {
      const files = m.files.size ? m.files : new Map([[`src/totals-${m.claim}.ts`, source()]]);
      for (const [path, text] of files) write(a.cwd, path, text);
    } else if (m.onTold === "fix") {
      for (const path of m.files.keys()) write(a.cwd, path, source());
    }
    git(a.cwd, "add", "-A");
    if (git(a.cwd, "diff", "--cached", "--name-only")) {
      git(a.cwd, "commit", "-q", "-m", told ? "green: fix" : "green: implementation");
      m.commits.push(git(a.cwd, "rev-parse", "HEAD"));
    }
    return { ok: true, text: "done", costUsd: 0.5, tokensIn: 10, tokensOut: 5, model: a.model, limit: null, usage: null, transcript: "{}\n" };
  };
}

/** Runs one claim at Green, which ends after its one attempt, as #535's "the cell runs green once" does. */
async function claimGreen(world: object): Promise<void> {
  const c = cell(world);
  c.nextStage = "green";
  c.editSop = (sop: { stages: { id: string; retries?: number }[] }) => {
    const g = sop.stages.find((s) => s.id === "green");
    if (g) g.retries = Math.max(g.retries ?? 0, 1);
  };
  await runTheCell(world);
}

/** Makes ready for the run's next claim at Green, once one has ended. */
function nextClaim(world: object): void {
  const c = cell(world);
  const m = mine(world);
  const last = greenEnd(world);
  c.earlierCalls = [...(c.earlierCalls ?? []), ...c.calls];
  c.calls = [];
  c.context = { ...c.context, stageAttempts: { green: last.attempt },
    ...(last.status === "failed" ? { retry: { stageId: "green", ...last.retryCarry } } : {}) };
  Object.assign(m, { claim: m.claim + 1, commits: [], events: [], checked: [] });
}

// ---- What the claim did ----

function ranCell(world: object): CellCtx {
  const c = cell(world);
  assert.equal(c.error, null, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  return c;
}

/** The report the claim's one green attempt ended with. */
function greenEnd(world: object): Record<string, any> {
  const ends = ranCell(world).calls.filter((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status !== "started");
  assert.equal(ends.length, 1, `the claim ended ${ends.length} green attempts, not one`);
  return ends[0]!.body;
}

/** The prompt Green's agent began the claim's attempt with, its context. */
function context(world: object): string {
  ranCell(world);
  const m = mine(world);
  const p = m.prompts.find((x) => x.claim === m.claim);
  assert.ok(p, "Green's agent got no context");
  return p.text;
}

/** What the factory told Green's agent within green attempt `attempt`, after the context it began with. */
function told(world: object, attempt = 1): string {
  ranCell(world);
  const m = mine(world);
  return m.prompts.filter((p) => p.claim === m.claim && p.attempt === attempt).slice(1).map((p) => p.text).join("\n");
}

const BLOCK = /^(#{2,}) Project-wide rules\s*$/;

/** The text of each "Project-wide rules" block in Green's context. */
function blocks(world: object): string[] {
  const lines = context(world).split("\n");
  return lines.flatMap((l, i) => {
    const level = BLOCK.exec(l)?.[1]!.length;
    if (level === undefined) return [];
    const rest = lines.slice(i + 1);
    const to = rest.findIndex((x) => new RegExp(`^#{1,${level}} `).test(x));
    return [(to < 0 ? rest : rest.slice(0, to)).join("\n")];
  });
}

/** Each rule the one block lists, with its command. */
function listed(world: object): ProjectCheck[] {
  const found = blocks(world);
  assert.equal(found.length, 1, `Green's context has ${found.length} "Project-wide rules" blocks, not one`);
  return found[0]!.split("\n").filter((l) => l.startsWith("- ")).map((l) => {
    const m = /^- (.+?):? `([^`]+)`\.?$/.exec(l.trim());
    assert.ok(m, `the block's line doesn't give a rule and its command: ${l}`);
    return { rule: m[1]!, command: m[2]! };
  });
}

/** Each line of `text` that names one of the repo's rules with a file and a line. */
function violationsIn(world: object, text: string): Violation[] {
  const found = text.split("\n").flatMap((l) => mine(world).checks.filter((x) => l.includes(x.rule)).flatMap(({ rule }) =>
    [...l.replace(rule, "").matchAll(/([\w./-]+\.\w+):(\d+)/g)].map((m) => ({ rule, file: m[1]!, line: Number(m[2]) }))));
  return [...new Map(found.map((v) => [JSON.stringify(v), v])).values()];
}

function commit(world: object, n: number): string {
  ranCell(world);
  const sha = mine(world).commits[n - 1];
  assert.ok(sha, `Green's agent made ${mine(world).commits.length} commits, not ${n}`);
  return sha;
}

type Check = Extract<Event, { kind: "check" }>;
const checksOn = (world: object, head: string) => mine(world).events.filter((e): e is Check => e.kind === "check" && e.head === head);

/** Checks that every check the repo defines ran on `head`, and returns their runs. */
function everyCheckRan(world: object, head: string): Check[] {
  const ran = checksOn(world, head);
  const missing = mine(world).checks.map((x) => x.rule).filter((rule) => !ran.some((e) => e.rule === rule));
  assert.deepEqual(missing, [], `these project-wide checks never ran on ${head.slice(0, 7)}`);
  return ran;
}

/** Checks that every check passed on `head` before the event at `index`. */
function passedBefore(world: object, head: string, index: number): void {
  const ran = everyCheckRan(world, head);
  assert.ok(ran.every((e) => e.passed), "a project-wide check failed");
  const late = ran.filter((e) => mine(world).events.indexOf(e) > index);
  assert.deepEqual(late.map((e) => e.rule), [], "these project-wide checks ran only afterwards");
}

function suiteHeads(world: object, command: "bdd.run" | "commands.test"): string[] {
  ranCell(world);
  return mine(world).events.flatMap((e) => (e.kind === "suite" && e.command === command ? [e.head] : []));
}

function suiteRanOnlyOn(world: object, head: string): void {
  for (const command of ["bdd.run", "commands.test"] as const) {
    assert.deepEqual([...new Set(suiteHeads(world, command))], [head], `${command} didn't run on that commit alone`);
  }
}

function suiteNeverStarted(world: object): void {
  assert.deepEqual([...suiteHeads(world, "bdd.run"), ...suiteHeads(world, "commands.test")], [], "the full test suite started");
}

function runsOnRecord(world: object): ProjectChecksRun[] {
  const runs = greenEnd(world).projectChecks as ProjectChecksRun[] | undefined;
  assert.ok(runs?.length, "the green attempt's stage record holds no run of the project-wide checks");
  return runs;
}

// ---- Given: the repo and its definitions ----

const rows = (table: DataTable): ProjectCheck[] => table.hashes().map((r) => ({ rule: r.rule!, command: r.command! }));
const violationRows = (table: DataTable): Violation[] => table.hashes().map((r) => ({ rule: r.rule!, file: r.file!, line: Number(r.line) }));

Given("the repo defines these project-wide checks:", function (table: DataTable) {
  mine(this).checks = rows(table);
  define(this);
  wire(this);
});

Given("the repo defines no project-wide check", function () {
  mine(this).checks = [];
  define(this);
});

Given("a scratch copy of the factory's own repo", long, function () {
  const c = cell(this);
  mine(this).scratch = true;
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: REPO, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter(Boolean);
  for (const f of files) {
    if (!existsSync(join(REPO, f))) continue;
    mkdirSync(dirname(join(c.dir, f)), { recursive: true });
    copyFileSync(join(REPO, f), join(c.dir, f));
  }
  // The checks find their tools in this repo's node_modules. git ignores the link, which its .gitignore's folder rule doesn't.
  writeFileSync(join(c.dir, ".git", "info", "exclude"), "/node_modules\n");
  symlinkSync(join(REPO, "node_modules"), join(c.dir, "node_modules"), "junction");
  commitToBase(c, "A copy of the factory's own repo");
});

Given("the repo's Definition of Done names the CI check {string}", function (name: string) {
  cell(this).dod = `- [ ] Tests pass. \`run: true\` \`ci: ${name}\`\n`;
});

Given("{string} held a full web address before the item's branch began", function (path: string) {
  const c = cell(this);
  write(c.dir, path, source({ addresses: [7] }));
  commitToBase(c, `Add ${path}`);
});

// ---- Given: earlier green attempts ----

Given("the first green attempt failed in the full test suite", long, async function () {
  const m = mine(this);
  m.suite = "fails";
  await claimGreen(this);
  const end = greenEnd(this);
  assert.equal(end.status, "failed", `the first green attempt ended as ${end.status}`);
  assert.ok(suiteHeads(this, "commands.test").length, "the full test suite never ran");
  m.suite = "passes";
  nextClaim(this);
});

// Whether that context lists them is the first scenarios' to check, and the Thens after it read the next context.
Given("the engine has built a green context that lists the repo's {int} project-wide checks", long, async function (n: number) {
  assert.equal(mine(this).checks.length, n);
  await claimGreen(this);
  context(this);
  nextClaim(this);
});

// ---- Given: Green's agent ----

Given("Green's commit puts a full web address in {string}", function (path: string) {
  mine(this).files.set(path, source({ addresses: [3] }));
});

Given("Green's commit puts a full web address on line {int} of {string}", function (line: number, path: string) {
  mine(this).files.set(path, source({ addresses: [line] }));
});

Given("Green's commit changes {string} alone and breaks no rule in it", function (path: string) {
  mine(this).files = new Map([[path, source()]]);
});

Given("Green's commit breaks no project-wide rule", function () {
  mine(this).files = new Map([["src/totals.ts", source()], ["web/src/page.ts", source()]]);
});

Given("Green's commit breaks these rules:", function (table: DataTable) {
  const all = violationRows(table);
  for (const [file, of] of Map.groupBy(all, (v) => v.file)) {
    mine(this).files.set(file, source({ addresses: of.filter((v) => v.rule === ADDRESS_RULE).map((v) => v.line), header: !of.some((v) => v.rule === HEADER_RULE) }));
  }
  const made = [...mine(this).files].flatMap(([file, text]) => [
    ...text.split("\n").flatMap((l, i) => (l.includes(FULL_ADDRESS) ? [{ rule: ADDRESS_RULE, file, line: i + 1 }] : [])),
    ...(text.startsWith(HEADER) ? [] : [{ rule: HEADER_RULE, file, line: 1 }]),
  ]);
  assert.deepEqual(made, all, "the fake files don't break the rules the scenario names");
});

Given("Green's commit in the scratch copy puts {string} on line {int} of the new file {string}", function (address: string, line: number, path: string) {
  assert.ok(!existsSync(join(cell(this).dir, path)), `the scratch copy already holds ${path}`);
  const lines = Array.from({ length: line + 2 }, (_, i) => (i + 1 === line ? `export const address = "${address}";` : `export const line${i + 1} = ${i + 1};`));
  mine(this).files.set(path, `${lines.join("\n")}\n`);
});

Given(/^Green's agent commits nothing more once it's told of the (?:violation|failure)$/, function () {
  mine(this).onTold = "nothing";
});

Given("Green's agent fixes every violation in a second commit once it's told of them", function () {
  mine(this).onTold = "fix";
});

// ---- Given: the checks, the suite and CI ----

Given("the command {string} exits with an error and prints {string}", function (command: string, text: string) {
  assert.ok(mine(this).checks.some((x) => x.command === command), `no project-wide check runs "${command}"`);
  mine(this).broken.set(command, text);
});

Given(/^every scenario and unit test passes on (?:Green's|the second) commit$/, function () {
  mine(this).suite = "passes";
});

Given(/^the full test suite (passes|fails) on Green's commit$/, function (how: "passes" | "fails") {
  mine(this).suite = how;
});

Given(/^the check "ci" (passes|fails) on Green's commit$/, function (how: "passes" | "fails") {
  mine(this).ci = how;
});

Given("the project-wide checks take {int} seconds on the fake clock", function (seconds: number) {
  mine(this).seconds = [seconds];
});

Given("the project-wide checks take {int} seconds on the fake clock the first time and {int} seconds the second", function (first: number, second: number) {
  mine(this).seconds = [first, second];
});

// ---- When ----

When(/^the engine builds the (?:context for (?:a|the second) green attempt(?: in the scratch copy)?|next green context)$/, long, async function () {
  await claimGreen(this);
});

When("the cell runs the scratch copy's project-wide checks on Green's commit", long, async function () {
  await claimGreen(this);
});

When("the check {string} with the command {string} is added to the repo's check definitions", function (rule: string, command: string) {
  mine(this).checks.push({ rule, command });
  define(this);
});

When("the check {string} is removed from the repo's check definitions", function (rule: string) {
  const m = mine(this);
  assert.ok(m.checks.some((x) => x.rule === rule), `the repo defines no check "${rule}"`);
  m.checks = m.checks.filter((x) => x.rule !== rule);
  define(this);
});

When("the command of the check {string} becomes {string} in the repo's check definitions", function (rule: string, command: string) {
  const check = mine(this).checks.find((x) => x.rule === rule);
  assert.ok(check, `the repo defines no check "${rule}"`);
  check.command = command;
  define(this);
});

// ---- Then: the block ----

Then("the context has one \"Project-wide rules\" block", function () {
  assert.equal(blocks(this).length, 1, "Green's context doesn't have one \"Project-wide rules\" block");
});

Then("Green's context has no \"Project-wide rules\" block", function () {
  const text = context(this);
  assert.ok(text.includes("Definition of Done"), "this isn't Green's context");
  assert.doesNotMatch(text, /Project-wide rules/i);
});

Then("the block lists exactly these rules, each on one line with its command:", function (table: DataTable) {
  assert.deepEqual(listed(this), rows(table));
});

Then("the \"Project-wide rules\" block lists the rule {string} with the command {string}", function (rule: string, command: string) {
  const found = listed(this).find((x) => x.rule === rule);
  assert.ok(found, `the block doesn't list the rule "${rule}"`);
  assert.equal(found.command, command);
});

/** The one rule the factory's own block lists that reads as `words` say. */
function ownRule(all: ProjectCheck[], words: RegExp[]): ProjectCheck {
  const found = all.filter((x) => words.every((w) => w.test(x.rule)));
  assert.equal(found.length, 1, `${found.length} rules match ${words.join(" and ")}, not one: ${JSON.stringify(all)}`);
  return found[0]!;
}
const NO_FULL_ADDRESS = [/\b(SPA|web code)\b/i, /\bno full web address/i];

Then("the \"Project-wide rules\" block lists a rule that the SPA's code names no full web address, with its command", function () {
  ownRule(listed(this), NO_FULL_ADDRESS);
});

Then("the \"Project-wide rules\" block lists a rule that the prose rules hold in Markdown and HTML files, with its command", function () {
  ownRule(listed(this), [/\bprose\b/i, /\bMarkdown\b/, /\bHTML\b/]);
});

// ---- Then: what ran ----

Then("the project-wide checks ran on Green's commit", function () {
  everyCheckRan(this, commit(this, 1));
});

Then("the full test suite never started", function () {
  suiteNeverStarted(this);
});

Then("the full test suite ran on Green's commit", function () {
  suiteRanOnlyOn(this, commit(this, 1));
});

Then("the full test suite ran on the second commit alone", function () {
  suiteRanOnlyOn(this, commit(this, 2));
});

// A claim that ends may push the failed attempt's work afterwards, so only what came before the attempt's end counts.
Then("Green's gate never pushed a commit for CI to run on", function () {
  commit(this, 1);
  const { events } = mine(this);
  const end = events.findIndex((e) => e.kind === "green ended");
  assert.ok(end >= 0, "the green attempt never ended");
  assert.deepEqual(events.slice(0, end).filter((e) => e.kind === "push" || e.kind === "ci"), [], "Green's gate pushed a commit or read CI");
  suiteNeverStarted(this);
});

Then("the project-wide checks ran on {string}", function (path: string) {
  for (const e of everyCheckRan(this, commit(this, 1))) assert.ok(e.files.includes(path), `the check "${e.rule}" didn't run on ${path}`);
});

Then("the project-wide checks didn't run on {string}", function (path: string) {
  ranCell(this);
  const on = mine(this).events.filter((e) => e.kind === "check" && e.files.includes(path));
  assert.deepEqual(on, [], `a project-wide check ran on ${path}`);
});

Then("the project-wide checks failed on Green's first commit and then passed on its second", function () {
  const [first, second] = [everyCheckRan(this, commit(this, 1)), everyCheckRan(this, commit(this, 2))];
  assert.ok(first.some((e) => !e.passed), "the checks passed on the first commit");
  assert.ok(second.every((e) => e.passed), "a check failed on the second commit");
  const { events } = mine(this);
  assert.ok(Math.max(...first.map((e) => events.indexOf(e))) < Math.min(...second.map((e) => events.indexOf(e))), "the second commit was checked first");
});

Then("every project-wide check passed on Green's commit before the full test suite started", function () {
  const head = commit(this, 1);
  const start = mine(this).events.findIndex((e) => e.kind === "suite");
  assert.ok(start >= 0, "the full test suite never started");
  passedBefore(this, head, start);
});

Then("every project-wide check passed on Green's commit before Green's gate pushed it", function () {
  const head = commit(this, 1);
  const pushed = mine(this).events.findIndex((e) => e.kind === "push" && e.sha === head);
  assert.ok(pushed >= 0, "Green's gate never pushed Green's commit");
  passedBefore(this, head, pushed);
});

// ---- Then: what Green was told ----

Then("Green's agent was told of no violation", function () {
  assert.equal(told(this), "");
});

Then("Green's agent was told of exactly these violations in green attempt {int}:", function (attempt: number, table: DataTable) {
  const key = (v: Violation) => `${v.rule} ${v.file}:${v.line}`;
  assert.deepEqual(violationsIn(this, told(this, attempt)).map(key).sort(), violationRows(table).map(key).sort());
});

Then("Green's agent was told in green attempt {int} that the check {string} failed, with {string}", function (attempt: number, rule: string, output: string) {
  const text = told(this, attempt);
  assert.ok(text.includes(rule), `Green's agent wasn't told of the check "${rule}"`);
  assert.ok(text.includes(output), `Green's agent wasn't told "${output}"`);
});

Then("the no-full-web-address rule is reported broken in {string} at line {int}", function (file: string, line: number) {
  ranCell(this);
  const { rule } = ownRule(mine(this).checks, NO_FULL_ADDRESS);
  const found = violationsIn(this, told(this)).filter((v) => v.rule === rule);
  assert.deepEqual(found, [{ rule, file, line }]);
});

// ---- Then: how the attempt ended ----

Then("the run has {int} green attempt", function (n: number) {
  const c = ranCell(this);
  const started = [...(c.earlierCalls ?? []), ...c.calls].filter((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status === "started");
  assert.equal(new Set(started.map((x) => x.body.attempt)).size, n);
});

Then("green attempt {int} ends as {word}", function (attempt: number, status: string) {
  const end = greenEnd(this);
  assert.equal(end.attempt, attempt);
  assert.equal(end.status, status, `green attempt ${attempt} ended as ${end.status}: ${end.message ?? ""}`);
});

Then("its failure reason names the rule {string}, the file {string} and line {int}", function (rule: string, file: string, line: number) {
  const end = greenEnd(this);
  const found = violationsIn(this, String(end.failureReason ?? ""));
  assert.ok(found.some((v) => v.rule === rule && v.file === file && v.line === line), `the failure reason doesn't name the violation: ${end.failureReason}`);
});

// ---- Then: the stage record ----

Then(/^the green attempt's stage record says the project-wide checks (passed|failed)$/, function (how: string) {
  assert.deepEqual(runsOnRecord(this).map((r) => r.result), [how]);
});

Then("the green attempt's stage record says they took {int} seconds", function (seconds: number) {
  assert.deepEqual(runsOnRecord(this).map((r) => r.ms), [seconds * 1000]);
});

Then("the green attempt's stage record lists these runs of the project-wide checks, in order:", function (table: DataTable) {
  assert.deepEqual(runsOnRecord(this).map((r) => ({ result: r.result, seconds: r.ms / 1000 })),
    table.hashes().map((r) => ({ result: r.result, seconds: Number(r.seconds) })));
});

// ---- The Retro's records ----

// The real cell API, on the shared test database, stores the attempt's reports as a cell sends them.
Given("a closed item whose green attempt {int} recorded a failed run of the project-wide checks that took {int} seconds, then a passed run that took {int} seconds", long,
  async function (attempt: number, failed: number, passed: number) {
    const m = mine(this);
    assert.ok(await testDb(), "src/store/test-db.ts doesn't exist");
    const { pool } = need();
    const one = async (sql: string, values: unknown[] = []) => (await pool.query<{ id: string }>(sql, values)).rows[0]!.id;
    const source = await one("insert into backlog_source (adapter, url) values ('fake', 'test:' || gen_random_uuid()) returning id");
    m.itemId = await one(
      `insert into item (source_id, external_id, title, state, lease_generation, lease_owner, lease_expires)
       values ($1, '482', 'Item 482', 'InProgress', 1, 'pbi-534-cell', '2100-01-01T00:00:00Z') returning id`, [source]);
    const runId = await one("insert into run (item_id, next_stage, execution_name, branch, sop_version) values ($1, 'green', 'pbi-534-cell', 'factory/pbi-482-r1', '0.1.0') returning id", [m.itemId]);
    m.server = await serveCells(cellApi({
      pool, secret: SECRET, repoHost: fakeRepoHost() as never, backlogFor: () => fakeBacklog().adapter as never,
      stageAfter: () => null, uploadUrl: async (path) => `http://blob.test/${path}`,
      gateway: { upstream: "http://model.test", ownerToken: () => "unused" }, webToolsOf: () => [], now: () => new Date(m.t),
    }));
    const controlUrl = `http://127.0.0.1:${(m.server.address() as AddressInfo).port}`;
    const api = httpCellApi({ controlUrl, runId, runToken: runToken(SECRET, runId, 1), generation: 1 }, { sleep: async () => {} });
    const report: StageReport = { stageId: "green", attempt, status: "started", model: "claude-opus-5-5", effort: "medium", tokensIn: 0, tokensOut: 0, costUsd: 0 };
    await api.stage(report);
    m.t += 60_000;
    await api.stage({ ...report, status: "passed", tokensIn: 10, tokensOut: 5, costUsd: 0.5,
      projectChecks: [{ result: "failed", ms: failed * 1000 }, { result: "passed", ms: passed * 1000 }] });
    await pool.query("update item set state = 'Done', lease_owner = null, lease_expires = null where id = $1", [m.itemId]);
  });

When("the factory gathers the run's records for the item's Retro", long, async function () {
  mine(this).records = await stageRecords(need().pool, mine(this).itemId!);
});

Then("the record of green attempt {int} says the project-wide checks failed after {int} seconds and then passed after {int} seconds", function (attempt: number, failed: number, passed: number) {
  const record = mine(this).records?.find((r) => r.record === `green attempt ${attempt} transcript`);
  assert.ok(record, `the Retro has no record of green attempt ${attempt}`);
  assert.match(record.detail ?? "", new RegExp(`project-wide checks failed after ${failed} seconds,? (and )?then passed after ${passed} seconds`));
});
