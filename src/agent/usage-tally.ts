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

/** What `usageTally` reads of a message: an Agent SDK message fits it, and so does a parsed transcript line. */
type HeardMessage = {
  type?: unknown;
  /** On an assistant message and a stream event: the tool call whose subagent wrote it, or null for the call's own agent. */
  parent_tool_use_id?: unknown;
  message?: unknown;
  modelUsage?: unknown;
  event?: { type?: unknown; message?: unknown; usage?: TokenUsage | null } | null;
};
type HeardResponse = { id?: unknown; model?: unknown; usage?: TokenUsage | null } | null | undefined;

const GROWING = ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"] as const;

/**
 * Counts one call to `model`: the running total of its last result, and the tokens each response since used, with their
 * cost at the `rates` of its own model, or of the call's when its own has none. So a call still in progress, or one that
 * ends before its result or in a turn after one, is charged for that too. Both the usage reported while an attempt runs
 * (#1525) and the usage a call ends with (#1217) come from here, so they can't differ (#1792).
 *
 * `take` is given each message of the call, its stream events included. `hear` does the same from a transcript line.
 *
 * Claude Code sends a response's assistant messages, one per content block, with the usage the response began with,
 * whose output count is only a placeholder. The count comes at the response's end, in the stream's `message_delta`,
 * which names no response, so it goes to the one its conversation began last. Each count only grows as a response
 * streams, so the largest one reported is kept, whichever message brings it. Claude Code sends no stream events for a
 * subagent's responses, so their output, like that of a response cut off midway, counts only as their messages gave it.
 *
 * A result message's modelUsage is the running total with its real cost, so it takes the place of everything before it,
 * unless it's zeroed, as after a crash.
 *
 * `earlier` is the totals of the session the call resumes. A resumed session's results go on from the totals it saved,
 * so `addedTo` takes those off, or they'd count again with each call. `session` gives the totals for the next call that
 * resumes it, and `lastResult` the last result's total as it came, with the tokens in of the call's responses before it.
 */
export function usageTally(model: string, rates: (model: string) => ApiRates | null, earlier?: SessionSpent): {
  take(m: HeardMessage | null): void; hear(line: string): void;
  spent(): Spent; session(): SessionSpent; lastResult(): { total: Spent; heardIn: number } | undefined;
} {
  let settled = NOTHING;
  let reported = earlier?.reported ?? NOTHING;
  let used = earlier?.used ?? NOTHING;
  let last: { total: Spent; heardIn: number } | undefined;
  // Each response since the last result, by its id.
  const responses = new Map<string, { model?: string; usage: TokenUsage }>();
  // The response each conversation began last, by the tool call that started the conversation.
  const streaming = new Map<unknown, string>();
  // The tokens in of every response of the call, those before its last result too.
  const heard = new Map<string, number>();

  const report = (id: string, by: unknown, u: TokenUsage) => {
    const was = responses.get(id);
    const usage: TokenUsage = { cache_creation: u.cache_creation ?? was?.usage.cache_creation };
    for (const k of GROWING) usage[k] = Math.max(count(was?.usage[k]), count(u[k]));
    responses.set(id, { model: typeof by === "string" ? by : was?.model, usage });
  };
  const sinceResult = () => [...responses.values()].map((r) => spentOn(r.usage, rates(r.model ?? "") ?? rates(model)));

  const take = (m: HeardMessage | null) => {
    if (m?.type === "result" && m.modelUsage && typeof m.modelUsage === "object") {
      const total = sum(Object.values(m.modelUsage as Record<string, Record<string, unknown>>).map((u) => ({
        tokensIn: count(u.inputTokens) + count(u.cacheReadInputTokens) + count(u.cacheCreationInputTokens),
        tokensOut: count(u.outputTokens), costUsd: count(u.costUSD),
      })));
      // A result after a crash may give zeros, which say nothing of what the call or its session used, so what was
      // counted before it stands.
      if (total.tokensIn + total.tokensOut + total.costUsd === 0) return;
      last = { total, heardIn: [...heard.values()].reduce((a, b) => a + b, 0) };
      settled = addedTo(earlier, total, last.heardIn);
      responses.clear();
      reported = used = total;
    } else if (m?.type === "assistant") {
      const said = m.message as HeardResponse;
      if (!said?.usage || typeof said.id !== "string") return;
      report(said.id, said.model, said.usage);
      heard.set(said.id, spentOn(said.usage, null).tokensIn);
    } else if (m?.type === "stream_event" && m.event?.type === "message_start") {
      const begun = m.event.message as HeardResponse;
      if (typeof begun?.id !== "string") return;
      streaming.set(m.parent_tool_use_id, begun.id);
      report(begun.id, begun.model, begun.usage ?? {});
    } else if (m?.type === "stream_event" && m.event?.type === "message_delta") {
      const id = streaming.get(m.parent_tool_use_id);
      if (id !== undefined) report(id, undefined, m.event.usage ?? {});
    }
  };
  return {
    take,
    hear(line) {
      let m: HeardMessage | null;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      take(m);
    },
    spent: () => sum([settled, ...sinceResult()]),
    session: () => ({ reported, used: sum([used, ...sinceResult()]) }),
    lastResult: () => last,
  };
}
