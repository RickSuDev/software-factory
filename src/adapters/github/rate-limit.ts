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
// RED: stubs with no behaviour yet.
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

export class GitHubRateLimits {
  readonly now: () => Date;
  readonly log: (line: string) => void;

  /** `now` is the tracker's clock, the real one by default; `log` is where it says it holds an installation back. */
  constructor(opts: { now?: () => Date; log?: (line: string) => void } = {}) {
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? ((line) => console.log(line));
  }

  /** Learns from one of GitHub's answers on `installation`, as of now. */
  record(_installation: string, _answer: RateLimitAnswer): void {
    // RED: not built yet.
  }

  /** The hold background reads on `installation` keep to now, or null when they may go. Logs a new hold once. */
  backgroundHold(_installation: string): RateLimitHold | null {
    return null;
  }

  /** The hold every request on `installation` keeps to now, since GitHub said its limit was reached, or null. */
  limitReached(_installation: string): RateLimitHold | null {
    return null;
  }

  /** Waits until a request on `installation` may go to GitHub. */
  async hold(_installation: string): Promise<void> {
    // RED: not built yet.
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
  // RED: today's time limit only; the tracker isn't consulted yet.
  return Octokit.defaults({ request: { fetch: timedFetch(GITHUB_REQUEST_TIMEOUT_MS, opts.fetch ?? fetch) } });
}
