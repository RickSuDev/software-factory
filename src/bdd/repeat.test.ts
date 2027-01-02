import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { keepProcess, type ProcessReader, running, RUN_PROCESSES } from "./scenario-processes.ts";
import { waitFor } from "../testing/wait.ts";
import { exactName, main, notes, parseRepeatArgs, repeat, runArgs, runResult, runScenario, sweepingRun, type RunResult } from "./repeat.ts";

test("--times and --name are read in either order", () => {
  assert.deepEqual(parseRepeatArgs(["--times", "3", "--name", "Counts to three"]), { times: 3, name: "Counts to three" });
  assert.deepEqual(parseRepeatArgs(["--name", "Counts to three", "--times", "3"]), { times: 3, name: "Counts to three" });
  assert.deepEqual(parseRepeatArgs(["--times=3", "--name=Counts to three"]), { times: 3, name: "Counts to three" });
});

for (const times of ["0", "-2", "three", "1.5", "2x", ""]) {
  test(`a run count of ${JSON.stringify(times)} is refused`, () => {
    const r = parseRepeatArgs(["--times", times, "--name", "A"]);
    assert.ok("error" in r);
    assert.match(r.error, /run count must be a whole number above zero/);
  });
}

test("--load is read in any place, and left out when it isn't given", () => {
  const want = { times: 3, name: "A", load: 2 };
  assert.deepEqual(parseRepeatArgs(["--times", "3", "--load", "2", "--name", "A"]), want);
  assert.deepEqual(parseRepeatArgs(["--load=2", "--name", "A", "--times", "3"]), want);
  assert.deepEqual(parseRepeatArgs(["--times", "3", "--name", "A"]), { times: 3, name: "A" });
});

for (const load of [["0"], ["-1"], ["1.5"], ["two"], [""], []]) {
  test(`a load of ${load.length ? JSON.stringify(load[0]) : "nothing"} is refused`, () => {
    const r = parseRepeatArgs(["--times", "3", "--name", "A", "--load", ...load]);
    assert.ok("error" in r);
    assert.match(r.error, /load must be a whole number above zero/);
  });
}

test("a missing run count is refused", () => {
  const r = parseRepeatArgs(["--name", "A"]);
  assert.ok("error" in r && /run count must be a whole number above zero/.test(r.error));
});

test("a missing or empty name is refused", () => {
  for (const args of [["--times", "2"], ["--times", "2", "--name", ""]]) {
    const r = parseRepeatArgs(args);
    assert.ok("error" in r && /--name/.test(r.error));
  }
});

test("an unknown argument is refused", () => {
  const r = parseRepeatArgs(["--times", "2", "--name", "A", "--fast"]);
  assert.ok("error" in r && /--fast/.test(r.error));
});

test("the name pattern matches the whole name only, its regex characters taken literally", () => {
  const re = new RegExp(exactName("Counts (to) three? $1.50"));
  assert.ok(re.test("Counts (to) three? $1.50"));
  assert.ok(!re.test("Counts (to) three? $1.50 again"));
  assert.ok(!re.test("Counts to three $1.50"));
  assert.ok(!new RegExp(exactName("Counts to three")).test("Counts to thirty three"));
});

const runner = (outcomes: boolean[]) => {
  const calls: number[] = [];
  return {
    calls,
    run: async (i: number): Promise<RunResult> => {
      calls.push(i);
      return { passed: outcomes[i - 1], output: `output of run ${i}\n` };
    },
  };
};

test("every run passing reports n of n and succeeds", async () => {
  const r = runner([true, true, true]);
  const lines: string[] = [];
  const ok = await repeat(3, r.run, (l) => lines.push(l));
  assert.equal(ok, true);
  assert.deepEqual(r.calls, [1, 2, 3]);
  assert.equal(lines.at(-1), "3 of 3 runs passed.");
  assert.ok(!lines.some((l) => /failed/.test(l)));
});

test("failed runs are named with their output, later runs still go ahead, and the count says how many passed", async () => {
  const r = runner([true, false, true, false, true]);
  const lines: string[] = [];
  const ok = await repeat(5, r.run, (l) => lines.push(l));
  assert.equal(ok, false);
  assert.deepEqual(r.calls, [1, 2, 3, 4, 5]);
  const out = lines.join("\n");
  assert.deepEqual([...out.matchAll(/run (\d+) of 5 failed/g)].map((m) => Number(m[1])), [2, 4]);
  assert.match(out, /output of run 2/);
  assert.doesNotMatch(out, /output of run 3/);
  assert.equal(lines.at(-1), "3 of 5 runs passed. Runs 2 and 4 failed.");
});

test("the last line names the load the runs went on under", async () => {
  const lines: string[] = [];
  await repeat(2, runner([true, false]).run, (l) => lines.push(l), undefined, 4);
  assert.equal(lines.at(-1), "1 of 2 runs passed under a load of 4. Run 2 failed.");
});

test("once a signal has stopped the runs no further run starts, and it doesn't succeed even when the run passed", async () => {
  const r = runner([true, true, true]);
  const lines: string[] = [];
  const ok = await repeat(3, r.run, (l) => lines.push(l), () => (r.calls.length === 1 ? "SIGINT" : undefined));
  assert.equal(ok, false);
  assert.deepEqual(r.calls, [1]);
  assert.deepEqual(lines.slice(-2), ["Stopped by SIGINT after 1 of 3 runs.", "1 of 3 runs passed."]);
});

test("a run selects the scenario by its exact name and exits once cucumber-js has finished, without waiting on idle handles", () => {
  const args = runArgs("Counts to three");
  assert.deepEqual(args.slice(args.indexOf("--name"), args.indexOf("--name") + 2), ["--name", exactName("Counts to three")]);
  assert.ok(args.includes("--force-exit"), JSON.stringify(args));
});

// PBI 571: a passed run's output isn't printed, so what the run says of itself for its report comes through as notes.
test("a passed run's notes follow its line, and a failed run's are in the output printed with it", async () => {
  const outputs = [
    "progress\n....bdd:repeat note: the first worker heard of its lost lock by the end of its lock connection\nmore progress\n",
    "bdd:repeat note: the first worker never heard of its lost lock\nAssertionError: kept running\n",
  ];
  const lines: string[] = [];
  await repeat(2, async (i) => ({ passed: i === 1, output: outputs[i - 1] }), (l) => lines.push(l));
  const out = lines.join("\n");
  assert.equal(lines[0], "run 1 of 2 passed (" + lines[0].split("(")[1]);
  assert.equal(lines[1], "the first worker heard of its lost lock by the end of its lock connection");
  assert.doesNotMatch(out, /progress/);
  assert.match(lines[2], /^run 2 of 2 failed/);
  assert.equal(out.match(/never heard/g)?.length, 1, out);
  assert.equal(notes(outputs[1]).join(), "the first worker never heard of its lost lock");
});

test("a process a run listed and left running is gone once the run settles, and the listing is named to the run only", async () => {
  let pid = 0;
  let seen: string | undefined;
  const { value, left } = await sweepingRun({ KEEP: "yes" }, async (env) => {
    seen = env[RUN_PROCESSES];
    assert.equal(env.KEEP, "yes");
    const child = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { stdio: "ignore" });
    keepProcess(child, env);
    pid = child.pid!;
    return "done";
  }, { waitMs: 60_000 });
  assert.equal(value, "done");
  assert.deepEqual(left, []);
  assert.ok(seen);
  assert.ok(!running(pid), `process ${pid} still runs`);
});

test("a run that throws still has its listed processes killed, and the error comes back", async () => {
  let pid = 0;
  await assert.rejects(
    sweepingRun({}, async (env) => {
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      keepProcess(child, env);
      pid = child.pid!;
      throw new Error("the run broke");
    }, { waitMs: 60_000 }),
    /the run broke/,
  );
  assert.ok(!running(pid), `process ${pid} still runs`);
});

// The leftover writes `expired` if it lives out its own two minutes, which it does when the sweep waits for the output it
// holds. That is longer than the minute the sweep may wait for the killed leftover to go.
test("a listed process that holds a killed cucumber-js's output open is killed, not waited for, and the output so far is kept", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bdd-repeat-held-output-"));
  const pidFile = join(dir, "pid");
  const expired = join(dir, "expired");
  const leftover = `setTimeout(() => { require("node:fs").writeFileSync(${JSON.stringify(expired)}, ""); process.exit(); }, 120_000)`;
  const bin = join(dir, "cucumber.mjs");
  writeFileSync(bin, `
import { spawn } from "node:child_process";
import { writeFileSync, writeSync } from "node:fs";
import { keepProcess } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, "scenario-processes.ts")).href)};
const child = spawn(process.execPath, ["-e", ${JSON.stringify(leftover)}], { stdio: ["ignore", "inherit", "inherit"] });
keepProcess(child);
writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
writeSync(1, "said before the kill\\n");
process.kill(process.pid, "SIGKILL");
`);
  try {
    const r = await runScenario({ cwd: dir, env: process.env, bin }, "Leaves a process", { waitMs: 60_000 });
    const pid = Number(readFileSync(pidFile, "utf8"));
    assert.ok(!existsSync(expired), "the sweep waited for the process to end by itself");
    assert.ok(!running(pid), `process ${pid} still runs`);
    assert.deepEqual(r, { passed: false, output: "said before the kill\n" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The signal goes to the script alone, so cucumber-js ends only if the script passes it on. The script's temp directory
// is the test's own, so a list the sweep left behind shows there.
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
  test(`${signal} to the script ends its run, sweeps what the run started, and starts no further run`, { skip: process.platform === "win32" }, async () => {
    const repo = join(import.meta.dirname, "..", "..");
    const dir = mkdtempSync(join(tmpdir(), "bdd-repeat-signal-"));
    const temp = join(dir, "tmp");
    const runs = join(dir, "runs");
    mkdirSync(temp);
    mkdirSync(runs);
    mkdirSync(join(dir, "features", "steps"), { recursive: true });
    symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"));
    writeFileSync(join(dir, "package.json"), '{"type":"module"}');
    writeFileSync(join(dir, "features", "p.feature"), "Feature: p\n  Scenario: Leaves a process\n    Given a stubborn process is started\n");
    writeFileSync(join(dir, "features", "steps", "p.steps.ts"), `
import { Given } from "@cucumber/cucumber";
import { spawn } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import { keepProcess } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, "scenario-processes.ts")).href)};
const stubborn = "for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => {}); setInterval(() => {}, 1000); console.log('up')";
Given("a stubborn process is started", { timeout: 600_000 }, async () => {
  const child = spawn(process.execPath, ["-e", stubborn], { stdio: ["ignore", "pipe", "ignore"] });
  keepProcess(child);
  await new Promise((resolve) => child.stdout.once("data", resolve));
  writeFileSync(${JSON.stringify(join(dir, "pids"))}, child.pid + " " + process.pid);
  renameSync(${JSON.stringify(join(dir, "pids"))}, ${JSON.stringify(runs)} + "/" + process.pid);
  await new Promise(() => {});
});
`);
    let pids: number[] = [];
    let out = "";
    const script = spawn(process.execPath, [join(repo, "scripts", "bdd-repeat.ts"), "--times", "2", "--name", "Leaves a process"], {
      env: { ...process.env, BDD_REPEAT_CWD: dir, TMPDIR: temp },
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (const s of [script.stdout, script.stderr]) s.on("data", (b: Buffer) => void (out += b));
    let ended = false;
    const exit = new Promise<number | null>((resolve) => script.once("close", (c) => {
      ended = true;
      resolve(c);
    }));
    let timer: NodeJS.Timeout | undefined;
    try {
      const deadline = Date.now() + 120_000;
      while (readdirSync(runs).length === 0) {
        assert.ok(!ended, `the script ended before its run started a process:\n${out}`);
        assert.ok(Date.now() < deadline, `the run started no process within 2 minutes:\n${out}`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      pids = readFileSync(join(runs, readdirSync(runs)[0]), "utf8").split(" ").map(Number);
      script.kill(signal);
      const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`the script still ran 2 minutes after ${signal}:\n${out}`)), 120_000)));
      assert.equal(await Promise.race([exit, late]), code, out);
      // The script's sweep gives up on a killed process after KILL_MS, which a busy machine can take longer than.
      for (const pid of pids) await waitFor(`process ${pid} is gone:\n${out}`, () => !running(pid));
      assert.deepEqual(readdirSync(temp).filter((f) => f.startsWith("bdd-repeat-processes-")), []);
      assert.equal(readdirSync(runs).length, 1, "a second run began");
      assert.match(out, new RegExp(`Stopped by ${signal} after 1 of 2 runs\\.`));
    } finally {
      clearTimeout(timer);
      script.kill("SIGKILL");
      for (const pid of pids) if (running(pid)) process.kill(pid, "SIGKILL");
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("a process the run didn't list is left running", async () => {
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  try {
    await sweepingRun({}, async () => undefined);
    assert.ok(running(other.pid!));
  } finally {
    other.kill("SIGKILL");
  }
});

test("a listed process whose start time can't be read is left running and named in what the sweep writes", async () => {
  const unreadable: ProcessReader = { platform: "win32", procStat: () => undefined, windowsStartTime: () => undefined };
  let pid = 0;
  let out = "";
  try {
    const { value, left } = await sweepingRun({}, async (env) => {
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      keepProcess(child, env);
      pid = child.pid!;
      return "done";
    }, { waitMs: 60_000, reader: unreadable, wait: () => undefined, write: (t) => void (out += t) });
    assert.equal(value, "done");
    assert.deepEqual(left, []);
    assert.ok(running(pid), `process ${pid} was killed`);
    assert.match(out, new RegExp(`^bdd:repeat: left process ${pid} running, as its start time couldn't be read`));
  } finally {
    if (pid) process.kill(pid, "SIGKILL");
  }
});

test("a run that leaves a process running fails, naming it, even when its scenario passed", () => {
  const r = runResult({ code: 0, output: "1 scenario (1 passed)" }, [41, 42]);
  assert.equal(r.passed, false);
  assert.match(r.output, /^1 scenario \(1 passed\)\n/);
  assert.match(r.output, /processes 41, 42 .*still running when it gave up on them/);
});

test("a run that leaves nothing running passes or fails as cucumber-js did, its output unchanged", () => {
  assert.deepEqual(runResult({ code: 0, output: "ok" }, []), { passed: true, output: "ok" });
  assert.deepEqual(runResult({ code: 1, output: "no" }, []), { passed: false, output: "no" });
  assert.deepEqual(runResult({ code: null, output: "" }, []), { passed: false, output: "" });
});

// #874: the caller's environment, process.env in the script, can change while the runs go on.
test("a run gets the environment main was called with, whatever changes in it after that", async () => {
  const dir = mkdtempSync(join(tmpdir(), "repeat-env-"));
  try {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "repeat-env", private: true, type: "module" }));
    symlinkSync(join(process.cwd(), "node_modules"), join(dir, "node_modules"), "dir");
    mkdirSync(join(dir, "features", "steps"), { recursive: true });
    writeFileSync(join(dir, "features", "a.feature"), "Feature: A\n\n  Scenario: A\n    Given it notes its environment\n");
    writeFileSync(join(dir, "features", "steps", "a.steps.ts"), `import { Given } from "@cucumber/cucumber";
import { writeFileSync } from "node:fs";
Given("it notes its environment", () => {
  const { PATH, REPEAT_CHANGED, REPEAT_REMOVED, REPEAT_SET } = process.env;
  writeFileSync("seen.json", JSON.stringify({ PATH, REPEAT_CHANGED, REPEAT_REMOVED, REPEAT_SET }));
});
`);
    const env: NodeJS.ProcessEnv = { ...process.env, BDD_REPEAT_CWD: dir, REPEAT_CHANGED: "as started", REPEAT_REMOVED: "as started" };
    const path = env.PATH;
    const ended = main(["--times", "1", "--name", "A"], process.cwd(), env);
    // main is still counting the scenarios, so no run has started yet.
    env.PATH = `/fake-npm:${path}`;
    env.REPEAT_CHANGED = "changed";
    env.REPEAT_SET = "leaked";
    delete env.REPEAT_REMOVED;
    assert.equal(await ended, 0);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "seen.json"), "utf8")), { PATH: path, REPEAT_CHANGED: "as started", REPEAT_REMOVED: "as started" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The scenario passes, so only the load process it kills can fail the run. It ends once the script has seen that process
// end: until then the process's id still answers a signal 0. /proc tells a load process from the script's other children.
test("main fails a run whose scenario passed when a load process ended before the run did", { skip: process.platform !== "linux" }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "repeat-load-ended-"));
  try {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "repeat-load-ended", private: true, type: "module" }));
    symlinkSync(join(process.cwd(), "node_modules"), join(dir, "node_modules"), "dir");
    mkdirSync(join(dir, "features", "steps"), { recursive: true });
    writeFileSync(join(dir, "features", "a.feature"), "Feature: A\n\n  Scenario: A\n    Given a load process ends\n");
    writeFileSync(join(dir, "features", "steps", "a.steps.ts"), `import { Given } from "@cucumber/cucumber";
import { readFileSync } from "node:fs";
import { processTree } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, "memory.ts")).href)};
const isLoad = (pid: number) => {
  try {
    return readFileSync("/proc/" + pid + "/cmdline", "utf8").includes("load-process.ts");
  } catch {
    return false;
  }
};
const exists = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
Given("a load process ends", { timeout: 600_000 }, async () => {
  const pid = processTree(process.ppid).find(isLoad);
  if (pid === undefined) throw new Error("no load process runs");
  process.kill(pid, "SIGKILL");
  while (exists(pid)) await new Promise((resolve) => setTimeout(resolve, 20));
});
`);
    const said: string[] = [];
    t.mock.method(console, "log", (line: string) => void said.push(line));
    const code = await main(["--times", "1", "--load", "2", "--name", "A"], process.cwd(), { ...process.env, BDD_REPEAT_CWD: dir });
    const out = said.join("\n");
    assert.match(out, /1 scenario \(1 passed\)/);
    assert.match(out, /1 of the 2 load processes had ended before the run did/);
    assert.equal(said.at(-1), "0 of 1 runs passed under a load of 2. Run 1 failed.");
    assert.equal(code, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
