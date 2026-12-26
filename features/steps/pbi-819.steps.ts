// Step definitions for features/pbi-819-bff-event-stream-test-passes-on-a-slow-runner.feature.
//
// "The test ... runs" runs the one unit test of that name in src/bff/app.test.ts, in a process of its own with the TAP
// reporter, and with the settings the Givens chose in its environment, as features/fixtures/pbi-819-stream-test.ts
// lays out: how long the stand-in API waits before it starts its answer, and whether the API or the BFF closes the
// stream early. The test writes a record of the streams the stand-in API held and the moment the browser left (the
// moment the test aborted its request), and the Thens read that record and the TAP output.
//
// The test's failure message is the `error` of its TAP diagnostic block, with the rest of that block.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StreamRecord } from "../fixtures/pbi-819-stream-test.ts";

const REPO = join(import.meta.dirname, "..", "..");
const UNIT_TEST = "src/bff/app.test.ts";
const RUN_LIMIT_MS = 120_000;

type Run = { code: number | null; out: string; ok?: boolean; failure: string; record?: StreamRecord };
type Ctx = { env: Record<string, string>; run?: Run };

function ctx(world: object): Ctx {
  const w = world as { pbi819?: Ctx };
  w.pbi819 ??= { env: {} };
  return w.pbi819;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function runTest(name: string, settings: Record<string, string>): Promise<Run> {
  const dir = mkdtempSync(join(tmpdir(), "pbi-819-"));
  const recordFile = join(dir, "record.json");
  const env: NodeJS.ProcessEnv = { ...process.env, ...settings, PBI819_RECORD: recordFile };
  delete env.NODE_TEST_CONTEXT;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--test", "--test-reporter=tap", `--test-name-pattern=^${escape(name)}$`, UNIT_TEST], { cwd: REPO, env, stdio: ["ignore", "pipe", "pipe"] });
    const chunks: string[] = [];
    for (const s of [child.stdout, child.stderr]) s.on("data", (b: Buffer) => chunks.push(b.toString()));
    const timer = setTimeout(() => child.kill("SIGKILL"), RUN_LIMIT_MS);
    child.on("error", (e) => {
      clearTimeout(timer);
      rmSync(dir, { recursive: true, force: true });
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const out = chunks.join("");
      let record: StreamRecord | undefined;
      if (existsSync(recordFile)) record = JSON.parse(readFileSync(recordFile, "utf8")) as StreamRecord;
      rmSync(dir, { recursive: true, force: true });
      const lines = [...out.matchAll(/^\s*(ok|not ok) \d+ - (.*?)(?: # .*)?$/gm)].filter((m) => m[2] === name);
      const ok = lines.length === 1 ? lines[0]![1] === "ok" : undefined;
      const at = lines.length === 1 ? out.indexOf(lines[0]![0]) : -1;
      const failure = ok === false ? out.slice(at + lines[0]![0].length).split(/^\s*(?:ok|not ok) \d+ - /m)[0]! : "";
      console.log(`[pbi-819] "${name}" ${ok === undefined ? `didn't run once (${lines.length} results)` : ok ? "passed" : "failed"}, exit ${code}`);
      resolve({ code, out, ok, failure, record });
    });
  });
}

function theRun(world: object): Run {
  const r = ctx(world).run;
  assert.ok(r, "the test didn't run");
  assert.ok(r.ok !== undefined, `the test "an event stream to the API closes when the browser leaves" didn't run exactly once:\n${r.out.slice(-3000)}`);
  return r;
}

function theRecord(world: object): StreamRecord {
  const r = theRun(world);
  assert.ok(r.record, `the test wrote no record of the streams the stand-in API held:\n${r.out.slice(-2000)}`);
  return r.record;
}

function theStream(world: object) {
  const rec = theRecord(world);
  assert.equal(rec.streams.length, 1, `the stand-in API held ${rec.streams.length} streams for the test`);
  return { stream: rec.streams[0]!, leftAt: rec.leftAt };
}

// ---- Givens ----

Given("the stand-in API starts its answer to the event stream {int} milliseconds after the call comes", function (ms: number) {
  ctx(this).env.PBI819_API_START_AFTER_MS = String(ms);
  assert.equal(ctx(this).env.PBI819_API_START_AFTER_MS, String(ms), "the scenario didn't keep when the stand-in API starts its answer");
});

Given("the stand-in API starts its answer to the event stream straight away", function () {
  ctx(this).env.PBI819_API_START_AFTER_MS = "0";
  assert.equal(ctx(this).env.PBI819_API_START_AFTER_MS, "0", "the scenario didn't keep that the stand-in API starts its answer straight away");
});

Given("a BFF that closes the event stream to the API {int} milliseconds after its answer starts", function (ms: number) {
  ctx(this).env.PBI819_BFF_CLOSE_AFTER_MS = String(ms);
  assert.equal(ctx(this).env.PBI819_BFF_CLOSE_AFTER_MS, String(ms), "the scenario didn't keep when the BFF closes the stream");
});

Given("the stand-in API ends the event stream {int} milliseconds after its answer starts", function (ms: number) {
  ctx(this).env.PBI819_API_END_AFTER_MS = String(ms);
  assert.equal(ctx(this).env.PBI819_API_END_AFTER_MS, String(ms), "the scenario didn't keep when the stand-in API ends the stream");
});

// ---- When ----

When("the test {string} runs", { timeout: RUN_LIMIT_MS + 10_000 }, async function (name: string) {
  const c = ctx(this);
  const run = await runTest(name, c.env);
  c.run = run;
  assert.notEqual(run.code, null, `the run of "${name}" was killed after ${RUN_LIMIT_MS} ms:\n${run.out.slice(-3000)}`);
  assert.ok(run.ok !== undefined, `the test "${name}" didn't run exactly once:\n${run.out.slice(-3000)}`);
});

// ---- Thens ----

Then("the test passes", function () {
  const r = theRun(this);
  assert.equal(r.ok, true, `the test failed:\n${r.failure}`);
});

Then("the test fails", function () {
  const r = theRun(this);
  assert.equal(r.ok, false, "the test passed");
});

Then("the stand-in API recorded the stream as closed by its caller", function () {
  const { stream } = theStream(this);
  assert.equal(stream.closedBy, "caller", `the stream was ${stream.closedBy ? `closed by ${stream.closedBy}` : "never closed"}`);
});

Then("the stand-in API recorded the stream as closed no earlier than the moment the browser left", function () {
  const { stream, leftAt } = theStream(this);
  assert.ok(leftAt !== undefined, "the test recorded no moment the browser left");
  assert.ok(stream.closedAt !== undefined, "the stream never closed");
  assert.ok(stream.closedAt >= leftAt, `the stream closed ${leftAt - stream.closedAt} ms before the browser left`);
});

Then("the stand-in API recorded no close of the stream before the browser left", function () {
  const { stream, leftAt } = theStream(this);
  assert.ok(leftAt !== undefined, "the test recorded no moment the browser left");
  assert.ok(stream.closedAt === undefined || stream.closedAt >= leftAt,
    `the stream was closed by ${stream.closedBy} ${leftAt - stream.closedAt!} ms before the browser left`);
});

Then("the stand-in API recorded exactly one stream for the test", function () {
  const rec = theRecord(this);
  assert.equal(rec.streams.length, 1, `the stand-in API held ${rec.streams.length} streams for the test`);
});

function failureOf(world: object): string {
  const r = theRun(world);
  assert.equal(r.ok, false, "the test passed, so it has no failure message");
  return r.failure;
}

Then("its failure message says the stream closed before the browser left", function () {
  const m = failureOf(this);
  assert.match(m, /closed before the browser left/i, `the failure message doesn't say the stream closed before the browser left:\n${m}`);
});

Then("its failure message says the stream was closed by its caller", function () {
  const m = failureOf(this);
  assert.match(m, /closed by (?:its|the) caller/i, `the failure message doesn't say the caller closed the stream:\n${m}`);
  assert.doesNotMatch(m, /closed by the API/i, `the failure message says the API closed the stream:\n${m}`);
});

Then("its failure message says the stream was closed by the API", function () {
  const m = failureOf(this);
  assert.match(m, /closed by the API/i, `the failure message doesn't say the API closed the stream:\n${m}`);
  assert.doesNotMatch(m, /closed by (?:its|the) caller/i, `the failure message says the caller closed the stream:\n${m}`);
});
