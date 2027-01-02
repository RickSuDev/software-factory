// #1525: what an agent call has used so far, read from its messages as they stream, so a call still in progress, or one
// cut off before its result message, has its tokens counted and a cost worked out from them at the model's API rates.
import type { ApiRates } from "./rates.ts";

/** What was used. `costPartial` is set when some of the tokens ran on a model with no known rates, so `costUsd` leaves them out. */
export type Spent = { tokensIn: number; tokensOut: number; costUsd: number; costPartial?: true };

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

type TokenUsage = {
  input_tokens?: unknown; output_tokens?: unknown; cache_read_input_tokens?: unknown; cache_creation_input_tokens?: unknown;
  cache_creation?: { ephemeral_1h_input_tokens?: unknown } | null;
};

/** One reply's tokens, and their cost at `r`. With no rates the cost is left out, and marked so. */
export function spentOn(u: TokenUsage, r: ApiRates | null): Spent {
  const fresh = count(u.input_tokens);
  const read = count(u.cache_read_input_tokens);
  const written = count(u.cache_creation_input_tokens);
  const hour = Math.min(written, count(u.cache_creation?.ephemeral_1h_input_tokens));
  const tokensIn = fresh + read + written;
  const tokensOut = count(u.output_tokens);
  if (!r) return { tokensIn, tokensOut, costUsd: 0, ...(tokensIn + tokensOut > 0 ? { costPartial: true } : {}) };
  const at = r.long && tokensIn > r.long.over ? r.long : r;
  const costUsd = (fresh * at.in + read * at.cacheRead + (written - hour) * at.cacheWrite + hour * (at.cacheWrite1h ?? at.cacheWrite) + tokensOut * at.out) / 1e6;
  return { tokensIn, tokensOut, costUsd };
}

export const sum = (all: Iterable<Spent>): Spent => {
  const s: Spent = { tokensIn: 0, tokensOut: 0, costUsd: 0 };
  for (const x of all) {
    s.tokensIn += x.tokensIn;
    s.tokensOut += x.tokensOut;
    s.costUsd += x.costUsd;
    if (x.costPartial) s.costPartial = true;
  }
  return s;
};

/**
 * A session's totals after a call: `reported`, what its last result message gave, and `used`, which adds what was used
 * since, as by a call cut off before its result. They differ because only a call that ended well is sure to have saved
 * its totals with the session.
 */
export type SessionSpent = { reported: Spent; used: Spent };

export const NOTHING: Readonly<Spent> = { tokensIn: 0, tokensOut: 0, costUsd: 0 };

/**
 * What a call that resumed a session added to it, from a result's running total. The result goes on from the totals the
 * session saved, which may leave out what a call cut off after its last result used. So the largest of `earlier`'s
 * totals the result can hold, on top of `heardIn`, the tokens in of the call's own replies before it, is taken off.
 * When it can hold neither, the session had saved none, and the result is the call's own.
 */
export function addedTo(earlier: SessionSpent | undefined, total: Spent, heardIn: number): Spent {
  const saved = [earlier?.used, earlier?.reported].find((e) => e && total.tokensIn >= e.tokensIn + heardIn);
  if (!saved) return total;
  return { tokensIn: total.tokensIn - saved.tokensIn, tokensOut: Math.max(0, total.tokensOut - saved.tokensOut), costUsd: Math.max(0, total.costUsd - saved.costUsd) };
}

/**
 * Counts one call to `model`. `hear` takes each transcript line. One reply comes as a message per content block, each
 * with the same id and the reply's usage so far, so each id counts once, at its latest. A result message's modelUsage
 * is the running total with its real cost, so it takes the place of everything before it, unless it's zeroed, as after
 * a crash.
 *
 * `earlier` is the totals of the session the call resumes. A resumed session's results go on from the totals it saved,
 * so `addedTo` takes those off, or they'd count again with each call. `session` gives the totals for the next call that
 * resumes it.
 */
export function usageTally(model: string, rates: (model: string) => ApiRates | null, earlier?: SessionSpent):
  { hear(line: string): void; spent(): Spent; session(): SessionSpent } {
  let settled = NOTHING;
  let reported = earlier?.reported ?? NOTHING;
  let used = earlier?.used ?? NOTHING;
  const replies = new Map<string, Spent>();
  // The tokens in of every reply of the call, those before its last result too.
  const heard = new Map<string, number>();
  return {
    hear(line) {
      let m: { type?: unknown; message?: { id?: unknown; model?: unknown; usage?: TokenUsage | null } | null; modelUsage?: Record<string, Record<string, unknown>> | null } | null;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (m?.type === "result" && m.modelUsage && typeof m.modelUsage === "object") {
        const total = sum(Object.values(m.modelUsage).map((u) => ({
          tokensIn: count(u.inputTokens) + count(u.cacheReadInputTokens) + count(u.cacheCreationInputTokens),
          tokensOut: count(u.outputTokens), costUsd: count(u.costUSD),
        })));
        // A result after a crash may give zeros, which say nothing of what the call or its session used, so what was
        // counted before it stands.
        if (total.tokensIn === 0) return;
        settled = addedTo(earlier, total, [...heard.values()].reduce((a, b) => a + b, 0));
        replies.clear();
        reported = used = total;
      } else if (m?.type === "assistant" && m.message?.usage && typeof m.message.id === "string") {
        // A subagent may run on another model than the call, so each reply is charged at its own model's rates,
        // or at the call's when its own model has none.
        const own = typeof m.message.model === "string" ? rates(m.message.model) : null;
        const reply = spentOn(m.message.usage, own ?? rates(model));
        replies.set(m.message.id, reply);
        heard.set(m.message.id, reply.tokensIn);
      }
    },
    spent: () => sum([settled, ...replies.values()]),
    session: () => ({ reported, used: sum([used, ...replies.values()]) }),
  };
}
