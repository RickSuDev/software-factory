import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { OutputLine } from "../scheduler/live-evidence.ts";
import { teeLines } from "./running-factory.ts";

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
