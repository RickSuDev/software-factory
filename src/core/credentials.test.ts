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

const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const LEADING: [string, string][] = [
  [`ghp_${"Q".repeat(36)}`, "[removed]"],
  [`github_pat_${"Q".repeat(36)}`, "[removed]"],
  [`sk-ant-${"Q".repeat(36)}`, "[removed]"],
  [`${UUID}.3.${"a1".repeat(32)}`, "[removed]"],
  ["a1".repeat(32), "[removed]"],
  ["AccountKey=QQQQ==", "AccountKey=[removed]"],
  ["Authorization: Basic QQQQ", "Authorization: Basic [removed]"],
  ["Bearer QQQQQQQQQQ", "Bearer [removed]"],
  ["https://me:QQQQ@host", "https://[removed]@host"],
];

test("a credential of any shape right after a JSON escape is removed (#1803)", () => {
  for (const [held, left] of LEADING) {
    for (const before of ["\n", "\t", "\r", "\b", "\f", "\u001f", "\r\n"]) {
      const json = JSON.stringify({ finding: `see:${before}${held} end` });
      assert.equal(removeCredentials(json), JSON.stringify({ finding: `see:${before}${left} end` }));
      // JSON held in a string of other JSON.
      assert.equal(removeCredentials(JSON.stringify(json)), JSON.stringify(JSON.stringify({ finding: `see:${before}${left} end` })));
    }
  }
  assert.equal(removeCredentials(String.raw`\u000A${LEADING[0]![0]}`), String.raw`\u000A[removed]`);
  assert.equal(removeCredentials(String.raw`https:\/\/me:QQQQ@host\/a`), String.raw`https:\/\/[removed]@host\/a`);
});

test("a token's letters inside a longer word stay", () => {
  const word = `xghp_${"Q".repeat(36)}`;
  assert.equal(removeCredentials(word), word);
});

test("a text that arrives in two parts, split anywhere, keeps no part of a URL's password (#1803)", () => {
  for (const url of ["https://me@corp.com:QQQQ@QQQQ@npm.corp.com/", "https://me:QQ@QQ@QQ@npm.corp.com/", "https://me:QQQQ@npm.corp.com/"]) {
    for (let i = 0; i <= url.length; i++) {
      const first = removeEndedCredentials(`see ${url.slice(0, i)}`);
      assert.equal(removeCredentials(`${first}${url.slice(i)} tail`), "see https://[removed]@npm.corp.com/ tail", `split at ${i}`);
    }
  }
});
