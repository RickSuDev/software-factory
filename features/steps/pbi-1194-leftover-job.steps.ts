// What #1194's steps hand a nested run of PBI 305's scenarios (features/pbi-305-no-review-text-requeue.feature), read
// here inside that run. Each is an environment variable the outer scenario sets on the run, and where none is set, as
// in every other run, these hooks do nothing. The hooks are tagged @pbi-305, so src/bdd/step-files.ts loads this file
// into any nested or bdd:repeat run of a PBI 305 scenario, and into no other.
//
// PBI1194_LEFTOVER_JOB  "A leftover job": once the run's first PBI 305 scenario starts, something left running in the
//   test process logs "rate limit: reading the shared holds failed, so this process keeps to its own" as an error
//   every 100 milliseconds, as the stopped worker did on d80b51f. Its timer is made in the first scenario's Before
//   hook, so its lines come from outside every step, in its own async context. A tick can take less than 100
//   milliseconds, so to land a line while the scheduler runs, every time, the scheduler's first database query in
//   "the scheduler runs once" waits for the job's next line before it goes out. The job's own timer logs that line.
//   Each worker thread of a run loads this file for itself, so each has its own leftover job.
// PBI1194_SCHEDULER_ERROR  "The scheduler logs an error of its own": during "the scheduler runs once", the stall check's
//   query (src/scheduler/stall.ts) throws an Error with this text. The tick runs the stall check through its
//   `isolated`, which logs the failure with console.error and goes on, so the scheduler logs the error itself.
// PBI1194_POLLER_SKIPS_THREADS  "A poller that leaves an item's question open after a trusted comment in a still-open
//   thread": for the length of each "the poller runs once", the fake repo host holds no review comments, so the poller
//   finds no open thread to act on. They're put back after the step.
// PBI1194_STEP_LIMITS  As the scenario starts, the run prints, for each of its steps, the step definition it matches,
//   its time limit (its own, or the suite's default), and whether its code is async, so waits on something.
//
// What the run prints, as bdd:repeat notes (src/bdd/repeat.ts's NOTE), so the outer scenario reads them in the run's
// output, and bdd:repeat shows them under a passed run too:
//   "PBI1194 leftover errors during the scheduler's run: <n>"  after each "the scheduler runs once", passed or failed.
//   "PBI1194 step limits: <JSON list of { text, limitMs, waits, definitions }>"  under PBI1194_STEP_LIMITS.
import { Before, BeforeStep, AfterStep, supportCodeLibraryBuilder } from "@cucumber/cucumber";
import { NOTE } from "../../src/bdd/repeat.ts";
import { need } from "./pbi-8.steps.ts";
import { ctx as pollCtx } from "./pbi-12.steps.ts";

export const LEFTOVER_ENV = "PBI1194_LEFTOVER_JOB";
export const SCHEDULER_ERROR_ENV = "PBI1194_SCHEDULER_ERROR";
export const POLLER_ENV = "PBI1194_POLLER_SKIPS_THREADS";
export const STEP_LIMITS_ENV = "PBI1194_STEP_LIMITS";
/** The line the leftover job logs, as the stopped worker's rate-limit tracker did on d80b51f. */
export const LEFTOVER_LINE = "rate limit: reading the shared holds failed, so this process keeps to its own";
export const LEFTOVER_NOTE = "PBI1194 leftover errors during the scheduler's run: ";
export const STEP_LIMITS_NOTE = "PBI1194 step limits: ";
export const SCHEDULER_STEP = "the scheduler runs once";
const POLLER_STEP = "the poller runs once";
/** The stall check's query, the first the tick runs inside its `isolated`. */
const STALL_QUERY = /from stage_run s join run r\b/;

const note = (text: string) => process.stdout.write(`\n${NOTE}${text}\n`);

// ---- the leftover job ----

type Leftover = { logged: number; waiters: (() => void)[] };
let leftover: Leftover | undefined;

function startLeftover(): void {
  if (leftover || !process.env[LEFTOVER_ENV]) return;
  const job: Leftover = { logged: 0, waiters: [] };
  leftover = job;
  setInterval(() => {
    job.logged++;
    console.error(`${LEFTOVER_LINE}:`, new Error("connect ECONNREFUSED 127.0.0.1:5432"));
    for (const w of job.waiters.splice(0)) w();
  }, 100).unref();
}

/** Resolves once the leftover job has logged its next line, from its own timer. */
const nextLeftoverLine = (job: Leftover) => new Promise<void>((resolve) => job.waiters.push(resolve));

Before({ tags: "@pbi-305" }, function () {
  startLeftover();
});

// ---- the scheduler's run ----

type Armed = { at: number; waited: boolean; restore: () => void };
let armed: Armed | undefined;

BeforeStep({ tags: "@pbi-305" }, function ({ pickleStep }) {
  if (pickleStep.text !== SCHEDULER_STEP) return;
  const job = leftover;
  const error = process.env[SCHEDULER_ERROR_ENV];
  const pool = need().pool as unknown as { query: (...args: unknown[]) => Promise<unknown> };
  const own = Object.prototype.hasOwnProperty.call(pool, "query") ? pool.query : undefined;
  const query = pool.query;
  const a: Armed = {
    at: job?.logged ?? 0,
    waited: false,
    restore: () => {
      if (own) pool.query = own;
      else delete (pool as { query?: unknown }).query;
    },
  };
  armed = a;
  if (!job && !error) return;
  pool.query = async function (this: unknown, ...args: unknown[]) {
    if (job && !a.waited) {
      a.waited = true;
      await nextLeftoverLine(job);
    }
    const text = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string } | undefined)?.text ?? "";
    if (error && STALL_QUERY.test(text)) throw new Error(error);
    return query.apply(this, args);
  };
});

AfterStep({ tags: "@pbi-305" }, function ({ pickleStep }) {
  if (pickleStep.text !== SCHEDULER_STEP || !armed) return;
  const a = armed;
  armed = undefined;
  a.restore();
  if (leftover) note(`${LEFTOVER_NOTE}${leftover.logged - a.at}`);
});

// ---- the poller that skips open threads ----

let hidden: Map<string, unknown[]> | undefined;

BeforeStep({ tags: "@pbi-305" }, function ({ pickleStep }) {
  if (pickleStep.text !== POLLER_STEP || !process.env[POLLER_ENV]) return;
  const host = pollCtx(this).host;
  if (!host) return;
  hidden = new Map(host.reviewComments as Map<string, unknown[]>);
  host.reviewComments.clear();
});

AfterStep({ tags: "@pbi-305" }, function ({ pickleStep }) {
  if (pickleStep.text !== POLLER_STEP || !hidden) return;
  const host = pollCtx(this).host;
  for (const [k, v] of hidden) host?.reviewComments.set(k, v as never);
  hidden = undefined;
});

// ---- the steps' time limits ----

type Definition = { matchesStepName(text: string): boolean; options: { timeout?: number }; unwrappedCode: unknown; uri: string; line: number };
type Builder = { buildStepDefinitions(): { stepDefinitions: Definition[] }; defaultTimeout: number };

Before({ tags: "@pbi-305" }, function ({ pickle }) {
  if (!process.env[STEP_LIMITS_ENV]) return;
  const builder = supportCodeLibraryBuilder as unknown as Builder;
  const { stepDefinitions } = builder.buildStepDefinitions();
  const limits = pickle.steps.map((s) => {
    const defs = stepDefinitions.filter((d) => d.matchesStepName(s.text));
    const d = defs[0];
    return {
      text: s.text,
      limitMs: d ? d.options.timeout ?? builder.defaultTimeout : null,
      waits: d ? (d.unwrappedCode as { constructor: { name: string } }).constructor.name === "AsyncFunction" : null,
      definitions: defs.map((x) => `${x.uri}:${x.line}`),
    };
  });
  note(`${STEP_LIMITS_NOTE}${JSON.stringify(limits)}`);
});
