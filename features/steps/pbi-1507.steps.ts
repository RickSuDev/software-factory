// Step definitions for features/pbi-1507-run-end-retries-and-says-why-a-process-was-left.feature.
//
// The test plays the run's part, as pbi-720.steps.ts does. It makes a run directory of its own, starts each process as
// a small node program that just keeps running, and lists it with src/bdd/scenario-processes.ts's keepProcess. "When
// the BDD run ends" runs sweepRunProcesses, the cleanup `npm run bdd` runs, on that directory, and keeps its output.
//
// In a real run a cucumber worker lists the processes and another process, `npm run bdd`, does the cleanup, so what the
// cleanup knows of the listing is what the run's directory holds. The cleanup here therefore runs from a second copy of
// the module, which shares no memory with the copy that lists.
//
// Reads go through a ProcessReader. "On Linux" reads /proc, or a stand-in stat line on a machine without one. "On
// Windows" gives the time the test noted for the process, as a FILETIME. A read made to fail throws an error whose text
// the test knows. The reader tells whether a process is running by a way of its own, so every read of a stat line is a
// read of a start time, and "the first read" can't be used up by asking whether the process is running.
//
// Writes go through a ListWriter. One made to fail is any that holds the process's start time, so the test doesn't
// mind which file it goes to, and a note of what went wrong can still be written.
//
// The wait between two tries returns at once, so no scenario waits on the clock for them.
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keepProcess, type ListWriter, type ProcessReader, type RetryWait, RUN_PROCESSES, running, startTime, systemReader } from "../../src/bdd/scenario-processes.ts";

type Platform = "Linux" | "Windows";
type Which = "the" | "first" | "second";
type Left = "nothing in the list" | "an empty entry in the list";

/** A read or write made to fail: its next `times` tries throw an error with the text `error`. */
interface Fault {
  times: number;
  error: string;
  /** How many tries have failed. */
  failed: number;
}

interface Started {
  child: ChildProcess;
  pid: number;
  /** The start time the test noted for it, as a FILETIME. */
  noted: string;
  atListing?: Fault;
  atEnd?: Fault;
  write?: Fault & { left: Left };
}

interface Ctx {
  platform: Platform;
  dir: string;
  processes: Started[];
  /** What the run is doing, which says which reads fail. */
  phase: "listing" | "ending" | undefined;
  output?: string;
}

const KEEP_RUNNING = "setInterval(() => undefined, 1_000);";
/** 2025-12-31T00:00:00Z as a Windows FILETIME. */
const FILETIME_BASE = 134116128000000000n;

/** The wait between two tries of a read or write. */
const noWait: RetryWait = () => undefined;

/** The run's own copy of the module, sharing no memory with the one that lists the processes. */
const runEnd = (await import(new URL("../../src/bdd/scenario-processes.ts?pbi-1507-run-end", import.meta.url).href)) as typeof import("../../src/bdd/scenario-processes.ts");

function ctx(world: unknown): Ctx {
  const c = (world as { pbi1507?: Ctx }).pbi1507;
  assert.ok(c, "no run was started");
  return c;
}

function proc(c: Ctx, which: Which): Started {
  const p = c.processes[which === "second" ? 1 : 0];
  assert.ok(p, `the run has no ${which} process`);
  return p;
}

const fault = (error: string, times = Infinity): Fault => ({ times, error, failed: 0 });

/** Throws `f`'s error if it has tries left to fail. */
function tryFault(f: Fault | undefined): void {
  if (!f || f.failed >= f.times) return;
  f.failed += 1;
  throw new Error(f.error);
}

function reader(c: Ctx): ProcessReader {
  const failing = (pid: number) => {
    const p = c.processes.find((x) => x.pid === pid);
    tryFault(c.phase === "listing" ? p?.atListing : c.phase === "ending" ? p?.atEnd : undefined);
    return p;
  };
  if (c.platform === "Windows") {
    return { platform: "win32", procStat: () => undefined, windowsStartTime: (pid) => failing(pid)?.noted, running: (pid) => running(pid) };
  }
  return {
    platform: "linux",
    procStat: (pid) => {
      const p = failing(pid);
      if (process.platform === "linux") return systemReader.procStat(pid);
      return p && running(pid) ? `${pid} (node) S ${"0 ".repeat(18)}${p.noted}` : undefined;
    },
    windowsStartTime: () => undefined,
    running: (pid) => running(pid),
  };
}

/** `p`'s start time as the run's platform gives it, with no read failing. */
function trueStart(c: Ctx, p: Started): string {
  const phase = c.phase;
  c.phase = undefined;
  const time = startTime(p.pid, reader(c));
  c.phase = phase;
  assert.ok(time, `the test can't read the start time of ${p.pid}`);
  return time;
}

function startRun(world: unknown, platform: Platform, n: number): void {
  assert.ok(platform === "Linux" || platform === "Windows", `no platform ${platform}`);
  const c: Ctx = { platform, dir: mkdtempSync(join(tmpdir(), "pbi-1507-run-")), processes: [], phase: undefined };
  (world as { pbi1507?: Ctx }).pbi1507 = c;
  for (let i = 0; i < n; i++) {
    const child = spawn(process.execPath, ["-e", KEEP_RUNNING], { stdio: "ignore" });
    child.on("error", () => undefined);
    assert.ok(child.pid !== undefined, "a process the test started has no process id");
    c.processes.push({ child, pid: child.pid, noted: String(FILETIME_BASE + BigInt(i + 1) * 10_000_000n) });
  }
}

function list(c: Ctx, p: Started): void {
  const started = trueStart(c, p);
  const write: ListWriter = (path, text) => {
    if (p.write && text.includes(started)) {
      if (p.write.failed < p.write.times && p.write.left === "an empty entry in the list") writeFileSync(path, "");
      tryFault(p.write);
    }
    writeFileSync(path, text);
  };
  c.phase = "listing";
  try {
    keepProcess(p.child, { [RUN_PROCESSES]: c.dir }, reader(c), write, noWait);
  } finally {
    c.phase = undefined;
  }
  if (p.atListing) assert.ok(p.atListing.failed > 0, "no read of the start time failed while the run listed the process");
  if (p.write) assert.ok(p.write.failed > 0, "no write of the start time failed while the run listed the process");
}

function listWithStartTime(c: Ctx, p: Started): void {
  list(c, p);
  const entry = join(c.dir, String(p.pid));
  assert.ok(existsSync(entry), `the run didn't list ${p.pid}`);
  assert.ok(readFileSync(entry, "utf8").includes(trueStart(c, p)), `the run listed ${p.pid} without its start time`);
}

After({ tags: "@pbi-1507" }, function () {
  const c = (this as { pbi1507?: Ctx }).pbi1507;
  if (!c) return;
  for (const { child } of c.processes) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  rmSync(c.dir, { recursive: true, force: true });
});

// ---- Given ----

Given("a BDD run on {word} has started a process", function (platform: Platform) {
  startRun(this, platform, 1);
});

Given("a BDD run on {word} has started a first and a second process", function (platform: Platform) {
  startRun(this, platform, 2);
});

Given("reading the process's start time always fails while the run lists it", function () {
  proc(ctx(this), "the").atListing = fault("EIO: the read at listing broke");
});

Given("reading the second process's start time always fails while the run lists it", function () {
  proc(ctx(this), "second").atListing = fault("EIO: the second's read at listing broke");
});

Given("the first read of the process's start time fails while the run lists it, and the next one succeeds", function () {
  proc(ctx(this), "the").atListing = fault("EIO: the read at listing broke once", 1);
});

Given("the first read of the first process's start time fails while the run lists it, and the next one succeeds", function () {
  proc(ctx(this), "first").atListing = fault("EIO: the first's read at listing broke once", 1);
});

Given(/^writing the process's start time to the run's list always fails, and leaves (nothing in the list|an empty entry in the list)$/, function (left: Left) {
  proc(ctx(this), "the").write = { ...fault("ENOSPC: the write to the list broke"), left };
});

Given(
  /^the first write of the process's start time to the run's list fails and leaves (nothing in the list|an empty entry in the list), and the next one succeeds$/,
  function (left: Left) {
    proc(ctx(this), "the").write = { ...fault("ENOSPC: the write to the list broke once", 1), left };
  },
);

Given(/^the run has (?:listed|tried to list) the process$/, function () {
  const c = ctx(this);
  list(c, proc(c, "the"));
});

Given("the run has listed both processes", function () {
  const c = ctx(this);
  for (const p of c.processes) list(c, p);
});

Given("the run has listed the process with its start time", function () {
  const c = ctx(this);
  listWithStartTime(c, proc(c, "the"));
});

Given("the process's start time can be read again", function () {
  const c = ctx(this);
  const p = proc(c, "the");
  assert.equal(p.atEnd, undefined, "a read is set to fail as the run ends");
  trueStart(c, p);
});

Given("reading the process's start time always fails as the run ends", function () {
  proc(ctx(this), "the").atEnd = fault("EACCES: the read at the end broke");
});

Given("reading the process's start time always fails as the run ends, with a different error", function () {
  proc(ctx(this), "the").atEnd = fault("EACCES: the read at the end broke");
});

Given("the first read of the process's start time fails as the run ends, and the next one succeeds", function () {
  proc(ctx(this), "the").atEnd = fault("EACCES: the read at the end broke once", 1);
});

Given("the first process was listed without its start time, because reading it always failed", function () {
  const c = ctx(this);
  const p = proc(c, "first");
  p.atListing = fault("EIO: the first's read at listing broke");
  list(c, p);
});

Given("the second process was listed with its start time, and reading it always fails as the run ends", function () {
  const c = ctx(this);
  const p = proc(c, "second");
  listWithStartTime(c, p);
  p.atEnd = fault("EACCES: the second's read at the end broke");
});

Given("the folder of the run's list still exists", function () {
  const c = ctx(this);
  assert.ok(existsSync(c.dir), "the folder of the run's list is gone");
});

// ---- When ----

When(/^the BDD run ends while (?:the process is|both processes are) still running$/, { timeout: 120_000 }, async function () {
  const c = ctx(this);
  for (const p of c.processes) assert.ok(running(p.pid), `the process ${p.pid} isn't running`);
  let output = "";
  c.phase = "ending";
  try {
    await runEnd.sweepRunProcesses(c.dir, { waitMs: 60_000, reader: reader(c), wait: noWait, write: (text) => void (output += text) });
  } finally {
    c.phase = undefined;
  }
  c.output = output;
  for (const p of c.processes) if (p.atEnd) assert.ok(p.atEnd.failed > 0, "no read of the start time failed as the run ended");
});

// ---- Then ----

const leftLines = (c: Ctx) => (c.output ?? "").split("\n").filter((line) => /\bleft\b.*\brunning\b/i.test(line));

/** The run's line for `p`: the one that names its process id and says it was left running. */
function lineFor(c: Ctx, p: Started): string {
  const lines = leftLines(c).filter((line) => new RegExp(`\\b${p.pid}\\b`).test(line));
  assert.equal(lines.length, 1, `the run's output has ${lines.length} lines saying ${p.pid} was left running, not one: ${JSON.stringify(c.output)}`);
  return lines[0]!;
}

function assertLeft(c: Ctx, p: Started): void {
  assert.ok(running(p.pid), `the run ended the process ${p.pid}, though it couldn't tell it was its own`);
}

// The cleanup waits for each process it kills to be gone, so there's nothing left to wait for here.
function assertEnded(c: Ctx, p: Started): void {
  assert.ok(!running(p.pid), `the run left the process ${p.pid} running, and said ${JSON.stringify(c.output)}`);
}

function assertMissingAtListing(line: string): void {
  assert.match(line, /start time was missing when (it|the process) was listed/i, "the line doesn't say the start time was missing when the process was listed");
}

function assertUnreadAtEnd(line: string): void {
  assert.match(line, /start time (couldn't|could not) be read (as|when) the run ended/i, "the line doesn't say the start time couldn't be read as the run ended");
}

function assertGives(line: string, f: Fault | undefined): void {
  assert.ok(f, "no fault was set");
  assert.ok(line.includes(f.error), `the line doesn't give the error ${JSON.stringify(f.error)}: ${JSON.stringify(line)}`);
}

function assertOmits(line: string, f: Fault | undefined): void {
  assert.ok(f, "no fault was set");
  assert.ok(!line.includes(f.error), `the line gives the other process's error ${JSON.stringify(f.error)}: ${JSON.stringify(line)}`);
}

Then("the run has left the process running", function () {
  const c = ctx(this);
  assertLeft(c, proc(c, "the"));
});

Then("the run has left the second process running", function () {
  const c = ctx(this);
  assertLeft(c, proc(c, "second"));
});

Then("the run has left both processes running", function () {
  const c = ctx(this);
  for (const p of c.processes) assertLeft(c, p);
});

Then("the run has ended the process", function () {
  const c = ctx(this);
  assertEnded(c, proc(c, "the"));
});

Then("the run has ended the first process", function () {
  const c = ctx(this);
  assertEnded(c, proc(c, "first"));
});

Then("the run's output names no process it left running", function () {
  const c = ctx(this);
  assert.deepEqual(leftLines(c), [], "the run's output names a process it left running");
});

Then("the run's line for the process says its start time was missing when it was listed", function () {
  const c = ctx(this);
  assertMissingAtListing(lineFor(c, proc(c, "the")));
});

Then("the run's line for the process says its start time couldn't be read as the run ended", function () {
  const c = ctx(this);
  assertUnreadAtEnd(lineFor(c, proc(c, "the")));
});

Then("the run's line for the process gives the error from reading its start time as it was listed", function () {
  const c = ctx(this);
  const p = proc(c, "the");
  assertGives(lineFor(c, p), p.atListing);
});

Then("the run's line for the process gives the error from reading its start time as the run ended", function () {
  const c = ctx(this);
  const p = proc(c, "the");
  assertGives(lineFor(c, p), p.atEnd);
});

Then("the run's line for the process gives the error from writing its start time", function () {
  const c = ctx(this);
  const p = proc(c, "the");
  assertGives(lineFor(c, p), p.write);
});

Then("the run's line for the first process says its start time was missing when it was listed, and gives the first process's error only", function () {
  const c = ctx(this);
  const line = lineFor(c, proc(c, "first"));
  assertMissingAtListing(line);
  assertGives(line, proc(c, "first").atListing);
  assertOmits(line, proc(c, "second").atEnd);
});

Then("the run's line for the second process says its start time couldn't be read as the run ended, and gives the second process's error only", function () {
  const c = ctx(this);
  const line = lineFor(c, proc(c, "second"));
  assertUnreadAtEnd(line);
  assertGives(line, proc(c, "second").atEnd);
  assertOmits(line, proc(c, "first").atListing);
});
