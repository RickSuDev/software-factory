// #1525: what an agent call has used so far, read from its messages as they stream, so a call still in progress, or one
// cut off before its result message, has its tokens counted and a cost worked out from them at the model's API rates.
import type { ApiRates } from "./rates.ts";

export type Spent = { tokensIn: number; tokensOut: number; costUsd: number };

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

type TokenUsage = {
  input_tokens?: unknown; output_tokens?: unknown; cache_read_input_tokens?: unknown; cache_creation_input_tokens?: unknown;
  cache_creation?: { ephemeral_1h_input_tokens?: unknown } | null;
};

/** One reply's tokens, and their cost at `r`, or a cost of 0 with no rates. */
function spentOn(u: TokenUsage, r: ApiRates | null): Spent {
  const fresh = count(u.input_tokens);
  const read = count(u.cache_read_input_tokens);
  const written = count(u.cache_creation_input_tokens);
  const hour = Math.min(written, count(u.cache_creation?.ephemeral_1h_input_tokens));
  const tokensIn = fresh + read + written;
  const tokensOut = count(u.output_tokens);
  if (!r) return { tokensIn, tokensOut, costUsd: 0 };
  const at = r.long && tokensIn > r.long.over ? r.long : r;
  const costUsd = (fresh * at.in + read * at.cacheRead + (written - hour) * at.cacheWrite + hour * (at.cacheWrite1h ?? at.cacheWrite) + tokensOut * at.out) / 1e6;
  return { tokensIn, tokensOut, costUsd };
}

export const sum = (all: Iterable<Spent>): Spent => {
  const s = { tokensIn: 0, tokensOut: 0, costUsd: 0 };
  for (const x of all) {
    s.tokensIn += x.tokensIn;
    s.tokensOut += x.tokensOut;
    s.costUsd += x.costUsd;
  }
  return s;
};

/**
 * Counts one call to `model`. `hear` takes each transcript line. One reply comes as a message per content block, each
 * with the same id and the reply's usage so far, so each id counts once, at its latest. A result message's modelUsage
 * is the call's running total with its real cost, so it takes the place of everything before it. `unfinished` is true
 * while messages have used tokens since the last result, so the call's own result doesn't say all it used.
 */
export function usageTally(model: string, rates: (model: string) => ApiRates | null): { hear(line: string): void; spent(): Spent; unfinished(): boolean } {
  let settled: Spent = { tokensIn: 0, tokensOut: 0, costUsd: 0 };
  const replies = new Map<string, Spent>();
  return {
    hear(line) {
      let m: { type?: unknown; message?: { id?: unknown; model?: unknown; usage?: TokenUsage | null } | null; modelUsage?: Record<string, Record<string, unknown>> | null } | null;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (m?.type === "result" && m.modelUsage && typeof m.modelUsage === "object") {
        settled = sum(Object.values(m.modelUsage).map((u) => ({
          tokensIn: count(u.inputTokens) + count(u.cacheReadInputTokens) + count(u.cacheCreationInputTokens),
          tokensOut: count(u.outputTokens), costUsd: count(u.costUSD),
        })));
        replies.clear();
      } else if (m?.type === "assistant" && m.message?.usage && typeof m.message.id === "string") {
        // A subagent may run on another model than the call, so each reply is charged at its own model's rates.
        const own = typeof m.message.model === "string" ? rates(m.message.model) : null;
        replies.set(m.message.id, spentOn(m.message.usage, own ?? rates(model)));
      }
    },
    spent: () => sum([settled, ...replies.values()]),
    unfinished: () => replies.size > 0,
  };
}
