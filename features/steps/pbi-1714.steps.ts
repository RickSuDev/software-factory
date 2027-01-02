// Step definitions for features/pbi-1714-red-ends-with-a-structured-answer.feature.
//
// Every scenario runs PBI 18's engine harness (pbi-18.steps.ts): the real cell engine in a temporary git repo cloned from
// a bare origin, a recording cell API standing in for the control plane, and a fake repo host. On top of it:
//
// - The fake Agent SDK. Each of the cell's agent calls goes through the real `runAgent` (src/agent/run.ts), handed a fake
//   `query`, so what a stage asks of the SDK is read from the options that query got. A session that asked for a
//   structured answer, by `outputFormat`, gets one: the turn's result carries it as `structured_output`, and its text is
//   the answer as JSON, while the agent's last text message is something it said earlier. A session that didn't ask gets
//   the summary alone, as the agent's plain last message. An error result is followed by a throw, as in the real SDK.
// - Two ways a later turn starts. A background task's notification starts one in the same call. The result of a test run
//   the cell took over, which the call's PreToolUse hook hands it, comes as the prompt of a call that resumes the session.
// - The fake shell writes the Cucumber Messages report of bdd.parse, of bdd.run's dry run and of the real bdd.run, whose
//   every expected scenario is red. The test run the cell takes over ends only once the agent's call has.
// - The fake clock: `sleep` moves a number and lets every queued promise run first, so a wait never overtakes a message.
// - The cell stops once the stage after the scenario's starts.
//
// The answer's fields are the item's: `summary`, `couldNotReadResults` and `question`, the last two null for nothing.
import { Before, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runAgent, type AgentArgs, type Send } from "../../src/agent/run.ts";
import { printStartLines } from "../../src/worker/start-lines.ts";
import { endState, runTheCell, setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { plainReport } from "./pbi-820.steps.ts";

const STOP = "pbi-1714: the scenario stops the cell once the stage is over";
const PARSE = "npm run bdd -- --dry-run";
const RUN = `npm run bdd -- --tags "not @local"`;
const REPORT = "reports/bdd.ndjson";
/** The test run Red's agent starts in the background, which the cell takes over. */
const AGENTS_RUN = "npm test -- refund-totals";
const FEATURE = "features/pbi-482.feature";
const STEPS = "features/steps/pbi-482.steps.ts";
const STEPS_TEXT = "// The step definitions Red's agent wrote for item 482.\n";
const PLAIN = "Step definitions are in place; the scenarios fail on their Then.";
const UNREAD = "The last run's output stops after 200 lines.";
const QUESTION = "Name the currency the refund totals use.";
const NO_ANSWER = /\bagent gave no answer the factory could read\b/i;
const long = { timeout: 120_000 };

type Answer = { summary: string; couldNotReadResults: string | null; question: string | null };
/** How one turn of a session ends. */
type Turn =
  | { ends: "answer"; answer: Answer; leaveOut?: "question" }
  /** With a plain message, even when the session asked for an answer in fields. */
  | { ends: "plain"; text: string }
  | { ends: "out of tries" }
  | { ends: "out of turns" };
type Wake = "notice" | "test run";
type Script = { turns: Turn[]; wake: Wake };

type Mine = {
  /** What every attempt's session does, and what one attempt's does in its place. */
  every: Script;
  attempts: Map<number, Script>;
  editsLocked: boolean;
  /** The answer "that answer" means. */
  answer: Answer | null;
  t: number;
  /** Each call that reached the SDK, with the stage it was made for. `brief` is the prompt of one that resumes nothing. */
  sessions: { stage: string; attempt: number; prompt: string; options: Options }[];
  printed: string[] | null;
  line: string | null;
};

const answerOf = (summary: string, more: Partial<Answer> = {}): Answer => ({ summary, couldNotReadResults: null, question: null, ...more });
const ends = (answer: Answer): Turn => ({ ends: "answer", answer });

function mine(world: object): Mine {
  const w = world as { pbi1714?: Mine };
  assert.ok(w.pbi1714, "this isn't a #1714 scenario");
  return w.pbi1714;
}

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

Before({ tags: "@pbi-1714" }, function () {
  (this as { pbi1714?: Mine }).pbi1714 = {
    every: { turns: [ends(answerOf(PLAIN))], wake: "notice" }, attempts: new Map(), editsLocked: false, answer: null,
    t: Date.parse("2027-01-02T09:00:00Z"), sessions: [], printed: null, line: null,
  };
});

// ---- the fake Agent SDK ----

async function promptText(prompt: Parameters<Send>[0]["prompt"]): Promise<string> {
  if (typeof prompt === "string") return prompt;
  for await (const m of prompt) return String(m.message.content);
  return "";
}

/** The messages of one turn, the last its result. `n` counts the session's turns from 1. */
function turnMessages(turn: Turn, n: number, session: string, asked: boolean): Record<string, unknown>[] {
  const say = (text: string) => ({ type: "assistant", parent_tool_use_id: null, message: { id: `${session}-msg-${n}`, role: "assistant",
    content: [{ type: "text", text }], usage: { input_tokens: 10, output_tokens: 5 } } });
  const result = (fields: Record<string, unknown>) => ({ type: "result", is_error: false, duration_ms: 1000, duration_api_ms: 900, num_turns: n,
    total_cost_usd: 0.5 * n, stop_reason: "end_turn", usage: { input_tokens: 10 * n, output_tokens: 5 * n }, permission_denials: [],
    modelUsage: { "claude-test": { inputTokens: 10 * n, outputTokens: 5 * n, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.5 * n } }, ...fields });
  const plain = (text: string) => [say(text), result({ subtype: "success", result: text })];
  const working = say("Committing the step definitions now.");
  if (turn.ends === "out of turns") return [working, result({ subtype: "error_max_turns", is_error: true, errors: ["Reached maximum number of turns (40)"] })];
  if (turn.ends === "plain") return plain(turn.text);
  if (turn.ends === "out of tries") {
    // The SDK only tries for an answer that fits when the session asked for one.
    return asked ? [working, result({ subtype: "error_max_structured_output_retries", is_error: true, errors: ["Failed to provide valid structured output after 5 attempts"] })] : plain(PLAIN);
  }
  if (!asked) return plain(turn.answer.summary);
  const fields: Partial<Answer> = { ...turn.answer };
  if (turn.leaveOut) delete fields[turn.leaveOut];
  return [working, result({ subtype: "success", result: JSON.stringify(fields), structured_output: fields })];
}

/** Starts the agent's test run in the background through the call's own PreToolUse hooks, which hand it to the cell. */
async function startTestRun(options: Options, cwd: string): Promise<void> {
  const input = { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: AGENTS_RUN, run_in_background: true }, tool_use_id: "toolu_run", cwd };
  let taken = false;
  for (const h of (options.hooks?.PreToolUse ?? []).flatMap((m) => m.hooks)) {
    const out = await h(input as unknown as Parameters<typeof h>[0], "toolu_run", { signal: new AbortController().signal });
    taken ||= JSON.stringify(out).includes("The cell runs");
  }
  assert.ok(taken, "the cell didn't take over the test run the agent started in the background");
}

function fakeQuery(m: Mine, script: Script, at: { stage: string; attempt: number; cwd: string }, over: () => void): Send {
  return ({ prompt, options }) => (async function* (): AsyncGenerator<SDKMessage> {
    try {
      m.sessions.push({ stage: at.stage, attempt: at.attempt, prompt: await promptText(prompt), options });
      const session = options.resume ?? `pbi-1714-${at.stage}-${at.attempt}`;
      const asked = options.outputFormat !== undefined;
      let n = 0;
      const sent = (x: Record<string, unknown>) => ({ ...x, session_id: session, uuid: `${session}-${options.resume ? "resumed" : "first"}-${++n}` }) as unknown as SDKMessage;
      yield sent({ type: "system", subtype: "init" });
      const byRun = script.wake === "test run" && script.turns.length > 1;
      const first = options.resume ? script.turns.length - 1 : 0;
      const last = byRun && !options.resume ? 0 : script.turns.length - 1;
      for (let i = first; i <= last; i++) {
        const task = { task_id: `${session}-task-${i}`, tool_use_id: `${session}-tool-${i}` };
        if (i > first) {
          const ended = { ...task, task_id: `${session}-task-${i - 1}`, tool_use_id: `${session}-tool-${i - 1}` };
          yield sent({ type: "system", subtype: "task_notification", ...ended, status: "completed", output_file: "/tmp/task.out", summary: "The background task finished" });
        }
        if (i < last) yield sent({ type: "system", subtype: "task_started", ...task, description: "Build the totals fixture", is_backgrounded: true });
        if (byRun && !options.resume) await startTestRun(options, at.cwd);
        for (const x of turnMessages(script.turns[i]!, i + 1, session, asked)) yield sent(x);
        const how = script.turns[i]!.ends;
        if (how === "out of turns" || (how === "out of tries" && asked)) throw new Error("Claude Code process exited with code 1");
      }
      yield sent({ type: "system", subtype: "session_state_changed", state: "idle" });
    } finally { over(); }
  })();
}

// ---- running a stage ----

/** Runs the cell from `stage` until the next stage starts or the claim ends. */
async function runStage(world: object, stage: string): Promise<void> {
  const m = mine(world);
  const c = cell(world);
  c.nextStage = stage;
  c.now = () => new Date(m.t);
  c.sleep = async (ms: number) => { m.t += ms; await new Promise<void>((res) => setImmediate(res)); };
  c.editConfig = (config) => { config.bdd = { parse: PARSE, run: RUN, report: REPORT }; };
  let callOver: Promise<void> = Promise.resolve();
  c.deps = { ...c.deps, shell: async (command: string, cwd: string) => {
    if (command.includes(AGENTS_RUN)) {
      await callOver;
      const out = "3 tests failed on their assertion\n";
      return { code: 1, out, all: out };
    }
    if (!/^npm run bdd\b/.test(command.trim())) return { code: 0, out: "", all: "" };
    const dry = command.includes("--dry-run");
    const path = join(cwd, REPORT);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, plainReport(c.scenarios.map((s) => ({ ...s, verdict: dry ? "skipped" as const : "red" as const }))));
    return { code: dry ? 0 : 1, out: "the run ended\n", all: "the run ended\n" };
  } };
  let attempt = 0;
  c.agent = async (a: AgentArgs, base) => {
    const r = await base(a);
    const isRed = c.stage === "red" && a.mode === "cell";
    if (isRed && !a.resume) {
      mkdirSync(join(a.cwd, dirname(STEPS)), { recursive: true });
      writeFileSync(join(a.cwd, STEPS), STEPS_TEXT);
      if (m.editsLocked) appendFileSync(join(a.cwd, FEATURE), "\n  # An empty order is held\n");
    }
    const script: Script = isRed ? m.attempts.get(attempt) ?? m.every : { turns: [ends(answerOf(String(r.text)))], wake: "notice" };
    let over = () => {};
    callOver = new Promise<void>((res) => { over = res; });
    return runAgent(a, fakeQuery(m, script, { stage: c.stage, attempt, cwd: a.cwd }, over));
  };
  c.apiExtra = { ...c.apiExtra, async stage(b: Record<string, any>) {
    c.calls.push({ route: "/stage", body: b, at: m.t });
    if (b.status !== "started") return;
    if (b.stageId !== stage) throw new Error(STOP);
    c.stage = b.stageId;
    attempt = b.attempt;
  } };
  await runTheCell(world);
  if (c.error instanceof Error && c.error.message === STOP) c.error = null;
}

function ran(world: object): CellCtx {
  const c = cell(world);
  assert.equal(c.error, null, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  return c;
}

/** The closing report of each Red attempt, in order. */
function redReports(world: object): Record<string, any>[] {
  const reds = ran(world).calls.filter((x) => x.route === "/stage" && x.body.stageId === "red" && x.body.status !== "started").map((x) => x.body);
  assert.ok(reds.length > 0, "Red never ended");
  return reds;
}

function redReport(world: object, attempt: number): Record<string, any> {
  const r = redReports(world).find((x) => x.attempt === attempt);
  assert.ok(r, `Red's attempt ${attempt} never ended`);
  return r;
}

const transitions = (world: object) => ran(world).calls.filter((x) => x.route === "/transition").map((x) => x.body);

function question(world: object): string {
  const blocked = transitions(world).filter((b) => b.event === "blocked").at(-1);
  assert.ok(blocked, "no question was put to the owner");
  return String(blocked.question?.body ?? "");
}

function briefOf(world: object, attempt: number): string {
  ran(world);
  const s = mine(world).sessions.find((x) => x.stage === "red" && x.attempt === attempt && !x.options.resume);
  assert.ok(s, `Red's attempt ${attempt} started no session`);
  return s.prompt;
}

const git = (c: CellCtx, ...args: string[]) => execFileSync("git", ["--git-dir", c.origin, ...args], { encoding: "utf8" });
const pushed = (c: CellCtx, path: string) => git(c, "show", `${c.branch ?? "factory/pbi-482-r1"}:${path}`);

// ---- Given ----

// The Background states what the fakes do unless a later step says otherwise; the run must hold the scenarios they report.
Given("item 482's Red attempts meet every other condition to pass", function () {
  assert.ok(cell(this).scenarios.length > 0, "Red expects no scenario");
  assert.equal(mine(this).editsLocked, false);
});

function answers(world: object, answer: Answer): void {
  const m = mine(world);
  m.answer = answer;
  m.every = { turns: [ends(answer)], wake: "notice" };
}

function thatAnswer(world: object): Answer {
  const a = mine(world).answer;
  assert.ok(a, "no step gave an answer");
  return a;
}

// A summary may hold any character, so this takes the whole of the line rather than {string}.
Given(/^Red's agent answers with the summary "(.*)"$/, function (summary: string) {
  answers(this, answerOf(summary));
});

Given("that answer's question is {string}", function (text: string) {
  thatAnswer(this).question = text;
});

Given("that answer says it couldn't read {string}", function (text: string) {
  thatAnswer(this).couldNotReadResults = text;
});

Given("that answer gives a question with {string}", function (text: string) {
  thatAnswer(this).question = text;
});

Given("that answer names unread results with {string}", function (text: string) {
  thatAnswer(this).couldNotReadResults = text;
});

const askLine = (reason: string) => `${PLAIN}\n\nFEATURE CHANGE: ${FEATURE}: ${reason}`;

Given("Red's agent answers with a summary whose last line asks to change that file because {string}", function (reason: string) {
  answers(this, answerOf(askLine(reason)));
});

Given("Red's agent edits item 482's locked feature file", function () {
  mine(this).editsLocked = true;
});

function firstTurn(world: object, answer: Answer): void {
  mine(world).every = { turns: [ends(answer)], wake: "notice" };
}

Given("the first turn of Red's session ends with an answer that names unread results", function () {
  firstTurn(this, answerOf("The step definitions are written.", { couldNotReadResults: UNREAD }));
});

Given("the first turn of Red's session ends with an answer that gives a question", function () {
  firstTurn(this, answerOf("The step definitions are written.", { question: QUESTION }));
});

Given("the first turn of Red's session ends with an answer that holds only a summary", function () {
  firstTurn(this, answerOf("The step definitions are written."));
});

Given("the first turn of Red's session ends with a summary whose last line asks to change that file because {string}", function (reason: string) {
  firstTurn(this, answerOf(askLine(reason)));
});

Given("the notice that a background task ended starts the last turn of Red's session", function () {
  mine(this).every.wake = "notice";
});

Given("the result of a test run the cell ran for the agent starts the last turn of Red's session", function () {
  mine(this).every.wake = "test run";
});

function lastTurn(world: object, answer: Answer): void {
  const { turns } = mine(world).every;
  assert.equal(turns.length, 1, "no step gave the session's first turn");
  turns.push(ends(answer));
}

Given(/^the last turn ends with the summary "(.*)" and nothing in the other two fields$/, function (summary: string) {
  lastTurn(this, answerOf(summary));
});

Given("the last turn ends with the summary {string} and the question {string}", function (summary: string, text: string) {
  lastTurn(this, answerOf(summary, { question: text }));
});

const WITHOUT_AN_ANSWER: Record<string, () => Turn[]> = {
  "stops after the SDK's last try for an answer that fits": () => [{ ends: "out of tries" }],
  "finishes with a plain message and no answer": () => [{ ends: "plain", text: PLAIN }],
  "runs out of turns before it answers": () => [{ ends: "out of turns" }],
  "finishes with an answer that leaves out the question field": () => [{ ends: "answer", answer: answerOf(PLAIN), leaveOut: "question" }],
  "gives a readable answer in its first turn and none in its last": () => [ends(answerOf(PLAIN)), { ends: "plain", text: PLAIN }],
};

Given(/^every session of Red's agent (stops after|finishes with|runs out of|gives a readable)(.*)$/, function (start: string, rest: string) {
  const turns = WITHOUT_AN_ANSWER[start + rest];
  assert.ok(turns, `no session ends like this: ${start}${rest}`);
  mine(this).every = { turns: turns(), wake: "notice" };
});

Given("the session of Red's attempt {int} finishes with a plain message and no answer", function (attempt: number) {
  mine(this).attempts.set(attempt, { turns: [{ ends: "plain", text: PLAIN }], wake: "notice" });
});

Given("in attempt {int} Red's agent answers with the summary {string}", function (attempt: number, summary: string) {
  mine(this).attempts.set(attempt, { turns: [ends(answerOf(summary))], wake: "notice" });
});

// ---- When ----

When("item 482's Red stage runs", long, async function () {
  await runStage(this, "red");
});

When("the factory starts a session of the stage {string} for item 482", long, async function (stage: string) {
  // The Background's run is signed off, and Understand and Specify run before that.
  if (stage === "understand" || stage === "specify") {
    rmSync(cell(this).root, { recursive: true, force: true });
    setUp(this, stage, false);
  }
  const c = cell(this);
  if (stage === "address" || stage === "pr-review") c.prNumber = 7;
  if (stage === "address") c.trusted.push({ author: "owner", body: "Please name the currency." });
  await runStage(this, stage);
});

When("the worker prints the lines it gives as it starts", long, async function () {
  const lines: string[] = [];
  await printStartLines(undefined, { log: (l) => lines.push(l), error: () => {} });
  mine(this).printed = lines;
});

// ---- Then: the attempts ----

Then("item 482's Red stage passes on attempt {int}", function (attempt: number) {
  const reds = redReports(this).map((r) => `${r.attempt} ${r.status}`);
  assert.equal(reds.at(-1), `${attempt} passed`, `Red's attempts ended: ${reds.join(", ")}`);
});

Then("no Red attempt of item 482 passes", function () {
  assert.deepEqual(redReports(this).filter((r) => r.status === "passed").map((r) => r.attempt), [], "a Red attempt passed");
});

Then("Red's attempt {int} is recorded as failed", function (attempt: number) {
  assert.equal(redReport(this, attempt).status, "failed");
});

Then(/^the message kept for Red's attempt (\d+) ends with "(.*)"$/, function (attempt: string, text: string) {
  const message = String(redReport(this, Number(attempt)).message ?? "");
  assert.ok(message.endsWith(text), `the message kept is: ${message}`);
});

Then("a finding of item 482's Red stage says the agent gave no answer the factory could read", function () {
  const findings = question(this).split("\n").filter((l) => l.startsWith("- "));
  assert.ok(findings.some((f) => NO_ANSWER.test(f)), `no finding says so: ${JSON.stringify(findings)}`);
});

// ---- Then: the owner ----

Then("item 482's owner is asked nothing", function () {
  assert.deepEqual(transitions(this).filter((b) => b.question || b.featureChange || b.event === "blocked"), [], "the owner was asked something");
});

Then(/^item 482 waits in Needs input after (\d+) Red attempts?$/, function (n: string) {
  assert.equal(redReports(this).length, Number(n), "the number of Red attempts");
  assert.equal(endState(cell(this)), "NeedsInput");
});

Then("the question put to item 482's owner holds {string}", function (text: string) {
  const body = question(this);
  assert.ok(body.includes(text), `the question doesn't hold "${text}": ${body}`);
});

Then("the question put to item 482's owner says the edit to the locked feature file was undone", function () {
  const body = question(this);
  assert.ok(body.split("\n").some((l) => l.includes(FEATURE) && /\b(undid|undone)\b/.test(l)), `the question doesn't say so: ${body}`);
});

Then("item 482's owner is asked to approve the change to that file, with the reason {string}", function (reason: string) {
  const asked = transitions(this).filter((b) => b.event === "feature_change_requested");
  assert.equal(asked.length, 1, "the number of feature change requests");
  assert.deepEqual(asked[0]!.featureChange.map((f: { path: string; reason: string }) => [f.path, f.reason]), [[FEATURE, reason]]);
});

// ---- Then: the pushed branch ----

Then("the step definitions Red's agent wrote are on item 482's pushed branch", function () {
  const c = ran(this);
  assert.ok(git(c, "ls-tree", "-r", "--name-only", c.branch ?? "factory/pbi-482-r1").split("\n").includes(STEPS), "the pushed branch lacks them");
  assert.equal(pushed(c, STEPS), STEPS_TEXT);
});

Then("item 482's locked feature file on the pushed branch is as it was signed off", function () {
  const c = ran(this);
  assert.equal(pushed(c, FEATURE), git(c, "show", `${c.lockSha}:${FEATURE}`));
});

// ---- Then: Red's brief ----

Then("the brief of Red's attempt {int} asks for a summary, for what the agent couldn't read of the run's results, and for the one question it needs answered", function (attempt: number) {
  const text = briefOf(this, attempt);
  for (const field of ["summary", "couldNotReadResults", "question"]) assert.match(text, new RegExp(`\\b${field}\\b`), `the brief doesn't ask for ${field}`);
});

Then("the brief of Red's attempt {int} says to leave the last two empty when there is nothing to say", function (attempt: number) {
  const parts = briefOf(this, attempt).split(/\n\s*\n/);
  assert.ok(parts.some((p) => /\bcouldNotReadResults\b/.test(p) && /\bquestion\b/.test(p) && /\b(null|empty)\b/i.test(p)), "the brief doesn't say so");
});

Then("the brief of Red's attempt {int} doesn't ask for a line that starts {string}", function (attempt: number, start: string) {
  assert.ok(!briefOf(this, attempt).includes(start), `the brief names ${start}`);
});

Then("the brief of Red's attempt {int} says the agent gave no answer the factory could read", function (attempt: number) {
  assert.match(briefOf(this, attempt), NO_ANSWER);
});

// ---- Then: what the SDK was asked ----

Then("that session reached the SDK", function () {
  const c = ran(this);
  assert.ok(mine(this).sessions.some((s) => s.stage === c.nextStage), `no session of ${c.nextStage} reached the SDK`);
});

Then("it asked the SDK for no structured answer", function () {
  for (const s of mine(this).sessions) assert.equal(s.options.outputFormat, undefined, `a session of ${s.stage} asked for one`);
});

/** What a field's JSON Schema lets it hold, whether it's written as a list of types or as alternatives. */
function holds(schema: any): string[] {
  const alternatives = schema?.anyOf ?? schema?.oneOf;
  if (alternatives) return alternatives.flatMap(holds).sort();
  return [schema?.type].flat().map(String).sort();
}

Then("it asked the SDK for an answer with exactly these fields, each of them required:", function (table: DataTable) {
  const format = mine(this).sessions.find((s) => s.stage === "red")?.options.outputFormat;
  assert.ok(format, "Red's session asked for no structured answer");
  assert.equal(format.type, "json_schema");
  const names: Record<string, string> = { "the summary": "summary", "what it couldn't read of the run's results": "couldNotReadResults", "the question for the owner": "question" };
  const types: Record<string, string[]> = { text: ["string"], "text or nothing": ["null", "string"] };
  const want = Object.fromEntries(table.hashes().map((r) => [names[r.field!]!, types[r["may hold"]!]!]));
  const schema = format.schema as { type?: string; properties?: Record<string, unknown>; required?: string[] };
  assert.equal(schema.type, "object");
  assert.deepEqual(Object.fromEntries(Object.entries(schema.properties ?? {}).map(([k, v]) => [k, holds(v)])), want);
  assert.deepEqual([...(schema.required ?? [])].sort(), Object.keys(want).sort());
});

// ---- Then: the start line ----

Then("exactly one of those lines ends with {string}", function (end: string) {
  const m = mine(this);
  const found = (m.printed ?? []).filter((l) => l.endsWith(end));
  assert.equal(found.length, 1, `${found.length} of the worker's lines end with ${end}`);
  m.line = found[0]!;
});

Then("that line says Red's agent ends with a structured answer", function () {
  assert.match(mine(this).line ?? "", /\bRed's agent ends\b.*\bstructured answer\b/i);
});
