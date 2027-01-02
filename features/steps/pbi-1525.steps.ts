// Step definitions for features/pbi-1525-closed-attempt-keeps-usage-so-far.feature.
//
// The @db scenarios share PBI 4's test database and PBI 574's item: InProgress on PBI 12's fake board, leased to
// "cell-a" at generation 1, its run on a PR of the fake repo host. No step writes what the factory should record:
// - The cell's reports go through its real HTTP client, httpCellApi, to the real cell API that PBI 574 serves.
// - The item leaves InProgress through the real poller, the real scheduler's tick (PBI 1103's ways out) or expireLeases,
//   at a moment just after the lease's end rather than after a wait.
// - A board read that leaves the item out is the fake board's own read with the item taken out of its `board`.
// - The usage so far the factory holds is what src/store/usage-so-far.ts's usageSoFar reads.
// The run's cost is the sum of its attempts' recorded costs, as Floor and the Phase 0 report add it up.
//
// The scenarios of a call in progress run the engine's stageMeter, which every cell agent call goes through, with a
// scripted agent whose messages go through the cell's real runAgent, handed a fake Agent SDK stream. The meter reports to a fake `usage` beside its
// transcript upload. Only setInterval is mocked, and "the cell reports the attempt's usage so far" moves it on by
// TRANSCRIPT_UPLOAD_MS, the time between two uploads. The model's rates are handed to the meter.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { apiRates, type ApiRates } from "../../src/agent/rates.ts";
import { runAgent, type AgentResult } from "../../src/agent/run.ts";
import { floor } from "../../src/api/reads.ts";
import { httpCellApi, LeaseLost, type HttpCellApi, type UsageReport } from "../../src/cell/api-client.ts";
import { stageMeter, TRANSCRIPT_UPLOAD_MS } from "../../src/cell/engine.ts";
import { loadSop } from "../../src/config/sop.ts";
import { runToken } from "../../src/control/cell-api.ts";
import type { CellExit } from "../../src/scheduler/launcher.ts";
import { withTx } from "../../src/store/db.ts";
import { expireLeases } from "../../src/store/items.ts";
import { usageSoFar, type Usage } from "../../src/store/usage-so-far.ts";
import { long, need } from "./pbi-8.steps.ts";
import { ctx as pollCtx, poll, polled } from "./pbi-12.steps.ts";
import { CELL_SECRET } from "./pbi-89.steps.ts";
import { cellServer, ctx as itemCtx, mainItem, reopenRequeueClaim } from "./pbi-574.steps.ts";
import { keepLine } from "./pbi-1487.steps.ts";

const repo = process.cwd();
export const MODEL = "claude-opus-5-5";
/** The lease generation PBI 574 holds its item at, whose token the item's cell keeps after its lease is lost. */
const GENERATION = 1;

export type Call = { push(m: unknown): void; end(): void; cutOff(): void; done: Promise<AgentResult>; settled: boolean };

type Mine = {
  /** The item's cell: its client, and the status of each answer the cell API gave it. */
  api?: HttpCellApi;
  statuses: number[];
  /** What the lost cell's last report met: its error, or null when it was taken. */
  refusal?: unknown;
  exit?: CellExit;

  rates?: ApiRates;
  meter?: ReturnType<typeof stageMeter>;
  next?: { stream: AsyncIterable<SDKMessage> };
  calls: Call[];
  ids: number;
  /** Each usage report the meter sent that was taken, and how many the fake cell API failed. */
  reports: UsageReport[];
  failNext: boolean;
  failed: number;
  /** The report the last "the cell reports the attempt's usage so far" brought, if any. */
  report?: UsageReport;
  looked?: Map<string, ApiRates | null>;
  /** The lines the worker printed as it started. */
  started?: string[];
};

export function mine(world: object): Mine {
  const w = world as { pbi1525?: Mine };
  w.pbi1525 ??= { statuses: [], calls: [], ids: 0, reports: [], failNext: false, failed: 0 };
  return w.pbi1525;
}

After({ tags: "@pbi-1525 or @pbi-1792" }, async function () {
  const m = mine(this);
  for (const c of m.calls) c.end();
  await Promise.allSettled(m.calls.map((c) => c.done));
  m.meter?.close();
  if (m.meter) mock.timers.reset();
});

// ---- usage, as the steps write it ----

export const USAGE = String.raw`(\d+) tokens in, (\d+) tokens out and a cost of \$(\d+\.\d\d)`;
const ATTEMPT = String.raw`(\S+) attempt (\d+)`;
export const re = (text: string) => new RegExp(`^${text}$`);
export const usageOf = (tokensIn: string, tokensOut: string, cost: string): Usage => ({ tokensIn: Number(tokensIn), tokensOut: Number(tokensOut), costUsd: Number(cost) });
/** A cost to a hundredth of a cent, so a sum of binary fractions compares as the dollars it stands for. */
const dollars = (n: number) => Number(n.toFixed(4));
export const pick = (u: Usage): Usage => ({ tokensIn: u.tokensIn, tokensOut: u.tokensOut, costUsd: dollars(u.costUsd) });

// ---- the item's cell and what it reports ----

export async function cellOf(world: object): Promise<HttpCellApi> {
  const m = mine(world);
  if (!m.api) {
    const port = ((await cellServer(world)).address() as AddressInfo).port;
    const { runId } = mainItem(world);
    m.api = httpCellApi({ controlUrl: `http://127.0.0.1:${port}`, runId, runToken: runToken(CELL_SECRET, runId, GENERATION), generation: GENERATION }, {
      fetch: async (url, init) => {
        const res = await fetch(url, init);
        m.statuses.push(res.status);
        return res;
      },
      sleep: async () => {},
    });
  }
  return m.api;
}

// An attempt a cell that died left started is the run's too, and its report came before this cell's. The database
// keeps one lease a time, so it goes through the same client.
Given(re(`the cell(?: that died)?(?: last)? report(?:s|ed) ${ATTEMPT}'s usage so far as ${USAGE}`), long,
  async function (stageId: string, n: string, tokensIn: string, tokensOut: string, cost: string) {
    await (await cellOf(this)).usage({ stageId, attempt: Number(n), ...usageOf(tokensIn, tokensOut, cost) });
  });

Given(re(`the cell report(?:s|ed) ${ATTEMPT} as (passed|failed|stopped) with final usage of ${USAGE}`), long,
  async function (stageId: string, n: string, status: string, tokensIn: string, tokensOut: string, cost: string) {
    await (await cellOf(this)).stage({
      stageId, attempt: Number(n), status: status as "passed" | "failed" | "stopped", model: MODEL, effort: "medium", ...usageOf(tokensIn, tokensOut, cost),
      ...(status === "failed" ? { failureReason: "scenario: the gate failed" } : {}),
    });
  });

Given(re(`the cell has reported no usage for ${ATTEMPT}`), long, async function (stageId: string, n: string) {
  assert.equal(await usageSoFar(need().pool, mainItem(this).runId, stageId, Number(n)), null, `usage was reported for ${stageId} attempt ${n}`);
});

When(re(`the cell that lost the lease reports ${ATTEMPT}'s usage so far as ${USAGE}`), long,
  async function (stageId: string, n: string, tokensIn: string, tokensOut: string, cost: string) {
    const m = mine(this);
    const api = await cellOf(this);
    m.statuses = [];
    m.refusal = await api.usage({ stageId, attempt: Number(n), ...usageOf(tokensIn, tokensOut, cost) }).then(() => null, (e: unknown) => e);
  });

Then("the cell API refuses the report with a 409", function () {
  const m = mine(this);
  assert.deepEqual(m.statuses, [409], "the cell API's answers to the report");
  assert.ok(m.refusal instanceof LeaseLost, `the cell wasn't told it lost its lease: ${String(m.refusal)}`);
});

// ---- the item's run ----

Given(re(String.raw`the item's run has earlier attempts that cost \$(\d+\.\d\d) in all`), long, async function (cost: string) {
  const first = 0.75;
  const rest = dollars(Number(cost) - first);
  assert.ok(rest > 0, `these steps split the cost over two attempts, so it must be over $${first}`);
  for (const [i, [stage, usd]] of ([["understand", first], ["specify", rest]] as const).entries()) {
    await need().pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at, model, effort, tokens_in, tokens_out, cost_usd)
       values ($1, $2, 1, 'passed', now() - make_interval(mins => $3), now() - make_interval(mins => $3 - 5), $4, 'medium', 60000, 4000, $5)`,
      [mainItem(this).runId, stage, 60 - i * 10, MODEL, usd],
    );
  }
});

Then(re(String.raw`the cost of the item's run is \$(\d+\.\d\d)`), long, async function (cost: string) {
  const r = await need().pool.query<{ cost: number }>("select coalesce(sum(cost_usd), 0)::float8 as cost from stage_run where run_id = $1", [mainItem(this).runId]);
  assert.equal(dollars(r.rows[0].cost), Number(cost), "the run's cost");
});

// ---- what closes the attempt ----

Given(/^a person closed the item on the board, and the factory closed (\S+) attempt (\d+)$/, long, async function (stage: string, n: string) {
  const p = pollCtx(this);
  await p.fake!.adapter.close(mainItem(this).extId);
  await poll(p);
  polled(p);
  assert.equal((await attemptOf(this, stage, n)).status, "stopped", `the factory didn't close ${stage} attempt ${n}`);
});

Given("the cell printed {string} and exited with code {int}", function (output: string, code: number) {
  mine(this).exit = { code, output: `${output}\n` };
});

When("the cell's lease runs out and the factory closes its attempt", long, async function () {
  const { itemId } = mainItem(this);
  const { exit } = mine(this);
  const r = await need().pool.query<{ at: Date }>("select lease_expires as at from item where id = $1", [itemId]);
  const after = new Date(r.rows[0].at.getTime() + 1_000);
  const expired = await withTx(need().pool, (c) => expireLeases(c, after, new Map(exit ? [[itemId, exit]] : [])));
  assert.deepEqual(expired, [itemId], "the item's lease didn't run out");
});

When("two board reads in a row leave the item out while its issue stays open", long, async function () {
  const p = pollCtx(this);
  const { extId } = mainItem(this);
  const { adapter } = p.fake!;
  const other = await p.fake!.seed({ labels: [], repo: null });
  p.deps = { ...p.deps, adapter: {
    ...adapter,
    listEligible: async (cursor: string | null) => {
      const read = await adapter.listEligible(cursor);
      return { ...read, items: read.items.filter((i) => i.externalId !== extId), board: [(await adapter.getItem(other))!] };
    },
  } };
  for (let i = 0; i < 2; i++) await poll(p);
  polled(p);
  assert.equal((await adapter.getItem(extId))?.closed, false, "the item's issue isn't open");
});

When("the item is reopened, re-queued and claimed again at pr-review", long, async function () {
  await reopenRequeueClaim(this, "start");
});

// ---- the attempt's record ----

type Attempt = { status: string; tokens_in: number | null; tokens_out: number | null; cost: number | null; message: string | null };

async function attemptOf(world: object, stage: string, n: string): Promise<Attempt> {
  const r = await need().pool.query<Attempt>(
    "select status, tokens_in, tokens_out, cost_usd::float8 as cost, message from stage_run where run_id = $1 and stage_id = $2 and attempt = $3",
    [mainItem(world).runId, stage, Number(n)]);
  assert.equal(r.rowCount, 1, `the run has no ${stage} attempt ${n}`);
  return r.rows[0];
}

Then(re(`${ATTEMPT} records ${USAGE}`), long, async function (stage: string, n: string, tokensIn: string, tokensOut: string, cost: string) {
  const a = await attemptOf(this, stage, n);
  assert.deepEqual({ tokensIn: a.tokens_in, tokensOut: a.tokens_out, costUsd: a.cost === null ? null : dollars(a.cost) }, usageOf(tokensIn, tokensOut, cost),
    `${stage} attempt ${n}'s recorded usage`);
});

Then(re(`the factory holds ${USAGE} as ${ATTEMPT}'s usage so far`), long, async function (tokensIn: string, tokensOut: string, cost: string, stage: string, n: string) {
  const held = await usageSoFar(need().pool, mainItem(this).runId, stage, Number(n));
  assert.ok(held, `the factory holds no usage so far for ${stage} attempt ${n}`);
  assert.deepEqual(pick(held), usageOf(tokensIn, tokensOut, cost), `${stage} attempt ${n}'s usage so far`);
});

const NO_USAGE = /\bno usage was reported before\b.*\bstopped\b/i;
const SAYS: Record<string, RegExp> = {
  "no usage was reported before it was stopped": NO_USAGE,
  "the item was withdrawn while the attempt ran": /\bitem was withdrawn while\b.*\battempt ran\b/i,
  "the item was taken off the board while the attempt ran": /\bitem was taken off the board while\b.*\battempt ran\b/i,
  "the cell's lease ran out": /\bcell's lease ran out\b/i,
};

Then(re(`${ATTEMPT}'s message says (${Object.keys(SAYS).join("|")})`), long, async function (stage: string, n: string, what: string) {
  const { message } = await attemptOf(this, stage, n);
  assert.match(message ?? "", SAYS[what]!, `${stage} attempt ${n}'s message doesn't say ${what}: ${message}`);
});

Then(re(`${ATTEMPT}'s message doesn't say that no usage was reported`), long, async function (stage: string, n: string) {
  const { message } = await attemptOf(this, stage, n);
  assert.doesNotMatch(message ?? "", /\bno usage\b/i, `${stage} attempt ${n}'s message says no usage was reported`);
});

Then(re(`${ATTEMPT}'s message gives exit code (\\d+) and holds "([^"]+)"`), long, async function (stage: string, n: string, code: string, text: string) {
  const { message } = await attemptOf(this, stage, n);
  assert.match(message ?? "", new RegExp(`\\bexited with code ${code}\\b`), `${stage} attempt ${n}'s message`);
  assert.ok(message!.includes(text), `${stage} attempt ${n}'s message doesn't hold "${text}": ${message}`);
});

// ---- the next claim and Floor ----

Then("the new claim starts pr-review afresh instead of resuming attempt {int}", function (n: number) {
  const { cell } = itemCtx(this);
  assert.ok(cell, "no cell claimed the item");
  assert.equal(cell.error, null, `the new cell failed: ${String(cell.error)}`);
  assert.equal(cell.context.resume ?? null, null, "the new claim is told to resume an attempt");
  const started = cell.calls.filter((c) => c.body.stageId === "pr-review" && c.body.status === "started").map((c) => c.body.attempt);
  assert.deepEqual(started, [n + 1], "the pr-review attempts the new claim started");
});

Then(re(`Floor doesn't show ${ATTEMPT}'s message as the item's last agent message`), long, async function (stage: string, n: string) {
  const { message } = await attemptOf(this, stage, n);
  assert.ok(message, `${stage} attempt ${n} has no message`);
  const row = (await floor(need().pool)).productionLine.find((r) => r.id === mainItem(this).itemId);
  assert.ok(row, "Floor doesn't show the item in progress");
  // Floor may cut a message, so any part of the attempt's counts as showing it.
  assert.ok(!row.message || !message.includes(row.message), `Floor shows it: ${row.message}`);
});

// ---- an attempt whose agent calls the scenario scripts ----

/** One call's messages, pushed as the scenario goes and folded by the real runAgent. */
function script(): Omit<Call, "done" | "settled"> & { stream: AsyncIterable<SDKMessage> } {
  const queue: unknown[] = [];
  let over = "no" as "no" | "ended" | "cut off";
  let wake = () => {};
  return {
    push: (x) => { queue.push(x); wake(); },
    end: () => { if (over === "no") over = "ended"; wake(); },
    cutOff: () => { over = "cut off"; wake(); },
    stream: (async function* () {
      for (;;) {
        if (queue.length) yield queue.shift() as SDKMessage;
        else if (over === "cut off") throw new Error("scenario: the call was cut off");
        else if (over === "ended") return;
        else await new Promise<void>((resolve) => { wake = resolve; });
      }
    })(),
  };
}

/** Lets every pushed message and every report a tick started be taken. All of it is in memory, so no time has to pass. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
}

function meterOf(world: object): ReturnType<typeof stageMeter> {
  const m = mine(world);
  if (!m.meter) {
    assert.ok(m.rates, "the scenario gave no API rates");
    mock.timers.enable({ apis: ["setInterval"] });
    m.meter = stageMeter((a) => {
      const { next } = m;
      assert.ok(next, "the scripted agent has no call to run");
      m.next = undefined;
      return runAgent(a, () => next.stream);
    }, {
      upload: async () => {},
      usage: async (b) => {
        if (m.failNext) {
          m.failNext = false;
          m.failed++;
          throw new Error("scenario: the cell API answered 503");
        }
        m.reports.push(b);
      },
    }, undefined, undefined, () => m.rates!);
    m.meter.open("green", 1);
  }
  return m.meter;
}

export function startCall(world: object): Call {
  const m = mine(world);
  const meter = meterOf(world);
  const { stream, ...ends } = script();
  m.next = { stream };
  const done = meter.ask({ prompt: "scenario", model: MODEL, effort: "medium", cwd: tmpdir(), mode: "cell", signal: new AbortController().signal });
  const call: Call = { ...ends, done, settled: false };
  const settled = () => { call.settled = true; };
  done.then(settled, settled);
  m.calls.push(call);
  return call;
}

export const lastCall = (world: object): Call => {
  const call = mine(world).calls.at(-1);
  assert.ok(call, "the attempt has no agent call");
  return call;
};

type Tokens = { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };

/** One message of a reply. Messages of one reply carry the same id and the reply's whole usage, as the SDK sends them. */
function message(call: Call, id: string, usage: Tokens, text = "working"): void {
  call.push({
    type: "assistant", session_id: "scenario-1525", parent_tool_use_id: null,
    message: { id, type: "message", role: "assistant", model: MODEL, content: [{ type: "text", text }],
      usage: { cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...usage } },
  });
}

/** Two replies that use these tokens between them. */
async function streams(world: object, call: Call, tokensIn: number, tokensOut: number): Promise<void> {
  const m = mine(world);
  const first = { input_tokens: Math.floor(tokensIn / 4), output_tokens: Math.floor(tokensOut / 4) };
  message(call, `m${++m.ids}`, first);
  message(call, `m${++m.ids}`, { input_tokens: tokensIn - first.input_tokens, output_tokens: tokensOut - first.output_tokens });
  await settle();
}

export async function finishes(call: Call, u: Usage): Promise<void> {
  givesResult(call, u);
  call.end();
  await call.done;
  await settle();
}

/** The call's result message. The call goes on until it's ended or cut off. */
export function givesResult(call: Call, u: Usage): void {
  call.push({
    type: "result", subtype: "success", is_error: false, result: "done", session_id: "scenario-1525", total_cost_usd: u.costUsd, permission_denials: [],
    modelUsage: { [MODEL]: { inputTokens: u.tokensIn, outputTokens: u.tokensOut, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: u.costUsd } },
  });
}

Given(/^the model's API rates are \$([\d.]+) per million tokens in and \$([\d.]+) per million tokens out$/, function (tokensIn: string, tokensOut: string) {
  // The cache's rates stand in the API's usual proportion to the rate in until a scenario gives its own.
  mine(this).rates = { in: Number(tokensIn), out: Number(tokensOut), cacheRead: Number(tokensIn) * 0.1, cacheWrite: Number(tokensIn) * 1.25 };
});

Given(/^the model's API rates are \$([\d.]+) per million tokens read from the cache and \$([\d.]+) per million tokens written to it$/, function (read: string, write: string) {
  const { rates } = mine(this);
  assert.ok(rates, "the scenario gave no rates for tokens in and out");
  Object.assign(rates, { cacheRead: Number(read), cacheWrite: Number(write) });
});

Given(/^(?:an attempt's only|its second) agent call has streamed messages that used (\d+) tokens in and (\d+) tokens out, and has sent no result message$/,
  async function (tokensIn: string, tokensOut: string) {
    await streams(this, startCall(this), Number(tokensIn), Number(tokensOut));
  });

Given("an attempt's only agent call has sent no result message, and its streamed messages used:", async function (table: { hashes(): { tokens: string; count: string }[] }) {
  const counts = new Map(table.hashes().map((r) => [r.tokens, Number(r.count)]));
  const count = (tokens: string) => {
    const n = counts.get(tokens);
    assert.ok(n !== undefined, `the table has no "${tokens}" row`);
    return n;
  };
  message(startCall(this), `m${++mine(this).ids}`, {
    input_tokens: count("in, not from the cache"), cache_read_input_tokens: count("read from the cache"),
    cache_creation_input_tokens: count("written to the cache"), output_tokens: count("out"),
  });
  await settle();
});

Given("an attempt's only agent call has streamed one reply as {int} messages, each giving the reply's usage of {int} tokens in and {int} tokens out, and has sent no result message",
  async function (n: number, tokensIn: number, tokensOut: number) {
    const call = startCall(this);
    const id = `m${++mine(this).ids}`;
    for (let i = 1; i <= n; i++) message(call, id, { input_tokens: tokensIn, output_tokens: tokensOut }, `part ${i}`);
    await settle();
  });

Given(re(`an attempt's first agent call finished with a result message giving ${USAGE}`), async function (tokensIn: string, tokensOut: string, cost: string) {
  const call = startCall(this);
  await streams(this, call, 1_000, 100);
  await finishes(call, usageOf(tokensIn, tokensOut, cost));
});

Given(/^an attempt's first agent call streamed messages that used (\d+) tokens in and (\d+) tokens out, and was cut off before its result message$/,
  async function (tokensIn: string, tokensOut: string) {
    const call = startCall(this);
    await streams(this, call, Number(tokensIn), Number(tokensOut));
    call.cutOff();
    assert.equal((await call.done).ok, false, "the call wasn't cut off");
  });

/** The meter's next report: what the time between two transcript uploads brings. */
export async function reports(world: object): Promise<void> {
  const m = mine(world);
  const before = m.reports.length;
  await settle();
  mock.timers.tick(TRANSCRIPT_UPLOAD_MS);
  await settle();
  m.report = m.reports.length > before ? m.reports.at(-1) : undefined;
}

When("the cell reports the attempt's usage so far", async function () {
  await reports(this);
});

Given("the cell has reported the attempt's usage so far", async function () {
  await reports(this);
});

Given("the cell API failed the cell's first report of the attempt's usage so far", async function () {
  mine(this).failNext = true;
  await reports(this);
});

When("the call streams more messages that use {int} tokens in and {int} tokens out", async function (tokensIn: number, tokensOut: number) {
  await streams(this, lastCall(this), tokensIn, tokensOut);
});

When(re(`the call finishes with a result message giving ${USAGE}, and the attempt goes on`), async function (tokensIn: string, tokensOut: string, cost: string) {
  await finishes(lastCall(this), usageOf(tokensIn, tokensOut, cost));
});

Then(re(`the report gives ${USAGE}`), function (tokensIn: string, tokensOut: string, cost: string) {
  const { report } = mine(this);
  assert.ok(report, "the cell sent no report of the attempt's usage so far");
  assert.deepEqual({ stageId: report.stageId, attempt: report.attempt, ...pick(report) }, { stageId: "green", attempt: 1, ...usageOf(tokensIn, tokensOut, cost) });
});

Then("the attempt's agent call is still running", function () {
  assert.equal(mine(this).failed, 1, "the cell API never failed a report");
  assert.equal(lastCall(this).settled, false, "the agent call ended");
});

// ---- the models' API rates ----

When("the API rates of each model named in the factory's SOP are looked up", function () {
  const sop = loadSop(readFileSync(join(repo, "sop/default.yml"), "utf8"));
  mine(this).looked = new Map(Object.values(sop.models).map((model) => [model, apiRates(model)]));
});

Then("each of those models has a rate above zero for tokens in, tokens out, tokens read from the cache and tokens written to it", function () {
  const { looked } = mine(this);
  assert.ok(looked?.size, "the SOP names no model");
  for (const [model, rates] of looked) {
    assert.ok(rates, `${model} has no API rates`);
    for (const kind of ["in", "out", "cacheRead", "cacheWrite"] as const) assert.ok(rates[kind] > 0, `${model}'s rate for ${kind} is ${rates[kind]}`);
  }
});

// ---- the worker's start lines ----

// PBI 156's "the worker starts" runs `workerStart`: the worker's real main, through PBI 1083's start-worker.ts.
Before({ tags: "@pbi-1525 and @ac-11" }, function () {
  (this as { workerStart?: () => Promise<void> }).workerStart = () => new Promise((resolve) => {
    execFile(process.execPath, [join(repo, "features/fixtures/pbi-1083/start-worker.ts"), join(repo, "src/worker/main.ts")],
      { cwd: repo, env: { PATH: process.env.PATH, HOME: process.env.HOME }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 240_000 },
      (_e, stdout) => {
        mine(this).started = stdout.split("\n").filter((l) => l !== "");
        resolve();
      });
  });
});

Then("exactly one line it prints as it starts says that an attempt the factory closes keeps the usage its cell last reported", function () {
  const { started } = mine(this);
  assert.ok(started?.length, "the worker printed no line as it started");
  const saying = started.filter((l) => /\battempt the factory closes\b.*\bkeeps the usage its cell last reported\b/i.test(l));
  assert.equal(saying.length, 1, `the worker printed ${saying.length} lines saying so:\n${started.join("\n")}`);
  keepLine(this, saying[0]!);
});
