// Pacing GitHub calls per installation from GitHub's rate-limit headers (#826). Every answer GitHub sends says how big
// an installation's hourly budget is (x-ratelimit-limit), how much of it is left (x-ratelimit-remaining) and when it
// fills up again (x-ratelimit-reset, in epoch seconds). A refusal, 403 or 429, may carry a retry-after in seconds, and
// GitHub's secondary rate limit for bursts says so in its message.
//
// The tracker keeps what the answers said, by installation, on its own clock:
// - backgroundHold: the board poll and the poller's and the scheduler's CI reads send nothing while it answers a hold,
//   which it does once 10% or less of the budget is left, until the reset, and while a refusal or a retry-after stands.
// - limitReached: the cell API sends nothing while it answers one, which it does only once GitHub has said the limit
//   is reached (a refusal with nothing left, or a retry-after), until the reset or the retry-after time.
// - hold: what a request through githubOctokit waits on before it goes. Its time doesn't count toward
//   GITHUB_REQUEST_TIMEOUT_MS, which starts once the request goes to GitHub.
// A refusal that names no time to wait, a 429 or the secondary rate limit's message without a retry-after, holds for a
// minute, as GitHub's docs ask. hold waits out a hold of a minute or less; a longer one goes to GitHub, which refuses it
// as it would without the tracker, since a request held for an hour helps nobody.
import { Octokit } from "@octokit/core";
import { GITHUB_REQUEST_TIMEOUT_MS, timedFetch } from "./timed.ts";

/** One of GitHub's answers, as the tracker reads it: its status, its headers and, for a refusal, its message. */
export type RateLimitAnswer = {
  status: number;
  headers: Headers | Record<string, string | number | undefined>;
  message?: string;
};

/** Why and until when the tracker holds an installation's requests back. */
export type RateLimitHold = {
  installation: string;
  /** When requests may go again: the reset, or the retry-after time. */
  until: Date;
  /** What GitHub last said was left of the budget, and how big it is, when it said so. */
  remaining: number | null;
  limit: number | null;
};

/** The tracker and the installation a reader's GitHub calls go to, which the poll, the scheduler and the cell API take. */
export type RateLimitScope = { limits: GitHubRateLimits; installation: string };

/** The error the cell API turns into its 503 naming the reset time, when GitHub's rate limit was reached. */
export class RateLimited extends Error {
  readonly hold: RateLimitHold;
  constructor(hold: RateLimitHold) {
    super(`GitHub's rate limit was reached for installation ${hold.installation}; it resets at ${hold.until.toISOString()}`);
    this.name = "RateLimited";
    this.hold = hold;
  }
}

/**
 * What the tracker keeps of an installation's last answers. GitHub keeps a separate budget per resource, named by
 * x-ratelimit-resource (REST's "core", "graphql", "search" ...), so each is kept apart: one resource's answer never
 * overwrites another's count. A retry-after holds the whole installation.
 */
type Count = { limit: number | null; remaining: number; reset: Date | null };
type Budget = { counts: Map<string, Count>; retryUntil: Date | null };

/** Background reads hold once this share of the budget, or less, is left. */
export const LOW_BUDGET_SHARE = 0.1;
/** How long a refusal that names no time to wait holds requests, as GitHub's docs ask. */
export const DEFAULT_RETRY_MS = 60_000;
/** The longest hold `hold` waits out before letting a request go. */
export const MAX_HOLD_MS = 60_000;

/** #826: the worker prints this as it starts, since a hold happens only when an installation runs low. */
export const RATE_LIMIT_LINE =
  "worker: GitHub calls are paced by each installation's rate limit, so the board poll and the CI reads hold back with 10% or less of it left, and the cell API answers 503 naming the reset once it is reached (#826)";

const later = (a: Date | null, b: Date | null) => (a && b ? (a > b ? a : b) : a ?? b);

function header(headers: RateLimitAnswer["headers"], name: string): string | null {
  const v = headers instanceof Headers ? headers.get(name) : headers[name];
  return v === undefined || v === null || v === "" ? null : String(v);
}

function num(v: string | null): number | null {
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export class GitHubRateLimits {
  readonly now: () => Date;
  readonly log: (line: string) => void;
  readonly sleep: (ms: number) => Promise<void>;
  private readonly budgets = new Map<string, Budget>();
  /** The end of the last hold logged for each installation, so each hold is logged once. */
  private readonly logged = new Map<string, number>();

  /**
   * `now` is the tracker's clock, the real one by default; `log` is where it says it holds an installation back; `sleep`
   * is how `hold` waits.
   */
  constructor(opts: { now?: () => Date; log?: (line: string) => void; sleep?: (ms: number) => Promise<void> } = {}) {
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? ((line) => console.log(line));
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Learns from one of GitHub's answers on `installation`, as of now. */
  record(installation: string, answer: RateLimitAnswer): void {
    const now = this.now();
    const b = this.budgets.get(installation) ?? { counts: new Map<string, Count>(), retryUntil: null };
    const limit = num(header(answer.headers, "x-ratelimit-limit"));
    const remaining = num(header(answer.headers, "x-ratelimit-remaining"));
    const reset = num(header(answer.headers, "x-ratelimit-reset"));
    const resource = header(answer.headers, "x-ratelimit-resource") ?? "core";
    const count = remaining === null ? null : { limit, remaining, reset: reset === null ? null : new Date(reset * 1000) };
    if (count) b.counts.set(resource, count);
    const refused = answer.status === 403 || answer.status === 429;
    const retryAfter = num(header(answer.headers, "retry-after"));
    const secondary = /secondary rate limit/i.test(answer.message ?? "");
    if (refused && retryAfter !== null) {
      b.retryUntil = later(b.retryUntil, new Date(now.getTime() + retryAfter * 1000));
    } else if (refused && (answer.status === 429 || secondary || remaining === 0) && !(count?.remaining === 0 && count.reset && count.reset > now)) {
      // A refusal that names no time to wait, nor a reset still to come, waits a minute.
      b.retryUntil = later(b.retryUntil, new Date(now.getTime() + DEFAULT_RETRY_MS));
    }
    this.budgets.set(installation, b);
  }

  /** The hold background reads on `installation` keep to now, or null when they may go. Logs a new hold once. */
  backgroundHold(installation: string): RateLimitHold | null {
    const b = this.budgets.get(installation);
    if (!b) return null;
    const now = this.now();
    const hold = this.reached(installation, b, now)
      ?? this.latest(installation, b, now, (c) => c.limit !== null && c.limit > 0 && c.remaining <= c.limit * LOW_BUDGET_SHARE);
    if (!hold) return null;
    if (this.logged.get(installation) !== hold.until.getTime()) {
      this.logged.set(installation, hold.until.getTime());
      this.log(`rate limit: GitHub installation ${installation} has ${hold.remaining ?? "an unknown number of"} of ${hold.limit ?? "its"} requests left, so the board poll and the CI reads wait until ${hold.until.toISOString()}`);
    }
    return hold;
  }

  /** The hold every request on `installation` keeps to now, since GitHub said its limit was reached, or null. */
  limitReached(installation: string): RateLimitHold | null {
    const b = this.budgets.get(installation);
    return b ? this.reached(installation, b, this.now()) : null;
  }

  /** Waits until a request on `installation` may go to GitHub: out a hold of MAX_HOLD_MS or less, and no longer. */
  async hold(installation: string): Promise<void> {
    const h = this.limitReached(installation);
    if (!h) return;
    const ms = h.until.getTime() - this.now().getTime();
    if (ms > 0 && ms <= MAX_HOLD_MS) await this.sleep(ms);
  }

  /** The hold since GitHub said the limit is reached: a retry-after, or a resource with nothing left until its reset. */
  private reached(installation: string, b: Budget, now: Date): RateLimitHold | null {
    const empty = this.latest(installation, b, now, (c) => c.remaining === 0);
    const retry = b.retryUntil && b.retryUntil > now ? b.retryUntil : null;
    if (retry && (!empty || retry > empty.until)) {
      const core = b.counts.get("core");
      return { installation, until: retry, remaining: empty?.remaining ?? core?.remaining ?? null, limit: empty?.limit ?? core?.limit ?? null };
    }
    return empty;
  }

  /** The hold of the resource `low` picks whose reset is still to come, the latest if several, or null. */
  private latest(installation: string, b: Budget, now: Date, low: (c: Count) => boolean): RateLimitHold | null {
    let hold: RateLimitHold | null = null;
    for (const c of b.counts.values()) {
      if (!c.reset || c.reset <= now || !low(c)) continue;
      if (!hold || c.reset > hold.until) hold = { installation, until: c.reset, remaining: c.remaining, limit: c.limit };
    }
    return hold;
  }
}

/** True for the App's own requests, made with its JWT, which aren't the installation's budget. */
function appRequest(input: Parameters<typeof fetch>[0]): boolean {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  try {
    return /^\/app(\/|$)/.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/**
 * The Octokit for `installation`: each request waits on the tracker's hold, then goes to GitHub under the
 * GITHUB_REQUEST_TIMEOUT_MS limit, and the tracker records GitHub's answer. `fetch` is what reaches GitHub, and
 * `timeout` makes the signal for the limit, AbortSignal.timeout by default; a test passes ones on its own clock.
 */
export function githubOctokit(opts: {
  limits: GitHubRateLimits;
  installation: string;
  fetch?: typeof fetch;
  timeout?: (ms: number) => AbortSignal;
}): typeof Octokit {
  const timed = timedFetch(GITHUB_REQUEST_TIMEOUT_MS, opts.fetch ?? fetch, opts.timeout);
  const paced = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const own = !appRequest(input);
    // The hold comes before timedFetch, whose limit starts only as the request goes.
    if (own) await opts.limits.hold(opts.installation);
    const res = await timed(input, init);
    if (own) {
      let message: string | undefined;
      if (res.status === 403 || res.status === 429) {
        try {
          const m = (JSON.parse(await res.clone().text()) as { message?: unknown }).message;
          if (typeof m === "string") message = m;
        } catch {
          // Not JSON: the headers say all there is.
        }
      }
      opts.limits.record(opts.installation, { status: res.status, headers: res.headers, ...(message === undefined ? {} : { message }) });
    }
    return res;
  };
  return Octokit.defaults({ request: { fetch: paced as typeof fetch } });
}
