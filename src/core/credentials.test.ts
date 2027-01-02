import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { removeCredentials, removeEndedCredentials } from "./credentials.ts";

test("a password in a URL is removed, and its scheme and host stay", () => {
  assert.equal(removeCredentials("psql postgres://me:pw@host/db"), "psql postgres://[removed]@host/db");
  assert.equal(removeCredentials("mongodb+srv://me:pw@host"), "mongodb+srv://[removed]@host");
});

test("a password in a URL is removed however long its scheme is", () => {
  const scheme = "x".repeat(40);
  assert.equal(removeCredentials(`${scheme}://me:pw@host`), `${scheme}://[removed]@host`);
});

// #983: a cell's note may be 1 MiB, and the cell API answers no other cell while this runs. A pattern that scans the
// text again from every word takes minutes here, so the run is stopped after 60 seconds. One pass takes milliseconds.
test("a long dotted text comes back unchanged, without a scan of the rest from every word", () => {
  const text = "a.".repeat(500_000);
  const result = runInNewContext("removeCredentials(text)", { removeCredentials, text }, { timeout: 60_000 });
  assert.ok(result === text);
});

test("a text still arriving keeps a credential that reaches its end, and loses each one before it (#1803)", () => {
  const token = `ghp_${"Q".repeat(36)}`;
  assert.equal(removeEndedCredentials(`${token} Bearer ${token} https://me:pw@host ${token}`), `[removed] Bearer [removed] https://[removed]@host ${token}`);
  assert.equal(removeEndedCredentials(`Authorization: Bearer ${token}`), `Authorization: Bearer ${token}`);
  assert.equal(removeEndedCredentials("AccountKey=abc;x"), "AccountKey=[removed];x");
});
