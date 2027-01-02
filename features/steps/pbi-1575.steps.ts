// Step definitions for features/pbi-1575-transcript-records-the-cells-own-steps.feature and
// features/pbi-1575-worker-says-cells-record-their-steps.feature.
//
// The contract these steps read:
// - A step entry is one JSON line of an attempt's transcript, as src/core/factory-steps.ts gives its shape: a start
//   line with the step's id, kind, name and start time, and an end line with the same id, kind and name, its end time,
//   its duration in milliseconds and whether it passed or failed. A command's name is the command that ran. A request's
//   name is its method and route, such as `GET /checks`, `GET /ci-checks` or `POST /rerun-checks`.
// - The stored transcript is the last body the cell uploaded for the attempt.
// - On the transcript page a step is one element with data-entry="factory-step". In it, data-slot="step-name" holds
//   the name, a <time> with a `datetime` the start time, data-slot="step-duration" the duration in hours, minutes and
//   seconds ("7m 0s" or "7 minutes"), and data-slot="step-result" "passed", "failed" or "not finished". An unfinished
//   step has no duration. Outside its name, the element says "factory". An agent's message is a data-entry="turn".
// - In the Retro's prompt a step is one entry of the attempt's digest, whose time is the step's start time, whose kind
//   says "factory", and whose text holds the name, the duration and "passed" or "failed", or "didn't finish".
//
// The cell scenarios run PBI 18's harness: the real engine in a real scratch repo, with a scripted agent and a
// recording cell API. The repo's commands are stand-ins, a `shell` of this file's, which copies the report the harness's
// agent laid down and answers the exit code the scenario gives. The engine's clock is a fake one that only a command
// moves, and setInterval is mocked, so a lease renewal or an upload happens only when a stand-in moves the timers on.
// No stage has a retry, and the cell is told a restart is being prepared once the attempt has ended, so the claim stops
// there. A cell "dies" when nothing it sends afterwards arrives.
import { After, AfterStep, BeforeStep, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mock } from "node:test";
import { promisify } from "node:util";
import { createElement, type ComponentType } from "react";
import { renderToString } from "react-dom/server";
import { LeaseLost, Rejected } from "../../src/cell/api-client.ts";
import { TRANSCRIPT_UPLOAD_MS, type Shell, type ShResult } from "../../src/cell/engine.ts";
import type { GitExec } from "../../src/cell/git.ts";
import { digestSize, retroPrompt, stageRecords, TRANSCRIPT_DIGEST_LIMIT, type DigestEntry } from "../../src/control/retro.ts";
import { STEP_TYPE, type StepEnd, type StepKind, type StepLine, type StepStart } from "../../src/core/factory-steps.ts";
import type { Call, ItemData, Stage, TranscriptData, TranscriptProps } from "../../web/src/api.ts";
import { runTheCell, setUp, type Ctx as Harness } from "./pbi-18.steps.ts";
import { all, load, parse, text, type El } from "./pbi-279.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

type StageName = "Specify" | "Red" | "Green";
type Command = {
  /** The clock's time the command must start at, as an ISO string. */
  startsAt?: string;
  takesMs?: number; code?: number; prints?: string; timesOut?: boolean;
  /** Runs while the command does. */
  during?: () => Promise<void>;
};
type Secret = { value: string; what: string };

type State = {
  config: Record<string, string>;
  clock: number;
  dod: string[];
  ci?: { first: "success" | "failure"; rerun?: "passes" | "refused" };
  rerun: boolean;
  /** How each command behaves, by the command it is or begins with. */
  commands: Map<string, Command>;
  agentStage?: StageName;
  finalMessage: string;
  refusePush: boolean;
  pushUrl?: string;
  secret?: Secret;
  /** What happened while a command ran: lease renewals and uploads. */
  during: { leases: number; uploads: number } | null;
  seen: { leases: number; uploads: number } | null;
  harness?: Harness;
  /** Each attempt's stored transcript, by "<stage>-<attempt>". */
  stored: Map<string, string>;
  closing: Map<string, Record<string, any>>;
  over: boolean;
  dead: boolean;
  /** What the scenario set up that didn't come about, which the When reports. */
  faults: string[];
  running?: Promise<void>;
  release?: () => void;
  mocked: boolean;
  // the page and the digest
  page?: El;
  prompt?: string;
  lines: string[];
  attemptStatus: "passed" | "stopped";
  // the worker
  output: string[] | null;
  log: typeof console.log | null;
};

const AT = "2027-01-02T08:19:20Z";
const MIN = 60_000;
const BRANCH = "factory/pbi-482-r1";

function state(world: object): State {
  const w = world as { pbi1575?: State };
  w.pbi1575 ??= {
    config: {}, clock: Date.parse(AT), dod: [], rerun: false, commands: new Map(), finalMessage: "The work is finished.",
    refusePush: false, during: null, seen: null, stored: new Map(), closing: new Map(), over: false, dead: false, faults: [],
    mocked: false, lines: [], attemptStatus: "passed", output: null, log: null,
  };
  return w.pbi1575;
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise<void>((r) => setImmediate(r));
};

After({ tags: "@pbi-1575", ...long }, async function () {
  const s = state(this);
  if (s.running) await die(s);
  if (s.mocked) mock.timers.reset();
  if (s.log) console.log = s.log;
});

// ---- Background ----

Given("item 482 is in progress in a cell, in a scratch repo whose config gives these commands:", function (table: DataTable) {
  state(this).config = Object.fromEntries(table.hashes().map((r) => [r.name, r.command]));
});

Given("each step the cell runs ends as a passing attempt needs it to, unless the scenario says otherwise", function () {
  // The stand-in shell's and the fake cell API's answers, until a later step changes one.
});

// ---- Givens: the agent ----

const agentEnds = (world: object, stage: string, message?: string) => {
  const s = state(world);
  s.agentStage = stage as StageName;
  if (message !== undefined) s.finalMessage = message;
};

Given("Specify's agent writes a feature file for item 482 and ends with the message {string}", function (m: string) { agentEnds(this, "Specify", m); });
Given("Red's agent writes the step definitions for item 482 and ends with the message {string}", function (m: string) { agentEnds(this, "Red", m); });
Given("Green's agent commits the change for item 482 and ends with the message {string}", function (m: string) { agentEnds(this, "Green", m); });
Given("Specify's agent writes a feature file for item 482 and finishes", function () { agentEnds(this, "Specify"); });
Given("Red's agent writes the step definitions for item 482 and finishes", function () { agentEnds(this, "Red"); });
Given("Green's agent commits the change for item 482 and finishes", function () { agentEnds(this, "Green"); });
Given(/^(Specify|Red)'s agent leaves its work for item 482 uncommitted and ends with the message "([^"]*)"$/, function (stage: string, m: string) {
  agentEnds(this, stage, m);
});

// ---- Givens: the repo, its commands, CI and GitHub ----

Given("the repo's Definition of Done has a line that runs {string}", function (command: string) {
  state(this).dod.push(`The docs are checked. \`run: ${command}\``);
});

function command(world: object, name: string, c: Command): void {
  const s = state(world);
  s.commands.set(name, { ...s.commands.get(name), ...c });
}

Given("{string} starts at {string}, the clock moves on {int} minutes while it runs, and it exits {int}", function (name: string, at: string, minutes: number, code: number) {
  state(this).clock = Date.parse(at);
  command(this, name, { startsAt: at, takesMs: minutes * MIN, code });
});

Given("the clock moves on {int} minutes while {string} runs", function (minutes: number, name: string) {
  command(this, name, { takesMs: minutes * MIN });
});

Given("{string} fails with exit code {int}, printing {string}", function (name: string, code: number, prints: string) {
  command(this, name, { code, prints });
});

Given("{string} is still running at the time limit, so the cell stops it", function (name: string) {
  command(this, name, { timesOut: true });
});

Given("the cell renews its lease and uploads the transcript so far while {string} runs", function (name: string) {
  const s = state(this);
  command(this, name, {
    during: async () => {
      s.during = { leases: 0, uploads: 0 };
      // The lease is renewed every minute, and the transcript so far is uploaded at most every 15 seconds.
      mock.timers.tick(MIN);
      await settle();
      s.seen = s.during;
      s.during = null;
      if (!s.seen.leases || !s.seen.uploads) s.faults.push(`${s.seen.leases} lease renewals and ${s.seen.uploads} uploads happened while "${name}" ran`);
    },
  });
});

Given("every scenario of item 482 fails on a Then, so the real run of Red's scenarios exits 1", function () {
  // What the real run does without a word, as the harness's Red report has every scenario failing on a Then.
  command(this, `${state(this).config["bdd.run"]} --tags "@pbi-482"`, { code: 1 });
});

Given("CI runs Green's gate for the repo, and passes on the commit Green pushes", function () {
  state(this).ci = { first: "success" };
});

Given("CI runs Green's gate for the repo, and its check \"bdd\" fails on the commit Green pushes and passes when it runs again", function () {
  state(this).ci = { first: "failure", rerun: "passes" };
});

Given("CI runs Green's gate for the repo, and its check \"bdd\" fails on the commit Green pushes", function () {
  state(this).ci = { first: "failure" };
});

Given("the cell API refuses the request to run the failed checks again", function () {
  const s = state(this);
  assert.ok(s.ci, "no step set up CI");
  s.ci.rerun = "refused";
});

// Put together here, so no secret scanner takes them for real ones.
const TOKEN = ["ghp", "Zx9Kq4Lm7Np2Rs5Tv8Wy1Ab3Cd6Ef0Gh4Jk"].join("_");
const PASSWORD = "hunter2-correct-horse";
const HEADER = "q7Rw2Xt9Vb4Nc6Mz1Lk8";

Given(/^the repo's test command is "([^"]*)" followed by (a GitHub token|a URL that holds a password|an authorization header)$/, function (test: string, what: string) {
  const s = state(this);
  const [tail, secret]: [string, Secret] = what === "a GitHub token" ? [TOKEN, { value: TOKEN, what: "the GitHub token" }]
    : what === "a URL that holds a password" ? [`https://builder:${PASSWORD}@registry.example.test/npm`, { value: PASSWORD, what: "the URL's password" }]
    : [`-- --header "Authorization: Bearer ${HEADER}"`, { value: HEADER, what: "the header's value" }];
  s.config["commands.test"] = `${test} ${tail}`;
  s.secret = secret;
});

Given("the cell pushes to a URL that holds a GitHub token", function () {
  const s = state(this);
  s.pushUrl = `https://x-access-token:${TOKEN}@github.com/acme/app.git`;
  s.secret = { value: TOKEN, what: "the GitHub token" };
});

Given("GitHub refuses every push of the item's branch", function () {
  state(this).refusePush = true;
});

Given("GitHub refuses every push of the item's branch, with an error that quotes that URL", function () {
  const s = state(this);
  assert.ok(s.pushUrl, "no step gave the URL the cell pushes to");
  s.refusePush = true;
});

// ---- running the cell ----

const quoted = (s: State, name: string) => {
  const c = s.config[name];
  assert.ok(c, `the scenario's config has no ${name}`);
  return c;
};

/** The stand-in for the repo's commands. It starts nothing: the config's bdd.run copies the report the harness's agent laid down. */
function standIn(s: State, h: Harness): Shell {
  const bddRun = quoted(s, "bdd.run");
  const report = (cwd: string, from: string, dry: boolean) => {
    const path = join(h.fixtures, from);
    if (!existsSync(path)) return;
    const body = readFileSync(path, "utf8");
    mkdirSync(join(cwd, "reports"), { recursive: true });
    writeFileSync(join(cwd, "reports", "bdd.ndjson"), dry ? body.replace(/"status":"[A-Z]+"/g, '"status":"SKIPPED"') : body);
  };
  return async (cmd, cwd, limitMs): Promise<ShResult> => {
    const c = s.commands.get(cmd) ?? [...s.commands].find(([name]) => cmd === quoted(s, "commands.test") && cmd.startsWith(name))?.[1] ?? {};
    if (c.startsAt && s.clock !== Date.parse(c.startsAt)) s.faults.push(`"${cmd}" started at ${new Date(s.clock).toISOString()}`);
    await c.during?.();
    s.clock += c.timesOut ? limitMs : c.takesMs ?? 0;
    if (cmd === quoted(s, "bdd.parse")) report(cwd, "parse.ndjson", false);
    else if (cmd.startsWith(bddRun)) report(cwd, "run.ndjson", cmd.includes("--dry-run"));
    const out = c.prints ? `${c.prints}\n` : "";
    return { code: c.code ?? (c.timesOut ? 1 : 0), out, all: out, ...(c.timesOut ? { stopped: true } : {}) };
  };
}

const sdk = (id: number | string, t: string, at: string) => JSON.stringify({
  type: "assistant", timestamp: new Date(at).toISOString(), parent_tool_use_id: null, session_id: "session-pbi-1575", uuid: `pbi-1575-${id}`,
  message: { id: `msg_${id}`, type: "message", role: "assistant", model: "claude-test", content: [{ type: "text", text: t }] },
});

/** Runs the cell at `stage` until its first attempt has ended, or it has died. */
async function runCell(s: State, world: object, stage: StageName): Promise<void> {
  const id = stage.toLowerCase();
  const h = setUp(world, id, stage !== "Specify");
  s.harness = h;
  h.editSop = (sop) => { for (const x of sop.stages) if ("retries" in x || x.id === id) x.retries = 0; };
  h.editConfig = (config) => {
    config.bdd = { parse: quoted(s, "bdd.parse"), run: quoted(s, "bdd.run"), report: "reports/bdd.ndjson" };
    config.commands = { setup: quoted(s, "commands.setup"), test: quoted(s, "commands.test"), lint: quoted(s, "commands.lint") };
  };
  const lines = s.ci ? [`The suite passes. \`ci: bdd\``, ...s.dod] : s.dod.length ? s.dod : ["Typecheck passes. `run: npm run typecheck`"];
  h.dod = lines.map((l) => `- [ ] ${l}\n`).join("");
  h.now = () => new Date(s.clock);
  h.deps = { shell: standIn(s, h) };
  if (s.pushUrl) execFileSync("git", ["remote", "set-url", "--push", "origin", s.pushUrl], { cwd: h.dir });
  if (s.refusePush) {
    const exec: GitExec = async (args, opts) => {
      // Everything but a push goes through git itself.
      if (args[0] !== "push") return promisify(execFile)("git", args, { cwd: opts.cwd, signal: opts.signal, maxBuffer: 64 * 1024 * 1024 });
      const url = s.pushUrl ?? "https://github.com/acme/app.git";
      const stderr = `remote: error: GH013: Repository rule violations found.\nTo ${url}\n ! [remote rejected] HEAD -> ${BRANCH} (push declined due to repository rule violations)\nerror: failed to push some refs to '${url}'\n`;
      throw Object.assign(new Error(`Command failed: git ${args.join(" ")}\n${stderr}`), { code: 1, stderr, stdout: "" });
    };
    h.gitDeps = { exec };
  }

  let said = false;
  h.agent = async (a, base) => {
    const r = await base(a);
    // The attempt's first call is the stage's agent. A later one, such as the Definition of Done's judge, is another.
    const mine = h.stage === id && !said;
    if (!mine) return { ...r, transcript: `${sdk(`later-${h.agentCalls.length}`, r.text, AT)}\n` };
    said = true;
    if (id === "red") {
      mkdirSync(join(a.cwd, "features", "steps"), { recursive: true });
      writeFileSync(join(a.cwd, "features", "steps", "pbi-482.steps.ts"), "// The step definitions of item 482.\n");
    }
    const line = sdk("final", s.finalMessage, new Date(s.clock).toISOString());
    a.onMessage?.(line);
    return { ...r, text: s.finalMessage, transcript: `${line}\n` };
  };

  const dead = () => { if (s.dead) throw new LeaseLost("the cell died"); };
  const record = (route: string, body: Record<string, any>) => h.calls.push({ route, body, at: s.clock });
  const CHECK = "https://github.com/acme/app/actions/runs/";
  const failing = () => s.ci?.first === "failure" && !s.rerun;
  h.apiExtra = {
    async lease() {
      dead();
      record("/lease", {});
      if (s.during) s.during.leases++;
      return { stop: false, restarting: s.over };
    },
    async stage(b: Record<string, any>) {
      dead();
      record("/stage", b);
      if (b.status === "started") h.stage = b.stageId;
      else {
        s.closing.set(`${b.stageId}-${b.attempt}`, b);
        s.over = true;
      }
    },
    async upload(b: { kind: string; stageId: string; attempt: number; body: string }) {
      dead();
      record("/upload-url", { kind: b.kind, stageId: b.stageId, attempt: b.attempt });
      if (b.kind !== "transcript") return;
      if (s.during) s.during.uploads++;
      s.stored.set(`${b.stageId}-${b.attempt}`, b.body);
    },
    async checks(sha: string) {
      dead();
      record("/checks", { sha });
      return failing() ? { status: "failure", failedChecks: [{ name: "bdd", url: `${CHECK}1`, log: null }] } : { status: "success", failedChecks: [] };
    },
    async ciChecks(sha: string) {
      dead();
      record("/ci-checks", { sha });
      if (!s.ci) return null;
      return [{ name: "bdd", conclusion: failing() ? "failure" : "success", url: `${CHECK}${s.rerun ? 2 : 1}` }];
    },
    async rerunFailedChecks(sha: string, checks: string[]) {
      dead();
      record("/rerun-checks", { sha, checks });
      if (s.ci?.rerun !== "passes") throw new Rejected("POST /rerun-checks", 403, "the checks can't be run again");
      s.rerun = true;
    },
  };
  mock.timers.enable({ apis: ["setInterval"] });
  s.mocked = true;
  await runTheCell(world);
}

async function runToEnd(world: object, stage: StageName): Promise<State> {
  const s = state(world);
  assert.equal(stage, s.agentStage, `the scenario set up ${s.agentStage}'s agent`);
  await runCell(s, world, stage);
  assert.ok(s.closing.has(`${stage.toLowerCase()}-1`), `${stage} attempt 1 never ended: ${String(s.harness?.error)}`);
  assert.deepEqual(s.faults, [], "the scenario's Givens didn't come about");
  return s;
}

const closing = (s: State, stage: string) => {
  const r = s.closing.get(`${stage.toLowerCase()}-1`);
  assert.ok(r, `${stage} attempt 1 never ended`);
  return r;
};

When(/^the cell runs (Specify|Red|Green) attempt 1 of item 482 to its end$/, long, async function (stage: StageName) {
  await runToEnd(this, stage);
});

When("the cell runs Green attempt 1 of item 482 to its end, with its gate in the cell", long, async function () {
  const s = state(this);
  assert.ok(!s.ci, "CI runs Green's gate here");
  await runToEnd(this, "Green");
});

When(/^the cell runs (Specify|Red) attempt 1 of item 482 to its end, and the attempt passes$/, long, async function (stage: StageName) {
  const s = await runToEnd(this, stage);
  const r = closing(s, stage);
  assert.equal(r.status, "passed", `${stage} attempt 1 ended ${r.status}: ${r.failureReason ?? r.message}`);
});

// ---- a cell that dies ----

Given("Green's agent commits the change for item 482 and finishes, and the cell has uploaded all its messages", function () {
  const s = state(this);
  agentEnds(this, "Green");
  // The gate's first command runs after the agent's last message, so an upload while it runs carries every one.
  command(this, quoted(s, "bdd.run"), {
    during: async () => {
      mock.timers.tick(TRANSCRIPT_UPLOAD_MS);
      await settle();
      if (!s.stored.get("green-1")?.includes(s.finalMessage)) s.faults.push("no upload carried the agent's final message");
    },
  });
});

Given("{string} has started in Green attempt 1 and is still running", long, async function (name: string) {
  const s = state(this);
  const begun = new Promise<void>((begin) => {
    command(this, name, {
      during: () => new Promise<void>((release) => {
        s.release = release;
        begin();
      }),
    });
  });
  s.running = runCell(s, this, "Green");
  const ended = s.running.then(() => { if (!s.dead) throw new Error(`the cell ended before "${name}" ran: ${String(s.harness?.error)}`); });
  await Promise.race([begun, ended]);
  ended.catch(() => {});
  assert.deepEqual(s.faults, [], "the scenario's Givens didn't come about");
});

When("the next upload of the transcript so far is made, with no new message from the agent", async function () {
  mock.timers.tick(TRANSCRIPT_UPLOAD_MS);
  await settle();
});

/** Ends the cell with nothing it sends afterwards arriving, and waits until its run is over in this process. */
async function die(s: State): Promise<void> {
  s.dead = true;
  s.release?.();
  await s.running;
  s.running = undefined;
}

When("the cell dies before {string} ends", long, async function (_name: string) {
  const s = state(this);
  assert.ok(s.running, "the cell isn't running");
  await die(s);
});

// ---- reading the stored transcript ----

type Line = { at: number; step: StepLine | null; raw: string; says: string | null };

function linesOf(jsonl: string): Line[] {
  return jsonl.split("\n").filter((l) => l.trim()).map((raw, at) => {
    const m = JSON.parse(raw) as { type?: unknown; message?: { content?: { text?: unknown }[] } };
    const said = m.type === "assistant" ? m.message?.content?.map((b) => b.text).join("") ?? "" : null;
    return { at, raw, step: m.type === STEP_TYPE ? (m as unknown as StepLine) : null, says: said };
  });
}

const show = (ls: Line[]) => ls.map((l) => `  ${l.step ? l.raw : l.says === null ? l.raw.slice(0, 120) : `message: ${l.says.slice(0, 80)}`}`).join("\n") || "  nothing";

/** The lines of the attempt's stored transcript. */
function transcript(s: State): Line[] {
  assert.ok(s.agentStage, "the scenario set up no agent");
  const body = s.stored.get(`${s.agentStage.toLowerCase()}-1`);
  assert.ok(body !== undefined, `no transcript of ${s.agentStage} attempt 1 is stored`);
  return linesOf(body);
}

function afterMessage(ls: Line[], message: string): Line[] {
  const i = ls.findIndex((l) => l.says === message);
  assert.ok(i >= 0, `the stored transcript doesn't hold the message "${message}":\n${show(ls)}`);
  return ls.slice(i + 1);
}

const steps = (ls: Line[]) => ls.filter((l): l is Line & { step: StepLine } => l.step !== null);

/** The first start entry a step matching `is` has in `ls`, and its end entry, which must follow it. */
function pair(ls: Line[], is: (e: StepLine) => boolean, what: string): { start: Line & { step: StepStart }; end: Line & { step: StepEnd } } {
  const start = steps(ls).find((l) => l.step.event === "start" && is(l.step)) as (Line & { step: StepStart }) | undefined;
  assert.ok(start, `the stored transcript holds no start entry for ${what}:\n${show(ls)}`);
  const end = steps(ls).find((l) => l.at > start.at && l.step.event === "end" && l.step.id === start.step.id) as (Line & { step: StepEnd }) | undefined;
  assert.ok(end, `the stored transcript holds no end entry for ${what} after its start entry:\n${show(ls)}`);
  assert.ok(is(end.step), `the end entry of ${what} names another step: ${end.raw}`);
  return { start, end };
}

const kindIs = (kind: StepKind) => (e: StepLine) => e.kind === kind;
const commandIs = (name: string) => (e: StepLine) => e.kind === "command" && e.name === name;
const isRerun = (e: StepLine) => e.kind === "request" && /\/rerun-checks\b/.test(e.name);
const isChecks = (e: StepLine) => e.kind === "request" && /\/(ci-)?checks\b/.test(e.name);

function theEnd(s: State, is: (e: StepLine) => boolean, what: string): StepEnd {
  return pair(transcript(s), is, what).end.step;
}

// ---- Thens: the entries ----

Then("the stored transcript of that attempt holds these step entries, all after the message {string}:", function (message: string, table: DataTable) {
  const ls = transcript(state(this));
  const after = steps(afterMessage(ls, message));
  const before = steps(ls).filter((l) => !after.includes(l));
  const rows = table.hashes();
  let from = 0;
  const found: StepLine[] = [];
  for (const r of rows) {
    const i = after.findIndex((l, k) => k >= from && l.step.event === r.entry && commandIs(r.command)(l.step));
    assert.ok(i >= 0, `after "${message}", the stored transcript holds no ${r.entry} entry for "${r.command}" in the order the scenario gives:\n${show(ls)}`);
    found.push(after[i].step);
    from = i + 1;
  }
  // Each end entry belongs to the start entry of its command listed before it, when the scenario lists one.
  rows.forEach((r, i) => {
    const start = r.entry === "end" ? found.slice(0, i).findLast((e) => e.event === "start" && e.name === r.command) : undefined;
    if (start) assert.equal(found[i].id, start.id, `the end entry for "${r.command}" isn't its start entry's`);
  });
  for (const r of rows) {
    assert.ok(!before.some((l) => commandIs(r.command)(l.step)), `the stored transcript holds an entry for "${r.command}" before the message "${message}":\n${show(ls)}`);
  }
});

Then("the stored transcript of that attempt holds a start entry and then an end entry for the commit, after the message {string}", function (message: string) {
  pair(afterMessage(transcript(state(this)), message), kindIs("commit"), "the commit");
});

Then("it holds a start entry and then an end entry for the push, after the commit's end entry", function () {
  const ls = transcript(state(this));
  const { end } = pair(ls, kindIs("commit"), "the commit");
  pair(ls.slice(end.at + 1), kindIs("branch-push"), "the push");
});

Then("the stored transcript of that attempt holds a start entry and then an end entry that name the request for the commit's CI checks, after the message {string}", function (message: string) {
  pair(afterMessage(transcript(state(this)), message), isChecks, "the request for the commit's CI checks");
});

Then("the stored transcript of that attempt holds a start entry and then an end entry that name the request to run the failed checks again, after the message {string}", function (message: string) {
  pair(afterMessage(transcript(state(this)), message), isRerun, "the request to run the failed checks again");
});

Then("the stored transcript of that attempt holds a start entry and an end entry for {string}, with no other entry between them", function (name: string) {
  const ls = transcript(state(this));
  const { start, end } = pair(ls, commandIs(name), `"${name}"`);
  assert.equal(end.at, start.at + 1, `other lines come between the entries for "${name}":\n${show(ls.slice(start.at, end.at + 1))}`);
});

function noneNames(s: State, what: string, pattern: RegExp): void {
  const named = steps(transcript(s)).filter((l) => pattern.test(l.step.name));
  assert.equal(named.length, 0, `step entries name ${what}:\n${show(named)}`);
}

Then("no step entry in that transcript names a lease renewal", function () {
  noneNames(state(this), "a lease renewal", /\blease\b/i);
});

Then("no step entry in that transcript names a transcript upload", function () {
  noneNames(state(this), "a transcript upload", /upload|transcript/i);
});

Then("the start entry for {string} in that attempt's stored transcript gives the start time {string}", function (name: string, at: string) {
  const { start } = pair(transcript(state(this)), commandIs(name), `"${name}"`);
  assert.equal(Date.parse(start.step.startedAt), Date.parse(at), `the start entry gives ${start.step.startedAt}`);
});

Then("the end entry for {string} gives the end time {string}", function (name: string, at: string) {
  const e = theEnd(state(this), commandIs(name), `"${name}"`);
  assert.equal(Date.parse(e.endedAt), Date.parse(at), `the end entry gives ${e.endedAt}`);
});

function lasted(world: object, name: string, minutes: number): void {
  assert.equal(theEnd(state(world), commandIs(name), `"${name}"`).durationMs, minutes * MIN, `the duration of "${name}", in milliseconds`);
}
Then("the end entry for {string} gives a duration of {int} minutes", function (name: string, minutes: number) { lasted(this, name, minutes); });
Then("the end entry for {string} in that attempt's stored transcript gives a duration of {int} minutes", function (name: string, minutes: number) { lasted(this, name, minutes); });

const saysFailed = (e: StepEnd, what: string) => assert.equal(e.result, "failed", `what the end entry for ${what} says of the step`);

Then(/^the end entry for "([^"]*)" says the step (passed|failed)$/, function (name: string, result: string) {
  assert.equal(theEnd(state(this), commandIs(name), `"${name}"`).result, result, `what the end entry for "${name}" says of the step`);
});

Then("the end entry for {string} in that attempt's stored transcript says the step failed", function (name: string) {
  saysFailed(theEnd(state(this), commandIs(name), `"${name}"`), `"${name}"`);
});

Then("the end entry for the real run in that attempt's stored transcript says the step failed", function () {
  const s = state(this);
  saysFailed(theEnd(s, commandIs(`${quoted(s, "bdd.run")} --tags "@pbi-482"`), "the real run"), "the real run");
});

Then("the end entry for the request to run the failed checks again in that attempt's stored transcript says the step failed", function () {
  saysFailed(theEnd(state(this), isRerun, "the request to run the failed checks again"), "the request to run the failed checks again");
});

Then("the last end entry for the push in that attempt's stored transcript says the step failed", function () {
  const ls = transcript(state(this));
  const last = steps(ls).filter((l) => l.step.kind === "branch-push" && l.step.event === "end").at(-1);
  assert.ok(last, `the stored transcript holds no end entry for the push:\n${show(ls)}`);
  saysFailed(last.step as StepEnd, "the push");
});

// ---- Thens: how the attempt ended ----

Then(/^(Specify|Red|Green) attempt 1 is recorded as (passed|failed)$/, function (stage: string, status: string) {
  const r = closing(state(this), stage);
  assert.equal(r.status, status, `${stage} attempt 1 is recorded as ${r.status}: ${r.failureReason ?? r.message}`);
});

Then("Specify attempt 1 is not recorded as passed", function () {
  assert.notEqual(closing(state(this), "Specify").status, "passed");
});

const reason = (s: State) => String(closing(s, s.agentStage!).failureReason ?? "");

Then("its failure reason says {string}", function (want: string) {
  const why = reason(state(this));
  assert.ok(why.includes(want), `the failure reason doesn't say "${want}": ${why}`);
});

Then("its failure reason says the cell stopped {string} at its time limit", function (name: string) {
  const why = reason(state(this));
  assert.match(why, /the cell stopped .* at its time limit/, `the failure reason: ${why}`);
  assert.ok(why.includes(name), `the failure reason doesn't name "${name}": ${why}`);
});

Then("its failure reason names the CI check {string}", function (check: string) {
  const why = reason(state(this));
  assert.ok(why.includes(`"${check}"`) && /\bCI\b/.test(why), `the failure reason doesn't name the CI check "${check}": ${why}`);
});

// ---- Thens: a dead cell ----

Then("the stored transcript of Green attempt 1 holds the start entry for {string}", function (name: string) {
  const ls = transcript(state(this));
  assert.ok(steps(ls).some((l) => l.step.event === "start" && commandIs(name)(l.step)), `the stored transcript holds no start entry for "${name}":\n${show(ls)}`);
});

Then("it holds no end entry for {string}", function (name: string) {
  const ls = transcript(state(this));
  assert.ok(!steps(ls).some((l) => l.step.event === "end" && commandIs(name)(l.step)), `the stored transcript holds an end entry for "${name}":\n${show(ls)}`);
});

// ---- Thens: credentials ----

Then("the stored transcript of that attempt holds a start entry and an end entry for a command that begins {string}", function (begins: string) {
  pair(transcript(state(this)), (e) => e.kind === "command" && e.name.startsWith(begins), `a command that begins "${begins}"`);
});

Then(/^no step entry in that transcript holds (the GitHub token|the URL's password|the header's value)$/, function (what: string) {
  const s = state(this);
  assert.equal(what, s.secret?.what, "the scenario's credential is another one");
  const holding = steps(transcript(s)).filter((l) => l.raw.includes(s.secret!.value));
  assert.equal(holding.length, 0, `step entries hold ${what}:\n${show(holding)}`);
});

// ---- Givens: a stored transcript ----

let ids = 0;
/** A step's stored lines: its start line, and its end line unless its cell died in it. */
function stepLines(name: string, start: string, ms: number | null, result: string): string[] {
  const head = { type: STEP_TYPE, id: `step-${++ids}`, kind: "command", name } as const;
  const at = Date.parse(start);
  const first: StepStart = { ...head, event: "start", startedAt: new Date(at).toISOString() };
  if (ms === null) return [JSON.stringify(first)];
  assert.ok(result === "passed" || result === "failed", `unknown result "${result}"`);
  const last: StepEnd = { ...head, event: "end", endedAt: new Date(at + ms).toISOString(), durationMs: ms, result };
  return [first, last].map((l) => JSON.stringify(l));
}

const UNIT: Record<string, number> = { h: 3_600_000, m: MIN, s: 1000 };
/** The time a text gives in hours, minutes and seconds, as "7 minutes" or "7m 0s", or null when it gives none. */
function timeIn(t: string): number | null {
  const found = [...t.matchAll(/(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/gi)];
  return found.length ? found.reduce((n, m) => n + Number(m[1]) * UNIT[m[2][0].toLowerCase()], 0) : null;
}

type Row = { step: string; start: string; duration: string; result: string };
const tableLines = (table: DataTable) => (table.hashes() as Row[]).flatMap((r) => stepLines(r.step, r.start, r.duration ? timeIn(r.duration) : null, r.result));

/** A moment before every step's start, so the agent's messages come first. */
const EARLIER = "2027-01-02T08:10:00Z";

Given("the stored transcript of Green attempt 1 of item 482 holds the agent's final message {string}, then these steps:", function (message: string, table: DataTable) {
  state(this).lines = [sdk("final", message, EARLIER), ...tableLines(table)];
});

Given("the stored transcript of Green attempt 1 of item 482 ends with these steps, and its cell died during the last one:", function (table: DataTable) {
  const s = state(this);
  s.attemptStatus = "stopped";
  s.lines = [sdk("final", "The change is in.", EARLIER), ...tableLines(table)];
});

Given("the stored transcript of Green attempt 1 of item 482 holds the message {string}, then the step {string}, then the message {string}", function (first: string, name: string, second: string) {
  state(this).lines = [sdk("first", first, EARLIER), ...stepLines(name, AT, MIN, "passed"), sdk("second", second, "2027-01-02T08:30:00Z")];
});

Given("the stored transcript of Green attempt 1 of item 482 holds the step {string}", function (name: string) {
  state(this).lines = [sdk("final", "The change is in.", EARLIER), ...stepLines(name, AT, MIN, "passed")];
});

Given(/^the stored transcript of Green attempt 1 of item 482 holds ([\d,]+) agent messages, each (\d+) characters long, and then the step "([^"]*)"$/, function (count: string, chars: string, name: string) {
  const many = Number(count.replaceAll(",", ""));
  const messages = Array.from({ length: many }, (_, i) =>
    sdk(i + 1, `Message ${i + 1}. `.padEnd(Number(chars), "x"), new Date(Date.parse("2027-01-02T07:00:00Z") + i * 1000).toISOString()));
  state(this).lines = [...messages, ...stepLines(name, AT, 7 * MIN, "passed")];
});

Given("the stored transcript of Green attempt 1 of item 482 holds a step whose command holds a GitHub token", function () {
  const s = state(this);
  s.secret = { value: TOKEN, what: "the GitHub token" };
  s.lines = [sdk("final", "The change is in.", EARLIER), ...stepLines(`npm test ${TOKEN}`, AT, 7 * MIN, "passed")];
});

const RUN_ID = "00000000-0000-4000-8000-0000000a1575";
const jsonl = (s: State) => {
  assert.ok(s.lines.length, "no transcript is stored");
  return `${s.lines.join("\n")}\n`;
};

// ---- the transcript page ----

const ITEM_ID = "00000000-0000-4000-8000-000000001575";
const REF = `transcripts/${RUN_ID}/green-1.jsonl`;

function itemData(s: State): ItemData {
  const stage: Stage = {
    stage_id: "green", attempt: 1, model: "claude-test", effort: "medium", tokens_in: 100, tokens_out: 10, cost_usd: "0.5", status: s.attemptStatus,
    transcript_ref: REF, started_at: "2027-01-02T07:00:00.000Z", ended_at: "2027-01-02T09:00:00.000Z", restates: [], message: null,
  };
  return {
    item: { id: ITEM_ID, external_id: "482", repo: "acme/app", title: "Item 482", state: "InProgress", held: false },
    run: { sop_version: "v1", config_sha: "c0ffee", scenarios_sha: null, features_lock_sha: null, risk_tier: null, tier_reasons: null, next_stage: "green", pr_number: null, pr_url: null, open: true },
    policies: [], stages: [stage], readiness: [], question: null, criteria: null, scope: null, pending: [], features: [],
    verdicts: [], linkBlobs: true, fixingCi: null, controls: null, startNow: null, moveEnded: null, claim: null, splitInto: [], recheck: null,
  };
}

When("a viewer opens the transcript page of that attempt", long, async function () {
  const s = state(this);
  const body = jsonl(s);
  const call: Call = async (path) => path === `/bff/v1/items/${ITEM_ID}`
    ? new Response(JSON.stringify(itemData(s)), { headers: { "content-type": "application/json" } })
    : path === `/bff/v1/blobs/${REF}` ? new Response(body) : new Response("{}", { status: 404 });
  const api = await load<{ readTranscript(call: Call, id: string, stage: string, attempt: number): Promise<TranscriptData> }>("/src/api.ts");
  const { Transcript } = await load<{ Transcript: ComponentType<TranscriptProps> }>("/src/pages/Transcript.tsx");
  s.page = parse(renderToString(createElement(Transcript, { data: await api.readTranscript(call, ITEM_ID, "green", 1) })));
});

const entries = (s: State): El[] => {
  assert.ok(s.page, "the transcript page never opened");
  return all(s.page).filter((e) => e.attrs["data-entry"] !== undefined);
};
const isStep = (e: El) => e.attrs["data-entry"] === "factory-step";
const slot = (e: El, name: string) => all(e).find((x) => x.attrs["data-slot"] === name);
const slotText = (e: El, name: string) => { const x = slot(e, name); return x ? text(x) : ""; };
const nameOf = (e: El) => slotText(e, "step-name");
const showPage = (s: State) => entries(s).map((e) => `  ${e.attrs["data-entry"]}: ${text(e).slice(0, 160)}`).join("\n");
const startOf = (e: El) => Date.parse(all(e).find((x) => x.tag === "time")?.attrs.datetime ?? "");
const UNFINISHED = /not finished|didn't finish|did not finish|unfinished/i;

function stepOnPage(s: State, name: string): El {
  const e = entries(s).find((x) => isStep(x) && nameOf(x) === name);
  assert.ok(e, `the page shows no factory step "${name}":\n${showPage(s)}`);
  return e;
}

/** Where the page shows the agent's message `message`. */
function messageAt(s: State, message: string): number {
  const i = entries(s).findIndex((e) => e.attrs["data-entry"] === "turn" && text(e).includes(message));
  assert.ok(i >= 0, `the page doesn't show the message "${message}":\n${showPage(s)}`);
  return i;
}

/** Whether an element says it's the factory's, outside the step's own name. */
function saysFactory(e: El): boolean {
  const name = slot(e, "step-name");
  const own = (n: El | string): string => (typeof n === "string" ? n : n === name ? " " : n.children.map(own).join(" "));
  return /\bfactory\b/i.test(own(e));
}

Then("the page shows the step {string} as not finished, with the start time {string}", function (name: string, start: string) {
  const e = stepOnPage(state(this), name);
  assert.match(slotText(e, "step-result"), UNFINISHED, `the step "${name}" reads: ${text(e)}`);
  assert.equal(startOf(e), Date.parse(start), `the step "${name}" doesn't give the start time ${start}: ${text(e)}`);
});

Then("the page shows no duration and neither passed nor failed for the step {string}", function (name: string) {
  const e = stepOnPage(state(this), name);
  assert.equal(slotText(e, "step-duration"), "", `the step "${name}" shows a duration`);
  assert.doesNotMatch(slotText(e, "step-result"), /passed|failed/i);
});

Then("the page shows the step {string} as passed", function (name: string) {
  assert.match(slotText(stepOnPage(state(this), name), "step-result"), /^passed$/i);
});

Then("the page shows these steps in this order, after the message {string}:", function (message: string, table: DataTable) {
  const s = state(this);
  const shown = entries(s).slice(messageAt(s, message) + 1).filter(isStep).map((e) => ({
    step: nameOf(e), start: startOf(e), duration: timeIn(slotText(e, "step-duration")), result: slotText(e, "step-result").toLowerCase(),
  }));
  assert.deepEqual(shown, (table.hashes() as Row[]).map((r) => ({ step: r.step, start: Date.parse(r.start), duration: timeIn(r.duration), result: r.result })),
    `the page's entries:\n${showPage(s)}`);
});

Then("each of those steps is marked as the factory's step", function () {
  const s = state(this);
  const shown = entries(s).filter(isStep);
  assert.ok(shown.length, `the page shows no factory step:\n${showPage(s)}`);
  for (const e of shown) assert.ok(saysFactory(e), `the step doesn't say it's the factory's: ${text(e)}`);
});

Then("none of those steps is shown as the agent's message", function () {
  const s = state(this);
  const names = entries(s).filter(isStep).map(nameOf);
  const turns = entries(s).filter((e) => e.attrs["data-entry"] === "turn");
  for (const t of turns) for (const n of names) assert.ok(!text(t).includes(n), `an agent's turn shows the step "${n}": ${text(t)}`);
  for (const e of entries(s).filter(isStep)) for (let p = e.parent; p; p = p.parent) assert.notEqual(p.attrs["data-entry"], "turn", "a step is inside an agent's turn");
});

Then("the message {string} isn't marked as the factory's step", function (message: string) {
  const s = state(this);
  assert.ok(!saysFactory(entries(s)[messageAt(s, message)]), `the message "${message}" is marked as the factory's`);
});

Then("the page shows, in order, the message {string}, the factory's step {string} and the message {string}", function (first: string, name: string, second: string) {
  const s = state(this);
  const at = entries(s).indexOf(stepOnPage(s, name));
  assert.ok(messageAt(s, first) < at && at < messageAt(s, second), `the page shows them in another order:\n${showPage(s)}`);
});

Then("the page shows the factory's step {string} as text", function (name: string) {
  stepOnPage(state(this), name);
});

Then("the page has no bold element that came from the step's name", function () {
  const s = state(this);
  assert.ok(s.page, "the transcript page never opened");
  const bold = all(s.page).filter((e) => (e.tag === "b" || e.tag === "strong") && text(e) === "bold");
  assert.equal(bold.length, 0, "the step's name was drawn as markup");
});

// ---- the Retro's digest ----

When("the factory builds the Retro's prompt for item 482", long, async function () {
  const s = state(this);
  const body = jsonl(s);
  assert.ok(await testDb(), "src/store/test-db.ts doesn't exist");
  const { pool } = need();
  const one = async (sql: string, args: unknown[]) => (await pool.query<{ id: string }>(sql, args)).rows[0].id;
  const source = await one("insert into backlog_source (adapter, url) values ('fake', 'test:pbi-1575:' || gen_random_uuid()) returning id", []);
  const item = await one("insert into item (source_id, external_id, title, state) values ($1, '482', 'Item 482', 'Done') returning id", [source]);
  const run = await one("insert into run (item_id, run_number, config_sha, sop_version, scenarios_sha, branch) values ($1, 1, 'pinned', 'default@1', 'scen', $2) returning id", [item, BRANCH]);
  const ref = `transcripts/${run}/green-1.jsonl`;
  await pool.query(
    "insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at, message, transcript_ref) values ($1, 'green', 1, $2, '2027-01-02T07:00:00Z', '2027-01-02T09:00:00Z', 'Done.', $3)",
    [run, s.attemptStatus, ref]);
  s.prompt = retroPrompt("Item 482", await stageRecords(pool, item, { transcript: async (r) => (r === ref ? body : null) }));
});

type Listed = { at: string | null; kind: string; text: string };

/** The entries of Green attempt 1's digest, as the prompt lists them. */
function digest(s: State): Listed[] {
  assert.ok(s.prompt, "the Retro's prompt was never built");
  const lines = s.prompt.split("\n");
  const at = lines.findIndex((l) => l.includes("Record: green attempt 1 transcript"));
  assert.ok(at >= 0, `the Retro's prompt holds no record of Green attempt 1:\n${s.prompt.slice(0, 2000)}`);
  const out: Listed[] = [];
  for (const l of lines.slice(at + 1)) {
    if (/^ {2}Transcript digest:$/.test(l)) continue;
    const m = /^ {2}- (\S+|no time), ([^:]+): (".*")$/.exec(l);
    if (!m) break;
    out.push({ at: m[1] === "no time" ? null : m[1], kind: m[2], text: JSON.parse(m[3]) as string });
  }
  assert.ok(out.length, "Green attempt 1's record holds no digest");
  return out;
}

const showDigest = (d: Listed[]) => d.slice(-10).map((e) => `  ${e.at}, ${e.kind}: ${e.text.slice(0, 160)}`).join("\n");
const isFactorys = (e: Listed) => /\bfactory\b/i.test(e.kind);

function stepInDigest(s: State, name: string): Listed {
  const d = digest(s);
  const e = d.find((x) => isFactorys(x) && x.text.includes(name));
  assert.ok(e, `the digest holds no factory step "${name}". Its last entries:\n${showDigest(d)}`);
  return e;
}

Then("the digest of Green attempt 1 in that prompt holds these steps in this order, after the message {string}:", function (message: string, table: DataTable) {
  const d = digest(state(this));
  const at = d.findIndex((e) => e.kind === "agent message" && e.text === message);
  assert.ok(at >= 0, `the digest doesn't hold the message "${message}":\n${showDigest(d)}`);
  const rows = table.hashes() as Row[];
  const held = d.slice(at + 1).filter(isFactorys);
  assert.equal(held.length, rows.length, `the digest holds ${held.length} factory steps after the message "${message}", not ${rows.length}:\n${showDigest(d)}`);
  rows.forEach((r, i) => {
    const e = held[i];
    assert.ok(e.text.includes(r.step), `step ${i + 1} isn't "${r.step}": ${e.text}`);
    const rest = e.text.replace(r.step, "");
    assert.equal(Date.parse(e.at ?? ""), Date.parse(r.start), `the start time of "${r.step}"`);
    assert.equal(timeIn(rest), timeIn(r.duration), `the duration of "${r.step}": ${e.text}`);
    assert.match(rest, new RegExp(`\\b${r.result}\\b`, "i"), `the result of "${r.step}"`);
  });
});

Then("the digest gives each of those steps as the factory's step, not as an agent message or a tool call", function () {
  const d = digest(state(this));
  const named = d.filter((e) => /npm (test|run lint)/.test(e.text));
  assert.ok(named.length, `the digest names no step:\n${showDigest(d)}`);
  for (const e of named) assert.ok(isFactorys(e) && !/agent|tool/i.test(e.kind), `the digest gives a step as ${e.kind}: ${e.text}`);
});

Then("the digest of Green attempt 1 in that prompt says the step {string} started at {string} and didn't finish", function (name: string, start: string) {
  const e = stepInDigest(state(this), name);
  assert.equal(Date.parse(e.at ?? ""), Date.parse(start), `the start time of "${name}"`);
  assert.match(e.text.replace(name, ""), UNFINISHED, `the digest doesn't say "${name}" didn't finish: ${e.text}`);
});

Then("the digest of Green attempt 1 in that prompt holds the step {string}", function (name: string) {
  stepInDigest(state(this), name);
});

Then("that digest is no longer than the digest's size limit", function () {
  const size = digestSize(digest(state(this)) as DigestEntry[]);
  assert.ok(size <= TRANSCRIPT_DIGEST_LIMIT, `the digest takes ${size} characters, over its limit of ${TRANSCRIPT_DIGEST_LIMIT}`);
});

Then("the digest of Green attempt 1 in that prompt holds that step, with {string} in place of the token", function (removed: string) {
  stepInDigest(state(this), `npm test ${removed}`);
});

Then("the GitHub token appears nowhere in that prompt", function () {
  const s = state(this);
  assert.ok(s.prompt && s.secret, "the Retro's prompt was never built");
  assert.ok(!s.prompt.includes(s.secret.value), "the Retro's prompt holds the GitHub token");
});

// ---- the worker ----

// The worker's output since it started, read from console.log as #1052's steps read it.
BeforeStep({ tags: "@pbi-1575" }, function ({ pickleStep }) {
  if (pickleStep.text !== "the worker starts") return;
  const s = state(this);
  const out: string[] = [];
  const log = console.log;
  s.output = out;
  s.log = log;
  console.log = (...a: unknown[]) => {
    out.push(...a.map(String).join(" ").split("\n"));
    log(...a);
  };
});

AfterStep({ tags: "@pbi-1575" }, function ({ pickleStep }) {
  const s = state(this);
  if (pickleStep.text !== "the worker starts" || !s.log) return;
  console.log = s.log;
  s.log = null;
});

Then("the worker's output since it started has exactly one line saying cells record the steps they run after a stage's agent finishes", function () {
  const out = state(this).output;
  assert.ok(out, "the worker never started");
  const saying = out.filter((l) => /\bcells?\b/i.test(l) && /\brecords?\b/i.test(l) && /\bsteps?\b/i.test(l) && /\bagent\b.*\bfinish/i.test(l));
  assert.equal(saying.length, 1, `the worker printed ${saying.length} lines saying cells record the steps they run after a stage's agent finishes:\n${out.join("\n")}`);
});
