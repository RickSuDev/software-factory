// The time check (#1099): reads the scenario report a suite run leaves behind and warns when the suite, or one of its
// scenarios, ran past its time limit. `node scripts/suite-time.ts <report>` runs it. The report may be several
// machines' reports joined into one file. It never fails a run: the same scenario takes longer on a busy machine, so a
// slow run isn't the item's fault. On main it also opens an issue when the suite's total is over its limit, since a
// warning on a green run is easy to miss. It needs GH_TOKEN for that, with the right to write issues.
// Runs on main can overlap, and GitHub can't open an issue only if none is open. So a run that opened one looks again,
// and closes its own when an older one is open: of the issues opened at once, the one with the lowest number stays.
// It loads the GitHub client only to open the issue, so without npm ci it still prints its warnings and exits 0.
import { linesOf } from "./lines-of.ts";

/** The most the suite's scenarios may take together: the sum of their own times, however many ran at once.
 * Five runs on main on 2 January 2027 took 268 to 324 minutes, so 480 warns of growth and not of a busy machine. */
export const SUITE_LIMIT_MS = 480 * 60_000;

/** The most one scenario may take. */
export const SCENARIO_LIMIT_MS = 30_000;

/** Marks the issue the check opens, so a later run knows it whatever its title has become. */
export const ISSUE_MARK = "<!-- time-check:suite-over-limit -->";

const ISSUE_TITLE = "The scenario suite takes longer than its time limit on main";
const SLOWEST = 10;
const PAGE = 100;

export type ScenarioTime = { name: string; uri: string; line?: number; ms: number };

type Timestamp = { seconds: number; nanos: number };

/** How long each scenario in a Cucumber Messages report took, all its attempts together. Throws on one it can't use.
 * It takes the report's lines one at a time, since a large suite's joined report is longer than a string can be. */
export function readReport(lines: Iterable<string>): ScenarioTime[] {
  const pickles = new Map<string, { name: string; uri: string; location?: { line: number } }>();
  const cases = new Map<string, string>(); // testCase id -> pickle id
  const started = new Map<string, { testCaseId: string; timestamp: Timestamp }>();
  const times = new Map<string, ScenarioTime>(); // by testCase id
  let runs = 0;
  let ended = 0;
  let at = 0;
  for (const line of lines) {
    at++;
    if (!line.trim()) continue;
    let m: Record<string, any> | null;
    try {
      m = JSON.parse(line);
    } catch {
      m = null;
    }
    if (m === null || typeof m !== "object") throw new Error(`line ${at} isn't a Cucumber message`);
    if (m.testRunStarted) runs++;
    else if (m.testRunFinished) ended++;
    else if (m.pickle) pickles.set(m.pickle.id, { name: m.pickle.name, uri: m.pickle.uri, location: m.pickle.location });
    else if (m.testCase) cases.set(m.testCase.id, m.testCase.pickleId);
    else if (m.testCaseStarted) started.set(m.testCaseStarted.id, m.testCaseStarted);
    else if (m.testCaseFinished) {
      const start = started.get(m.testCaseFinished.testCaseStartedId);
      const pickle = pickles.get(cases.get(start?.testCaseId ?? "") ?? "");
      if (!start || !pickle) throw new Error(`line ${at} ends a scenario the report doesn't hold`);
      const from = start.timestamp;
      const to: Timestamp | undefined = m.testCaseFinished.timestamp;
      // Each part on its own, since a whole timestamp in milliseconds is too large to keep its nanoseconds.
      const ms = Math.round((Number(to?.seconds) - Number(from?.seconds)) * 1000 + (Number(to?.nanos) - Number(from?.nanos)) / 1e6);
      if (Number.isNaN(ms)) throw new Error(`line ${at} ends a scenario with no time`);
      const time = times.get(start.testCaseId);
      if (time) time.ms += ms;
      else times.set(start.testCaseId, { name: pickle.name, uri: pickle.uri, line: pickle.location?.line, ms });
    }
  }
  if (runs === 0) throw new Error("it holds no test run");
  // A part of a run would read as a suite that got faster.
  if (ended < runs) throw new Error("it was cut short, with no end of run");
  return [...times.values()];
}

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

/** `ms` in words, such as "101 minutes 30 seconds", rounded up to a tenth of a second. */
export function duration(ms: number): string {
  const tenths = Math.ceil(ms / 100);
  const minutes = Math.floor(tenths / 600);
  const seconds = (tenths % 600) / 10;
  return [minutes ? count(minutes, "minute") : "", seconds || !minutes ? count(seconds, "second") : ""].filter(Boolean).join(" ");
}

/** `text` in a Markdown code span, whose fence is longer than any run of backticks in it. */
function codeSpan(text: string): string {
  const fence = "`".repeat(Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** The text of the issue the check opens: the limit, the total, the run and the slowest scenarios. */
export function issueBody(scenarios: ScenarioTime[], totalMs: number, runUrl: string): string {
  const slowest = [...scenarios].sort((a, b) => b.ms - a.ms).slice(0, SLOWEST);
  return [
    `The scenario suite took ${duration(totalMs)} of scenario time on \`main\`. Its limit is ${duration(SUITE_LIMIT_MS)}.`,
    "The total is the sum of the scenarios' own times, so it doesn't depend on how many machines or workers ran them.",
    "",
    `The run: ${runUrl}`,
    "",
    "The slowest scenarios:",
    "",
    ...slowest.map((s, i) => `${i + 1}. ${codeSpan(s.name)} in ${codeSpan(s.uri)}: ${duration(s.ms)}`),
    "",
    "While this issue is open, the time check opens no other. The limit is `SUITE_LIMIT_MS` in `src/bdd/time-check.ts`.",
    "",
    ISSUE_MARK,
  ].join("\n");
}

const escaped = (text: string) => text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escapedProperty = (text: string) => escaped(text).replace(/:/g, "%3A").replace(/,/g, "%2C");

function warning(text: string, at?: { uri: string; line?: number }): string {
  const where = at ? ` file=${escapedProperty(at.uri)}${at.line ? `,line=${at.line}` : ""}` : "";
  return `::warning${where}::${escaped(text)}`;
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Why a call to GitHub failed, with the status GitHub answered when it did answer. */
function refusedBy(e: unknown): string {
  const status = (e as { response?: { status?: number } } | null)?.response?.status;
  return status ? `GitHub answered ${status}: ${reason(e)}` : reason(e);
}

type Deps = { print(line: string): void; fetch: typeof fetch };

/** Opens the issue about the suite's total unless one is open, and prints what it did. Throws when it opened none. */
async function openIssue(scenarios: ScenarioTime[], totalMs: number, env: NodeJS.ProcessEnv, token: string, { print, fetch: http }: Deps): Promise<void> {
  const repo = env.GITHUB_REPOSITORY;
  if (!repo) throw new Error("GITHUB_REPOSITORY isn't set");
  // #1168: every GitHub client comes from the rate-limit tracker's module, so this one stops at a refusal too.
  const { GitHubRateLimits, githubOctokit } = await import("../adapters/github/rate-limit.ts");
  const Octokit = githubOctokit({ limits: new GitHubRateLimits(), installation: "time-check", fetch: http });
  const github = new Octokit({ auth: token, ...(env.GITHUB_API_URL ? { baseUrl: env.GITHUB_API_URL } : {}) });
  const [owner = "", name = ""] = repo.split("/");
  /** The lowest number among the open issues about the suite's time. */
  const oldestOpen = async (): Promise<number | undefined> => {
    const numbers: number[] = [];
    for (let page = 1; ; page++) {
      const { data: open } = await github.request("GET /repos/{owner}/{repo}/issues", { owner, repo: name, state: "open", labels: "factory", per_page: PAGE, page });
      numbers.push(...open.filter((i) => i.body?.includes(ISSUE_MARK)).map((i) => i.number));
      if (open.length < PAGE) return numbers.length ? Math.min(...numbers) : undefined;
    }
  };
  const known = await oldestOpen();
  if (known !== undefined) {
    print(`time check: issue #${known} about the suite's time is still open, so it opened no other.`);
    return;
  }
  const runUrl = `${env.GITHUB_SERVER_URL || "https://github.com"}/${repo}/actions/runs/${env.GITHUB_RUN_ID}`;
  const { data: made } = await github.request("POST /repos/{owner}/{repo}/issues", {
    owner, repo: name, title: ISSUE_TITLE, body: issueBody(scenarios, totalMs, runUrl), labels: ["factory"],
  });
  print(`time check: it opened issue #${made.number} about the suite's time.`);
  try {
    // Another run may have opened one between the look above and this run's own.
    const oldest = await oldestOpen();
    if (oldest === undefined || oldest >= made.number) return;
    await github.request("PATCH /repos/{owner}/{repo}/issues/{issue_number}", {
      owner, repo: name, issue_number: made.number, state: "closed", state_reason: "duplicate",
    });
    print(`time check: it closed issue #${made.number} again, since another run had opened issue #${oldest}.`);
  } catch (e) {
    print(warning(`time check: it couldn't make sure issue #${made.number} is the only one about the suite's time: ${refusedBy(e)}`));
  }
}

/** Runs the time check on the report `argv` names, and gives back its exit code, which is always 0. */
export async function main(argv: string[], env: NodeJS.ProcessEnv, deps: Deps = { print: (l) => console.log(l), fetch }): Promise<number> {
  const { print } = deps;
  const file = argv[0];
  let scenarios: ScenarioTime[];
  try {
    if (!file) throw Object.assign(new Error("no path given"), { code: "ENOENT" });
    scenarios = readReport(linesOf(file));
  } catch (e) {
    const missing = (e as NodeJS.ErrnoException).code === "ENOENT";
    print(warning(missing
      ? `time check: the scenario report is missing: ${file ?? "name its path as the first argument"}`
      : `time check: the scenario report can't be read: ${file}: ${reason(e)}`));
    return 0;
  }

  const totalMs = scenarios.reduce((sum, s) => sum + s.ms, 0);
  print(`time check: ${count(scenarios.length, "scenario")} took ${duration(totalMs)} together. The suite's limit is ${duration(SUITE_LIMIT_MS)}.`);
  const over = totalMs > SUITE_LIMIT_MS;
  // First, since GitHub shows only the first few warnings of a step.
  if (over) print(warning(`The scenario suite took ${duration(totalMs)} of scenario time, over its limit of ${duration(SUITE_LIMIT_MS)}.`));
  for (const s of scenarios.filter((s) => s.ms > SCENARIO_LIMIT_MS).sort((a, b) => b.ms - a.ms)) {
    print(warning(`The scenario "${s.name}" in ${s.uri} took ${duration(s.ms)}, over the limit of ${duration(SCENARIO_LIMIT_MS)} for one scenario.`, s));
  }

  // A tag can be named main too.
  if (!over || env.GITHUB_REF_NAME !== "main" || env.GITHUB_REF_TYPE === "tag") return 0;
  if (!env.GH_TOKEN) {
    print("time check: GH_TOKEN isn't set, so it opened no issue.");
    return 0;
  }
  try {
    await openIssue(scenarios, totalMs, env, env.GH_TOKEN, deps);
  } catch (e) {
    print(warning(`time check: it couldn't open an issue about the suite's time: ${refusedBy(e)}`));
  }
  return 0;
}
