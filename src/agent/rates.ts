// #1525: what each model's tokens cost at its API rates, for an agent call cut off before its result message, which
// has no cost of its own.

/** A model's API rates, in US dollars per million tokens. `in` is for tokens in that the cache had no part in. */
export type ApiRates = { in: number; out: number; cacheRead: number; cacheWrite: number };

/** The model's API rates, or null for a model with none known. A stub: it knows none yet. */
export function apiRates(_model: string): ApiRates | null {
  return null;
}
