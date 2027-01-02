import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { apiRates, type ApiRates } from "./rates.ts";
import { usageTally } from "./usage-tally.ts";

const rates: ApiRates = { in: 10, out: 50, cacheRead: 1, cacheWrite: 12.5 };
const reply = (id: string, usage: Record<string, unknown>, model = "m") => JSON.stringify({ type: "assistant", message: { id, model, usage } });
const result = (tokensIn: number, tokensOut: number, costUSD: number) => JSON.stringify({ type: "result",
  modelUsage: { m: { inputTokens: tokensIn, outputTokens: tokensOut, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD } } });
const near = (a: { tokensIn: number; tokensOut: number; costUsd: number }, tokensIn: number, tokensOut: number, costUsd: number) =>
  assert.deepEqual({ ...a, costUsd: Number(a.costUsd.toFixed(6)) }, { tokensIn, tokensOut, costUsd });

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

  test("a result takes the place of what came before it, and later replies add to it", () => {
    const t = usageTally("m", () => rates);
    t.hear(reply("a", { input_tokens: 1_000, output_tokens: 200 }));
    assert.equal(t.unfinished(), true);
    t.hear(result(5_000, 300, 0.5));
    near(t.spent(), 5_000, 300, 0.5);
    assert.equal(t.unfinished(), false);
    t.hear(reply("b", { input_tokens: 1_000, output_tokens: 200 }));
    near(t.spent(), 6_000, 500, 0.52);
    assert.equal(t.unfinished(), true);
  });

  test("a subagent's reply is charged at its own model's rates, and one of an unknown model at the call's", () => {
    const t = usageTally("m", (model) => (model === "m" ? rates : model === "small" ? { in: 1, out: 5, cacheRead: 0.1, cacheWrite: 1.25 } : null));
    t.hear(reply("a", { input_tokens: 100_000, output_tokens: 0 }, "small"));
    near(t.spent(), 100_000, 0, 0.1);
    t.hear(reply("b", { input_tokens: 100_000, output_tokens: 0 }, "unheard-of"));
    near(t.spent(), 200_000, 0, 1.1);
  });

  test("passes over lines that carry no usage, and keeps the tokens of a model with no rates", () => {
    const t = usageTally("m", () => null);
    for (const line of ["not json", "null", "{}", JSON.stringify({ type: "user", message: { content: [] } }), JSON.stringify({ type: "assistant", message: { id: "x" } })]) t.hear(line);
    near(t.spent(), 0, 0, 0);
    t.hear(reply("a", { input_tokens: 10, output_tokens: 2 }));
    near(t.spent(), 10, 2, 0);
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
  assert.equal(apiRates("m"), null);
  assert.equal(apiRates("constructor"), null);
});
