import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  endRunProcesses,
  endScenarioProcesses,
  GONE_POLL_MS,
  keepProcess,
  keptCount,
  listProcess,
  type ListWriter,
  parseWindowsStartTime,
  type ProcessReader,
  type RetryWait,
  RUN_PROCESSES,
  running,
  sweepRunProcesses,
  systemReader,
  waitUntilGone,
} from "./scenario-processes.ts";

const PLAIN = "setInterval(() => {}, 60000); console.log('up');";
const STUBBORN = "for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => {}); setInterval(() => {}, 60000); console.log('up');";

/** Starts `code` in a node process of its own, and resolves once it says it's up, so its signal handlers are set. */
async function start(code: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["-e", code], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((resolve) => child.stdout!.once("data", () => resolve()));
  return child;
}

/** A wait between two tries that returns at once, so no test waits on the clock for them (#1507). */
const noWait: RetryWait = () => undefined;

const scratch = () => mkdtempSync(join(tmpdir(), "scenario-processes-test-"));

test("a kept process that exits when asked is gone once the scenario's processes are ended", async () => {
  const child = await start(PLAIN);
  keepProcess(child, {});
  assert.deepEqual(await endScenarioProcesses({ graceMs: 2_000, killMs: 5_000 }), []);
  assert.ok(!running(child.pid!));
  assert.equal(keptCount(), 0);
});

test("a kept process that ignores being asked to stop is killed once the grace runs out", async () => {
  const child = await start(STUBBORN);
  keepProcess(child, {});
  const began = Date.now();
  assert.deepEqual(await endScenarioProcesses({ graceMs: 200, killMs: 5_000 }), []);
  // A lower limit, which a busy machine can't fail and #1210 leaves alone. It's written as a clock reading against a
  // time, not a difference against a limit, since #783's guard can't tell a lower limit from an upper one.
  assert.ok(Date.now() >= began + 200, "the process was killed before its grace ran out");
  assert.equal(child.signalCode, "SIGKILL", "the process wasn't killed once its grace ran out");
  assert.ok(!running(child.pid!));
});

test("a kept process that has exited already is forgotten, and ending it is a no-op", async () => {
  const child = await start(PLAIN);
  keepProcess(child, {});
  child.kill("SIGKILL");
  await new Promise((r) => child.once("exit", r));
  assert.equal(keptCount(), 0);
  assert.deepEqual(await endScenarioProcesses({ graceMs: 50, killMs: 50 }), []);
});

test("a kept process is listed in the run's directory while it runs, and taken off when it exits", async () => {
  const dir = scratch();
  try {
    const child = await start(PLAIN);
    keepProcess(child, { [RUN_PROCESSES]: dir });
    assert.deepEqual(readdirSync(dir), [String(child.pid)]);
    await endScenarioProcesses({ graceMs: 2_000, killMs: 5_000 });
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("at the run's end, every process still listed in its directory is killed, and the directory removed", async () => {
  const dir = scratch();
  const child = await start(STUBBORN);
  keepProcess(child, { [RUN_PROCESSES]: dir });
  // The cucumber process that kept it is gone, so nothing takes it off the list when it exits.
  child.removeAllListeners("exit");
  assert.deepEqual(await endRunProcesses(dir, { waitMs: 5_000 }), { left: [], unread: [] });
  assert.ok(!running(child.pid!));
  assert.ok(!existsSync(dir));
});

test("a process the run didn't list is left running at the run's end", async () => {
  const dir = scratch();
  const other = await start(PLAIN);
  try {
    assert.deepEqual(await endRunProcesses(dir, { waitMs: 1_000 }), { left: [], unread: [] });
    assert.ok(running(other.pid!));
  } finally {
    other.kill("SIGKILL");
  }
});

test("a listed process id now held by another process is left alone", async () => {
  const dir = scratch();
  const other = await start(PLAIN);
  try {
    writeFileSync(join(dir, String(other.pid)), "1");
    const lines: string[] = [];
    assert.deepEqual(await endRunProcesses(dir, { waitMs: 1_000, log: (l) => lines.push(l) }), { left: [], unread: [] });
    assert.ok(running(other.pid!));
    // #1180: the skip is said, so a BFF left running shows why in the run's output.
    assert.equal(lines.length, 1);
    assert.match(lines[0]!, new RegExp(`skipping listed process ${other.pid}: `));
  } finally {
    other.kill("SIGKILL");
  }
});

test("a run that never listed anything ends with nothing to do", async () => {
  assert.deepEqual(await endRunProcesses(join(tmpdir(), "scenario-processes-test-never-made"), { waitMs: 50 }), { left: [], unread: [] });
});

/** A reader that reads process details the way Windows does, with `times` as each process's start time. */
function windows(times: Map<number, string>): ProcessReader {
  return { platform: "win32", procStat: () => undefined, windowsStartTime: (pid) => times.get(pid) };
}

test("on Windows, a kept process is listed with the start time Windows gives", async () => {
  const dir = scratch();
  const child = await start(PLAIN);
  try {
    keepProcess(child, { [RUN_PROCESSES]: dir }, windows(new Map([[child.pid!, "134116128000000000"]])));
    assert.equal(readFileSync(join(dir, String(child.pid)), "utf8"), "134116128000000000");
  } finally {
    child.kill("SIGKILL");
    await endScenarioProcesses({ graceMs: 50, killMs: 5_000 });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("on Windows, a listed process still the one listed is killed at the run's end", async () => {
  const dir = scratch();
  const child = await start(PLAIN);
  child.removeAllListeners("exit");
  writeFileSync(join(dir, String(child.pid)), "134116128000000000");
  const reader = windows(new Map([[child.pid!, "134116128000000000"]]));
  assert.deepEqual(await endRunProcesses(dir, { waitMs: 60_000, reader }), { left: [], unread: [] });
  assert.ok(!running(child.pid!));
});

test("on Windows, a listed process id now held by a process that started at another time is left alone", async () => {
  const dir = scratch();
  const other = await start(PLAIN);
  try {
    writeFileSync(join(dir, String(other.pid)), "134116128000000000");
    const reader = windows(new Map([[other.pid!, "134116128010000000"]]));
    assert.deepEqual(await endRunProcesses(dir, { waitMs: 1_000, reader }), { left: [], unread: [] });
    assert.ok(running(other.pid!));
  } finally {
    other.kill("SIGKILL");
  }
});

test("a listed process whose start time can't be read now is left running and given as unread", async () => {
  const dir = scratch();
  const other = await start(PLAIN);
  try {
    writeFileSync(join(dir, String(other.pid)), "134116128000000000");
    assert.deepEqual(await endRunProcesses(dir, { waitMs: 1_000, reader: windows(new Map()), wait: noWait }), { left: [], unread: [other.pid] });
    assert.ok(running(other.pid!));
  } finally {
    other.kill("SIGKILL");
  }
});

test("a process listed with no start time is left running and given as unread, on Linux too", async () => {
  const dir = scratch();
  const other = await start(PLAIN);
  try {
    writeFileSync(join(dir, String(other.pid)), "");
    assert.deepEqual(await endRunProcesses(dir, { waitMs: 1_000 }), { left: [], unread: [other.pid] });
    assert.ok(running(other.pid!));
  } finally {
    other.kill("SIGKILL");
  }
});

test("a listed process with no start time that has exited is passed over without a word", async () => {
  const dir = scratch();
  const child = await start(PLAIN);
  child.kill("SIGKILL");
  await new Promise((r) => child.once("exit", r));
  writeFileSync(join(dir, String(child.pid)), "");
  assert.deepEqual(await endRunProcesses(dir, { waitMs: 50, reader: windows(new Map()), wait: noWait }), { left: [], unread: [] });
});

test("the sweep names each process it left running because its start time couldn't be read", async () => {
  const dir = scratch();
  const other = await start(PLAIN);
  try {
    writeFileSync(join(dir, String(other.pid)), "");
    let out = "";
    await sweepRunProcesses(dir, { waitMs: 50, reader: windows(new Map()), wait: noWait, write: (t) => void (out += t) });
    assert.equal(out, `npm run bdd: left process ${other.pid} running, as its start time was missing when it was listed, and no error was noted\n`);
  } finally {
    other.kill("SIGKILL");
  }
});

// #1507: a failed read or write of a start time is tried again, and one that never works is named with its error.

/** A Windows reader whose first `times` reads of a start time fail with `error`, and that counts its reads. */
function failing(error: string, times = Infinity) {
  const r = {
    reads: 0,
    platform: "win32" as const,
    procStat: () => undefined,
    windowsStartTime: () => {
      r.reads += 1;
      if (r.reads <= times) throw new Error(error);
      return "134116128000000000";
    },
  };
  return r;
}
const good = () => failing("", 0);

/** Lists a running process with `reader` and `write`, ends the run with `atEnd`, and gives what came of it. */
async function listAndSweep(o: { reader?: ProcessReader; write?: ListWriter; atEnd?: ProcessReader; wait?: RetryWait }) {
  const dir = scratch();
  const child = await start(PLAIN);
  try {
    listProcess(child.pid!, dir, o.reader ?? good(), o.write, o.wait ?? noWait);
    let out = "";
    const { unread } = await sweepRunProcesses(dir, { waitMs: 60_000, reader: o.atEnd ?? good(), wait: o.wait ?? noWait, write: (t) => void (out += t) });
    return { pid: child.pid!, running: running(child.pid!), unread, out };
  } finally {
    child.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a start time read or written on the second try leaves the process to be killed at the run's end, with nothing said", async () => {
  let writes = 0;
  const write: ListWriter = (path, text) => {
    writes += 1;
    writeFileSync(path, writes === 1 ? "" : text);
    if (writes === 1) throw new Error("ENOSPC: once");
  };
  for (const o of [{ reader: failing("EIO: once", 1) }, { atEnd: failing("EIO: once", 1) }, { write }]) {
    const r = await listAndSweep(o);
    assert.deepEqual({ running: r.running, unread: r.unread, out: r.out }, { running: false, unread: [], out: "" });
  }
  assert.equal(writes, 2);
});

test("it waits once between two tries, through the wait it's handed, and not after the last", async () => {
  const linux = (error: string): ProcessReader => ({
    platform: "linux",
    procStat: () => {
      throw new Error(error);
    },
    windowsStartTime: () => undefined,
  });
  const noEntry: ListWriter = (path, text) => {
    if (text !== "") throw new Error("ENOSPC: always");
    writeFileSync(path, text);
  };
  for (const [name, o, waits] of [
    ["nothing fails", {}, 0],
    ["the first read at listing fails", { reader: failing("EIO: once", 1) }, 1],
    ["every read at listing fails on Windows", { reader: failing("EIO: always") }, 1],
    ["every read at listing fails on Linux", { reader: linux("EIO: always") }, 2],
    ["every write fails", { write: noEntry }, 2],
    ["every read as the run ends fails on Windows", { atEnd: failing("EIO: always") }, 1],
    ["every read as the run ends fails on Linux", { atEnd: linux("EIO: always") }, 2],
  ] as const) {
    const waited: number[] = [];
    await listAndSweep({ ...o, wait: (ms) => void waited.push(ms) });
    assert.deepEqual(waited, Array(waits).fill(50), name);
  }
});

test("a start time never read at listing is given on one line with its error, though it can be read at the run's end", async () => {
  const r = await listAndSweep({ reader: failing("EIO: line one\r\n  line two") });
  assert.ok(r.running);
  assert.deepEqual(r.unread, [r.pid]);
  assert.equal(r.out, `npm run bdd: left process ${r.pid} running, as its start time was missing when it was listed, as it couldn't be read: Error: EIO: line one line two\n`);
});

test("a start time never read as the run ends is given with that error", async () => {
  const r = await listAndSweep({ atEnd: failing("EACCES: at the end") });
  assert.ok(r.running);
  assert.equal(r.out, `npm run bdd: left process ${r.pid} running, as its start time couldn't be read as the run ended: Error: EACCES: at the end\n`);
});

test("on a full disk, where files can be made but not written in, the process's line gives the write's error, whatever part was written", async () => {
  const write: ListWriter = (path, text) => {
    writeFileSync(path, text.slice(0, 4));
    if (text !== "") throw new Error("ENOSPC: no space left on device, write");
  };
  const r = await listAndSweep({ write });
  assert.ok(r.running);
  assert.equal(r.out, `npm run bdd: left process ${r.pid} running, as its start time was missing when it was listed, as it couldn't be written to the run's list: Error: ENOSPC: no space left on device, write\n`);
});

test("a listed process whose entry can't be read as the run ends is left running, and given as unread with that error", async () => {
  const dir = scratch();
  const other = await start(PLAIN);
  try {
    // Reading a directory as a file fails on every try.
    mkdirSync(join(dir, String(other.pid)));
    let out = "";
    const end = await sweepRunProcesses(dir, { waitMs: 50, reader: good(), wait: noWait, write: (t) => void (out += t) });
    assert.deepEqual(end, { left: [], unread: [other.pid] });
    assert.ok(running(other.pid!));
    const said = `npm run bdd: left process ${other.pid} running, as its start time couldn't be read from the run's list as the run ended: Error: EISDIR`;
    assert.equal(out.slice(0, said.length), said);
    assert.equal(out.indexOf("\n"), out.length - 1, "the process wasn't given on one line");
  } finally {
    other.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an entry read on the second try as the run ends leaves the process to be killed, with nothing said", async () => {
  const dir = scratch();
  const child = await start(PLAIN);
  try {
    const entry = join(dir, String(child.pid));
    mkdirSync(entry);
    let asks = 0;
    const reader: ProcessReader = {
      ...good(),
      running: (pid) => {
        asks += 1;
        // The sweep asks once before it reads the entry, and again once a read has failed. The entry is readable from then.
        if (asks === 2) {
          rmSync(entry, { recursive: true });
          writeFileSync(entry, "134116128000000000");
        }
        return running(pid);
      },
    };
    let out = "";
    const end = await sweepRunProcesses(dir, { waitMs: 60_000, reader, wait: noWait, write: (t) => void (out += t) });
    assert.deepEqual({ end, out, running: running(child.pid!) }, { end: { left: [], unread: [] }, out: "", running: false });
  } finally {
    child.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("when the note can't be written either, the process and both errors are given at once", (t) => {
  const dir = scratch();
  const said = t.mock.method(console, "error", () => {});
  try {
    const entry = join(dir, String(process.pid));
    listProcess(process.pid, dir, good(), (path) => {
      throw new Error(path === entry ? "EACCES: the entry" : "EROFS: the note");
    }, noWait);
    assert.deepEqual(
      said.mock.calls.map((c) => c.arguments),
      [[`[scenario processes] couldn't list process ${process.pid}, so the run may leave it running: Error: EACCES: the entry. Noting that failed too: Error: EROFS: the note`]],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an error too long for a file name is noted by its beginning", async () => {
  const r = await listAndSweep({ reader: failing(`EIO: ${"x".repeat(1_000)}`) });
  assert.match(r.out, /couldn't be read: Error: EIO: x{100,}\n$/);
});

test("taking a process off the list removes its note too", () => {
  const dir = scratch();
  try {
    const unlist = listProcess(process.pid, dir, failing("EIO: broke"), undefined, noWait);
    assert.equal(readdirSync(dir).length, 1);
    unlist();
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a process that has gone, or a run's directory that has, isn't tried again", async () => {
  const child = await start(PLAIN);
  child.kill("SIGKILL");
  await new Promise((r) => child.once("exit", r));
  const dir = scratch();
  const reader = failing("no such process");
  let waits = 0;
  const wait = () => void (waits += 1);
  listProcess(child.pid!, dir, reader, undefined, wait);
  assert.equal(reader.reads, 1);
  rmSync(dir, { recursive: true, force: true });
  const paths: string[] = [];
  listProcess(process.pid, dir, good(), (path) => {
    paths.push(path);
    throw new Error("ENOENT");
  }, wait);
  assert.equal(new Set(paths).size, paths.length, "a write was tried again");
  assert.equal(waits, 0, "it waited to try again");
});

test("a process whose details can't be read is still told as running or not", async () => {
  const reader: ProcessReader = { platform: "linux", windowsStartTime: () => undefined, procStat: () => { throw new Error("EMFILE"); } };
  assert.ok(running(process.pid, reader));
  const child = await start(PLAIN);
  child.kill("SIGKILL");
  await new Promise((r) => child.once("exit", r));
  assert.ok(!running(child.pid!, reader));
});

test("a listed process that exits while its start time is read isn't named as left running", async () => {
  const dir = scratch();
  const child = await start(PLAIN);
  child.kill("SIGKILL");
  await new Promise((r) => child.once("exit", r));
  writeFileSync(join(dir, String(child.pid)), "134116128000000000");
  // The process has exited already, and the reader has it running until its start time is asked for. Ending it inside
  // the read instead would leave it a zombie on Linux until the read returns.
  let read = false;
  const reader: ProcessReader = {
    platform: "win32",
    procStat: (pid) => (read ? undefined : `${pid} (node) S`),
    windowsStartTime: () => {
      read = true;
      return undefined;
    },
  };
  let out = "";
  const end = await sweepRunProcesses(dir, { waitMs: 50, reader, wait: noWait, write: (t) => void (out += t) });
  assert.ok(read, "the sweep never read the start time");
  assert.deepEqual(end, { left: [], unread: [] });
  assert.equal(out, `npm run bdd: skipping listed process ${child.pid}: it isn't running\n`);
});

test("the sweep writes nothing when it has killed every listed process", async () => {
  const dir = scratch();
  let out = "";
  await sweepRunProcesses(dir, { waitMs: 50, write: (t) => void (out += t) });
  assert.equal(out, "");
});

test("Windows' answer gives the start time as a FILETIME, or nothing when it gave none", () => {
  assert.equal(parseWindowsStartTime("134116128000000000\r\n"), "134116128000000000");
  assert.equal(parseWindowsStartTime(""), undefined);
  assert.equal(parseWindowsStartTime("Get-Process : Cannot find a process\r\n"), undefined);
});

test("on this machine, the system reader reads the test's own start time", { skip: process.platform !== "win32" && process.platform !== "linux" }, () => {
  if (systemReader.platform === "win32") assert.match(systemReader.windowsStartTime(process.pid) ?? "", /^\d+$/);
  else assert.ok(systemReader.procStat(process.pid));
});

// #993: the #649 liveness checks wait for a killed process to be gone, rather than ask once straight after the kill.
// #1210: the tests count the check's asks and the pauses it asks for, through its hooks, rather than time it, so a busy
// machine can't fail them.

/** waitUntilGone's hooks, recording each ask and each pause in order, with `onPause` run as each pause is made. */
function recorder(onPause: (ms: number, n: number) => unknown = () => {}) {
  const events: (["ask", number, boolean] | ["pause", number])[] = [];
  const hooks = {
    running: (pid: number) => {
      const r = running(pid);
      events.push(["ask", pid, r]);
      return r;
    },
    sleep: async (ms: number) => {
      events.push(["pause", ms]);
      await onPause(ms, events.filter((e) => e[0] === "pause").length);
    },
  };
  const pauses = () => events.flatMap((e) => (e[0] === "pause" ? [e[1]] : []));
  return { events, hooks, pauses };
}

test("waitUntilGone settles once a process that ends a moment later is gone, at its next ask", { skip: process.platform !== "linux" }, async () => {
  const child = await start(PLAIN);
  let endedAt = -1;
  const r = recorder(async (_ms, n) => {
    // The process ends during the check's second pause.
    if (n !== 2) return;
    child.kill("SIGKILL");
    await new Promise((resolve) => child.once("exit", resolve));
    endedAt = r.events.length;
  });
  await waitUntilGone(child.pid!, 60_000, r.hooks);
  assert.ok(!running(child.pid!));
  assert.ok(endedAt > 0, "the check settled before the process ended");
  assert.deepEqual(r.events[0]?.[0], "ask", "the check paused before it first asked");
  assert.deepEqual(r.events.slice(endedAt), [["ask", child.pid!, false]], "the check didn't settle at its first ask after the process ended");
  const long = r.pauses().filter((ms) => ms > GONE_POLL_MS);
  assert.deepEqual(long, [], `the check paused longer than the ${GONE_POLL_MS} ms between two asks`);
});

test("waitUntilGone settles at once for a process that's already gone", async () => {
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await new Promise((resolve) => child.once("exit", resolve));
  const r = recorder();
  await waitUntilGone(child.pid!, 60_000, r.hooks);
  assert.deepEqual(r.events, [["ask", child.pid!, false]], "the check didn't settle at its first ask, with no pause");
});

test("waitUntilGone fails, naming the process as still running, once the deadline passes and not before", async (t) => {
  const child = await start(PLAIN);
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  try {
    // Each pause moves the fake clock on by what the check asked for, so its deadline passes with no real wait.
    const r = recorder((ms) => t.mock.timers.tick(ms));
    await assert.rejects(waitUntilGone(child.pid!, 60_000, r.hooks), (e: unknown) => {
      assert.ok(e instanceof assert.AssertionError);
      assert.match(e.message, new RegExp(`\\b${child.pid}\\b.*still running`));
      return true;
    });
    assert.equal(Date.now(), 1_060_000, "the check failed with the fake clock at another time than its deadline");
    assert.equal(r.pauses().reduce((a, b) => a + b, 0), 60_000, "the check's pauses don't add up to its deadline");
    assert.ok(r.events.every((e) => e[0] === "pause" || e[2]), "the check saw the process gone");
    assert.ok(running(child.pid!), "the check killed the process");
  } finally {
    t.mock.timers.reset();
    child.kill("SIGKILL");
  }
});
