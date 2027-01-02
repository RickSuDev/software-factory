// #1217: what a model response's tokens cost, for a call that ended with no result message to give its cost. Anthropic's
// API prices, in dollars per million tokens. A result's own cost always comes first (foldMessages in run.ts). Add a
// model here when the SOP or an agent starts to use it: one with no price costs nothing, and the cell API then logs an
// attempt that used only such models.

/** A response's tokens, as the API's `usage` reports them. */
export type ResponseUsage = {
  input_tokens?: number | null; output_tokens?: number | null;
  cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null;
  /** How the cache writes split by how long the cache keeps them. Without it, each counts as a 5-minute write. */
  cache_creation?: { ephemeral_1h_input_tokens?: number | null } | null;
};

type Price = { input: number; output: number; cacheRead: number };
/** `long` is the price of a whole response whose prompt is over `LONG_PROMPT` tokens, for a model that has one. */
type ModelPrice = Price & { long?: Price };

const LONG_PROMPT = 100_000;
// A cache write costs these times the input price, on every model.
const WRITE_5M = 1.25;
const WRITE_1H = 2;

const PRICES: Record<string, ModelPrice> = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25 },
  "claude-fable-5": { input: 10, output: 50, cacheRead: 1 },
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-7": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-6": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2 },
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, long: { input: 0.5, output: 2.5, cacheRead: 0.05 } },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1 },
};

/** What one response of `model` cost in dollars, or 0 for a model with no price here. */
export function responseCost(model: string | undefined, u: ResponseUsage): number {
  // An older model's id can end with its release date, and a 1M-context one with `[1m]`.
  const id = (model ?? "").replace(/\[1m\]$/, "").replace(/-\d{8}$/, "");
  if (!Object.hasOwn(PRICES, id)) return 0;
  const [input, read, written] = [u.input_tokens ?? 0, u.cache_read_input_tokens ?? 0, u.cache_creation_input_tokens ?? 0];
  const hour = Math.min(u.cache_creation?.ephemeral_1h_input_tokens ?? 0, written);
  const known = PRICES[id]!;
  const p = known.long && input + read + written > LONG_PROMPT ? known.long : known;
  const newTokens = input + (written - hour) * WRITE_5M + hour * WRITE_1H;
  return (newTokens * p.input + read * p.cacheRead + (u.output_tokens ?? 0) * p.output) / 1_000_000;
}
