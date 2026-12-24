import assert from "node:assert/strict";
import { test } from "node:test";
import { NESTED_HEAP_CAP_MIB, RUN_MEMORY } from "./memory.ts";
import { beginScenario, cappedNodeOptions, endScenario, heartbeat, runNested, scenarioRuns, startNestedRun } from "./nested-runs.ts";
import { running } from "./scenario-processes.ts";

const node = (code: string, o: { heapCapMiB?: number; env?: NodeJS.ProcessEnv } = {}) => ({ command: process.execPath, args: ["-e", code], ...o });

test("a nested run's NODE_OPTIONS loses any heap cap it had and gets the one asked for", () => {
  assert.equal(cappedNodeOptions(undefined, 100), "--max-old-space-size=100");
  assert.equal(cappedNodeOptions("--max-old-space-size=8192 --enable-source-maps", 100), "--enable-source-maps --max-old-space-size=100");
  assert.equal(cappedNodeOptions("--max_old_space_size 8192", 100), "--max-old-space-size=100");
});

test("a nested run starts in a child process with the harness's heap cap, even when its environment asks for a larger one", async () => {
  const r = await runNested(node("console.log(process.execArgv.join(' '), process.env.NODE_OPTIONS)", { env: { ...process.env, NODE_OPTIONS: "--max-old-space-size=8192" } }));
  assert.equal(r.code, 0);
  assert.match(r.out, new RegExp(`--max-old-space-size=${NESTED_HEAP_CAP_MIB}\\b`));
  assert.doesNotMatch(r.out, /8192/);
});

test("a nested run doesn't inherit the outer run's memory directory", async () => {
  const r = await runNested(node(`console.log(process.env.${RUN_MEMORY} ?? "none")`, { env: { ...process.env, [RUN_MEMORY]: "1:/tmp/x" } }));
  assert.equal(r.out.trim(), "none");
});

test("a nested run that exits non-zero resolves with its code and its output", async () => {
  const r = await runNested(node("console.error('no'); process.exit(3)"));
  assert.equal(r.code, 3);
  assert.match(r.out, /no/);
});

test("a nested run that ends on SIGKILL rejects, saying it was killed, and counts as an out-of-memory kill", async () => {
  beginScenario("killed");
  const run = startNestedRun(node("process.kill(process.pid, 'SIGKILL')"));
  await assert.rejects(run.ended, /nested run \d+ .*was killed/);
  const ended = await endScenario();
  assert.deepEqual(ended.oomKills, [{ pid: run.pid, scenario: "killed" }]);
  assert.equal(ended.failure, undefined);
});

test("a nested run that runs out of heap rejects, saying it ran out of heap", async () => {
  await assert.rejects(runNested(node("const a = []; for (;;) a.push(new Array(100000).fill(a.length))", { heapCapMiB: 64 })), /nested run \d+ .*ran out of heap/);
});

test("a nested run the step stops itself resolves with the signal, and counts as no out-of-memory kill", async () => {
  beginScenario("stopped");
  const run = startNestedRun(node("setInterval(() => {}, 1000)"));
  run.kill("SIGKILL");
  const r = await run.ended;
  assert.equal(r.signal, "SIGKILL");
  assert.deepEqual((await endScenario()).oomKills, []);
});

test("a nested run still running when its scenario ends is killed, and the scenario fails naming it", async () => {
  beginScenario("never ends");
  const run = startNestedRun(node("setInterval(() => {}, 1000)"));
  assert.equal(scenarioRuns(), 1);
  const ended = await endScenario();
  assert.match(ended.failure ?? "", new RegExp(`nested run ${run.pid}\\b.*still running when the scenario finished`));
  assert.equal(running(run.pid), false);
  assert.equal(ended.nestedRuns.length, 1);
  assert.ok(ended.nestedRuns[0].exitedAt !== null);
  assert.equal(ended.nestedRuns[0].heapCapBytes, NESTED_HEAP_CAP_MIB * 1024 ** 2);
});

test("a scenario whose nested runs all exited ends with no failure, and records each", async () => {
  beginScenario("tidy");
  await runNested(node("process.exit(0)"));
  const ended = await endScenario();
  assert.equal(ended.failure, undefined);
  assert.equal(ended.nestedRuns.length, 1);
  assert.equal(scenarioRuns(), 0);
});

test("a heartbeat says every interval that the nested run is still running, naming it, its scenario and how long, until stopped", async () => {
  const lines: string[] = [];
  const stop = heartbeat({ pid: 42, command: "npm run bdd:repeat", scenario: "the long one" }, { everyMs: 20, write: (l) => lines.push(l) });
  await new Promise((r) => setTimeout(r, 70));
  stop();
  const seen = lines.length;
  assert.ok(seen >= 2, `only ${seen} heartbeat lines`);
  for (const l of lines) assert.match(l, /^npm run bdd: nested run 42 \(npm run bdd:repeat\) of "the long one" is still running after \d+ s\n$/);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(lines.length, seen, "the heartbeat went on after it was stopped");
});

test("a nested run beats while it runs and stops beating once it exits", async () => {
  const lines: string[] = [];
  beginScenario("beating");
  const run = startNestedRun({ ...node("setTimeout(() => {}, 300)"), heartbeat: { everyMs: 50, write: (l: string) => lines.push(l) } });
  await run.ended;
  await endScenario();
  const seen = lines.length;
  assert.ok(seen >= 2, `only ${seen} heartbeat lines`);
  assert.match(lines[0], new RegExp(`nested run ${run.pid} .* of "beating" is still running`));
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(lines.length, seen);
});
