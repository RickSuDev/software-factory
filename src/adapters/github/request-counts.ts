// #1318: which GitHub requests use up an installation's hourly budget, counted by route in each process that talks to
// GitHub (the worker, the API and the cell API), so the biggest use can be cut.
//
// A route is its template, the method and path as the caller asked it with each repo, issue, pull request or ref left
// as a placeholder, such as "GET /repos/{owner}/{repo}/commits/{ref}/check-runs": never a filled-in path. An answer
// GitHub gives as 304 is free, since it doesn't count against the budget; any other answer it gives, but a rate-limit
// refusal, is used. A refusal uses nothing.
//
// The counts are kept by clock hour, in UTC. Each process logs a count line:
// - once each hour ends, for that hour (`tick`, which the process runs on a timer, logs the line of each hour that has
//   ended since it last ran);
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
// Neither holds a repo name, an issue or pull request number, a commit, a token or a URL.
import type { EtagCache } from "./etag.ts";

/** The processes that count their GitHub requests, as their lines name them. */
export type CountingProcess = "worker" | "API" | "cell API";

/** One process's GitHub requests, counted by route and by clock hour. */
export class GitHubRequestCounts {
  readonly process: CountingProcess;
  readonly now: () => Date;
  readonly log: (line: string) => void;
  readonly etag: EtagCache | null;

  /**
   * `process` names the process in its lines; `now` is its clock, the real one by default; `log` is where its lines go;
   * `etag`, when set, is the ETag store whose dropped answers its lines report.
   */
  constructor(opts: { process: CountingProcess; now?: () => Date; log?: (line: string) => void; etag?: EtagCache }) {
    this.process = opts.process;
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? ((line) => console.log(line));
    this.etag = opts.etag ?? null;
  }

  /** Logs the count line of each clock hour that has ended since the last tick. */
  tick(): void {
    // #1318: not built yet.
  }
}
