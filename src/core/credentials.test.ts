import assert from "node:assert/strict";
import { test } from "node:test";
import { removeCredentials } from "./credentials.ts";

test("a password in a URL is removed, and its scheme and host stay", () => {
  assert.equal(removeCredentials("psql postgres://me:pw@host/db"), "psql postgres://[removed]@host/db");
  assert.equal(removeCredentials("mongodb+srv://me:pw@host"), "mongodb+srv://[removed]@host");
});

// #983: a cell's note may be 1 MiB, and the cell API answers no other cell while this runs. Without a bound on the
// scheme's length this text takes minutes, so the limit here is far from both.
test("a long dotted text comes back unchanged, without holding up the process", () => {
  const text = "a.".repeat(500_000);
  const start = performance.now();
  assert.equal(removeCredentials(text), text);
  const ms = performance.now() - start;
  assert.ok(ms < 5_000, `took ${Math.round(ms)} ms`);
});
