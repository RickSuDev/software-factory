// #1166: a cell's own GitHub calls kept to the factory's one rate-limit tracker. A cell can't reach the database, so it
// learns of a hold, and reports one, only through the cell API: GET /rate-limit answers the hold its run's installation
// keeps to, whichever process GitHub announced it to, and POST /rate-limit reports a refusal GitHub gave the cell, which
// the cell API saves for the worker and the API to keep to as well.
//
// Before each request the cell asks for the hold, and keeps one of its own from the refusals it was given, in case the
// cell API can't be asked. While a hold stands:
// - a read waits out a hold of MAX_HOLD_MS or less, and for a longer one sends nothing and throws RateLimitedCall, so
//   the stage's attempt stops without spending a try and the item waits for the reset (#1167);
// - a write waits the hold out, however long, and then goes once, since the work it carries is done already. It waits
//   a minute at a time and asks the cell API for the lease after each: a lost lease throws LeaseLost and a stop Stop, so
//   a cell fenced off or stopped while it waited sends nothing, and the claim ends then, not when the hold does.
// A refusal GitHub answers is reported, and thrown as RateLimitedCall.
import { Octokit } from "@octokit/core";
import { etagCache, etagFetch } from "./etag.ts";
import { GITHUB_ETAG_CACHE, GITHUB_REQUEST_TIMEOUT_MS, timedFetch } from "./timed.ts";
import { GitHubRateLimits, MAX_HOLD_MS, refusal, refusalMessage } from "./rate-limit.ts";
import { RateLimitedCall, Stop } from "../../cell/retry.ts";
import { LeaseLost } from "../../cell/api-client.ts";

/**
 * How a cell keeps its own GitHub calls to the factory's one rate-limit tracker, through the cell API alone. Before a
 * request goes, the cell asks `api` for the hold its installation keeps to, and sends GitHub nothing while one stands: a
 * write waits it out on `sleep`, by `now`, and asks `api` for the lease after each minute of it, so a lost lease or a stop
 * ends the wait with nothing sent. A refusal GitHub answers the cell is reported to `api`, so the worker keeps
 * to it too. `fetch` is what reaches GitHub, the real one by default.
 */
export type CellPacing = {
  api: {
    rateLimitHold(): Promise<{ until: string; remaining: number | null; limit: number | null } | null>;
    reportRateLimit(answer: { status: number; headers: Record<string, string>; message?: string }): Promise<void>;
    /** Renews the lease: throws LeaseLost once the lease moved on, and answers `stop` when the control plane stopped the run. */
    lease(): Promise<{ stop: boolean }>;
  };
  fetch?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
};

/** The key the cell's own tracker keeps its refusals under: a cell works for one installation only. */
const OWN = "cell";
/** The longest a held write sleeps before it asks for the lease again, as often as the engine renews it. */
export const HELD_WRITE_LEASE_CHECK_MS = 60_000;

type HookRequest = ((options: Record<string, unknown>) => Promise<unknown>) & {
  endpoint: { parse: (options: Record<string, unknown>) => { url: string; method: string } };
};
type ErrorResponse = { status: number; headers: Record<string, string | number | undefined>; data: unknown };

/** The headers of a refusal as the cell API takes them: strings by lower-case name, empty ones left out. */
function headersOf(h: Record<string, string | number | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) if (v !== undefined && v !== "") out[k.toLowerCase()] = String(v);
  return out;
}

/**
 * The Octokit a cell's PR methods run on, with every request kept to the factory's rate-limit holds as above. Given
 * `cellToken` in place of `auth`, it asks for the token on its first request, once that request's wait is over, so a
 * write held past the cell API's own retries isn't refused its token by the hold it is waiting out.
 */
export function cellOctokit(pacing: CellPacing): typeof Octokit {
  const now = pacing.now ?? (() => new Date());
  const sleep = pacing.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = pacing.log ?? ((line: string) => console.error(line));
  const own = new GitHubRateLimits({ now, log: () => {} });
  const fetcher = pacing.fetch
    ? etagFetch(etagCache(), timedFetch(GITHUB_REQUEST_TIMEOUT_MS, pacing.fetch))
    : etagFetch(GITHUB_ETAG_CACHE, timedFetch(GITHUB_REQUEST_TIMEOUT_MS));

  /** When the cell's requests may go again, the later of the cell API's hold and the cell's own, or null for now. */
  const holdUntil = async (): Promise<Date | null> => {
    let until = own.limitReached(OWN)?.until ?? null;
    try {
      const h = await pacing.api.rateLimitHold();
      const t = h ? new Date(h.until) : null;
      if (t && !Number.isNaN(t.getTime()) && (!until || t > until)) {
        until = t;
        // Kept on the cell's own tracker, so a later ask that fails still keeps to the hold the cell was told of.
        own.keep({ installation: OWN, until: t, remaining: h!.remaining, limit: h!.limit });
      }
    } catch (e) {
      // A cell told its lease is lost sends nothing more: another cell may own the item.
      if (e instanceof LeaseLost) throw e;
      log(`rate limit: the cell API couldn't say whether GitHub's rate limit holds, so the cell keeps to its own: ${e instanceof Error ? e.message : String(e)}`);
    }
    return until && until > now() ? until : null;
  };

  /**
   * Waits until a request may go: a write out any hold, a read out a short one. A read held longer throws. A write
   * that waited checks the lease after each minute it sleeps, so it sends nothing once the lease is lost (LeaseLost
   * propagates) or the run is stopped (Stop): another cell may hold the item by the time the hold ends.
   */
  const paced = async (what: string, write: boolean): Promise<void> => {
    for (let until = await holdUntil(); until; until = await holdUntil()) {
      const ms = until.getTime() - now().getTime();
      if (!write && ms > MAX_HOLD_MS) throw new RateLimitedCall(what, 1, until);
      await sleep(write ? Math.min(ms, HELD_WRITE_LEASE_CHECK_MS) : ms);
      if (write && (await pacing.api.lease()).stop) throw new Stop(`stopped by the control plane while ${what} waited out GitHub's rate limit`);
    }
  };

  /** Reports a refusal GitHub gave the cell and answers it as RateLimitedCall, or null when the answer refuses nothing. */
  const refused = async (what: string, r: ErrorResponse): Promise<RateLimitedCall | null> => {
    const message = refusalMessage(r.data);
    const answer = { status: r.status, headers: headersOf(r.headers), ...(message === undefined ? {} : { message }) };
    if (!refusal(answer)) return null;
    own.record(OWN, answer);
    await pacing.api.reportRateLimit(answer).catch((e: unknown) => {
      log(`rate limit: the cell couldn't report GitHub's refusal to the cell API: ${e instanceof Error ? e.message : String(e)}`);
    });
    const hold = own.limitReached(OWN);
    return new RateLimitedCall(what, 1, hold?.until ?? now());
  };

  const Base = Octokit.defaults({ request: { fetch: fetcher } });
  return class CellPacedOctokit extends Base {
    constructor(...args: any[]) {
      const { cellToken, ...rest } = (args[0] ?? {}) as { cellToken?: () => Promise<string> };
      super(rest);
      let minted: Promise<string> | undefined;
      const token = cellToken && (() => (minted ??= cellToken().catch((e: unknown) => { minted = undefined; throw e; })));
      this.hook.wrap("request", (async (request: HookRequest, options: Record<string, unknown>) => {
        let method = String(options.method ?? "GET").toUpperCase();
        let url = String(options.url ?? "");
        try {
          ({ method, url } = request.endpoint.parse(options));
        } catch {
          // The options as given name the request well enough.
        }
        const path = url.replace(/^https:\/\/api\.github\.com/, "").split("?")[0];
        const graphql = /\/graphql$/.test(path);
        const what = `GitHub's ${method} ${path}`;
        // A GraphQL query is a POST that only reads; the cell's mutations are writes.
        const write = graphql ? /^\s*mutation\b/.test(String(options.query ?? "")) : method !== "GET" && method !== "HEAD";
        await paced(what, write);
        // The token is minted only now, after the wait: the cell API refuses POST /github-token while a hold stands.
        if (token) options = { ...options, headers: { ...(options.headers as Record<string, string> | undefined), authorization: `token ${await token()}` } };
        let res: ErrorResponse;
        try {
          res = (await request(options)) as ErrorResponse;
        } catch (e) {
          const r = (e as { response?: ErrorResponse }).response;
          throw (r ? await refused(what, r) : null) ?? e;
        }
        // GraphQL's secondary rate limit may come back as a 200 with an error.
        const limited = graphql && res.status === 200 ? await refused(what, res) : null;
        if (limited) throw limited;
        return res;
      }) as never);
    }
  } as unknown as typeof Octokit;
}
