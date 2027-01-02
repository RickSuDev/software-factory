import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { loadSop } from "../config/sop.ts";
import { apiRates, type ApiRates } from "./rates.ts";
import { usageTally, type Spent } from "./usage-tally.ts";

const rates: ApiRates = { in: 10, out: 50, cacheRead: 1, cacheWrite: 12.5 };
const reply = (id: string, usage: Record<string, unknown>, model = "m") => JSON.stringify({ type: "assistant", message: { id, model, usage } });
const result = (tokensIn: number, tokensOut: number, costUSD: number) => JSON.stringify({ type: "result",
  modelUsage: { m: { inputTokens: tokensIn, outputTokens: tokensOut, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD } } });
const near = (a: Spent, tokensIn: number, tokensOut: number, costUsd: number, partial?: true) =>
  assert.deepEqual({ ...a, costUsd: Number(a.costUsd.toFixed(6)) }, { tokensIn, tokensOut, costUsd, ...(partial ? { costPartial: true } : {}) });

describe("usageTally (#1525)", () => {
  test("charges each kind of token at its own rate, an hour's cache write at its own when there is one", () => {
    const usage = { input_tokens: 20_000, cache_read_input_tokens: 80_000, cache_creation_input_tokens: 20_000, output_tokens: 8_000, cache_creation: { ephemeral_1h_input_tokens: 10_000 } };
    const plain = usageTally("m", () => rates);
    plain.hear(reply("a", usage));
    near(plain.spent(), 120_000, 8_000, 0.93);
    const hour = usageTally("m", () => ({ ...rates, cacheWrite1h: 20 }));
    hour.hear(reply("a", usage));
    near(hour.spent(), 120_000, 8_000, 1.005);
  });

  test("counts a reply once, at the usage its last message gives", () => {
    const t = usageTally("m", () => rates);
    t.hear(reply("a", { input_tokens: 1_000, output_tokens: 1 }));
    t.hear(reply("a", { input_tokens: 1_000, output_tokens: 200 }));
    near(t.spent(), 1_000, 200, 0.02);
  });

  /** A response as the pinned CLI streams it, its output a placeholder of 1 until the message_delta that ends it. */
  const event = (e: object, parent: string | null = null) => ({ type: "stream_event", parent_tool_use_id: parent, event: e });
  const begins = (id: string, parent: string | null = null) => event({ type: "message_start", message: { id, model: "m", usage: { input_tokens: 1_000, output_tokens: 1 } } }, parent);
  const ends = (output: number, parent: string | null = null) => event({ type: "message_delta", usage: { output_tokens: output } }, parent);

  test("a finished response counts the output its message_delta gives, whichever of its messages comes last (#1792)", () => {
    const t = usageTally("m", () => rates);
    const message = reply("a", { input_tokens: 1_000, output_tokens: 1 });
    t.take(begins("a"));
    t.hear(message);
    near(t.spent(), 1_000, 1, 0.01005);
    t.take(ends(500));
    near(t.spent(), 1_000, 500, 0.035);
    t.hear(message);
    near(t.spent(), 1_000, 500, 0.035);
  });

  test("a message_delta goes to its own conversation's response, and one with none begun counts nothing (#1792)", () => {
    const t = usageTally("m", () => rates);
    t.take(ends(500));
    near(t.spent(), 0, 0, 0);
    t.take(begins("a"));
    t.take(begins("b", "toolu_1"));
    t.take(ends(500));
    near(t.spent(), 2_000, 501, 0.04505);
  });

  test("a result replaces the output stream events gave, and the session's next call takes off what a cut-off one used (#1792)", () => {
    const t = usageTally("m", () => rates);
    t.take(begins("a"));
    t.take(ends(1_200));
    t.hear(result(5_000, 800, 0.5));
    near(t.spent(), 5_000, 800, 0.5);
    t.take(begins("b"));
    t.take(ends(500));
    near(t.spent(), 6_000, 1_300, 0.535);
    const next = usageTally("m", () => rates, t.session());
    next.hear(result(7_000, 1_400, 0.6));
    near(next.spent(), 1_000, 100, 0.065);
  });

  test("a result takes the place of what came before it, and later replies add to it", () => {
    const t = usageTally("m", () => rates);
    t.hear(reply("a", { input_tokens: 1_000, output_tokens: 200 }));
    t.hear(result(5_000, 300, 0.5));
    near(t.spent(), 5_000, 300, 0.5);
    t.hear(reply("b", { input_tokens: 1_000, output_tokens: 200 }));
    near(t.spent(), 6_000, 500, 0.52);
  });

  test("a subagent's reply is charged at its own model's rates, and one of an unknown model at the call's", () => {
    const t = usageTally("m", (model) => (model === "m" ? rates : model === "small" ? { in: 1, out: 5, cacheRead: 0.1, cacheWrite: 1.25 } : null));
    t.hear(reply("a", { input_tokens: 100_000, output_tokens: 0 }, "small"));
    near(t.spent(), 100_000, 0, 0.1);
    t.hear(reply("b", { input_tokens: 100_000, output_tokens: 0 }, "unheard-of"));
    near(t.spent(), 200_000, 0, 1.1);
  });

  test("passes over lines that carry no usage, and marks the cost partial for a model with no rates", () => {
    const t = usageTally("m", () => null);
    for (const line of ["not json", "null", "{}", JSON.stringify({ type: "user", message: { content: [] } }), JSON.stringify({ type: "assistant", message: { id: "x" } })]) t.hear(line);
    near(t.spent(), 0, 0, 0);
    t.hear(reply("a", { input_tokens: 10, output_tokens: 2 }));
    near(t.spent(), 10, 2, 0, true);
    t.hear(result(10, 2, 0.5));
    near(t.spent(), 10, 2, 0.5);
  });

  test("a call that resumes a session leaves out what the session had used before it", () => {
    const first = usageTally("m", () => rates);
    first.hear(result(100_000, 4_000, 0.5));
    const second = usageTally("m", () => rates, first.session());
    second.hear(reply("b", { input_tokens: 50_000, output_tokens: 1_000 }));
    near(second.spent(), 50_000, 1_000, 0.55);
    second.hear(result(150_000, 5_000, 1));
    near(second.spent(), 50_000, 1_000, 0.5);
    second.hear(result(160_000, 5_500, 1.25));
    near(second.spent(), 60_000, 1_500, 0.75);
    const third = usageTally("m", () => rates, second.session());
    third.hear(result(170_000, 6_000, 1.5));
    near(third.spent(), 10_000, 500, 0.25);
  });

  test("a resumed session that saved no totals, or none for a call that was cut off, still counts each call once", () => {
    const first = usageTally("m", () => rates);
    first.hear(result(100_000, 4_000, 0.5));
    const fresh = usageTally("m", () => rates, first.session());
    fresh.hear(reply("b", { input_tokens: 120_000, output_tokens: 1_000 }));
    fresh.hear(result(120_000, 1_000, 0.75));
    near(fresh.spent(), 120_000, 1_000, 0.75);
    const cut = usageTally("m", () => rates, first.session());
    cut.hear(reply("c", { input_tokens: 30_000, output_tokens: 0 }));
    for (const [total, cost] of [[150_000, 0.75], [180_000, 1.05]] as const) {
      const next = usageTally("m", () => rates, cut.session());
      next.hear(reply("d", { input_tokens: 50_000, output_tokens: 0 }));
      next.hear(result(total, 4_000, cost));
      near(next.spent(), 50_000, 0, 0.25);
    }
  });

  test("a resumed call that crashes with zeros keeps the session's totals for the next", () => {
    const first = usageTally("m", () => rates);
    first.hear(result(100_000, 4_000, 0.5));
    const crashed = usageTally("m", () => rates, first.session());
    crashed.hear(result(0, 0, 0));
    near(crashed.spent(), 0, 0, 0);
    const next = usageTally("m", () => rates, crashed.session());
    next.hear(result(110_000, 4_500, 0.75));
    near(next.spent(), 10_000, 500, 0.25);
  });

  test("a result zeroed by a crash erases nothing the call had counted", () => {
    const empty = JSON.stringify({ type: "result", subtype: "error_during_execution", modelUsage: {} });
    for (const zeroed of [empty, result(0, 0, 0)]) {
      const t = usageTally("m", () => rates);
      t.hear(reply("a", { input_tokens: 1_000, output_tokens: 200 }));
      t.hear(zeroed);
      near(t.spent(), 1_000, 200, 0.02);
      t.hear(result(5_000, 300, 0.5));
      t.hear(zeroed);
      near(t.spent(), 5_000, 300, 0.5);
      t.hear(reply("b", { input_tokens: 1_000, output_tokens: 200 }));
      t.hear(zeroed);
      near(t.spent(), 6_000, 500, 0.52);

      const resumed = usageTally("m", () => rates, t.session());
      resumed.hear(reply("c", { input_tokens: 2_000, output_tokens: 0 }));
      resumed.hear(zeroed);
      near(resumed.spent(), 2_000, 0, 0.02);
      const next = usageTally("m", () => rates, resumed.session());
      next.hear(result(9_000, 600, 0.75));
      near(next.spent(), 1_000, 100, 0.21);
    }
  });

  test("a prompt over a model's long-prompt limit is charged at its long rates", () => {
    const cost = (tokens: number) => {
      const t = usageTally("claude-haiku-5-5", apiRates);
      t.hear(reply("a", { input_tokens: tokens, output_tokens: 0 }, "claude-haiku-5-5"));
      return Number(t.spent().costUsd.toFixed(6));
    };
    assert.equal(cost(100_000), 0.01);
    assert.equal(cost(200_000), 0.1);
  });
});

test("apiRates passes over a snapshot date and a context suffix, and knows no made-up model (#1525)", () => {
  assert.deepEqual(apiRates("claude-haiku-4-5-20251001"), apiRates("claude-haiku-4-5"));
  assert.deepEqual(apiRates("claude-opus-5-5[1m]"), apiRates("claude-opus-5-5"));
  assert.equal(apiRates("claude-opus-5-5")?.cacheRead, 0.2);
  for (const older of ["claude-opus-4-7", "claude-opus-4-6", "claude-sonnet-4-6"]) assert.ok(apiRates(older), older);
  assert.equal(apiRates("m"), null);
  assert.equal(apiRates("constructor"), null);
});

test("every model the default SOP names has API rates (#1217)", () => {
  const { models } = loadSop(readFileSync(new URL("../../sop/default.yml", import.meta.url), "utf8"));
  for (const model of Object.values(models)) assert.ok(apiRates(model), model);
});
