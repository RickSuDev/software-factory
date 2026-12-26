import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { describe, test } from "node:test";
import { promisify } from "node:util";
import type { OutputLine } from "../scheduler/live-evidence.ts";
import { OUTPUT_FIRST, OUTPUT_MAX, processFactory, teeLines } from "./running-factory.ts";

const run = promisify(execFile);

describe("teeLines", () => {
  test("keeps each whole line with its time, still writes it, and keeps no more than max", () => {
    const written: string[] = [];
    const stream = { write: (c: string) => { written.push(c); return true; } } as unknown as NodeJS.WriteStream;
    const lines: OutputLine[] = [];
    const at = new Date("2026-12-19T10:00:00Z");
    teeLines(stream, lines, () => at, 2, 0);
    stream.write("one\ntw");
    stream.write("o\nthree\n");
    assert.deepEqual(written, ["one\ntw", "o\nthree\n"]);
    assert.deepEqual(lines.map((l) => l.text), ["two", "three"]);
    assert.equal(lines[0]!.at, at);
  });

  test("keeps the first lines written as well as the newest max, oldest first, with no line twice", () => {
    const stream = { write: () => true } as unknown as NodeJS.WriteStream;
    const lines: OutputLine[] = [];
    teeLines(stream, lines, () => new Date(), 3, 2);
    for (let i = 1; i <= 4; i++) stream.write(`line ${i}\n`);
    assert.deepEqual(lines.map((l) => l.text), ["line 1", "line 2", "line 3", "line 4"]);
    for (let i = 5; i <= 10; i++) stream.write(`line ${i}\n`);
    assert.deepEqual(lines.map((l) => l.text), ["line 1", "line 2", "line 8", "line 9", "line 10"]);
  });

  test("counts the first lines across every stream keeping into one list", () => {
    const out = { write: () => true } as unknown as NodeJS.WriteStream;
    const err = { write: () => true } as unknown as NodeJS.WriteStream;
    const lines: OutputLine[] = [];
    teeLines(out, lines, () => new Date(), 2, 2);
    teeLines(err, lines, () => new Date(), 2, 2);
    for (let i = 1; i <= 8; i++) (i % 2 ? out : err).write(`line ${i}\nline ${i}b\n`);
    assert.deepEqual(lines.map((l) => l.text), ["line 1", "line 1b", "line 8", "line 8b"]);
  });

  test("keeps the first 2,000 lines and the newest 20,000 by default", () => {
    assert.equal(OUTPUT_FIRST, 2_000);
    assert.equal(OUTPUT_MAX, 20_000);
  });
});

describe("processFactory's answer", () => {
  test("asks the API only a path, whatever the route names", async () => {
    const asked: string[] = [];
    const f = processFactory({ checkout: ".", repo: "acme/factory", streams: [], api: async (p) => { asked.push(p); return { status: 200, body: "{}" }; } });
    for (const route of ["//evil.example/x", "/\\evil.example/x", "http://evil.example/x"]) {
      const a = await f.answer(route);
      assert.equal(a.status, 0);
      assert.match(a.body, /isn't a path on the API/, route);
    }
    assert.deepEqual(asked, []);
  });

  test("answers a path as the API in this process does, and knows its repo", async () => {
    const f = processFactory({ checkout: ".", repo: "acme/factory", streams: [], api: async (p) => ({ status: 200, body: `asked ${p}` }) });
    assert.deepEqual(await f.answer("/v1/floor"), { status: 200, body: "asked /v1/floor" });
    assert.equal(f.repo, "acme/factory");
  });
});

describe("processFactory's worker output", () => {
  test("holds the lines the process printed before it was built, from process-output.ts loading, and starts at the process's start", async () => {
    // A child process, as the worker: it loads process-output.ts first, prints as a module's top level would, and only
    // then builds the running factory.
    const script = [
      `import "./src/worker/process-output.ts";`,
      `console.log("worker lock watch loaded");`,
      `const { processFactory } = await import("./src/worker/running-factory.ts");`,
      `const f = processFactory({ checkout: ".", repo: "acme/factory" });`,
      `console.log("tick");`,
      `const out = await f.workerOutput();`,
      `process.stderr.write("RESULT " + JSON.stringify({ startedAt: out.startedAt.getTime(), lines: out.lines.map((l) => l.text) }) + "\\n");`,
    ].join("\n");
    const before = Date.now();
    const { stderr } = await run(process.execPath, ["--input-type=module", "-e", script]);
    const result = JSON.parse(/^RESULT (.*)$/m.exec(stderr)![1]!) as { startedAt: number; lines: string[] };
    assert.deepEqual(result.lines, ["worker lock watch loaded", "tick"]);
    assert.ok(result.startedAt >= before - 1_000 && result.startedAt <= Date.now(), `startedAt ${result.startedAt} isn't the child's start`);
  });
});
