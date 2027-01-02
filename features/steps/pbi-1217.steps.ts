// Step definitions for features/pbi-1217-address-cost-on-carried-findings.feature.
//
// The address scenarios run the cell engine on #980's run: its Definition of Done, fake judge, PR addresser commits,
// and #128's fake repo host. On top of them, "the PR addresser's call in address's Nth attempt ..." scripts what that
// attempt's calls spend. The fakes still make the addresser's commit and replies, but what the engine gets back is what
// the cell's own `runAgent` (src/agent/run.ts) makes of a fake Agent SDK stream, so the cost may be worked out anywhere
// from the folded messages to the attempt's report. An attempt no step scripts keeps the fakes' own answer.
//
// - "Reports N tokens in and M tokens out" is two model responses that share them, each message naming the call's model.
//   The first response comes as two messages with one id and one usage, as the SDK sends one message per content block,
//   so it counts once. As in the pinned CLI's stream, those messages say 1 token out, and the response's own count comes
//   in the message_delta that ends it. The tokens in are new ones, unless the step says they're from the prompt cache.
// - "Gives its final result" ends the stream with a result message that holds the tokens and the cost.
// - "The stage's time limit passed": address has a 30-minute limit, and the cell's clock moves past it once the messages
//   have come. The engine then aborts the call, and the stream fails, as the SDK's does.
// - "The agent's process ended early": the stream fails, as the SDK's does when Claude Code exits non-zero.
// - "The factory tells the cell to stop": the next lease renewal answers stop. Renewals run on a mocked setInterval,
//   which moves on once the messages have come, and the stream fails when the engine aborts the call.
// - "The cell cuts it off ... after its background test run ended": the agent starts `npm test` in the background through
//   the PreToolUse hook the call carries, the cell runs it, and the agent never ends its turn. The harness's sleep takes
//   no time, so the cell's grace passes at once, and the cell interrupts the call and aborts it.
//
// What an attempt records is its closing /stage report.
//
// The @db scenarios send a cell's reports over HTTP to the real cell API, on the shared test database, and keep what it
// writes to the console meanwhile. A line "about an attempt with tokens and no cost" is one that says both "tokens" and
// "cost".
import { After, Before, BeforeStep, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { mock } from "node:test";
import { format } from "node:util";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { runAgent, type AgentArgs, type AgentResult, type Send } from "../../src/agent/run.ts";
import { ADDRESS_DONE } from "../../src/cell/address-end.ts";
import type { Shell } from "../../src/cell/engine.ts";
import { loadSop, stageAfter } from "../../src/config/sop.ts";
import { cellApi, runToken } from "../../src/control/cell-api.ts";
import { inBashPipefail } from "../../src/core/pipefail.ts";
import { ordinal } from "./pbi-128.steps.ts";
import { serveCells } from "./pbi-140.steps.ts";
import { keepLine } from "./pbi-1487.steps.ts";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";
import { pbi980 } from "./pbi-980.steps.ts";

const repo = process.cwd();
const START_WORKER = join(repo, "features", "fixtures", "pbi-1083", "start-worker.ts");
const ADDRESSER = "factory-pr-addresser";
const SECRET = "pbi-1217-cell-secret";
const SESSION = "sess-address";
const RENEW_MS = 60_000;
const LIMIT_MINUTES = 30;
const BACKGROUND_TEST = "npm test";

type Ending = "result" | "time limit" | "process ended" | "stop" | "cut off";
type Spend = { tokensIn: number; cached: boolean; tokensOut: number; costUsd?: number; ending: Ending };
type Answered = { runId: string; generation: number; server: Server };

type Mine = {
  /** What the PR addresser's calls spend, in order, by address's attempt. */
  calls: Map<number, Spend[]>;
  /** How far the cell's clock is ahead of the real one. */
  aheadMs: number;
  /** Whether the factory has told the cell to stop. */
  stop: boolean;
  installed: boolean;
  cell: Answered | null;
  /** What the cell API wrote to the console while the cell reported. */
  logged: string[];
  reported: boolean;
  started: string[] | null;
};

function mine(world: object): Mine {
  const m = (world as { pbi1217?: Mine }).pbi1217;
  assert.ok(m, "this isn't a #1217 scenario");
  return m;
}

function cell(world: object): CellCtx {
  const c = (world as { pbi18?: CellCtx }).pbi18;
  assert.ok(c, "no run was set up");
  return c;
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

Before({ tags: "@pbi-1217" }, function () {
  const m: Mine = { calls: new Map(), aheadMs: 0, stop: false, installed: false, cell: null, logged: [], reported: false, started: null };
  const w = this as { pbi1217?: Mine; workerStart?: () => Promise<void> };
  w.pbi1217 = m;
  w.workerStart = () => new Promise((resolve) => {
    execFile(process.execPath, [START_WORKER, join(repo, "src", "worker", "main.ts")],
      { cwd: repo, env: { PATH: process.env.PATH, HOME: process.env.HOME }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 240_000 },
      (_e, stdout) => {
        m.started = stdout.split("\n").filter((l) => l !== "");
        resolve();
      });
  });
});

After({ tags: "@pbi-1217", ...long }, async function () {
  const m = mine(this);
  if (scripted(m, "stop")) mock.timers.reset();
  const server = m.cell?.server;
  if (!server) return;
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
});

BeforeStep({ tags: "@pbi-1217" }, function ({ pickleStep }) {
  if (pickleStep.text === "the cell runs" && (this as { pbi18?: unknown }).pbi18) install(this);
});

// ---- the PR addresser's calls ----

const scripted = (m: Mine, ending: Ending) => [...m.calls.values()].flat().some((s) => s.ending === ending);

const ids = { uuid: "00000000-0000-0000-0000-000000000000", session_id: SESSION, parent_tool_use_id: null };

function assistant(id: string, model: string, content: object, usage: object): SDKMessage {
  return { type: "assistant", message: { id, type: "message", role: "assistant", model, content: [content], stop_reason: null, usage }, ...ids } as unknown as SDKMessage;
}

/** One response as the pinned CLI streams it: its messages hold the usage it began with, and its message_delta the tokens out. */
function response(id: string, model: string, texts: string[], usage: { output_tokens: number }): SDKMessage[] {
  const begun = { ...usage, output_tokens: 1 };
  const event = (e: object) => ({ type: "stream_event", event: e, ...ids }) as unknown as SDKMessage;
  return [
    event({ type: "message_start", message: { id, type: "message", role: "assistant", model, content: [], usage: begun } }),
    ...texts.map((text) => assistant(id, model, { type: "text", text }, begun)),
    event({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: usage.output_tokens } }),
  ];
}

/** The messages that report a call's tokens: two responses, the first in two messages with the same id and usage. */
function spending(s: Spend, call: string, model: string): SDKMessage[] {
  const usage = (tokensIn: number, tokensOut: number) => ({
    input_tokens: s.cached ? 0 : tokensIn, cache_read_input_tokens: s.cached ? tokensIn : 0, cache_creation_input_tokens: 0, output_tokens: tokensOut,
  });
  const half = (n: number) => Math.ceil(n / 2);
  const first = usage(half(s.tokensIn), half(s.tokensOut));
  const rest = usage(s.tokensIn - half(s.tokensIn), s.tokensOut - half(s.tokensOut));
  return [
    ...response(`${call}-1`, model, ["I'm reading the findings.", "I'm changing the branch."], first),
    ...response(`${call}-2`, model, ["I'm checking my change."], rest),
  ];
}

function result(s: Spend, model: string): SDKMessage {
  return {
    type: "result", subtype: "success", is_error: false, result: `Each finding is dealt with.\n${ADDRESS_DONE}`, total_cost_usd: s.costUsd,
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, stop_reason: null, permission_denials: [],
    usage: { input_tokens: s.tokensIn, output_tokens: s.tokensOut, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    modelUsage: { [model]: { inputTokens: s.tokensIn, outputTokens: s.tokensOut, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, webSearchRequests: 0, costUSD: s.costUsd } },
    ...ids,
  } as unknown as SDKMessage;
}

/** Ends only by failing, once the engine aborts the call, as the SDK's stream does. */
function aborted(options: Options): Promise<never> {
  const { signal } = options.abortController!;
  return new Promise((_res, reject) => {
    const fail = () => reject(new Error("Claude Code process aborted by user"));
    if (signal.aborted) fail();
    else signal.addEventListener("abort", fail, { once: true });
  });
}

/** Starts the agent's background test run through the hook the call carries, which hands it to the cell. */
async function* backgroundTest(options: Options, call: string, cwd: string, model: string): AsyncGenerator<SDKMessage> {
  const id = `${call}-tests`;
  const input = { command: BACKGROUND_TEST, run_in_background: true };
  yield assistant(`${call}-3`, model, { type: "tool_use", id, name: "Bash", input }, { input_tokens: 0, output_tokens: 0 });
  const hook = options.hooks?.PreToolUse?.[0]?.hooks[0];
  assert.ok(hook, "the call carries no PreToolUse hook");
  const out = await hook({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: input, tool_use_id: id, cwd, session_id: SESSION, transcript_path: "" } as never,
    id, { signal: options.abortController!.signal }) as { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } };
  assert.equal(out.hookSpecificOutput?.permissionDecision, "deny", "the cell didn't take the background test run over");
  yield { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, is_error: true, content: out.hookSpecificOutput.permissionDecisionReason }] }, ...ids } as unknown as SDKMessage;
}

/** A fake of the Agent SDK's `query` that plays one scripted call. */
function playing(m: Mine, s: Spend, call: string, a: AgentArgs): Send {
  return ({ options }) => {
    const play = async function* (): AsyncGenerator<SDKMessage> {
      yield* spending(s, call, a.model);
      if (s.ending === "result") {
        yield result(s, a.model);
        return;
      }
      if (s.ending === "process ended") throw new Error("Claude Code process exited with code 1");
      if (s.ending === "cut off") yield* backgroundTest(options, call, a.cwd, a.model);
      const cutOff = aborted(options);
      if (s.ending === "time limit") m.aheadMs += (LIMIT_MINUTES + 1) * 60_000;
      if (s.ending === "stop") {
        m.stop = true;
        mock.timers.tick(RENEW_MS);
      }
      await cutOff;
    };
    return Object.assign(play(), { interrupt: async () => {} });
  };
}

/** Puts #980's fakes on the run, then the scripted calls in front of its PR addresser. */
function install(world: object): void {
  const m = mine(world);
  if (m.installed) return;
  m.installed = true;
  const run = cell(world);
  pbi980.install(world);

  if (scripted(m, "time limit")) {
    const prevEdit = run.editSop;
    run.editSop = (sop) => {
      prevEdit?.(sop);
      for (const s of sop.stages) if (s.id === "address") s.timeout = `${LIMIT_MINUTES}m`;
    };
    run.now = () => new Date(Date.now() + m.aheadMs);
  }
  if (scripted(m, "stop")) {
    mock.timers.enable({ apis: ["setInterval"] });
    run.apiExtra = { ...run.apiExtra, async lease() { return { stop: m.stop }; } };
  }
  if (scripted(m, "cut off")) {
    const shell = run.deps!.shell as Shell;
    const passes: Shell = async (command, ...rest) =>
      command === inBashPipefail(BACKGROUND_TEST) ? { code: 0, out: "npm test passed", all: "npm test passed" } : shell(command, ...rest);
    run.deps = { ...run.deps, shell: passes };
  }

  const prev = run.agent!;
  const made = new Map<number, number>();
  run.agent = async (a: AgentArgs, base: (a: AgentArgs) => Promise<AgentResult>) => {
    if (a.agent !== ADDRESSER) return prev(a, base);
    const attempt = Number(run.calls.filter((x) => x.route === "/stage" && x.body.stageId === "address" && x.body.status === "started").at(-1)?.body.attempt);
    const script = m.calls.get(attempt);
    if (!script) return prev(a, base);
    // The fakes commit and reply once per session. A call that resumes one only carries it on.
    if (!a.resume) await prev(a, base);
    const n = made.get(attempt) ?? 0;
    made.set(attempt, n + 1);
    const s = script[n];
    if (!s) throw new Error(`the PR addresser was called ${n + 1} times in address attempt ${attempt}, and the scenario gives ${script.length}`);
    return runAgent(a, playing(m, s, `msg-${attempt}-${n + 1}`, a));
  };
}

function calls(world: object, which: string, s: Spend): void {
  const m = mine(world);
  const n = ordinal(which);
  m.calls.set(n, [...m.calls.get(n) ?? [], s]);
}

Given("the judge's calls use no tokens and cost nothing", function () {
  pbi980.judgeIsFree(this);
});

Given(/^the PR addresser's (?:next )?call in address's (\w+) attempt gives its final result, with (\d+) tokens in, (\d+) tokens out and a cost of \$([\d.]+)$/,
  function (which: string, tokensIn: string, tokensOut: string, cost: string) {
    calls(this, which, { tokensIn: Number(tokensIn), cached: false, tokensOut: Number(tokensOut), costUsd: Number(cost), ending: "result" });
  });

const ENDINGS: Record<string, Ending> = {
  "ends with no final result because the stage's time limit passed": "time limit",
  "ends with no final result because the agent's process ended early": "process ended",
  "is still working when the factory tells the cell to stop": "stop",
};

Given(/^the PR addresser's call in address's (\w+) attempt reports (\d+) tokens in(?:, (none|all) of them from the prompt cache,)? and (\d+) tokens out, then (.+)$/,
  function (which: string, tokensIn: string, fromCache: string | null, tokensOut: string, how: string) {
    const ending = ENDINGS[how];
    assert.ok(ending, `no way for a call to end reads "${how}"`);
    calls(this, which, { tokensIn: Number(tokensIn), cached: fromCache === "all", tokensOut: Number(tokensOut), ending });
  });

Given(/^the PR addresser's first call in address's (\w+) attempt reports (\d+) tokens in and (\d+) tokens out, and the cell cuts it off with no final result after its background test run ended$/,
  function (which: string, tokensIn: string, tokensOut: string) {
    calls(this, which, { tokensIn: Number(tokensIn), cached: false, tokensOut: Number(tokensOut), ending: "cut off" });
  });

// ---- what an attempt records ----

function costOf(world: object, which: string): number {
  const cost = pbi980.record(world, which).costUsd;
  assert.equal(typeof cost, "number", `address's ${which} attempt records no cost: ${String(cost)}`);
  return cost as number;
}

Then(/^address's (\w+) attempt ends stopped$/, function (which: string) {
  const r = pbi980.record(this, which);
  assert.equal(r.status, "stopped", `address's ${which} attempt ended ${r.status}: ${String(r.failureReason ?? r.message ?? "")}`);
});

Then(/^address's (\w+) attempt records (\d+) tokens in and (\d+) tokens out$/, function (which: string, tokensIn: string, tokensOut: string) {
  const r = pbi980.record(this, which);
  assert.deepEqual({ in: r.tokensIn, out: r.tokensOut }, { in: Number(tokensIn), out: Number(tokensOut) }, `address's ${which} attempt's tokens`);
});

Then(/^address's (\w+) attempt records a cost of \$([\d.]+)$/, function (which: string, want: string) {
  const cost = costOf(this, which);
  assert.ok(near(cost, Number(want)), `address's ${which} attempt records a cost of $${cost}, not $${want}`);
});

Then(/^address's (\w+) attempt records a cost above (?:zero|\$([\d.]+))$/, function (which: string, floor: string | null) {
  const cost = costOf(this, which);
  const above = Number(floor ?? 0);
  assert.ok(cost > above && !near(cost, above), `address's ${which} attempt records a cost of $${cost}, which isn't above $${above}`);
});

Then(/^address's (\w+) attempt records twice the cost of address's (\w+) attempt$/, function (which: string, other: string) {
  const [cost, once] = [costOf(this, which), costOf(this, other)];
  assert.ok(near(cost, 2 * once), `address's ${which} attempt records $${cost}, and its ${other} $${once}`);
});

Then(/^address's (\w+) attempt records a lower cost than address's (\w+) attempt$/, function (which: string, other: string) {
  const [cost, than] = [costOf(this, which), costOf(this, other)];
  assert.ok(cost < than, `address's ${which} attempt records $${cost}, and its ${other} $${than}`);
});

// ---- the cell API ----

Given("item {int}'s run is in progress in a cell that reports to the cell API", long, async function (n: number) {
  const db = await testDb();
  assert.ok(db, "src/store/test-db.ts doesn't exist");
  const { pool } = need();
  const generation = 1;
  const source = await pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'test:' || gen_random_uuid()) returning id");
  const code = await pool.query<{ id: string }>("insert into repo (host_adapter, url) values ('fake', 'https://github.com/acme/app-' || gen_random_uuid()) returning id");
  const item = await pool.query<{ id: string }>(
    `insert into item (source_id, external_id, title, state, lease_generation, lease_owner, lease_expires)
     values ($1, $2, $3, 'InProgress', $4, 'cell-1217', now() + interval '1 hour') returning id`, [source.rows[0].id, String(n), `Item ${n}`, generation]);
  const run = await pool.query<{ id: string }>(
    `insert into run (item_id, next_stage, execution_name, repo_id, config_sha, pr_number) values ($1, 'address', 'cell-1217', $2, 'c0ffee', 57) returning id`,
    [item.rows[0].id, code.rows[0].id]);
  const sop = loadSop(readFileSync(join(repo, "sop", "default.yml"), "utf8"));
  const server = await serveCells(cellApi({
    pool, secret: SECRET, repoHost: { readFile: async () => "" } as never, backlogFor: () => { throw new Error("no backlog in this scenario"); },
    stageAfter: (_version, stageId) => stageAfter(sop, stageId), uploadUrl: async (path) => `http://blob.test/${path}`,
    gateway: { upstream: "http://model.test", ownerToken: () => "unused" }, webToolsOf: () => [],
  }));
  mine(this).cell = { runId: run.rows[0].id, generation, server };
});

function reporting(world: object): Answered {
  const c = mine(world).cell;
  assert.ok(c, "no run is in progress");
  return c;
}

/** Runs `step`, keeping each line written to the console meanwhile, and still writing it there. */
async function loggedDuring(into: string[], step: () => Promise<void>): Promise<void> {
  const levels = ["log", "info", "warn", "error"] as const;
  const real = levels.map((l) => console[l]);
  levels.forEach((l, i) => {
    console[l] = (...a: unknown[]) => {
      into.push(...format(...a).split("\n"));
      real[i]!(...a);
    };
  });
  try {
    await step();
  } finally {
    levels.forEach((l, i) => { console[l] = real[i]!; });
  }
}

When(/^the cell reports (\S+) attempt (\d+) as "(passed|failed|stopped)" with (\d+) tokens in, (\d+) tokens out and a cost of \$([\d.]+)$/, long,
  async function (stageId: string, attempt: string, status: string, tokensIn: string, tokensOut: string, cost: string) {
    const m = mine(this);
    const { runId, generation, server } = reporting(this);
    const base = { stageId, attempt: Number(attempt), model: "claude-opus-5-5", effort: "medium" };
    await loggedDuring(m.logged, async () => {
      for (const report of [
        { ...base, status: "started", tokensIn: 0, tokensOut: 0, costUsd: 0 },
        { ...base, status, tokensIn: Number(tokensIn), tokensOut: Number(tokensOut), costUsd: Number(cost) },
      ]) {
        const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/internal/cells/${runId}/stage`, {
          method: "POST",
          headers: { authorization: `Bearer ${runToken(SECRET, runId, generation)}`, "content-type": "application/json" },
          body: JSON.stringify(report),
        });
        assert.equal(res.status, 200, `the cell API answered the ${report.status} report ${res.status}: ${await res.text()}`);
      }
    });
    m.reported = true;
  });

function noCostLines(world: object): string[] {
  const m = mine(world);
  assert.ok(m.reported, "the cell reported no attempt");
  return m.logged.filter((l) => /\btokens\b/i.test(l) && /\bcost\b/i.test(l));
}

const shown = (m: Mine) => m.logged.join("\n") || "(nothing)";

Then("the cell API logs exactly {int} line about an attempt with tokens and no cost", function (n: number) {
  assert.equal(noCostLines(this).length, n, `the cell API logged:\n${shown(mine(this))}`);
});

Then("the cell API logs no line about an attempt with tokens and no cost", function () {
  assert.deepEqual(noCostLines(this), []);
});

Then("that line about tokens and no cost names item {int}'s run id, the stage {string} and attempt {int}", function (_n: number, stage: string, attempt: number) {
  const line = noCostLines(this)[0];
  assert.ok(line, "the cell API logged no such line");
  const { runId } = reporting(this);
  assert.ok(line.includes(runId), `the line doesn't name run ${runId}: ${line}`);
  // The run id is random hex, so the stage and the attempt are read from the rest of the line.
  const rest = line.replaceAll(runId, "");
  assert.match(rest, new RegExp(`\\b${stage}\\b`), `the line doesn't name the stage "${stage}"`);
  assert.match(rest, new RegExp(`\\battempt ${attempt}\\b`), `the line doesn't name attempt ${attempt}`);
});

Then(/^the stage run of (\S+) attempt (\d+) holds (\d+) tokens in, (\d+) tokens out and a cost of \$([\d.]+)$/, long,
  async function (stageId: string, attempt: string, tokensIn: string, tokensOut: string, cost: string) {
    const rows = await need().pool.query(
      `select tokens_in::int as "tokensIn", tokens_out::int as "tokensOut", cost_usd::float8 as "costUsd" from stage_run where run_id = $1 and stage_id = $2 and attempt = $3`,
      [reporting(this).runId, stageId, Number(attempt)]);
    assert.deepEqual(rows.rows, [{ tokensIn: Number(tokensIn), tokensOut: Number(tokensOut), costUsd: Number(cost) }]);
  });

// ---- the worker's start line ----

Then("exactly one line it prints as it starts says that the cell API logs a finished attempt that used tokens and has a cost of zero", function () {
  const { started } = mine(this);
  assert.ok(started?.length, "the worker printed no line as it started");
  const saying = started.filter((l) => /\bcell API logs\b/i.test(l) && /\bfinished attempt\b/i.test(l) && /\btokens\b/i.test(l) && /\bcost of (?:zero|\$0)(?![\d.]*\d)/i.test(l));
  assert.equal(saying.length, 1, `the worker printed ${saying.length} lines saying so:\n${started.join("\n")}`);
  keepLine(this, saying[0]!);
});
