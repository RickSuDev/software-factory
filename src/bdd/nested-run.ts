// The shared helper that starts a nested run (#681): a cucumber-js run a step starts inside a scenario, to check how
// other scenarios behave. It runs the given feature files or scenarios from `cwd` with every file under
// features/support, as every run loads, and from features/steps only the step files that define the steps of the
// scenarios it runs, and gives back the run's exit code, its output and its Cucumber Messages report.
//
// Every place in the suite's step files that starts cucumber-js, through its bin, `npx cucumber-js`, `npm run bdd`,
// `npm run bdd:repeat` or `npm run coverage`, in its own code or through a function another step file exports, goes through nestedRun, apart
// from the places WITHOUT_HELPER lists by name, each with its reason, such as a step that checks `npm run bdd` itself.
//
// The run is cucumber-js's bin, started as `npm run bdd` starts it (src/bdd/run.ts): from `cwd`, with every file under
// features/support, and from features/steps only what src/bdd/step-files.ts chooses for the scenarios the run selects.
// It runs in one worker unless the arguments say otherwise, with --force-exit, writes its Cucumber Messages report to a
// temp file it reads back, and prints progress. It starts through startNestedRun (src/bdd/nested-runs.ts), so it runs
// with the harness's heap cap and belongs to the scenario running now (#661): it rejects when it runs out of heap or
// is killed by a signal it wasn't sent. It's started in a process group of its own, so its time limit kills
// everything under it. It takes one of the suite's nested-run slots (features/support/nested-runs.ts) unless told not
// to, so a caller that holds one already doesn't wait on itself.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inNestedSlot } from "../../features/support/nested-runs.ts";
import { startNestedRun } from "./nested-runs.ts";
import { stepFilesFor } from "./step-files.ts";

/** What to run, and where. */
export type NestedRunOptions = {
  /** The directory the run starts in, the repo or a scratch copy of it. */
  cwd: string;
  /** The feature files, or `file:line` scenarios, to run, relative to `cwd`. */
  paths: string[];
  /** Further cucumber-js arguments, such as `--tags` or `--name`. */
  args?: string[];
  /** The run's environment; the helper's caller's process environment when unset. */
  env?: NodeJS.ProcessEnv;
  /** How long the run may take before it's killed, with everything it started. */
  timeoutMs?: number;
  /** Further support or step files to load, outside features/steps, relative to `cwd`, such as a practice step file. */
  imports?: string[];
  /** Whether the run takes one of the suite's nested-run slots; true when unset. */
  slot?: boolean;
};

/** How long a run may take when its caller sets no limit. */
export const DEFAULT_TIMEOUT_MS = 10 * 60_000;

/** A finished nested run. */
export type NestedRun = {
  /** cucumber-js's exit code, null when it was killed. */
  status: number | null;
  /** Whether the run was killed at its time limit. */
  stopped: boolean;
  /** Its stdout and stderr together. */
  out: string;
  /** Its Cucumber Messages report, as ndjson. */
  report: string;
  /** The step files under features/steps it loaded, relative to `cwd`. */
  stepFiles: string[];
};

/** A place in a step file that starts a nested run without the helper, and why. */
export type WithoutHelper = { file: string; reason: string };

/** The places that start a nested run without the helper, each a step file under features/steps, with its reason. */
export const WITHOUT_HELPER: WithoutHelper[] = [
  {
    file: "features/steps/pbi-89.steps.ts",
    reason: "A @local step that runs PBI 2's AppHost scenarios with `npx cucumber-js` on the owner's machine, as the owner runs them; CI never runs it.",
  },
  {
    file: "features/steps/pbi-208.steps.ts",
    reason: "A @local step that runs the AppHost suites of PBI 6, 89 and 156 with `npx cucumber-js` on the owner's machine, as the owner runs them; CI never runs it.",
  },
  {
    file: "features/steps/pbi-376.steps.ts",
    reason: "It checks `npm run bdd:repeat` itself, so it starts that script; bdd:repeat loads only the step files its scenario needs (src/bdd/repeat.ts).",
  },
  {
    file: "features/steps/pbi-390.steps.ts",
    reason: "It checks `npm run bdd` itself, its worker count and its report, so it starts `npm run bdd` and cucumber-js's bin over practice suites.",
  },
  {
    file: "features/steps/pbi-418.steps.ts",
    reason: "A @local step that runs `npm run bdd` over the BFF suites 10 times in a scratch copy of the repo, through PBI 390's runInScratch, as the owner runs them; CI never runs it.",
  },
  {
    file: "features/steps/pbi-419.steps.ts",
    reason: "A @local step that runs `npm run bdd` over the whole suite 5 times through PBI 390's runInScratch, as the owner runs it, which CI never runs; and the step PBI 468's scenarios share, which hands them to PBI 468's runTwoPractices, on this list for its own reason.",
  },
  {
    file: "features/steps/pbi-468.steps.ts",
    reason: "It checks that `npm run bdd` and cucumber-js end the BFFs their scenarios start, so it starts them itself and watches their process tree as they run.",
  },
  {
    file: "features/steps/pbi-486.steps.ts",
    reason: "It checks that `npm run bdd` stops every Postgres server its run started, however the run ends, so it starts `npm run bdd` itself.",
  },
  {
    file: "features/steps/pbi-503.steps.ts",
    reason: "A dry run of one practice feature in an empty temp directory, which loads no step file at all, only to read the feature's report.",
  },
  {
    file: "features/steps/pbi-519.steps.ts",
    reason: "A @local step that runs `npm run bdd` over the whole suite inside a factory cell, through the cell's shell, where the helper can't start it; CI never runs it.",
  },
  {
    file: "features/steps/pbi-548.steps.ts",
    reason: "A @local step that runs `npm run bdd` over the whole suite inside a factory cell, through the cell's shell, where the helper can't start it; CI never runs it.",
  },
  {
    file: "features/steps/pbi-649.steps.ts",
    reason: "It checks `npm run bdd`'s watchdog over practice suites, so it starts `npm run bdd` itself.",
  },
  {
    file: "features/steps/pbi-661.steps.ts",
    reason: "It measures `npm run bdd`'s own memory harness, its heap cap, budget and record, over practice suites and the whole suite, so it starts scripts/bdd.ts itself through startNestedRun.",
  },
  {
    file: "features/steps/pbi-681.steps.ts",
    reason: "It checks the shared helper against `npm run bdd` itself, the run that loads every step file, so it starts `npm run bdd`.",
  },
  {
    file: "features/steps/pbi-726.steps.ts",
    reason: "It checks `npm run coverage` itself, which starts scripts/bdd.ts under coverage (src/coverage/run.ts), so it has to start that script.",
  },
  {
    file: "features/steps/pbi-775.steps.ts",
    reason: "It checks that PBI 582's takeover scenarios pass every time under `npm run bdd:repeat` and the faults it hands its run, so it starts bdd:repeat through PBI 376's repeat; bdd:repeat loads only the step files its scenario needs (src/bdd/repeat.ts).",
  },
  {
    file: "features/steps/pbi-798.steps.ts",
    reason: "A @local step that runs `npm run bdd` and `npm run bdd:repeat` over the suite or some of its scenarios inside a factory cell, through the cell's shell, where the helper can't start it; CI never runs it.",
  },
  {
    file: "features/steps/pbi-990.steps.ts",
    reason: "A @local step that runs `npm run bdd -- --tags \"not @local\"` over the whole suite in a scratch copy of the repo, through PBI 390's runInScratch, as CI runs it; CI never runs that step.",
  },
  {
    file: "features/steps/pbi-1190.steps.ts",
    reason: "It passes Node an `--import` of its own, a fixture that speeds up timers, before cucumber-js's bin, which the helper has no option for; and it loads only a fixture step file, nothing from features/steps.",
  },
];

/** The arguments cucumber-js's bin gets for a nested run that loads `stepFiles`, writing its report to `report`. */
export function nestedArgs(options: NestedRunOptions, stepFiles: string[], report: string): string[] {
  const args = options.args ?? [];
  const has = (flag: string) => args.some((a) => a === flag || a.startsWith(`${flag}=`));
  return [
    "--import", "features/support/**/*.ts",
    ...stepFiles.flatMap((f) => ["--import", f]),
    ...(options.imports ?? []).flatMap((f) => ["--import", f]),
    "--format", `message:${report}`,
    ...(stdoutFormat(args) ? [] : ["--format", "progress"]),
    ...(has("--parallel") ? [] : ["--parallel", "1"]),
    ...(has("--force-exit") ? [] : ["--force-exit"]),
    ...args,
    ...options.paths,
  ];
}

/** Whether `args` name a --format that writes to stdout, one without `:<file>`, of which cucumber-js takes only one. */
function stdoutFormat(args: string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const m = /^--format(?:=(.*))?$/.exec(args[i]!);
    if (!m) continue;
    const v = m[1] ?? args[i + 1] ?? "";
    if (!/^[\w@./-]+:/.test(v) || /^\w:[\\/]/.test(v)) return true;
  }
  return false;
}

/** The step files a nested run of `options` loads: those its scenarios need, or every one when its features can't be read. */
export function nestedStepFiles(options: NestedRunOptions): string[] {
  try {
    return stepFilesFor({ cwd: options.cwd, paths: options.paths, args: options.args });
  } catch {
    // A feature file that doesn't parse: cucumber-js reports it, as a run that loads every step file would.
    return ["features/steps/**/*.ts"];
  }
}

/** Starts a nested run of `options.paths` that loads features/support and only the step files that define its steps. */
export async function nestedRun(options: NestedRunOptions): Promise<NestedRun> {
  const stepFiles = nestedStepFiles(options);
  const start = () => startRun(options, stepFiles);
  return options.slot === false ? start() : inNestedSlot(start);
}

function startRun(options: NestedRunOptions, stepFiles: string[]): Promise<NestedRun> {
  const dir = mkdtempSync(join(tmpdir(), "bdd-nested-run-"));
  const report = join(dir, "report.ndjson");
  const env: NodeJS.ProcessEnv = { ...(options.env ?? process.env) };
  delete env.CUCUMBER_WORKER_ID;
  const bin = join(options.cwd, "node_modules", "@cucumber", "cucumber", "bin", "cucumber.js");
  // A nested suite run, so it runs in a child process with the harness's heap cap, for the scenario running now (#661).
  const nested = startNestedRun({ command: process.execPath, args: [bin, ...nestedArgs(options, stepFiles, report)], cwd: options.cwd, env, detached: true });
  let stopped = false;
  const timer = setTimeout(() => {
    stopped = true;
    nested.kill("SIGKILL", { group: true });
  }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const done = () => {
    clearTimeout(timer);
    const text = existsSync(report) ? readFileSync(report, "utf8") : "";
    rmSync(dir, { recursive: true, force: true });
    return text;
  };
  return nested.ended.then(
    ({ code }) => ({ status: code, stopped, out: nested.output(), report: done(), stepFiles }),
    (e: unknown) => {
      done();
      throw e;
    },
  );
}
