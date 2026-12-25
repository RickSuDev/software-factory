// Step definitions for features/pbi-842-agent-session-input-stays-open-after-first-result.feature.
//
// The scenarios drive the real runAgent (src/agent/run.ts), the cell's agent call, with the AgentArgs a cell's stage
// passes it: cell mode, and a `backgroundRun` hand, so agentOptions gives the call the cell's own PreToolUse hook on
// Bash. In place of the Agent SDK's `query`, runAgent is given a fake session (`send`) that plays out the turns each
// scenario names, as Claude Code's process does, on no real clock:
//
// - The session's input. The SDK closes the input of a call whose prompt is a string once the first result comes, so a
//   string prompt's input closes right after the first turn's result. A prompt that is an async iterable of user
//   messages stays open until the iterable ends, which the fake reads as the cell closing it. The fake records how many
//   results it had sent when the input closed.
// - Each tool call goes through the cell as Claude Code's does while the input is open: each PreToolUse hook in the
//   options whose matcher fits the tool is called with the call's input, and what it saw is recorded. A hook's deny is
//   the tool's result, with its reason. A call the hooks let through runs: Bash records the command it ran, its input as
//   the hook's `updatedInput` leaves it, Read gives the file's contents from this repo. Once the input is closed no hook
//   can be asked, and the call comes back cancelled, with Claude Code's "The user doesn't want to take this action
//   right now" as its result, as if a user declined it.
// - "Starts a background task" is a Bash call with `run_in_background: true` that isn't a test run, so the cell's hook
//   lets it through, and the session sends the SDK's task_started message. "The background task's notification starts
//   a turn" is the SDK's task_notification message ahead of that turn. Each turn ends with a success result whose text
//   is "turn N result". Between turns the fake lets runAgent read what came, before it goes on.
// - After each result Claude Code reports `idle`, the SDK's session_state_changed message, since no turn is queued then.
// - After its last turn, a session whose input is still open waits for it to close before it ends, as Claude Code
//   waits on more input.
// - "The cell interrupts the call while X runs" aborts the call's `interrupt` signal while the Bash call X runs. runAgent
//   then calls the session's interrupt(): the running call comes back with the declined message, as Claude Code's
//   interrupted tool call does, and the turn ends with an error_during_execution result.
//
// "What each tool call's result told the agent" is the tool_result the fake sends back for it.
//
// The @ac-3 scenario lists the repo's unit tests by reading each src/**/*.test.ts file's test declarations, with each
// test's name and body, up to the next test.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { HookCallbackMatcher, Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { runAgent, SHELL_BACKGROUND_REFUSED, type AgentArgs, type AgentResult, type Send } from "../../src/agent/run.ts";

const REPO = process.cwd();
const DECLINED = "The user doesn't want to take this action right now";
/** Claude Code's whole message for a tool call it cancels. */
const DECLINED_MESSAGE = `${DECLINED}. STOP what you are doing and wait for the user to tell you how to proceed.`;
const SESSION = "s-842";

type Op =
  | { op: "bash"; command: string; background?: boolean }
  | { op: "read"; path: string };
type Turn = { ops: Op[] };

/** One tool call the agent got a result for. */
type ToolResult = { tool: string; what: string; content: string; isError: boolean };

type Ctx = {
  item: number;
  /** The turns in order: the first answers the brief, each later one a background task's notification. */
  turns: Turn[];
  /** The Bash command while which the cell interrupts the call. */
  interruptOn: string | null;
  /** Each call the cell's PreToolUse hook saw, in order, by tool and its command or path. */
  hookSaw: { tool: string; what: string }[];
  /** Each Bash call that ran, by the command the agent gave and the one that ran. */
  ran: { command: string; ran: string }[];
  results: ToolResult[];
  /** How many results the session had sent when its input closed, or null while it is open. */
  closedAfter: number | null;
  /** The results the session sent. */
  resultsSent: number;
  agent?: AgentResult;
  /** The repo's unit tests, once listed. */
  unitTests?: { file: string; name: string; body: string }[];
};

function ctx(world: object): Ctx {
  const w = world as { pbi842?: Ctx };
  assert.ok(w.pbi842, "no cell agent call was set up");
  return w.pbi842;
}

const turn = (x: Ctx, n: number): Turn => {
  while (x.turns.length < n) x.turns.push({ ops: [] });
  return x.turns[n - 1]!;
};

/** A background task that isn't a test run, so the cell's hook lets the agent's shell run it. */
const BACKGROUND_TASKS = ["npm run build", "npm run typecheck"];

/** The PreToolUse hooks among the options whose matcher fits the tool. */
function hooksFor(options: Options, tool: string): HookCallbackMatcher["hooks"] {
  const matchers = options.hooks?.PreToolUse ?? [];
  return matchers.filter((m) => m.matcher === undefined || new RegExp(`^(?:${m.matcher})$`).test(tool)).flatMap((m) => m.hooks);
}

const msg = (m: object) => ({ uuid: "00000000-0000-0000-0000-000000000000", session_id: SESSION, ...m }) as unknown as SDKMessage;
const settle = () => new Promise<void>((res) => setImmediate(res));

/** The fake session. */
function session(x: Ctx, interruptCtl: AbortController): Send {
  return ({ prompt, options }) => {
    let open = true;
    let onClose = () => {};
    const closed = new Promise<void>((res) => { onClose = res; });
    const close = () => { if (!open) return; open = false; x.closedAfter = x.resultsSent; onClose(); };
    let firstInput: Promise<void> = Promise.resolve();
    if (typeof prompt !== "string") {
      const it = (prompt as AsyncIterable<unknown>)[Symbol.asyncIterator]();
      let gotFirst = () => {};
      firstInput = new Promise<void>((res) => { gotFirst = res; });
      void (async () => {
        try {
          for (;;) {
            const n = await it.next();
            gotFirst();
            if (n.done) break;
          }
        } finally { gotFirst(); close(); }
      })();
    }
    let onInterrupt = () => {};
    const interruptedP = new Promise<void>((res) => { onInterrupt = res; });
    let toolN = 0;
    let taskN = 0;

    async function runTool(op: Op): Promise<{ content: string; isError: boolean; interrupted?: boolean; started?: string }> {
      const tool = op.op === "bash" ? "Bash" : "Read";
      const what = op.op === "bash" ? op.command : op.path;
      if (!open) return { content: DECLINED_MESSAGE, isError: true };
      let input: Record<string, unknown> = op.op === "bash"
        ? { command: op.command, ...(op.background ? { run_in_background: true } : {}) }
        : { file_path: join(REPO, op.path) };
      const id = `tool-${++toolN}`;
      for (const hook of hooksFor(options, tool)) {
        x.hookSaw.push({ tool, what });
        const out = await hook({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: input, tool_use_id: id, session_id: SESSION,
          transcript_path: "", cwd: REPO, permission_mode: "bypassPermissions" } as never, id, { signal: new AbortController().signal }) as {
          hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string; updatedInput?: Record<string, unknown> };
        };
        const h = out?.hookSpecificOutput;
        if (h?.permissionDecision === "deny") return { content: h.permissionDecisionReason ?? "denied", isError: true };
        if (h?.updatedInput) input = h.updatedInput;
      }
      if (op.op === "read") return { content: readFileSync(join(REPO, op.path), "utf8"), isError: false };
      x.ran.push({ command: op.command, ran: String(input.command) });
      if (x.interruptOn === op.command) {
        interruptCtl.abort();
        await interruptedP;
        return { content: DECLINED_MESSAGE, isError: true, interrupted: true };
      }
      if (op.background) return { content: `Command running in background with ID: bash_${++taskN}`, isError: false, started: `bash_${taskN}` };
      return { content: `ran ${op.command}`, isError: false };
    }

    const gen = (async function* (): AsyncGenerator<SDKMessage> {
      await firstInput;
      yield msg({ type: "system", subtype: "init" });
      const tasks: string[] = [];
      for (let t = 0; t < x.turns.length; t++) {
        if (t > 0) {
          await settle();
          const task = tasks.shift();
          yield msg({ type: "system", subtype: "task_notification", task_id: task ?? `bash_${t}`, status: "completed", output_file: "", summary: "done" });
        }
        let stopped = false;
        for (const op of x.turns[t]!.ops) {
          const id = `call-${t}-${x.results.length}`;
          const input = op.op === "bash" ? { command: op.command, ...(op.background ? { run_in_background: true } : {}) } : { file_path: join(REPO, op.path) };
          const tool = op.op === "bash" ? "Bash" : "Read";
          yield msg({ type: "assistant", parent_tool_use_id: null, message: { id: `m-${id}`, role: "assistant", content: [{ type: "tool_use", id, name: tool, input }] } });
          const r = await runTool(op);
          x.results.push({ tool, what: op.op === "bash" ? op.command : op.path, content: r.content, isError: r.isError });
          yield msg({ type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: r.content, is_error: r.isError }] } });
          if (r.started) {
            tasks.push(r.started);
            yield msg({ type: "system", subtype: "task_started", task_id: r.started, tool_use_id: id, description: op.op === "bash" ? op.command : "", task_type: "local_bash", is_backgrounded: true });
          }
          if (r.interrupted) { stopped = true; break; }
        }
        x.resultsSent++;
        yield msg(stopped
          ? { type: "result", subtype: "error_during_execution", is_error: true, errors: ["interrupted"], modelUsage: {}, total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, stop_reason: null, permission_denials: [] }
          : { type: "result", subtype: "success", is_error: false, result: `turn ${t + 1} result`, modelUsage: {}, total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, stop_reason: null, permission_denials: [] });
        // The SDK closes a string prompt's input once the first result comes.
        if (typeof prompt === "string") close();
        // Claude Code reports `idle` after each result here, since no turn is queued then: the next turn waits on a
        // background task's notification, which comes after it.
        yield msg({ type: "system", subtype: "session_state_changed", state: "idle" });
      }
      if (open) await closed;
    })();
    return Object.assign(gen, { interrupt: async () => { onInterrupt(); } });
  };
}

const commands = (...cs: string[]) => cs;

Given("a cell's agent call for a stage of item {int}", function (this: object, item: number) {
  (this as { pbi842?: Ctx }).pbi842 = { item, turns: [], interruptOn: null, hookSaw: [], ran: [], results: [], closedAfter: null, resultsSent: 0 };
});

Given("the agent's first turn starts a background task and ends with a result", function (this: object) {
  turn(ctx(this), 1).ops.push({ op: "bash", command: BACKGROUND_TASKS[0]!, background: true });
});

Given("the agent's first turn starts two background tasks and ends with a result", function (this: object) {
  turn(ctx(this), 1).ops.push(...BACKGROUND_TASKS.map((command) => ({ op: "bash" as const, command, background: true })));
});

Given("the agent's only turn starts no background task and ends with a result", function (this: object) {
  turn(ctx(this), 1);
});

Given("the background task's notification then starts a second turn", function (this: object) {
  turn(ctx(this), 2);
});

Given("the background task's notification starts a second turn that makes the Bash call {string} and ends with a result", function (this: object, command: string) {
  turn(ctx(this), 2).ops.push({ op: "bash", command });
});

Given("the first background task's notification starts a second turn that makes the Bash call {string} and ends with a result", function (this: object, command: string) {
  turn(ctx(this), 2).ops.push({ op: "bash", command });
});

Given("the second background task's notification then starts a third turn", function (this: object) {
  turn(ctx(this), 3);
});

Given("the third turn makes the Bash call {string}", function (this: object, command: string) {
  turn(ctx(this), 3).ops.push({ op: "bash", command });
});

Given("the second turn makes the Bash call {string}", function (this: object, command: string) {
  turn(ctx(this), 2).ops.push({ op: "bash", command });
});

Given("the second turn makes the Bash calls {string}, {string} and {string} in that order", function (this: object, a: string, b: string, c: string) {
  turn(ctx(this), 2).ops.push(...commands(a, b, c).map((command) => ({ op: "bash" as const, command })));
});

Given("the second turn makes the Bash call {string}, which the cell's hook refuses as a shell background", function (this: object, command: string) {
  turn(ctx(this), 2).ops.push({ op: "bash", command });
});

Given("the second turn reads the file {string} and then makes the Bash call {string}", function (this: object, path: string, command: string) {
  turn(ctx(this), 2).ops.push({ op: "read", path }, { op: "bash", command });
});

Given("the second turn makes the Bash call {string}, and then the Bash call {string}", function (this: object, a: string, b: string) {
  turn(ctx(this), 2).ops.push({ op: "bash", command: a }, { op: "bash", command: b });
});

Given("the cell interrupts the call while {string} runs, to hand over a background run that ended", function (this: object, command: string) {
  ctx(this).interruptOn = command;
});

Given("no background task is left", function (this: object) {
  const x = ctx(this);
  const started = x.turns[0]?.ops.filter((o) => o.op === "bash" && o.background).length ?? 0;
  assert.equal(started, x.turns.length - 1, "each background task's notification starts a turn, so none is left");
});

When("the cell's agent call runs", async function (this: object) {
  const x = ctx(this);
  const interruptCtl = new AbortController();
  const args: AgentArgs = {
    prompt: `The brief for a stage of item ${x.item}.`, model: "claude-opus-5-5", effort: "high", cwd: REPO, mode: "cell",
    signal: new AbortController().signal, interrupt: interruptCtl.signal, backgroundRun: () => {},
  };
  x.agent = await runAgent(args, session(x, interruptCtl));
});

const bashRan = (x: Ctx, command: string) =>
  assert.ok(x.ran.some((r) => r.command === command), `the Bash call "${command}" didn't run; the agent was told: ${JSON.stringify(x.results.find((r) => r.what === command)?.content)}`);

const hookSawInOrder = (x: Ctx, cs: string[]) =>
  assert.deepEqual(x.hookSaw.filter((h) => h.tool === "Bash" && cs.includes(h.what)).map((h) => h.what), cs, "what the cell's PreToolUse hook saw");

Then("the Bash call {string} runs", function (this: object, command: string) {
  bashRan(ctx(this), command);
});

Then("the Bash calls {string}, {string} and {string} each run", function (this: object, a: string, b: string, c: string) {
  for (const command of [a, b, c]) bashRan(ctx(this), command);
});

Then("the Bash calls {string} and {string} each run", function (this: object, a: string, b: string) {
  for (const command of [a, b]) bashRan(ctx(this), command);
});

Then("the cell's PreToolUse hook saw the Bash call {string}", function (this: object, command: string) {
  hookSawInOrder(ctx(this), [command]);
});

Then("the cell's PreToolUse hook saw the Bash calls {string}, {string} and {string} in that order", function (this: object, a: string, b: string, c: string) {
  hookSawInOrder(ctx(this), [a, b, c]);
});

Then("the cell's PreToolUse hook saw the Bash calls {string} and {string} in that order", function (this: object, a: string, b: string) {
  hookSawInOrder(ctx(this), [a, b]);
});

const endsWith = (x: Ctx, text: string) => {
  assert.ok(x.agent, "the call didn't run");
  assert.equal(x.agent.text, text, "the call's result");
  assert.equal(x.agent.ok, true, "the call ended ok");
};

Then("the agent call ends with the second turn's result", function (this: object) {
  endsWith(ctx(this), "turn 2 result");
});

Then("the agent call ends with the third turn's result", function (this: object) {
  endsWith(ctx(this), "turn 3 result");
});

Then("the agent call ends with that result", function (this: object) {
  endsWith(ctx(this), "turn 1 result");
});

Then("the session's input is closed", function (this: object) {
  assert.notEqual(ctx(this).closedAfter, null, "the session's input is still open");
});

Then("the session's input is closed only after that result", function (this: object) {
  const x = ctx(this);
  assert.notEqual(x.closedAfter, null, "the session's input is still open");
  assert.equal(x.closedAfter, x.resultsSent, `the session's input closed after ${x.closedAfter} of its ${x.resultsSent} results`);
});

Then("the agent is told the cell's reason for refusing {string}", function (this: object, command: string) {
  const r = ctx(this).results.find((t) => t.what === command);
  assert.ok(r, `the agent got no result for "${command}"`);
  assert.equal(r.content, SHELL_BACKGROUND_REFUSED(command));
});

Then("the agent isn't told {string}", function (this: object, text: string) {
  const told = ctx(this).results.filter((r) => r.content.includes(text));
  assert.deepEqual(told.map((r) => r.what), [], `the agent was told "${text}"`);
});

Then("no tool result the agent got says {string}", function (this: object, text: string) {
  const told = ctx(this).results.filter((r) => r.content.includes(text));
  assert.deepEqual(told.map((r) => r.what), [], `tool results that say "${text}"`);
});

Then("the agent gets the contents of {string}", function (this: object, path: string) {
  const r = ctx(this).results.find((t) => t.tool === "Read" && t.what === path);
  assert.ok(r, `the agent got no result for reading "${path}"`);
  assert.ok(r.content === readFileSync(join(REPO, path), "utf8"), `the agent got ${JSON.stringify(r.content.slice(0, 200))} for reading "${path}", not its contents`);
});

Then("the only tool result that says {string} is the one for {string}", function (this: object, text: string, command: string) {
  const told = ctx(this).results.filter((r) => r.content.includes(text));
  assert.deepEqual(told.map((r) => r.what), [command], `tool results that say "${text}"`);
});

// @ac-3: the repo's unit tests.

function testFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return testFiles(p);
    return n.endsWith(".test.ts") ? [p] : [];
  });
}

/** Each test declared in a file, by its name and its body up to the next test. */
function testsOf(file: string): { file: string; name: string; body: string }[] {
  const src = readFileSync(file, "utf8");
  const decl = /\btest\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
  const found = [...src.matchAll(decl)];
  return found.map((m, i) => ({
    file: relative(REPO, file), name: m[2]!,
    body: src.slice(m.index! + m[0].length, found[i + 1]?.index ?? src.length),
  }));
}

When("the repo's unit tests are listed", function (this: object) {
  ctx(this).unitTests = testFiles(join(REPO, "src")).flatMap(testsOf);
});

/** A test that drives a session whose second turn makes a Bash call after the first result: by its name and its body. */
const drivesSecondTurn = (t: { name: string; body: string }) =>
  /second turn/i.test(t.name) && /\bBash\b/.test(t.name) && /after (its|the) first result/i.test(t.name) && /\brunAgent\(/.test(t.body);

Then("one unit test drives an agent session whose second turn makes a Bash call after the first result", function (this: object) {
  const found = (ctx(this).unitTests ?? []).filter(drivesSecondTurn);
  assert.ok(found.length >= 1, "no unit test names a session's second turn making a Bash call after the first result and drives it through runAgent");
});

Then("that test asserts the Bash call runs and the cell's PreToolUse hook sees it", function (this: object) {
  const found = (ctx(this).unitTests ?? []).filter(drivesSecondTurn);
  assert.ok(found.some((t) => /\bruns\b/.test(t.name) && /PreToolUse hook/.test(t.name) && /\bassert\./.test(t.body) && /PreToolUse/.test(t.body)),
    "no such unit test asserts that the Bash call runs and the cell's PreToolUse hook sees it");
});
