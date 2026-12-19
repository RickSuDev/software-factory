import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { OutputLine } from "../scheduler/live-evidence.ts";
import { processFactory, teeLines } from "./running-factory.ts";

describe("teeLines", () => {
  test("keeps each whole line with its time, still writes it, and keeps no more than max", () => {
    const written: string[] = [];
    const stream = { write: (c: string) => { written.push(c); return true; } } as unknown as NodeJS.WriteStream;
    const lines: OutputLine[] = [];
    const at = new Date("2026-12-19T10:00:00Z");
    teeLines(stream, lines, () => at, 2);
    stream.write("one\ntw");
    stream.write("o\nthree\n");
    assert.deepEqual(written, ["one\ntw", "o\nthree\n"]);
    assert.deepEqual(lines.map((l) => l.text), ["two", "three"]);
    assert.equal(lines[0]!.at, at);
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
