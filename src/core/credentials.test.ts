import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { removeCredentials, removeCredentialsFromJson, removeEndedCredentials } from "./credentials.ts";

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
      assert.equal(removeCredentialsFromJson(json), JSON.stringify({ finding: `see:${before}${left} end` }));
      // JSON held in a string of other JSON.
      assert.equal(removeCredentialsFromJson(JSON.stringify(json)), JSON.stringify(JSON.stringify({ finding: `see:${before}${left} end` })));
    }
  }
  assert.equal(removeCredentialsFromJson(String.raw`\u000A${LEADING[0]![0]}`), String.raw`\u000A[removed]`);
  assert.equal(removeCredentialsFromJson(String.raw`https:\/\/me:QQQQ@host\/a`), String.raw`https:\/\/[removed]@host\/a`);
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

// #1803: an opaque value has no shape of its own, so only its header's words tell it's a credential.
test("a header's value is removed from JSON whichever whitespace its words have between them (#1803)", () => {
  const gaps = ["\t", "\n", "\r\n", "\f", "\u000b", "\u00a0", " \t "];
  for (const gap of gaps) {
    const escaped = [...gap].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`).join("");
    for (const [lead, value] of [[`Authorization:${gap}Basic${gap}`, "UVFRUVFRUVE="], [`Authorization:${gap}token${gap}`, "QQQQ"], [`Bearer${gap}`, "QQQQQQQQQQQQ"]] as const) {
      let [text, clean] = [`The README shows ${lead}${value} now`, `The README shows ${lead}[removed] now`];
      for (let depth = 0; depth < 4; depth++) {
        assert.equal(removeCredentialsFromJson(text), clean);
        [text, clean] = [JSON.stringify({ finding: text }), JSON.stringify({ finding: clean })];
      }
      const written = (held: string) => `{"finding":"${lead.replaceAll(gap, escaped)}${held}"}`;
      assert.equal(removeCredentialsFromJson(written(value)), written("[removed]"));
    }
  }
});

test("JSON that arrives in two parts, split anywhere, reads as it does whole with no part of a credential (#1803)", () => {
  const held = [...LEADING.map(([c]) => c), "Authorization:\tBasic\tQQQQQQQQQQQQ", "Bearer\nQQQQQQQQQQQQ", "https://CORP\\nick:QQ\\u0041QQ@QQQQ@host/"];
  for (const credential of held) {
    let text = `see:\n${credential} end`;
    for (let depth = 0; depth < 3; depth++) {
      const whole = removeCredentialsFromJson(text);
      assert.doesNotMatch(whole, /QQ|a1a1/);
      for (let i = 0; i <= text.length; i++) {
        assert.equal(removeCredentialsFromJson(removeEndedCredentials(text.slice(0, i)) + text.slice(i)), whole, `${text} split at ${i}`);
      }
      text = JSON.stringify({ finding: text });
    }
  }
});

test("a text still arriving keeps a credential whose next escape has only begun (#1803)", () => {
  const token = `ghp_${"Q".repeat(36)}`;
  for (const begun of ["\\", "\\\\", "\\u", "\\u004"]) assert.equal(removeEndedCredentials(`${token} ${token}${begun}`), `[removed] ${token}${begun}`);
  assert.equal(removeEndedCredentials(`${token}\\n`), "[removed]\\n");
});
