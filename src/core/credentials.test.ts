import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { removeCredentials, removeCredentialsFromJson } from "./credentials.ts";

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

// #1817: the shapes as they stand in JSON text, each after an escape whose last letter would touch it.
const hex = "0123456789abcdef".repeat(4);
const SECRETS = [
  `ghp${"_"}${"a1B2c3D4".repeat(4)}`, `github${"_pat_"}${"a1B2c3D4".repeat(4)}`, `sk-${"ant-"}${"a1B2c3D4".repeat(4)}`,
  `01234567-89ab-cdef-0123-456789abcdef.3.${hex}`, hex,
];

test("a credential after a JSON escape is removed, and the rest stays as written", () => {
  for (const secret of SECRETS) {
    for (const escape of ["\\n", "\\t", "\\r", "\\b", "\\f", "\\u000a", "\\\\n", '\\"', " "]) {
      const json = (s: string) => `{"index":1,  "reason":"caf\\u00e9 \\/ ${escape}${s}${escape}next \\\\ end"}\nprose`;
      assert.equal(removeCredentialsFromJson(json(secret)), json("[removed]"));
    }
  }
});

test("a credential with a lead or in a URL is removed from JSON up to the next escape", () => {
  const cases = [
    ["x\\nAccountKey=abc+/=\\nnext", "x\\nAccountKey=[removed]\\nnext"],
    ["\\tAuthorization:\\tBasic\\tabc=\\\"\\nnext", "\\tAuthorization:\\tBasic\\t[removed]\\\"\\nnext"],
    ["\\nBearer\\tabcdefgh.ijk\\nnext", "\\nBearer\\t[removed]\\nnext"],
    ["\\nhttps:\\/\\/me:pw@host\\/a\\nhttps://you:pw@host", "\\nhttps:\\/\\/[removed]@host\\/a\\nhttps://[removed]@host"],
  ];
  for (const [text, clean] of cases) assert.equal(removeCredentialsFromJson(text), clean);
});

test("a URL's user or password with a backslash before any letter is removed from JSON at any depth", () => {
  for (const letter of ["n", "r", "t", "f", "b", "u0041", "a"]) {
    for (const userinfo of [`CORP\\${letter}ick:Hunter22`, `me:pa\\${letter}word9`]) {
      let text = `proxy http://${userinfo}@proxy.corp now`;
      let clean = "proxy http://[removed]@proxy.corp now";
      // Depth 0 is a reply written as prose, with no JSON around the URL.
      for (let depth = 0; depth < 4; depth++) {
        assert.equal(removeCredentialsFromJson(text), clean);
        // Some writers escape the slash as well.
        assert.equal(removeCredentialsFromJson(JSON.stringify(text).replaceAll("/", "\\/")), JSON.stringify(clean).replaceAll("/", "\\/"));
        [text, clean] = [JSON.stringify({ reason: text }), JSON.stringify({ reason: clean })];
      }
    }
  }
});

test("a token after a backslash or a line break is removed from JSON at any depth", () => {
  const tokens = [...SECRETS, ...["b", "f"].map((c) => `${c}123456789abcdef`.repeat(4))];
  for (const token of tokens) {
    for (const before of ["path C:\\", "line\n", "\\\n", "\n\\"]) {
      let [text, clean] = [`${before}${token} end`, `${before}[removed] end`];
      for (let depth = 0; depth < 4; depth++) {
        assert.equal(removeCredentialsFromJson(text), clean);
        [text, clean] = [JSON.stringify({ reason: text }), JSON.stringify({ reason: clean })];
      }
    }
  }
});

test("a long chain of escaped backslashes is read in bounded time", () => {
  const text = `\\${"u005c".repeat(40_000)}`;
  const result = runInNewContext("removeCredentialsFromJson(text)", { removeCredentialsFromJson, text }, { timeout: 60_000 });
  assert.ok(result === text);
});

test("JSON with no credential comes back unchanged", () => {
  for (const text of ["", '{"reason":"a \\u00e9 \\\\ \\n \\/ \\"b\\" 😀"}', "C:\\new\\", "\\u12"]) assert.equal(removeCredentialsFromJson(text), text);
});
