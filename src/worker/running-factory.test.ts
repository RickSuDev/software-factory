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
  test("asks no host but the API's, whatever the route names", async () => {
    const f = processFactory({ checkout: ".", apiUrl: "http://127.0.0.1:1", streams: [] });
    for (const route of ["//evil.example/x", "/\\evil.example/x", "http://evil.example/x"]) {
      const a = await f.answer(route);
      assert.equal(a.status, 0);
      assert.match(a.body, /isn't a path on the API/, route);
    }
  });
});
