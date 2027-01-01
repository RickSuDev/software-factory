import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { waitFor } from "../testing/wait.ts";
import { startLoad } from "./load.ts";
import { underLoad } from "./repeat.ts";
import { running } from "./scenario-processes.ts";

test("a load of 2 is 2 running processes, and none is left once it has stopped", async () => {
  const load = await startLoad(2, process.env);
  try {
    assert.equal(new Set(load.pids).size, 2);
    assert.ok(load.pids.every((p) => running(p)));
    assert.equal(load.ended(), 0);
  } finally {
    await load.stop();
  }
  assert.ok(!load.pids.some((p) => running(p)), `of ${load.pids.join(", ")}, some still run`);
});

test("a load process that ends early is counted, and stopping the load still ends the others", async () => {
  const load = await startLoad(2, process.env);
  try {
    process.kill(load.pids[0], "SIGKILL");
    await waitFor("the load process's end is seen", () => load.ended() === 1);
  } finally {
    await load.stop();
  }
  assert.ok(!load.pids.some((p) => running(p)));
});

// Nothing can stop the load once its starter is killed, so each load process ends by itself.
test("the load processes end when the process that started them is killed", async () => {
  const source = `import { startLoad } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, "load.ts")).href)};
const load = await startLoad(2, process.env);
console.log(load.pids.join(" "));
setInterval(() => {}, 1000);`;
  const starter = spawn(process.execPath, ["--input-type=module", "-e", source], { stdio: ["ignore", "pipe", "inherit"] });
  let pids: number[] = [];
  try {
    const line = await new Promise<string>((resolve, reject) => {
      starter.stdout.once("data", (b: Buffer) => resolve(String(b)));
      starter.once("exit", () => reject(new Error("the starter ended before its load started")));
    });
    pids = line.trim().split(" ").map(Number);
    assert.equal(pids.length, 2);
    starter.kill("SIGKILL");
    await waitFor("the load processes end", () => !pids.some((p) => running(p)));
  } finally {
    starter.kill("SIGKILL");
    for (const pid of pids) if (running(pid)) process.kill(pid, "SIGKILL");
  }
});

test("a run is as it was while every load process runs, and fails when one ended before it did", () => {
  const passed = { passed: true, output: "1 scenario (1 passed)" };
  assert.deepEqual(underLoad(passed, 4, 0), passed);
  const r = underLoad(passed, 4, 1);
  assert.equal(r.passed, false);
  assert.match(r.output, /^1 scenario \(1 passed\)\n.*1 of the 4 load processes had ended/);
});
