// The time check (#1099): reads the scenario report a suite run leaves behind and warns when the suite, or one of its
// scenarios, ran past its time limit. `node scripts/suite-time.ts <report>` runs it. The report may be several
// machines' reports joined into one file. It never fails a run: the same scenario takes longer on a busy machine, so a
// slow run isn't the item's fault. On main it also opens an issue when the suite's total is over its limit, since a
// warning on a green run is easy to miss. It needs GH_TOKEN for that, with the right to write issues.
// It loads the GitHub client only to open the issue, so without npm ci it still prints its warnings and exits 0.
import { readFileSync } from "node:fs";

/** The most the suite's scenarios may take together: the sum of their own times, however many ran at once. */
export const SUITE_LIMIT_MS = 100 * 60_000;

/** The most one scenario may take. */
export const SCENARIO_LIMIT_MS = 30_000;

/** Marks the issue the check opens, so a later run knows it whatever its title has become. */
export const ISSUE_MARK = "<!-- time-check:suite-over-limit -->";

const ISSUE_TITLE = "The scenario suite takes longer than its time limit on main";
const SLOWEST = 10;
const PAGE = 100;

export type ScenarioTime = { name: string; uri: string; line?: number; ms: number };

type Timestamp = { seconds: number; nanos: number };

/** How long each scenario in a Cucumber Messages report took, all its attempts together. Throws on one it can't use. */
export function readReport(ndjson: string): ScenarioTime[] {
  const pickles = new Map<string, { name: string; uri: string; location?: { line: number } }>();
  const cases = new Map<string, string>(); // testCase id -> pickle id
  const started = new Map<string, { testCaseId: string; timestamp: Timestamp }>();
  const times = new Map<string, ScenarioTime>(); // by testCase id
  let runs = 0;
  let ended = 0;
  for (const [i, line] of ndjson.split("\n").entries()) {
    if (!line.trim()) continue;
    let m: Record<string, any> | null;
    try {
      m = JSON.parse(line);
    } catch {
      m = null;
    }
    if (m === null || typeof m !== "object") throw new Error(`line ${i + 1} isn't a Cucumber message`);
    if (m.testRunStarted) runs++;
    else if (m.testRunFinished) ended++;
    else if (m.pickle) pickles.set(m.pickle.id, m.pickle);
    else if (m.testCase) cases.set(m.testCase.id, m.testCase.pickleId);
    else if (m.testCaseStarted) started.set(m.testCaseStarted.id, m.testCaseStarted);
    else if (m.testCaseFinished) {
      const start = started.get(m.testCaseFinished.testCaseStartedId);
      const pickle = pickles.get(cases.get(start?.testCaseId ?? "") ?? "");
      if (!start || !pickle) throw new Error(`line ${i + 1} ends a scenario the report doesn't hold`);
      const from = start.timestamp;
      const to: Timestamp | undefined = m.testCaseFinished.timestamp;
      // Each part on its own, since a whole timestamp in milliseconds is too large to keep its nanoseconds.
      const ms = Math.round((Number(to?.seconds) - Number(from?.seconds)) * 1000 + (Number(to?.nanos) - Number(from?.nanos)) / 1e6);
      if (Number.isNaN(ms)) throw new Error(`line ${i + 1} ends a scenario with no time`);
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

/** Opens the issue about the suite's total unless one is open, and gives back what it did. */
async function openIssue(scenarios: ScenarioTime[], totalMs: number, env: NodeJS.ProcessEnv, token: string, http: typeof fetch): Promise<string> {
  const repo = env.GITHUB_REPOSITORY;
  if (!repo) throw new Error("GITHUB_REPOSITORY isn't set");
  // #1168: every GitHub client comes from the rate-limit tracker's module, so this one stops at a refusal too.
  const { GitHubRateLimits, githubOctokit } = await import("../adapters/github/rate-limit.ts");
  const Octokit = githubOctokit({ limits: new GitHubRateLimits(), installation: "time-check", fetch: http });
  const github = new Octokit({ auth: token, ...(env.GITHUB_API_URL ? { baseUrl: env.GITHUB_API_URL } : {}) });
  const [owner = "", name = ""] = repo.split("/");
  for (let page = 1; ; page++) {
    const { data: open } = await github.request("GET /repos/{owner}/{repo}/issues", { owner, repo: name, state: "open", labels: "factory", per_page: PAGE, page });
    const known = open.find((i) => i.body?.includes(ISSUE_MARK));
    if (known) return `issue #${known.number} about the suite's time is still open, so it opened no other`;
    if (open.length < PAGE) break;
  }
  const runUrl = `${env.GITHUB_SERVER_URL || "https://github.com"}/${repo}/actions/runs/${env.GITHUB_RUN_ID}`;
  const { data: made } = await github.request("POST /repos/{owner}/{repo}/issues", {
    owner, repo: name, title: ISSUE_TITLE, body: issueBody(scenarios, totalMs, runUrl), labels: ["factory"],
  });
  return `it opened issue #${made.number} about the suite's time`;
}

/** Runs the time check on the report `argv` names, and gives back its exit code, which is always 0. */
export async function main(argv: string[], env: NodeJS.ProcessEnv, deps: Deps = { print: (l) => console.log(l), fetch }): Promise<number> {
  const { print } = deps;
  const file = argv[0];
  let scenarios: ScenarioTime[];
  try {
    if (!file) throw Object.assign(new Error("no path given"), { code: "ENOENT" });
    scenarios = readReport(readFileSync(file, "utf8"));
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
    print(`time check: ${await openIssue(scenarios, totalMs, env, env.GH_TOKEN, deps.fetch)}.`);
  } catch (e) {
    print(warning(`time check: it couldn't open an issue about the suite's time: ${refusedBy(e)}`));
  }
  return 0;
}
