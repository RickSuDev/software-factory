import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadSop } from "../config/sop.ts";
import { responseCost } from "./prices.ts";

const M = 1_000_000;
const near = (got: number, want: number) => assert.ok(Math.abs(got - want) < 1e-9, `${got}, not ${want}`);

test("each kind of token costs its own price (#1217)", () => {
  near(responseCost("claude-opus-5-5", { input_tokens: M }), 4);
  near(responseCost("claude-opus-5-5", { output_tokens: M }), 20);
  near(responseCost("claude-opus-5-5", { cache_read_input_tokens: M }), 0.2);
  near(responseCost("claude-opus-5-5", { cache_creation_input_tokens: M }), 5);
  near(responseCost("claude-opus-5-5", { cache_creation_input_tokens: M, cache_creation: { ephemeral_1h_input_tokens: M / 2 } }), 2.5 + 4);
});

test("a Haiku 5.5 prompt over 100,000 tokens, cached ones included, costs the long prompt's price (#1217)", () => {
  near(responseCost("claude-haiku-5-5", { input_tokens: 100_000, output_tokens: 1000 }), 0.01 + 0.0005);
  near(responseCost("claude-haiku-5-5", { input_tokens: 50_000, cache_read_input_tokens: 50_001, output_tokens: 1000 }), 0.025 + 50_001 * 0.05 / M + 0.0025);
});

test("a dated or 1M-context id costs its model's price, and a model with no price costs nothing (#1217)", () => {
  near(responseCost("claude-haiku-4-5-20251001", { input_tokens: M }), 1);
  near(responseCost("claude-opus-5-5[1m]", { input_tokens: M }), 4);
  for (const model of [undefined, "<synthetic>", "constructor"]) assert.equal(responseCost(model, { input_tokens: M }), 0);
});

test("every model the default SOP names has a price (#1217)", () => {
  const { models } = loadSop(readFileSync(new URL("../../sop/default.yml", import.meta.url), "utf8"));
  for (const model of Object.values(models)) assert.ok(responseCost(model, { input_tokens: M }) > 0, model);
});
