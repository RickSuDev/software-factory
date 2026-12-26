// #1318: which GitHub requests use up an installation's hourly budget, counted by route in each process that talks to
// GitHub (the worker, the API and the cell API), so the biggest use can be cut.
//
// A route is its template, the method and path as the caller asked it with each repo, issue, pull request or ref left
// as a placeholder, such as "GET /repos/{owner}/{repo}/commits/{ref}/check-runs": never a filled-in path. An answer
// GitHub gives as 304 is free, since it doesn't count against the budget; any other answer it gives, but a rate-limit
// refusal, is used. A refusal uses nothing.
//
// The counts are kept by clock hour, in UTC. Each process logs a count line:
// - once each hour ends, for that hour (`tick`, which the process runs on a timer, logs the line of the hour under way
//   when it last ran, once the clock is past that hour; an hour with no tick or count in it logs no line);
// - once, for the hour so far, when the background reads stop at 10% or less of the budget (the tracker's low hold);
// - once more, for the hour so far, when GitHub says the limit is reached.
// After a stop that ended at the reset, the process's first answer after the reset logs a reset line naming how many
// requests its last answer before the reset said were left (0 when the limit was reached).
//
// A count line reads, with the ten routes that used the most, most first, and a tie by route:
//   github requests (worker, hour): GET /repos/{owner}/{repo}/commits/{ref}/check-runs 1 used 9 free, POST /repos/{owner}/{repo}/issues/{issue_number}/comments 3 used 0 free; the rest 0 used; 0 ETag answers dropped
// where the process is "worker", "API" or "cell API", the kind is "hour", "stop" or "limit", the routes are joined by
// ", " (none when nothing was asked), "the rest" is the requests the other routes used together, and the ETag answers
// dropped are those the process's ETag store dropped in the hour. A reset line reads:
//   github requests (worker, reset): 37 left before the reset
// Neither holds a repo name, an issue or pull request number, a commit, a token or a URL: a route a caller gave filled
// in is made a template again (routeTemplate) before it is counted.
//
// The tracker (src/adapters/github/rate-limit.ts) counts each request githubOctokit sends as GitHub answers it, then
// gives the counts what the answer said of the budget (`answered`), which logs the stop, limit and reset lines. Only an
// installation's own budget logs them, not the owner's board token's.
import type { EtagCache } from "./etag.ts";

/** The processes that count their GitHub requests, as their lines name them. */
export type CountingProcess = "worker" | "API" | "cell API";

/** The routes a count line names; the others are given together as "the rest". */
export const TOP_ROUTES = 10;
/** The budget's share left at which the background reads stop (LOW_BUDGET_SHARE in rate-limit.ts). */
const LOW_SHARE = 0.1;
/** How often `start`'s timer runs `tick`. */
export const TICK_MS = 60_000;
const HOUR_MS = 3_600_000;

type Tally = { used: number; free: number };
type Hour = { start: number; routes: Map<string, Tally>; droppedAtStart: number };
/** A stop at 10% or less, from its answer to the reset it holds until, and what the last answer before then left. */
type Stop = { until: number; resource: string; left: number; limitLogged: boolean };

/** What one of GitHub's answers said of an installation's budget, as the tracker read it. */
export type BudgetAnswer = {
  resource: string;
  limit: number | null;
  remaining: number | null;
  reset: Date | null;
  /** True when the answer refused the request for the rate limit. */
  refused: boolean;
};

const PLACEHOLDER = /^\{[^}]*\}$/;
/** A path segment that reads as a word of GitHub's API, such as "check-runs", rather than a name, number or ref. */
const WORD = /^[a-z][a-z_-]*$/;

/**
 * The template of `method` and `url`, as a count line names it. A template Octokit was given, such as "GET
 * /repos/{owner}/{repo}/commits/{ref}/check-runs", stays as it is. A filled-in path loses its host and query, the owner
 * and repo after /repos/, the user after /users/ and the org after /orgs/ become placeholders, and so does any segment
 * that isn't a plain lower-case word, such as a number, a SHA or a branch.
 */
export function routeTemplate(method: string, url: string): string {
  let path = url.replace(/^[a-z]+:\/\/[^/]*/i, "").split(/[?#]/)[0];
  if (!path.startsWith("/")) path = `/${path}`;
  const segs = path.split("/");
  const named: Record<string, string[]> = { repos: ["{owner}", "{repo}"], users: ["{username}"], orgs: ["{org}"] };
  const out = segs.map((seg, i) => {
    if (i === 0 || seg === "" || PLACEHOLDER.test(seg)) return seg;
    const names = named[segs[1]];
    if (names && i >= 2 && i < 2 + names.length) return names[i - 2];
    return WORD.test(seg) ? seg : "{param}";
  });
  return `${method.toUpperCase()} ${out.join("/")}`;
}

/** One process's GitHub requests, counted by route and by clock hour. */
export class GitHubRequestCounts {
  readonly process: CountingProcess;
  readonly now: () => Date;
  readonly log: (line: string) => void;
  readonly etag: EtagCache | null;
  private hour: Hour;
  /** Each installation's stop, from the answer that stopped the background reads until the first answer after its reset. */
  private readonly stops = new Map<string, Stop>();

  /**
   * `process` names the process in its lines; `now` is its clock, the real one by default; `log` is where its lines go;
   * `etag`, when set, is the ETag store whose dropped answers its lines report.
   */
  constructor(opts: { process: CountingProcess; now?: () => Date; log?: (line: string) => void; etag?: EtagCache }) {
    this.process = opts.process;
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? ((line) => console.log(line));
    this.etag = opts.etag ?? null;
    this.hour = this.newHour(this.hourOf(this.now()));
  }

  private hourOf(d: Date): number {
    return Math.floor(d.getTime() / HOUR_MS) * HOUR_MS;
  }

  private newHour(start: number): Hour {
    return { start, routes: new Map(), droppedAtStart: this.etag?.dropped() ?? 0 };
  }

  /**
   * Once the clock is past the hour being counted, logs that hour's count line and starts counting the current one. It
   * logs one line however many hours have passed: an hour in which nothing ticked or counted logs none.
   */
  tick(): void {
    const start = this.hourOf(this.now());
    if (start <= this.hour.start) return;
    this.logLine("hour");
    this.hour = this.newHour(start);
  }

  /** Runs `tick` every TICK_MS, off the process's way out. Answers the function that stops it. */
  start(): () => void {
    const timer = setInterval(() => this.tick(), TICK_MS);
    timer.unref();
    return () => clearInterval(timer);
  }

  /**
   * Counts one request on `route`, a template, that GitHub answered with `status`: a 304 is free, any other answer
   * used. The caller counts no refusal.
   */
  count(route: string, status: number): void {
    this.tick();
    const t = this.hour.routes.get(route) ?? { used: 0, free: 0 };
    if (status === 304) t.free++;
    else t.used++;
    this.hour.routes.set(route, t);
  }

  /**
   * Learns what one of GitHub's answers said of `installation`'s budget. The first answer at 10% or less of the budget
   * before a reset logs the stop's count line; the first refusal with nothing left logs the limit's; and once the reset
   * a stop held until has passed, the first answer logs how many requests the last answer before it said were left.
   */
  answered(installation: string, a: BudgetAnswer): void {
    this.tick();
    const now = this.now().getTime();
    let stop = this.stops.get(installation);
    if (stop && now >= stop.until) {
      this.log(`github requests (${this.process}, reset): ${stop.left} left before the reset`);
      this.stops.delete(installation);
      stop = undefined;
    }
    if (a.remaining === null) return;
    if (stop && a.resource === stop.resource) stop.left = a.remaining;
    const reset = a.reset?.getTime() ?? null;
    if (reset === null || reset <= now) return;
    if (a.refused && a.remaining === 0) {
      if (!stop) {
        stop = { until: reset, resource: a.resource, left: 0, limitLogged: false };
        this.stops.set(installation, stop);
      }
      if (!stop.limitLogged) {
        stop.limitLogged = true;
        this.logLine("limit");
      }
      return;
    }
    if (!stop && !a.refused && a.limit !== null && a.limit > 0 && a.remaining <= a.limit * LOW_SHARE) {
      this.stops.set(installation, { until: reset, resource: a.resource, left: a.remaining, limitLogged: false });
      this.logLine("stop");
    }
  }

  /** The count line of the hour so far, for `kind`. */
  line(kind: "hour" | "stop" | "limit"): string {
    const routes = [...this.hour.routes].sort(([ra, a], [rb, b]) => b.used - a.used || (ra < rb ? -1 : ra > rb ? 1 : 0));
    const top = routes.slice(0, TOP_ROUTES).map(([r, t]) => `${r} ${t.used} used ${t.free} free`);
    const rest = routes.slice(TOP_ROUTES).reduce((n, [, t]) => n + t.used, 0);
    const dropped = (this.etag?.dropped() ?? 0) - this.hour.droppedAtStart;
    return `github requests (${this.process}, ${kind}): ${top.join(", ")}; the rest ${rest} used; ${dropped} ETag answers dropped`;
  }

  private logLine(kind: "hour" | "stop" | "limit"): void {
    this.log(this.line(kind));
  }
}
