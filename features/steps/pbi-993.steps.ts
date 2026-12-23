// Step definitions for features/pbi-993-liveness-checks-wait-for-a-killed-process.feature.
//
// "The liveness check" is src/bdd/scenario-processes.ts's waitUntilGone, the waiting check the #649 unit tests in
// src/bdd/run.test.ts use. The processes the Given steps start are this cucumber worker's own children, handed to
// keepProcess so features/support/scenario-processes.ts ends any still running once the scenario is over.
//
// "The check fails" means the check gave its own verdict, an AssertionError, not that it crashed some other way.
import { Given, Then, When } from "@cucumber/cucumber";
import assert, { AssertionError } from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GONE_DEADLINE_MS, keepProcess, running, waitUntilGone } from "../../src/bdd/scenario-processes.ts";

const repo = process.cwd();
const WAIT = { timeout: GONE_DEADLINE_MS + 15_000 };

type Ctx = {
  pid?: number;
  started?: number;
  settled?: number;
  failure?: unknown;
  passed?: boolean;
  source?: string;
};

function ctx(world: object): Ctx {
  const w = world as { pbi993?: Ctx };
  w.pbi993 ??= {};
  return w.pbi993;
}

function start(code: string): ChildProcess {
  const child = spawn(process.execPath, ["-e", code], { stdio: "ignore" });
  assert.ok(child.pid !== undefined, "the process didn't start");
  keepProcess(child);
  return child;
}

Given("a process that is running now and ends by itself 1 second from now", function () {
  const child = start("setTimeout(() => {}, 1000)");
  assert.ok(running(child.pid!), `the process ${child.pid} isn't running`);
  ctx(this).pid = child.pid;
});

Given("a process that has already ended", async function () {
  const child = start("");
  await new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) resolve();
    else child.once("exit", () => resolve());
  });
  ctx(this).pid = child.pid;
});

Given("a process that keeps running and is never killed", function () {
  const child = start("setInterval(() => {}, 60000)");
  assert.ok(running(child.pid!), `the process ${child.pid} isn't running`);
  ctx(this).pid = child.pid;
});

When("the liveness check waits for that process to be gone", WAIT, async function () {
  const c = ctx(this);
  c.started = Date.now();
  try {
    await waitUntilGone(c.pid!);
    c.passed = true;
  } catch (e) {
    c.passed = false;
    c.failure = e;
  }
  c.settled = Date.now();
});

const elapsed = (c: Ctx) => c.settled! - c.started!;

// "The check passes" and "the check fails" are #829's step texts too, and cucumber allows one definition per text, so
// features/steps/pbi-829.steps.ts defines both and hands a scenario of this file's to these two.

/** Whether `world` is a scenario of this file's: one that has made the liveness check. */
export function madeLivenessCheck(world: object): boolean {
  return (world as { pbi993?: Ctx }).pbi993?.started !== undefined;
}

export function livenessCheckPassed(world: object): void {
  const c = ctx(world);
  assert.ok(c.passed, `the check failed: ${String(c.failure)}`);
}

export function livenessCheckFailed(world: object): void {
  const c = ctx(world);
  assert.ok(!c.passed, "the check passed");
  assert.ok(c.failure instanceof AssertionError, `the check didn't fail with its own verdict, but with: ${String(c.failure)}`);
}

Then("the check passed within {int} second(s) of starting", function (s: number) {
  const c = ctx(this);
  assert.ok(c.passed, "the check didn't pass");
  assert.ok(elapsed(c) <= s * 1000, `the check took ${elapsed(c)} ms to pass`);
});

Then("the check failed no sooner than {int} seconds after it started", function (s: number) {
  const c = ctx(this);
  assert.ok(elapsed(c) >= s * 1000, `the check failed ${elapsed(c)} ms after it started`);
});

Then("the check failed no later than {int} seconds after it started", function (s: number) {
  const c = ctx(this);
  assert.ok(elapsed(c) <= s * 1000, `the check failed ${elapsed(c)} ms after it started`);
});

Then("the process is still running after the check has failed", function () {
  const c = ctx(this);
  assert.ok(!c.passed, "the check passed");
  assert.ok(running(c.pid!), `the process ${c.pid} isn't running`);
});

Then("the failure message names that process's id as still running", function () {
  const c = ctx(this);
  const message = c.failure instanceof Error ? c.failure.message : String(c.failure);
  assert.match(message, new RegExp(`\\b${c.pid}\\b.*still running|still running.*\\b${c.pid}\\b`), `the failure says: ${message}`);
});

// --- The #649 unit tests ---

Given("the unit tests in `src\\/bdd\\/run.test.ts`", function () {
  ctx(this).source = readFileSync(join(repo, "src", "bdd", "run.test.ts"), "utf8");
});

/** The body of the test named `name` in `source`: from its `test(` call to the next top-level `test(` or the end. */
function testBody(source: string, name: string): string {
  const at = source.indexOf(`test(${JSON.stringify(name)}`);
  assert.ok(at >= 0, `there is no test named ${JSON.stringify(name)}`);
  const next = source.slice(at + 1).search(/^(?:test|for)\s*\(|^\/\/|^const |^function |^\/\*\*/m);
  return next < 0 ? source.slice(at) : source.slice(at, at + 1 + next);
}

const TESTS = [
  "a process a run's scenario started and left running is gone once the run ends",
  "a run that goes quiet for the idle window is stopped, with every process under it, and exits non-zero",
];

Then("the test {string} checks its process with the waiting liveness check", function (name: string) {
  const body = testBody(ctx(this).source!, name);
  assert.match(body, /await\s+waitUntilGone\s*\(\s*pid\b/, `the test doesn't wait for its process with waitUntilGone:\n${body}`);
});

Then("neither test asks only once whether its process is running", function () {
  for (const name of TESTS) {
    const body = testBody(ctx(this).source!, name);
    assert.doesNotMatch(body, /(?<![\w.])running\s*\(/, `the test ${JSON.stringify(name)} still asks running() once:\n${body}`);
  }
});
