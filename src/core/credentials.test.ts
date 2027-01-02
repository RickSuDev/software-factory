import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { removeCredentials, removeEndedCredentials } from "./credentials.ts";

test("a password in a URL is removed, and its scheme and host stay", () => {
  assert.equal(removeCredentials("psql postgres://me:pw@host/db"), "psql postgres://[removed]@host/db");
  assert.equal(removeCredentials("mongodb+srv://me:pw@host"), "mongodb+srv://[removed]@host");
  assert.equal(removeCredentials("redis://:pw@host"), "redis://[removed]@host");
});

test("a password in a URL is removed whole when it or the username holds an @", () => {
  assert.equal(removeCredentials("npm ci --registry https://me@corp.com:hunter2@npm.corp.com/"), "npm ci --registry https://[removed]@npm.corp.com/");
  assert.equal(removeCredentials("npm ci --registry https://me:hunt@er2@npm.corp.com/"), "npm ci --registry https://[removed]@npm.corp.com/");
  assert.equal(removeCredentials("https://me@corp.com:hunt@er2@host/a https://you:pw@host/b"), "https://[removed]@host/a https://[removed]@host/b");
});

test("a URL with no password comes back unchanged, whatever its path holds", () => {
  for (const url of ["https://host:8080/@scope/pkg", "https://me@host/a:b@c", "ssh://git@host:22/repo"]) assert.equal(removeCredentials(url), url);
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
