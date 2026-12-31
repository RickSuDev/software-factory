// Runs the watch-floor skill's script, .claude/skills/watch-floor/watch-floor.mjs, with a stand-in `gh` first on PATH.
// The board's own scenarios are in features/pbi-1566-watch-floor-sets-priority-by-board-entry.feature.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, describe, test } from "node:test";

const SCRIPT = join(import.meta.dirname, "../.claude/skills/watch-floor/watch-floor.mjs");

/** Windows passes over a shell script named gh and runs the machine's own gh.exe, which would reach the real board. */
const posixOnly = { skip: process.platform === "win32" ? "the stand-in gh is a shell script" : false };

describe("watch-floor --priority", posixOnly, () => {
  let dir: string;
  let asked: string; // the stand-in creates this file when it's called
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "watch-floor-"));
    asked = join(dir, "asked");
    // It never answers. exec leaves no child behind when the script kills it.
    writeFileSync(join(dir, "gh"), '#!/bin/sh\n: > "$GH_ASKED"\nexec sleep 100000\n', { mode: 0o755 });
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  const priority = (...args: string[]) => {
    rmSync(asked, { force: true });
    const env = { ...process.env, PATH: `${dir}${delimiter}${process.env["PATH"] ?? ""}`, GH_ASKED: asked, GH_TIMEOUT_MS: "1000" };
    return spawnSync(process.execPath, [SCRIPT, "--priority", ...args], { encoding: "utf8", env, timeout: 120_000, killSignal: "SIGKILL" });
  };

  for (const args of [[], ["7"], ["", "1"], ["0", "1"], ["7x", "1"], ["#7", "1"], ["7", "P1"], ["7", "0"], ["7", "3"], ["7", "5"], ["7", "6"], ["7", "12"]]) {
    test(`refuses ${JSON.stringify(args)} before it asks gh for anything`, () => {
      const r = priority(...args);
      assert.equal(r.status, 1, r.stderr);
      assert.match(r.stderr, /--priority takes an issue's number and a priority of 1 or 2/);
      assert.equal(existsSync(asked), false, "gh should not have been called");
    });
  }

  test("ends with an error when gh doesn't answer", () => {
    const r = priority("7", "1");
    assert.equal(r.status, 1, `it should end by itself, not with ${r.signal}`);
    assert.match(r.stderr, /gh project item-list failed: no answer within 1000 ms/);
  });
});
