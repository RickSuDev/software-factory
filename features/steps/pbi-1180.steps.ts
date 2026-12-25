// Step definitions for features/pbi-1180-bdd-run-stops-bffs-when-a-cleanup-step-fails.feature.
//
// The BDD runs are #468's: its steps (features/steps/pbi-468.steps.ts) start the practice scenarios as `node
// scripts/bdd.ts` in a scratch directory, record each BFF's process and port, and keep the run in #468's context. The
// steps this item shares with #468 are #468's own; this file adds those it doesn't have.
//
// "Stopping the run's test databases will fail": the run's main process, and only it, starts with a module hook
// (NODE_OPTIONS=--import) that puts a stand-in in place of src/store/test-db-registry.ts. The stand-in is the real
// module but for stopRegistered, the cleanup step that stops the run's test databases, which throws an error with a
// reason of the test's own once the step has written it to the file PBI1180_DB_STOP_FAILS names. A Before hook starts
// the run that way for each scenario with the step, since #468's steps may start the run before it. The hook takes
// NODE_OPTIONS out of the main process's environment, so cucumber-js, its workers and the Postgres guard run the real
// module.
//
// "The run's cucumber-js process is killed outright": cucumber-js runs its workers as threads of the one cucumber-js
// process `npm run bdd` starts, which is sent SIGKILL, as #468's "one cucumber worker's process is killed outright" does.
//
// @ac-3's finished run is #829's (features/steps/pbi-829.steps.ts), which the test makes itself with a BFF left running,
// an exit code and output of its own. Its "the check ... is made" makes #468's check, the one "no BFF process the run
// started is still running" makes.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ctx as p468, recordsIn } from "./pbi-468.steps.ts";
import { pbi829 } from "./pbi-829.steps.ts";

const repo = process.cwd();
const REGISTRY_MODULE = join(repo, "src", "store", "test-db-registry.ts");

type Ctx = { reason?: string; reasonFile?: string; dirs: string[] };

function ctx(world: object): Ctx {
  const w = world as { pbi1180?: Ctx };
  w.pbi1180 ??= { dirs: [] };
  return w.pbi1180;
}

const kill = (pid: number | undefined) => {
  if (pid === undefined) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // gone already
  }
};

// #468's and #829's After hooks run for their own tags only, so what this item's scenarios left in their contexts is
// cleaned up here.
After({ tags: "@pbi-1180", timeout: 60_000 }, async function () {
  const w = this as { pbi468?: object; pbi829?: object; pbi1180?: Ctx };
  if (w.pbi468) {
    const h = p468(this);
    for (const ch of h.children) if (ch.exitCode === null && ch.signalCode === null) kill(ch.pid);
    for (const r of recordsIn(h)) if (r.event === "bff") kill(r.pid);
    for (const pid of h.pids) kill(pid);
    if (h.outside) kill(h.outside.pid);
    for (const d of h.dirs) rmSync(d, { recursive: true, force: true });
  }
  if (w.pbi829) {
    const c = pbi829(this);
    for (const ch of c.children) if (ch.exitCode === null && ch.signalCode === null) kill(ch.pid);
    for (const d of c.dirs) rmSync(d, { recursive: true, force: true });
  }
  if (w.pbi1180) for (const d of w.pbi1180.dirs) rmSync(d, { recursive: true, force: true });
});

// ---- stopping the run's test databases fails ----

const FAILS = "stopping the run's test databases will fail as the run ends";

/**
 * The stand-in for src/store/test-db-registry.ts: the real module, but stopRegistered throws the reason the file
 * PBI1180_DB_STOP_FAILS names holds, once the test has written it there.
 */
const STAND_IN = `import { existsSync, readFileSync } from "node:fs";
import { stopRegistered as real } from ${JSON.stringify(pathToFileURL(REGISTRY_MODULE).href + "?pbi1180-real")};
export * from ${JSON.stringify(pathToFileURL(REGISTRY_MODULE).href + "?pbi1180-real")};
export async function stopRegistered(registry) {
  const file = process.env.PBI1180_DB_STOP_FAILS;
  if (file && existsSync(file)) throw new Error(readFileSync(file, "utf8"));
  return real(registry);
}
`;

/** The hook the run's main process starts with: it resolves the registry module to the stand-in, in that process only. */
const hook = (standIn: string) => `import { registerHooks } from "node:module";
delete process.env.NODE_OPTIONS;
const REAL = ${JSON.stringify(pathToFileURL(REGISTRY_MODULE).href)};
const STAND_IN = ${JSON.stringify(pathToFileURL(standIn).href)};
registerHooks({
  resolve(specifier, context, next) {
    const r = next(specifier, context);
    return r.url === REAL ? { ...r, url: STAND_IN } : r;
  },
});
`;

// The run may start before the step that makes stopping its test databases fail, so a scenario with that step starts
// its run with the stand-in in place, and the step arms it.
Before({ tags: "@pbi-1180" }, function ({ pickle }) {
  if (!pickle.steps.some((s) => s.text === FAILS)) return;
  const c = ctx(this);
  const dir = mkdtempSync(join(tmpdir(), "pbi1180-db-stop-"));
  c.dirs.push(dir);
  const standIn = join(dir, "test-db-registry.mjs");
  writeFileSync(standIn, STAND_IN);
  const hookFile = join(dir, "hook.mjs");
  writeFileSync(hookFile, hook(standIn));
  c.reasonFile = join(dir, "reason.txt");
  const before = process.env.NODE_OPTIONS ? `${process.env.NODE_OPTIONS} ` : "";
  const h = p468(this);
  h.env = { ...h.env, NODE_OPTIONS: `${before}--import ${pathToFileURL(hookFile).href}`, PBI1180_DB_STOP_FAILS: c.reasonFile };
});

Given(FAILS, function () {
  const c = ctx(this);
  assert.ok(c.reasonFile, "the run doesn't start with the stand-in for stopping its test databases");
  assert.ok(!p468(this).run, "the BDD run has ended already");
  c.reason = `the test's own reason ${randomBytes(6).toString("hex")} that the test databases could not be stopped`;
  writeFileSync(c.reasonFile, c.reason);
});

// ---- killing cucumber-js outright ----

function childrenOf(pid: number): number[] {
  const out: number[] = [];
  for (const e of readdirSync("/proc")) {
    if (!/^\d+$/.test(e)) continue;
    try {
      const stat = readFileSync(`/proc/${e}/stat`, "utf8");
      if (Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]) === pid) out.push(Number(e));
    } catch {
      // gone
    }
  }
  return out;
}

When("the run's cucumber-js process is killed outright", function () {
  const live = p468(this).live;
  assert.ok(live?.child.pid !== undefined, "no BDD run is running");
  const cucumber = childrenOf(live.child.pid).filter((pid) => {
    try {
      return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("cucumber");
    } catch {
      return false;
    }
  });
  assert.equal(cucumber.length, 1, `the run has ${cucumber.length} cucumber-js processes`);
  process.kill(cucumber[0], "SIGKILL");
});

// ---- the run's output ----

function lastOutput(world: object): string {
  const run = p468(world).run;
  assert.ok(run, "no BDD run ran");
  return run.out;
}

const tail = (out: string) => out.split("\n").slice(-40).join("\n");

/** Lines of the output that say the cleanup step which stops the run's test databases failed. */
const SAYS_DB_STOP_FAILED = /\b(?:stopping|stop) (?:the |its |the run's )?test databases?\b[^\n]*\bfailed\b|\b(?:couldn't|could not|failed to) stop (?:the |its |the run's )?test databases?\b/i;

Then("the run's output says that stopping the test databases failed", function () {
  const out = lastOutput(this);
  assert.match(out, SAYS_DB_STOP_FAILED, `the run's output doesn't say that stopping the test databases failed:\n${tail(out)}`);
});

Then("the run's output gives the reason stopping the test databases failed", function () {
  const reason = ctx(this).reason;
  assert.ok(reason, "stopping the test databases wasn't made to fail");
  const out = lastOutput(this);
  const line = out.split("\n").find((l) => SAYS_DB_STOP_FAILED.test(l) && l.includes(reason));
  assert.ok(line, `no line of the run's output says that stopping the test databases failed and gives the reason "${reason}":\n${tail(out)}`);
});

// ---- @ac-3: the check's message ----

function checkMessage(world: object): string {
  const check = pbi829(world).check;
  assert.ok(check, "the check was never made");
  assert.ok(check.failure !== undefined, "the check passes");
  return check.failure;
}

Then("its message holds the run's exit code", function () {
  const run = p468(this).run;
  assert.ok(run, "no BDD run ran");
  assert.ok(run.status !== null, `the run ended on signal ${run.signal}, with no exit code`);
  const message = checkMessage(this);
  const code = new RegExp(`\\b(?:exit code|exited with code|exit status)\\s*:?\\s*${run.status}(?!\\d)`, "i");
  assert.match(message, code, `the message doesn't hold the run's exit code ${run.status}: ${message}`);
});

Then("its message holds the last lines of the run's output", function () {
  const run = p468(this).run;
  assert.ok(run, "no BDD run ran");
  const last = run.out.split("\n").filter((l) => l.trim() !== "").slice(-5);
  assert.ok(last.length > 0, "the run printed nothing");
  const message = checkMessage(this);
  const missing = last.filter((l) => !message.includes(l));
  assert.equal(missing.length, 0, `the message doesn't hold the run's last lines ${missing.map((l) => JSON.stringify(l)).join(", ")}: ${message}`);
});
