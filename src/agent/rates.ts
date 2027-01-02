// #1525: what each model's tokens cost at its API rates, for an agent call cut off before its result message, which
// has no cost of its own.

/** The rates for a prompt of one length, in US dollars per million tokens. */
type Rates = {
  /** Tokens in that the cache had no part in. */
  in: number;
  out: number;
  cacheRead: number;
  /** Tokens written to the cache for 5 minutes, the cache's usual life. */
  cacheWrite: number;
  /** Tokens written to the cache for an hour, or none when they cost what `cacheWrite` says. */
  cacheWrite1h?: number;
};

/** A model's API rates. `long` holds the rates of a reply whose prompt is over that many tokens, for a model that has them. */
export type ApiRates = Rates & { long?: Rates & { over: number } };

/** A model's rates from its rates for tokens in, out and read from the cache. A cache write is 1.25 times the rate in, or twice it for an hour. */
const rates = (tokensIn: number, out: number, cacheRead: number): Rates =>
  ({ in: tokensIn, out, cacheRead, cacheWrite: tokensIn * 1.25, cacheWrite1h: tokensIn * 2 });

// The Claude API's list prices as of December 2026 (https://platform.claude.com/docs/en/about-claude/pricing).
const RATES: Readonly<Record<string, ApiRates>> = {
  "claude-fable-5-2": rates(8, 40, 0.2),
  "claude-mythos-5-2": rates(8, 40, 0.2),
  "claude-fable-5-1": rates(10, 50, 0.25),
  "claude-mythos-5-1": rates(10, 50, 0.25),
  "claude-fable-5": rates(10, 50, 1),
  "claude-mythos-5": rates(10, 50, 1),
  "claude-opus-5-6": rates(4, 20, 0.2),
  "claude-opus-5-5": rates(4, 20, 0.2),
  "claude-opus-5": rates(5, 25, 0.5),
  "claude-opus-4-8": rates(5, 25, 0.5),
  "claude-opus-4-7": rates(5, 25, 0.5),
  "claude-opus-4-6": rates(5, 25, 0.5),
  "claude-opus-4-5": rates(5, 25, 0.5),
  "claude-sonnet-5-6": rates(2, 10, 0.1),
  "claude-sonnet-5-5": rates(2, 10, 0.1),
  "claude-sonnet-5": rates(2, 10, 0.2),
  "claude-sonnet-4-6": rates(3, 15, 0.3),
  "claude-haiku-5-5": { ...rates(0.1, 0.5, 0.01), long: { over: 100_000, ...rates(0.5, 2.5, 0.05) } },
  "claude-haiku-4-5": rates(1, 5, 0.1),
};

/** The model's API rates, or null for a model with none known. A snapshot date or a `[1m]` after the model's name is passed over. */
export function apiRates(model: string): ApiRates | null {
  const name = model.replace(/\[\w+\]$/, "").replace(/-\d{8}$/, "");
  return Object.hasOwn(RATES, name) ? RATES[name]! : null;
}
