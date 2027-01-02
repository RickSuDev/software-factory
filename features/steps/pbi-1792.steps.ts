// Step definitions for features/pbi-1792-usage-so-far-counts-real-output.feature.
//
// The attempt, its scripted agent calls, the model's rates and the cell's reports are PBI 1525's: the engine's real
// stageMeter over the cell's real runAgent, handed a fake Agent SDK stream. The steps here add what the stream holds:
// - A response comes as the pinned CLI streams it: a message_start event, an assistant message per content block, each
//   with the usage the response began with, and, as it ends, a message_delta event with its own output count.
// - A subagent's response comes as its assistant message alone, with no stream event, under the tool call that started it.
// - "The cell ends the attempt" closes the meter, whose figures go in the attempt's closing report. Those are costed at
//   the rates in src/agent/rates.ts, which for these steps' model are the scenarios' $4 and $20.
// - "The cell reported that usage so far to the factory" sends the report the meter made, as it made it, through PBI
//   1525's real HTTP client to the real cell API.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { stageMeter } from "../../src/cell/engine.ts";
import { long } from "./pbi-8.steps.ts";
import { cellOf, finishes, givesResult, lastCall, mine, MODEL, pick, re, reports, settle, startCall, USAGE, usageOf, type Call } from "./pbi-1525.steps.ts";

type Ctx = { ids: number; streaming: boolean; ended?: ReturnType<ReturnType<typeof stageMeter>["close"]> };

function ctx(world: object): Ctx {
  const w = world as { pbi1792?: Ctx };
  w.pbi1792 ??= { ids: 0, streaming: false };
  return w.pbi1792;
}

const ids = { session_id: "scenario-1792" };
const BEGAN = String.raw`began with (\d+) tokens in and (\d+) tokens? out`;

function usage(tokensIn: number, tokensOut: number) {
  return { input_tokens: tokensIn, output_tokens: tokensOut, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
}

const event = (call: Call, e: object) => call.push({ type: "stream_event", event: e, parent_tool_use_id: null, ...ids });

function begins(world: object, call: Call, tokensIn: string, tokensOut: string, messages = 1): void {
  const c = ctx(world);
  assert.equal(c.streaming, false, "the call is still streaming another response");
  c.streaming = true;
  const begun = { id: `r${++c.ids}`, type: "message", role: "assistant", model: MODEL, content: [] as object[], stop_reason: null, usage: usage(Number(tokensIn), Number(tokensOut)) };
  event(call, { type: "message_start", message: begun });
  for (let i = 1; i <= messages; i++) {
    call.push({ type: "assistant", parent_tool_use_id: null, message: { ...begun, content: [{ type: "text", text: `part ${i}` }] }, ...ids });
  }
}

function ends(world: object, call: Call, tokensOut: string): void {
  const c = ctx(world);
  assert.equal(c.streaming, true, "the call is streaming no response");
  c.streaming = false;
  event(call, { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: Number(tokensOut) } });
  event(call, { type: "message_stop" });
}

async function streamed(world: object, call: Call, tokensIn: string, began: string, ended: string, messages = 1): Promise<void> {
  begins(world, call, tokensIn, began, messages);
  ends(world, call, ended);
  await settle();
}

// ---- the attempt's agent calls ----

Given(/^(?:an attempt's only|its second) agent call has sent no result message$/, function () {
  startCall(this);
});

Given(re(String.raw`(?:an attempt's|green attempt 1's) only agent call streamed a response that ${BEGAN} and ended with (\d+) tokens out(?:, and has sent no result message)?`),
  async function (tokensIn: string, began: string, ended: string) {
    await streamed(this, startCall(this), tokensIn, began, ended);
  });

Given(re(String.raw`an attempt's (?:only|first) agent call was cut off before its result message, after a response that ${BEGAN} and ended with (\d+) tokens out`),
  async function (tokensIn: string, began: string, ended: string) {
    const call = startCall(this);
    await streamed(this, call, tokensIn, began, ended);
    call.cutOff();
    assert.equal((await call.done).ok, false, "the call wasn't cut off");
  });

Given(re(`an attempt's only agent call sent a result message giving ${USAGE}, and went on`), async function (tokensIn: string, tokensOut: string, cost: string) {
  givesResult(startCall(this), usageOf(tokensIn, tokensOut, cost));
  await settle();
});

Given(re(`the call then finished with a result message giving ${USAGE}`), async function (tokensIn: string, tokensOut: string, cost: string) {
  await finishes(lastCall(this), usageOf(tokensIn, tokensOut, cost));
});

// ---- the responses of a call ----

Given(re(String.raw`the call streamed a response(?: in (\d+) messages)? that ${BEGAN}, and ended with (\d+) tokens out`),
  async function (messages: string | undefined, tokensIn: string, began: string, ended: string) {
    await streamed(this, lastCall(this), tokensIn, began, ended, Number(messages ?? 1));
  });

Given(re(`the call is streaming a response that ${BEGAN}, and hasn't ended`), async function (tokensIn: string, began: string) {
  begins(this, lastCall(this), tokensIn, began);
  await settle();
});

Given("a subagent of the call sent a response whose messages give {int} tokens in and {int} tokens out", async function (tokensIn: number, tokensOut: number) {
  lastCall(this).push({
    type: "assistant", parent_tool_use_id: "toolu_subagent", ...ids,
    message: { id: `r${++ctx(this).ids}`, type: "message", role: "assistant", model: MODEL, content: [{ type: "text", text: "a subagent's answer" }], stop_reason: null, usage: usage(tokensIn, tokensOut) },
  });
  await settle();
});

When(/^the response(?: the call is streaming)? ends with (\d+) tokens out$/, async function (tokensOut: string) {
  ends(this, lastCall(this), tokensOut);
  await settle();
});

// ---- what the cell reports and records ----

Given("the cell reported that usage so far to the factory", long, async function () {
  await reports(this);
  const { report } = mine(this);
  assert.ok(report, "the cell made no report of the attempt's usage so far");
  await (await cellOf(this)).usage(report);
});

When("the cell ends the attempt", function () {
  const { meter } = mine(this);
  assert.ok(meter, "no attempt is open");
  ctx(this).ended = meter.close();
});

Then(re(`the cell's final figures for the attempt are ${USAGE}`), function (tokensIn: string, tokensOut: string, cost: string) {
  const { ended } = ctx(this);
  assert.ok(ended, "the cell ended no attempt");
  assert.deepEqual(pick(ended), usageOf(tokensIn, tokensOut, cost), "the attempt's final figures");
});
