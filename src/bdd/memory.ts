// The BDD suite's memory budget (#661). Some scenarios start a nested suite or factory run of their own, and before
// this the memory those runs took added up in the test process, so the full suite could outgrow a cell limited to
// 2 CPUs and 4 GiB of memory. Now every nested run runs in a child process of its own with an explicit heap cap
// (src/bdd/nested-runs.ts), and this file holds the limits the harness holds the run to and what it records.
//
// What it measures:
// - "The test process" is the cucumber-js process `npm run bdd` starts (src/bdd/run.ts). cucumber-js runs its workers
//   as threads of that one process, so its resident memory is every worker's together. Its child processes are every
//   process under it: each nested run's child, and anything that child starts.
// - The run's peak is the highest resident memory of the test process and its child processes together, sampled every
//   SAMPLE_MS from /proc while cucumber-js runs. A run whose peak reaches the budget, MEMORY_BUDGET_BYTES, fails.
// - Each scenario's growth is the test process's resident memory just after the scenario less just before it, which
//   features/support/memory.ts reads in a hook that runs before every other Before hook and one that runs after every
//   other After hook.
//
// `npm run bdd` writes what it measured to MEMORY_RECORD: the budget, the peak, which processes the peak counts, the
// scenarios running at the peak, each scenario's growth and nested runs, and any process killed for running out of
// memory.
import { readdirSync, readFileSync } from "node:fs";

const MIB = 1024 ** 2;

/**
 * The suite's memory budget: 3584 MiB, half a GiB under a cell's 4 GiB limit, so a run that reaches it fails on its own
 * verdict before the kernel's out-of-memory killer ends it without one. A run whose peak resident memory, the test
 * process and its child processes together, reaches it fails, naming the budget, the peak and the scenarios running at
 * the peak.
 */
export const MEMORY_BUDGET_BYTES: number = 3584 * MIB;

/** The environment variable that sets the budget, in MiB, in place of MEMORY_BUDGET_BYTES, as a practice run does. */
export const MEMORY_BUDGET_ENV = "BDD_MEMORY_BUDGET_MIB";

/**
 * The threshold for a nested-run scenario: 384 MiB. A nested-run scenario is one that started a nested run through
 * src/bdd/nested-runs.ts. The threshold measures how far that scenario grows the test process's resident memory, from
 * just before the scenario to just after it. A nested-run scenario that grows it by more fails, naming the threshold,
 * the increase it measured and the scenario. A nested run's memory belongs in its own child process, so the test
 * process should grow by little more than its own bookkeeping. The threshold leaves room for the other scenarios
 * cucumber-js's worker threads run in the same process at the same time, whose growth lands in the same measure.
 */
export const NESTED_GROWTH_THRESHOLD_MIB: number = 384;

/**
 * The heap cap each nested run's child process starts with unless its step asks for its own: 1536 MiB, below the
 * cell's 4 GiB, as --max-old-space-size in its NODE_OPTIONS, so every Node process the nested run starts has it too,
 * whatever cap the test process itself was started with.
 */
export const NESTED_HEAP_CAP_MIB = 1536;

/**
 * The names of the suite's scenarios that start a nested suite or factory run, each through src/bdd/nested-runs.ts.
 * #661's own scenarios start practice runs to measure this harness, and aren't listed. src/bdd/memory.test.ts checks
 * that each name is a scenario of the suite.
 */
export const NESTED_RUN_SCENARIOS: readonly string[] = [
  // #157: the standby takeover's workers run in a worker host process of their own.
  "When the working worker loses its lock connection, the standby takes over within 30 seconds",
  // #376: `npm run bdd:repeat` on #157's scenarios.
  "The takeover scenario passes on each of 3 runs back to back",
  "The second worker scenario passes on each of 3 runs back to back",
  "The takeover scenario fails on every run when the standby never takes over",
  "The takeover scenario fails when the standby takes over later than 30 seconds",
  "The takeover scenario fails when the first worker keeps working without the lock",
];

/** Where `npm run bdd` writes the run's memory record, from the directory it runs in. */
export const MEMORY_RECORD = "reports/bdd-memory.json";

/**
 * The setting that names the directory where the test process writes what it records of each scenario, as
 * "<pid>:<directory>", where pid is the `npm run bdd` process's own. Only a process whose parent that is, the run's own
 * cucumber-js, writes there, so a nested cucumber-js that inherits the setting doesn't write its scenarios into the
 * outer run's record.
 */
export const RUN_MEMORY = "BDD_RUN_MEMORY";

/** The directory `env`'s RUN_MEMORY names, when this process is the run's own test process. */
export function runMemoryDir(env: NodeJS.ProcessEnv, parent = process.ppid): string | undefined {
  const m = /^(\d+):(.+)$/.exec(env[RUN_MEMORY] ?? "");
  return m && Number(m[1]) === parent ? m[2] : undefined;
}
/** The file in that directory, one JSON line per scenario as it starts and another as it finishes. */
export const SCENARIO_LINES = "scenarios.ndjson";

/** How often `npm run bdd` samples the resident memory of the test process and its child processes. */
export const SAMPLE_MS = 200;

/** A nested run a scenario started, as the memory record holds it. */
export type NestedRunRecord = {
  pid: number;
  /** The heap cap the child process started with, from its --max-old-space-size, or null when it started with none. */
  heapCapBytes: number | null;
  startedAt: number;
  /** When the child process exited, or null when it never did on its own. */
  exitedAt: number | null;
};

/** A scenario of the run, as the memory record holds it. */
export type ScenarioMemory = {
  name: string;
  startedAt: number;
  finishedAt: number;
  /** The test process's resident memory just before the scenario and just after it. */
  rssBeforeBytes: number;
  rssAfterBytes: number;
  nestedRuns: NestedRunRecord[];
};

/** What `npm run bdd` records about the run's memory, in MEMORY_RECORD. */
export type MemoryRecord = {
  budgetBytes: number;
  /** The processes the peak counts: "test process" and "child processes" together. */
  counted: string[];
  testPid: number;
  /** The test process's own resident memory as the run started, and its highest during the run. */
  testProcessStartBytes: number;
  testProcessPeakBytes: number;
  /** The highest resident memory of the test process and its child processes together. */
  peakBytes: number;
  /** The scenarios running at that peak. */
  peakScenarios: string[];
  /** The processes of the run killed for running out of memory. */
  oomKills: { pid: number; scenario: string | null }[];
  scenarios: ScenarioMemory[];
};

/** A line the test process writes of a scenario: as it starts, and again, in full, as it finishes. */
export type ScenarioLine =
  | { event: "start"; id: string; name: string; startedAt: number }
  | { event: "finish"; id: string; scenario: ScenarioMemory; oomKills: { pid: number; scenario: string | null }[] };

/** One sample: when, the test process and its child processes together, and the test process alone. */
export type Sample = { at: number; totalBytes: number; testBytes: number };

/** A size as the harness writes it: "<n> MiB", with one decimal unless it's whole. */
export function size(bytes: number): string {
  const m = bytes / MIB;
  return `${Number.isInteger(m) ? m : m.toFixed(1)} MiB`;
}

/** The budget `env` sets in MEMORY_BUDGET_ENV, in bytes, or MEMORY_BUDGET_BYTES; an error when it sets one that isn't a size. */
export function budgetFrom(env: NodeJS.ProcessEnv): { bytes: number } | { error: string } {
  const raw = env[MEMORY_BUDGET_ENV]?.trim();
  if (raw === undefined || raw === "") return { bytes: MEMORY_BUDGET_BYTES };
  if (!/^\d+(\.\d+)?$/.test(raw) || Number(raw) <= 0) {
    return { error: `${MEMORY_BUDGET_ENV} is ${JSON.stringify(env[MEMORY_BUDGET_ENV])}: the memory budget must be a number of MiB above zero, or unset for ${size(MEMORY_BUDGET_BYTES)}.` };
  }
  return { bytes: Math.round(Number(raw) * MIB) };
}

// ---- processes, from /proc ----

/** Each process's parent, from /proc, or an empty map where there's no /proc. */
function parents(): Map<number, number> {
  const out = new Map<number, number>();
  let entries: string[];
  try {
    entries = readdirSync("/proc");
  } catch {
    return out;
  }
  for (const e of entries) {
    if (!/^\d+$/.test(e)) continue;
    try {
      const stat = readFileSync(`/proc/${e}/stat`, "utf8");
      out.set(Number(e), Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]));
    } catch {
      // gone
    }
  }
  return out;
}

/** `root` and every process under it. */
export function processTree(root: number): number[] {
  const byParent = new Map<number, number[]>();
  for (const [pid, ppid] of parents()) byParent.set(ppid, [...(byParent.get(ppid) ?? []), pid]);
  const out: number[] = [];
  const queue = [root];
  while (queue.length) {
    const pid = queue.shift()!;
    if (out.includes(pid)) continue;
    out.push(pid);
    queue.push(...(byParent.get(pid) ?? []));
  }
  return out;
}

/** The resident memory of `pid`, in bytes, or 0 when it's gone or there's no /proc. */
export function rssOf(pid: number): number {
  try {
    const m = /^VmRSS:\s+(\d+)\s+kB/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"));
    return m ? Number(m[1]) * 1024 : 0;
  } catch {
    return 0;
  }
}

/** A sample of `testPid` and every process under it. */
export function sample(testPid: number, at = Date.now()): Sample {
  const tree = processTree(testPid);
  const testBytes = rssOf(testPid);
  let totalBytes = testBytes;
  for (const pid of tree) if (pid !== testPid) totalBytes += rssOf(pid);
  return { at, totalBytes, testBytes };
}

// ---- the record ----

/** How close to the peak a sample must be to count as at the peak, when the peak is a plateau. */
const NEAR_PEAK = 0.05;

/**
 * The scenarios running at the peak of `samples`. Memory held for a while makes a plateau, and a sample at its very top
 * can fall in the moment a short scenario beside it was still running. So it takes every sample within NEAR_PEAK of the
 * peak while a scenario ran, and names each scenario running in at least half of them. When none is, it names those
 * running at the highest sample.
 */
export function peakScenarios(samples: readonly Sample[], scenarios: readonly { name: string; startedAt: number; finishedAt: number | null }[]): string[] {
  const at = (t: number) => scenarios.filter((s) => s.startedAt <= t && (s.finishedAt === null || t <= s.finishedAt)).map((s) => s.name);
  const busy = samples.filter((s) => at(s.at).length > 0);
  if (busy.length === 0) return [];
  const top = Math.max(...busy.map((s) => s.totalBytes));
  const near = busy.filter((s) => s.totalBytes >= top * (1 - NEAR_PEAK));
  const counts = new Map<string, number>();
  for (const s of near) for (const n of new Set(at(s.at))) counts.set(n, (counts.get(n) ?? 0) + 1);
  const most = [...counts].filter(([, n]) => n * 2 >= near.length).map(([name]) => name);
  if (most.length) return most;
  return at(busy.find((s) => s.totalBytes === top)!.at);
}

/** The run's memory record from its samples and the lines the test process wrote of its scenarios. */
export function memoryRecord(o: {
  budgetBytes: number;
  testPid: number;
  samples: readonly Sample[];
  lines: readonly ScenarioLine[];
  /** The test process ended on SIGKILL, as the out-of-memory killer ends a process. */
  testKilled?: boolean;
}): MemoryRecord {
  const finished = new Map<string, Extract<ScenarioLine, { event: "finish" }>>();
  const started = new Map<string, Extract<ScenarioLine, { event: "start" }>>();
  for (const l of o.lines) {
    if (l.event === "start") started.set(l.id, l);
    else finished.set(l.id, l);
  }
  const intervals = [...started.values()].map((s) => ({ name: s.name, startedAt: s.startedAt, finishedAt: finished.get(s.id)?.scenario.finishedAt ?? null }));
  for (const [id, f] of finished) if (!started.has(id)) intervals.push({ name: f.scenario.name, startedAt: f.scenario.startedAt, finishedAt: f.scenario.finishedAt });
  const scenarios = [...finished.values()].map((f) => f.scenario).sort((a, b) => a.startedAt - b.startedAt);
  const oomKills = [...finished.values()].flatMap((f) => f.oomKills);
  if (o.testKilled) {
    const last = o.samples.at(-1)?.at ?? Date.now();
    const running = intervals.filter((s) => s.finishedAt === null || s.finishedAt >= last).map((s) => s.name);
    oomKills.push({ pid: o.testPid, scenario: running[0] ?? null });
  }
  const peakBytes = Math.max(0, ...o.samples.map((s) => s.totalBytes));
  const testProcessPeakBytes = Math.max(0, ...o.samples.map((s) => s.testBytes), ...scenarios.map((s) => Math.max(s.rssBeforeBytes, s.rssAfterBytes)));
  const first = scenarios[0];
  return {
    budgetBytes: o.budgetBytes,
    counted: ["test process", "child processes"],
    testPid: o.testPid,
    testProcessStartBytes: first?.rssBeforeBytes ?? o.samples.find((s) => s.testBytes > 0)?.testBytes ?? 0,
    testProcessPeakBytes,
    peakBytes,
    peakScenarios: peakScenarios(o.samples, intervals),
    oomKills,
    scenarios,
  };
}

/** What the run says when its peak reached its budget, or undefined when it stayed under. */
export function overBudget(record: MemoryRecord): string | undefined {
  if (record.peakBytes < record.budgetBytes) return undefined;
  const at = record.peakScenarios.length ? record.peakScenarios.map((n) => JSON.stringify(n)).join(", ") : "none";
  return [
    `npm run bdd: the run's peak went over its memory budget of ${size(record.budgetBytes)}: the peak resident memory of the test process and its child processes together was ${size(record.peakBytes)}.`,
    `npm run bdd: running at the peak: ${at}.`,
    `npm run bdd: the run's memory record is in ${MEMORY_RECORD}.`,
  ].join("\n");
}

/** What the run says of its memory when it stayed under its budget. */
export function underBudget(record: MemoryRecord): string {
  return `npm run bdd: peak resident memory ${size(record.peakBytes)}, the test process and its child processes together, under the memory budget of ${size(record.budgetBytes)} (${MEMORY_RECORD}).`;
}

/**
 * Why a nested-run scenario fails on its growth of the test process's resident memory, or undefined when it grew by no
 * more than the threshold.
 */
export function grewTooMuch(name: string, beforeBytes: number, afterBytes: number, thresholdMiB = NESTED_GROWTH_THRESHOLD_MIB): string | undefined {
  const grew = afterBytes - beforeBytes;
  if (grew <= thresholdMiB * MIB) return undefined;
  return `the nested-run scenario "${name}" grew the test process's resident memory by ${size(grew)}, from ${size(beforeBytes)} to ${size(afterBytes)}, more than the harness's threshold of ${thresholdMiB} MiB (NESTED_GROWTH_THRESHOLD_MIB in src/bdd/memory.ts)`;
}
