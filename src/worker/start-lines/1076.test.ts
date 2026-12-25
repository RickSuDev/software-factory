import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { line } from "./1076.ts";

const config = (extra: string) => `bdd:\n  parse: x\n  run: x\n  report: x\ncommands:\n  test: t\n  lint: l\n  setup: npm ci\n${extra}`;

test("the startup line names the folder the checkout's config caches, or says no repo sets one (#1076)", () => {
  const root = mkdtempSync(join(tmpdir(), "start-1076-"));
  try {
    mkdirSync(join(root, ".factory"));
    writeFileSync(join(root, ".factory", "config.yml"), config("  setup_cache: .npm\n"));
    assert.match(line(root), /keeps a package cache for .+ \(~\/\.npm\)/);
    writeFileSync(join(root, ".factory", "config.yml"), config(""));
    assert.match(line(root), /no repo sets commands\.setup_cache/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("this checkout's own config sets setup_cache, so the line names it", () => {
  assert.match(line(), /\(~\/\.npm\)/);
});
