// Step definitions for features/pbi-522-stopped-green-hands-on-its-findings.feature.
//
// Every scenario runs PBI 18's engine harness ("a run for item 482 whose scenarios were signed off") from Green: a real
// temporary git repo, a recording cell API that stands in for the control plane, and a scripted agent. The Givens write
// Green attempt 1's script, the test runs it starts in the background and the messages it writes, and the cell runs it.
//
// The test runs are stand-ins inside the engine's `shell`: one writes its output, to the cell or to the file its command
// redirects to, and then ends, or keeps going until the cell stops it. Every other command goes to the engine's own `sh`.
// The agent waits for its finished runs to end, reads none of them, and only then does the attempt end, by the scenario's
// cause. Nothing waits on real time: `setInterval` is mocked, so the cell renews its lease, which brings an operator's
// stop, and checks the stage's time limit only when the script ticks it, and the cell's clock moves only when told to.
//
// The handoff "saved on the item" is the `handoff` of attempt 1's closing `/stage` report (src/cell/green-handoff.ts). A
// later claim gets it back in its context as `greenHandoff`, as the control plane would hand it on. An artifact is what
// the cell stored with `storeArtifact`, by the link the fake control plane answered.
import { Given, Then, When } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { mock } from "node:test";
import { runTheCell, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { sh, type OnOutput, type ShResult } from "../../src/cell/engine.ts";
import { HANDOFF_OUTPUT_LIMIT, handoffText, type GreenHandoff, type HandoffRun } from "../../src/cell/green-handoff.ts";
import { timeoutMinutes } from "../../src/config/sop.ts";

const long = { timeout: 180_000 };
const T0 = Date.parse("2026-12-01T09:00:00Z");
/** The engine's lease renewal interval, which an operator's stop arrives by. */
const RENEW_MS = 60_000;
const FULL_RUN = "npm run bdd";
const TEST_RUN = "npm test";

type Cause = "an operator's stop" | "the stage's time limit" | "a usage limit" | "a failed call to its agent" | "its own failure";
/** One background run of attempt 1: what it writes, where, and its exit status, or null while it's still going at the stop. */
type Run = { command: string; file: string | null; output: string; exit: number | null; started: boolean; ended: boolean };
type Ctx = {
  runs: Run[];
  /** The messages attempt 1's agent writes, in order. */
  messages: string[];
  cause: Cause | null;
  clock: number;
  /** What the control plane answers each lease renewal. */
  lease: { stop: boolean; restarting?: boolean };
  /** True while an agent call is going: the cell's clock stands still, so no wait on it ends. */
  calling: boolean;
  limitMinutes: number | null;
  /** Attempt 1's first call is over, and its next call only hears its runs' results. */
  heardResults: boolean;
  /** Each Green attempt's brief, by its number. */
  briefs: Map<number, string>;
  /** What the cell stored as artifacts, by link. */
  artifacts: Map<string, string>;
};

function cell(world: object): CellCtx {
  const c = (world as { pbi18?: CellCtx }).pbi18;
  assert.ok(c, "no run was set up");
  return c;
}

function x(world: object): Ctx {
  const w = world as { pbi522?: Ctx };
  w.pbi522 ??= { runs: [], messages: [], cause: null, clock: T0, lease: { stop: false }, calling: false, limitMinutes: null,
    heardResults: false, briefs: new Map(), artifacts: new Map() };
  return w.pbi522;
}

// ---- the run ----

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise<void>((r) => setImmediate(r));
};

/** The engine's `shell`: the script's runs are stand-ins, and every other command runs as the cell runs it. */
function shell(me: Ctx) {
  return async (command: string, cwd: string, limitMs: number, signal?: AbortSignal, onOutput?: OnOutput): Promise<ShResult> => {
    const r = me.runs.find((q) => !q.started && command.includes(q.command));
    if (!r) return sh(command, cwd, limitMs, signal, onOutput);
    r.started = true;
    if (r.file !== null) writeFileSync(r.file, r.output);
    else if (r.output) onOutput?.("stdout", r.output);
    const all = r.file === null ? r.output : "";
    if (r.exit === null) {
      // As sh answers for a command its signal stopped: killed, so it exits 1, and not at its time limit.
      await new Promise<void>((done) => {
        if (signal?.aborted) done();
        else signal?.addEventListener("abort", () => done(), { once: true });
      });
    }
    r.ended = true;
    return { code: r.exit ?? 1, out: all.slice(-2000), all, stopped: false };
  };
}

/** An agent's message as the SDK gives it, as one transcript line. */
const messageLine = (text: string) => JSON.stringify({ type: "assistant", parent_tool_use_id: null, message: { role: "assistant", content: [{ type: "text", text }] } });

/** The operator's stop: the control plane answers the cell's next lease renewal with it, in the middle of the call. */
async function operatorStops(me: Ctx, a: any): Promise<void> {
  me.lease = { stop: true };
  mock.timers.tick(RENEW_MS);
  await flush();
  assert.ok(a.signal.aborted, "the operator's stop never reached the agent's call");
}

/** Green's agent: attempt 1 follows the script, and a later attempt is stopped once the cell has briefed it. */
function agent(me: Ctx, c: CellCtx) {
  return async (a: any, base: (a: any) => Promise<any>): Promise<any> => {
    if (c.stage !== "green" || a.mode === "judge") return base(a);
    const attempt = c.calls.filter((q) => q.route === "/stage" && q.body.stageId === "green" && q.body.status === "started").at(-1)!.body.attempt as number;
    if (!me.briefs.has(attempt)) me.briefs.set(attempt, a.prompt);
    const said = { ok: true, text: "", costUsd: 0.5, tokensIn: 10, tokensOut: 5, model: a.model, limit: null, usage: null, transcript: "" };
    me.calling = true;
    try {
      if (attempt > 1) {
        await operatorStops(me, a);
        return { ...said, ok: false };
      }
      const write = (messages: string[]) => {
        for (const m of messages) {
          a.onMessage?.(messageLine(m));
          said.transcript += `${messageLine(m)}\n`;
        }
      };
      if (me.heardResults) {
        write(me.messages);
        return { ...said, text: me.messages.at(-1) ?? "" };
      }
      for (const r of me.runs) {
        a.backgroundRun(r.command, a.cwd);
        await flush();
        assert.ok(r.started, `the cell never ran "${r.command}"`);
        assert.equal(r.ended, r.exit !== null, `"${r.command}" ${r.ended ? "ended" : "is still going"} before the attempt does`);
      }
      if (me.cause === "its own failure") {
        // The agent ends its turn with work it hasn't committed, which fails the attempt. Its session first goes on with
        // its runs' results, and writes the script's messages then.
        writeFileSync(join(a.cwd, "app.txt"), "half done\n");
        if (me.runs.length) {
          me.heardResults = true;
          return { ...said, sessionId: "green-1" };
        }
        write(me.messages);
        return { ...said, text: me.messages.at(-1) ?? "" };
      }
      write(me.messages);
      if (me.cause === "an operator's stop") await operatorStops(me, a);
      else if (me.cause === "the stage's time limit") {
        assert.ok(me.limitMinutes, "Green has no time limit");
        me.clock += me.limitMinutes * 60_000;
        mock.timers.tick(RENEW_MS);
        await flush();
        assert.ok(a.signal.aborted, "the stage's time limit never reached the agent's call");
      } else if (me.cause === "a usage limit") return { ...said, ok: false, text: "Claude AI usage limit reached", limit: { resetsAt: Math.floor(me.clock / 1000) + 3600 } };
      else if (me.cause === "a failed call to its agent") throw new Error("the agent's process died");
      return { ...said, ok: false };
    } finally {
      me.calling = false;
    }
  };
}

/** Runs one claim of the run from Green. */
async function claim(world: object): Promise<void> {
  const me = x(world);
  const c = cell(world);
  c.nextStage = "green";
  c.now = () => new Date(me.clock);
  c.sleep = (ms: number) => {
    if (me.calling) return new Promise<void>(() => {});
    me.clock += ms;
    return Promise.resolve();
  };
  c.editSop = (sop) => { me.limitMinutes = timeoutMinutes(sop.stages.find((s: { id: string }) => s.id === "green")); };
  c.agent = agent(me, c);
  c.deps = { shell: shell(me) };
  c.apiExtra = {
    async lease() {
      c.calls.push({ route: "/lease", body: {}, at: me.clock });
      return me.lease;
    },
    async storeArtifact(b: { stageId: string; attempt: number; name: string; body: string }) {
      const url = `https://factory.test/items/482/artifacts/${me.artifacts.size + 1}/${encodeURIComponent(b.name)}`;
      me.artifacts.set(url, b.body);
      return { url };
    },
  };
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    await runTheCell(world);
  } finally {
    mock.timers.reset();
  }
}

const reports = (c: CellCtx) => [...(c.earlierCalls ?? []), ...c.calls].filter((q) => q.route === "/stage" && q.body.stageId === "green").map((q) => q.body);

/** Attempt 1's closing report. */
function closing(world: object): Record<string, any> {
  const r = reports(cell(world)).find((b) => b.attempt === 1 && b.status !== "started");
  const error = cell(world).error;
  assert.ok(r, `Green attempt 1 never ended${error ? `: ${error instanceof Error ? error.stack : String(error)}` : ""}`);
  return r;
}

async function endAttempt1(world: object, cause: Cause): Promise<void> {
  const me = x(world);
  assert.equal(me.briefs.size, 0, "Green attempt 1 already ran");
  me.cause = cause;
  await claim(world);
  const status = closing(world).status;
  assert.equal(status, cause === "an operator's stop" ? "stopped" : "failed", `Green attempt 1 ended ${status}`);
}

/** The next claim of the run, in a fresh checkout, with the context the control plane makes of attempt 1's closing report. */
async function laterClaim(world: object): Promise<void> {
  const me = x(world);
  const c = cell(world);
  const last = closing(world);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: c.dir, stdio: "ignore" });
  git("fetch", "-q", "origin");
  git("reset", "-q", "--hard", "@{upstream}");
  git("clean", "-fdq");
  c.earlierCalls = [...(c.earlierCalls ?? []), ...c.calls];
  c.calls = [];
  c.stage = "";
  c.error = null;
  c.result = null;
  c.context = { ...c.context, stageAttempts: { green: 1 }, greenHandoff: last.handoff ?? null,
    ...(last.status === "stopped" ? { resume: { stageId: "green", attempt: 1 } } : {}),
    ...(last.retryCarry ? { retry: { stageId: "green", ...last.retryCarry } } : {}) };
  me.lease = { stop: false };
  await claim(world);
}

// ---- Given: attempt 1's runs ----

function start(world: object, command: string, file = false): Run {
  const me = x(world);
  const path = file ? join(cell(world).root, `bdd-full-${me.runs.length + 1}.txt`) : null;
  const r: Run = { command: path === null ? command : `${command} > ${path} 2>&1`, file: path, output: "", exit: null, started: false, ended: false };
  me.runs.push(r);
  return r;
}

function lastRun(world: object): Run {
  const r = x(world).runs.at(-1);
  assert.ok(r, "Green attempt 1's agent started no run");
  return r;
}

const wrote = (r: Run, output: string, exit: number | null) => { Object.assign(r, { output, exit }); };
const lines = (table: DataTable) => table.hashes().map((h) => `${h.line}\n`).join("");

Given("Green attempt 1's agent started a full-scenario run in the background that writes its output to a file outside the checkout", function () {
  start(this, FULL_RUN, true);
});

Given("Green attempt 1's agent started a full-scenario run in the background that writes no file", function () {
  start(this, FULL_RUN);
});

Given("that run wrote these lines to its file and finished:", function (table: DataTable) {
  wrote(lastRun(this), lines(table), 0);
});

Given("that run printed {string} and finished", function (line: string) {
  wrote(lastRun(this), `${line}\n`, 0);
});

Given(/^that run wrote "([^"]*)" to its file and finished(?: with exit status (\d+))?$/, function (line: string, exit: string | null) {
  wrote(lastRun(this), `${line}\n`, Number(exit ?? 0));
});

Given("that run has written {string} to its file and is still going", function (line: string) {
  wrote(lastRun(this), `${line}\n`, null);
});

Given("that run has written nothing and is still going", function () {
  wrote(lastRun(this), "", null);
});

// The scripted agent reads no run's output, so the scenario only needs a finished run it could have read.
Given(/^the agent had not read that (?:file|output)$/, function () {
  assert.notEqual(lastRun(this).exit, null, "the run hasn't finished");
});

Given(/^Green attempt 1's agent started the run "([^"]+)" in the background, which (?:has )?printed "([^"]*)" and (finished|is still going)$/, function (command: string, line: string, how: string) {
  wrote(start(this, command), `${line}\n`, how === "finished" ? 0 : null);
});

Given(/^Green attempt 1's agent started a (full-scenario|test) run in the background that printed "([^"]*)" and finished$/, function (kind: string, line: string) {
  // A run that says a scenario failed, or that a module is missing, exits 1, as the test command would.
  wrote(start(this, kind === "test" ? TEST_RUN : FULL_RUN), `${line}\n`, /\bfailed\b|Cannot find/.test(line) ? 1 : 0);
});

Given("Green attempt 1's agent started a full-scenario run in the background that printed these lines and finished:", function (table: DataTable) {
  wrote(start(this, FULL_RUN), lines(table), 1);
});

/** `head` and `tail` with numbered lines between them, `length` characters in all. */
function filled(head: string, tail: string, length: number): string {
  const room = length - head.length - tail.length;
  let middle = "";
  for (let i = 1; middle.length < room; i++) middle += `progress line ${i}\n`;
  // The last line between them is cut to fit, and still ends its line.
  return `${head}${middle.slice(0, room - 1)}\n${tail}`;
}

Given("Green attempt 1's agent started a full-scenario run in the background whose output is twice the handoff's size limit", function () {
  wrote(start(this, FULL_RUN), filled("", "", 2 * HANDOFF_OUTPUT_LIMIT), null);
});

Given("that output starts with {string}, then says the scenario {string} passed and {string} failed, and ends with {string}", function (first: string, passed: string, failed: string, last: string) {
  const r = lastRun(this);
  wrote(r, filled(`${first}\n${passed} ✔\n${failed} ✖\n2 scenarios (1 failed, 1 passed)\n`, `${last}\n`, r.output.length), null);
});

Given("Green attempt 1's agent started a test run in the background whose output, with no scenario summary, is exactly as long as the handoff's size limit", function () {
  wrote(start(this, TEST_RUN), filled("", "", HANDOFF_OUTPUT_LIMIT), null);
});

Given("that run finished", function () {
  const r = lastRun(this);
  wrote(r, r.output, r.output.includes("✖") ? 1 : 0);
});

Given("Green attempt 1's agent started no background run", function () {
  assert.deepEqual(x(this).runs, []);
});

// ---- Given: what attempt 1's agent wrote ----

Given("the last message Green attempt 1's agent wrote was {string}", function (text: string) {
  x(this).messages = ["Looking at the run's results", text];
});

Given("Green attempt 1's agent wrote {string} and then {string}", function (first: string, second: string) {
  x(this).messages = [first, second];
});

Given("Green attempt 1's agent had written nothing", function () {
  x(this).messages = [];
});

// ---- how attempt 1 ends, and attempt 2 ----

// The attempt fails in the claim the When names, so the claim runs there.
Given("Green attempt 1 ended with status failed", function () {
  x(this).cause = "its own failure";
});

Given("an operator stopped Green attempt 1 before its agent read that output", long, async function () {
  await endAttempt1(this, "an operator's stop");
});

When("an operator stops Green attempt 1", long, async function () {
  await endAttempt1(this, "an operator's stop");
});

When(/^Green attempt 1 is cut short by (an operator's stop|the stage's time limit|a usage limit|a failed call to its agent)$/, long, async function (cause: Cause) {
  await endAttempt1(this, cause);
});

When(/^Green attempt 2 starts on the item in (the same|a later) claim$/, long, async function (which: string) {
  const me = x(this);
  const later = which === "a later";
  if (me.cause === "its own failure") {
    // A claim ends after a failed attempt with retries left while a restart is being prepared (PBI 393).
    if (later) me.lease = { stop: false, restarting: true };
    await endAttempt1(this, "its own failure");
  }
  if (later) await laterClaim(this);
  assert.ok(me.briefs.has(2), `Green attempt 2 never started: ${String(cell(this).error)}`);
});

// ---- Then: the handoff ----

function saved(world: object): GreenHandoff {
  const h = closing(world).handoff as GreenHandoff | undefined;
  assert.ok(h, "no handoff was saved on the item for Green attempt 1");
  assert.equal(h.attempt, 1, "the saved handoff is another attempt's");
  return h;
}

/** The handoff as the next attempt reads it. */
function text(h: GreenHandoff): string {
  const t = handoffText(h);
  assert.ok(t.trim(), "the handoff's text is empty");
  return t;
}

/** The handoff's one run. */
function only(h: GreenHandoff): HandoffRun {
  assert.equal(h.runs.length, 1, `the handoff holds ${h.runs.length} runs, not the one the agent started`);
  return h.runs[0]!;
}

const end = (s: string) => s.replace(/\n+$/, "");

function holdsLine(h: GreenHandoff, line: string): void {
  const r = only(h);
  assert.ok(r.output.split("\n").includes(line), `the run's output in the handoff lacks the line "${line}":\n${r.output}`);
  assert.ok(text(h).includes(line), `the handoff's text lacks the line "${line}":\n${text(h)}`);
}

function holdsNotes(h: GreenHandoff, notes: string): void {
  assert.equal(h.progressNotes, notes);
  assert.ok(text(h).includes(notes), `the handoff's text lacks the progress notes:\n${text(h)}`);
}

function holdsRun(h: GreenHandoff, line: string, command: string, mark: HandoffRun["ended"]): void {
  assert.equal(h.runs.length, 2, `the handoff holds ${h.runs.length} runs`);
  const r = h.runs.find((q) => q.command === command);
  assert.ok(r, `the handoff holds no run of "${command}"`);
  assert.equal(end(r.output), line);
  assert.equal(r.ended, mark);
}

Then("the handoff saved on the item for Green attempt 1 holds every line of that run's output", function () {
  for (const line of end(lastRun(this).output).split("\n")) holdsLine(saved(this), line);
});

Then("the handoff saved on the item for Green attempt 1 holds the output line {string}", function (line: string) {
  holdsLine(saved(this), line);
});

Then(/^that handoff marks the run as (finished|cut off)$/, function (mark: HandoffRun["ended"]) {
  const h = saved(this);
  assert.equal(only(h).ended, mark);
  assert.ok(text(h).includes(mark), `the handoff's text doesn't say the run was ${mark}:\n${text(h)}`);
});

Then("the handoff saved on the item for Green attempt 1 says that run had written no output", function () {
  const h = saved(this);
  assert.equal(only(h).output, "");
  assert.match(text(h), /\bno output\b/i);
});

Then("the handoff saved on the item for Green attempt 1 holds {string} as the output of {string}, marked finished", function (line: string, command: string) {
  holdsRun(saved(this), line, command, "finished");
});

Then("that handoff holds {string} as the output of {string}, marked cut off", function (line: string, command: string) {
  holdsRun(saved(this), line, command, "cut off");
});

const names = (table: DataTable) => table.hashes().map((h) => h.scenario);

Then("the handoff saved on the item for Green attempt 1 lists these scenarios as passed:", function (table: DataTable) {
  const h = saved(this);
  assert.deepEqual(only(h).passed, names(table));
  for (const name of names(table)) assert.ok(text(h).includes(name!), `the handoff's text doesn't name "${name}"`);
});

Then("that handoff lists these scenarios as failed:", function (table: DataTable) {
  const h = saved(this);
  assert.deepEqual(only(h).failed, names(table));
  for (const name of names(table)) assert.ok(text(h).includes(name!), `the handoff's text doesn't name "${name}"`);
});

Then("that handoff lists no scenario as passed or failed", function () {
  const r = only(saved(this));
  assert.deepEqual({ passed: r.passed, failed: r.failed }, { passed: [], failed: [] });
});

Then("the handoff saved on the item for Green attempt 1 holds no more of that run's output than the size limit", function () {
  const r = only(saved(this));
  const held = r.output.length + [...r.passed, ...r.failed].join("").length;
  assert.ok(held <= HANDOFF_OUTPUT_LIMIT, `the handoff holds ${held} characters of the run's output and its scenario summary, over the limit of ${HANDOFF_OUTPUT_LIMIT}`);
});

Then("that handoff lists {string} as passed and {string} as failed", function (passed: string, failed: string) {
  const r = only(saved(this));
  assert.deepEqual({ passed: r.passed, failed: r.failed }, { passed: [passed], failed: [failed] });
});

Then("the output that handoff holds ends with the line {string}", function (line: string) {
  assert.equal(end(only(saved(this)).output).split("\n").at(-1), line);
});

Then("that handoff links to an artifact stored on the item", function () {
  const h = saved(this);
  const link = only(h).artifact;
  assert.ok(link, "the handoff links to no artifact");
  assert.ok(x(this).artifacts.has(link), `no artifact is stored on the item at ${link}`);
  assert.ok(text(h).includes(link), `the handoff's text doesn't hold the link ${link}`);
});

Then("that artifact holds the whole of that run's output, from {string} to {string}", function (first: string, last: string) {
  const body = end(x(this).artifacts.get(only(saved(this)).artifact ?? "") ?? "");
  assert.ok(body.startsWith(`${first}\n`) && body.endsWith(`\n${last}`), "the artifact lacks the output's start or its end");
  assert.ok(body === end(lastRun(this).output), "the artifact isn't the whole of the run's output");
});

Then("the handoff saved on the item for Green attempt 1 holds the whole of that run's output", function () {
  const held = only(saved(this)).output;
  const whole = lastRun(this).output;
  assert.equal(whole.length, HANDOFF_OUTPUT_LIMIT, "the run's output isn't as long as the size limit");
  assert.ok(end(held) === end(whole), `the handoff holds ${held.length} characters of the run's output, not all ${whole.length}`);
});

Then("the handoff saved on the item for Green attempt 1 holds the progress notes {string}", function (notes: string) {
  holdsNotes(saved(this), notes);
});

Then("that handoff holds no run's output", function () {
  assert.deepEqual(saved(this).runs, []);
});

Then("the handoff saved on the item for Green attempt 1 says the attempt left no progress notes", function () {
  const h = saved(this);
  assert.equal(h.progressNotes, null);
  assert.match(text(h), /\bno progress notes\b/i);
});

Then("Green attempt 1 ended with status stopped", function () {
  assert.equal(closing(this).status, "stopped");
});

Then("the cell ended without an error", function () {
  const c = cell(this);
  assert.equal(c.error, null, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  assert.equal(c.result, "stopped");
});

// ---- Then: attempt 2's brief ----

/** Attempt 1's handoff, once attempt 2's brief is found to hold it word for word. */
function inBrief(world: object): GreenHandoff {
  const h = saved(world);
  const brief = x(world).briefs.get(2);
  assert.ok(brief !== undefined, "Green attempt 2 got no brief");
  assert.ok(brief.includes(text(h)), `Green attempt 2's brief doesn't hold Green attempt 1's handoff:\n${brief}`);
  return h;
}

Then("Green attempt 2's brief holds Green attempt 1's handoff", function () {
  inBrief(this);
});

Then("the handoff in that brief holds the output line {string}", function (line: string) {
  holdsLine(inBrief(this), line);
});

Then("the handoff in that brief holds the progress notes {string}", function (notes: string) {
  holdsNotes(inBrief(this), notes);
});
