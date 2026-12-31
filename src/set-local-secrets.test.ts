// #1588: `scripts/set-local-secrets.ps1 -Remove <name>` takes one parameter out of the file the AppHost reads.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test, type TestContext } from "node:test";

const SCRIPT = join(import.meta.dirname, "..", "scripts", "set-local-secrets.ps1");

/** A stand-in checkout, app data folder and `aspire`, which answers every call with `answer`'s path. */
function setup(t: TestContext, held: string | undefined, answer = (root: string) => join(root, "profile", ".aspire", "secrets", "aspire-3f9a1c", "Development.json")) {
  const root = mkdtempSync(join(tmpdir(), "set-local-secrets-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checkout = join(root, "checkout");
  const bin = join(root, "bin");
  const secrets = join(root, "appdata", "Microsoft", "UserSecrets", "aspire-3f9a1c", "secrets.json");
  for (const d of [join(checkout, "aspire-apphost"), bin]) mkdirSync(d, { recursive: true });
  writeFileSync(join(checkout, "aspire-apphost", "apphost.mts"), "secret('claude-api-key')\naddParameter('dev-login')\n");
  if (held !== undefined) {
    mkdirSync(dirname(secrets), { recursive: true });
    writeFileSync(secrets, held);
  }
  writeFileSync(join(bin, "answer.txt"), `${answer(root)}\n`);
  if (process.platform === "win32") writeFileSync(join(bin, "aspire.cmd"), `@type "%~dp0answer.txt"\r\n`);
  else {
    writeFileSync(join(bin, "aspire"), `#!/bin/sh\ncat "${join(bin, "answer.txt")}"\n`);
    chmodSync(join(bin, "aspire"), 0o755);
  }
  /** `limited` caps each file the script writes at 4096 bytes, standing in for a disk that fills up. */
  const remove = (name: string, limited = false) => {
    const pwsh = ["pwsh", "-NoProfile", "-NonInteractive", "-File", SCRIPT, "-AppHost", checkout, "-Remove", name];
    // POSIX sh counts `ulimit -f` in 512-byte blocks. With XFSZ ignored, a write past the cap fails instead of killing pwsh.
    // Write-xor-execute is off below, because .NET backs it with a memory file the cap would stop it creating.
    const [command = "", ...args] = limited ? ["sh", "-c", `trap '' XFSZ; ulimit -f 8; exec "$@"`, "sh", ...pwsh] : pwsh;
    const r = spawnSync(command, args, {
      encoding: "utf8",
      timeout: 120_000,
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`, APPDATA: join(root, "appdata"), ...(limited && { DOTNET_EnableWriteXorExecute: "0" }) },
    });
    assert.equal(r.error, undefined);
    return { status: r.status, out: r.stdout + r.stderr };
  };
  return { secrets, remove };
}

test("-Remove takes out the named parameter, prints no value, and keeps every other value exactly", (t) => {
  const others = {
    "Parameters:dev-login": "octo-owner",
    "OtherTool:at": "2026-12-01T10:00:00.1234567+02:00",
    OtherTool: { list: ["one"], none: null, deep: { a: { b: { c: 1.50 } } }, text: "é <&+'" },
  };
  const { secrets, remove } = setup(t, JSON.stringify({ "Parameters:claude-api-key": "key-placeholder", ...others }));
  const { status, out } = remove("claude-api-key");
  assert.equal(status, 0, out);
  assert.match(out, /claude-api-key: removed/);
  assert.doesNotMatch(out, /placeholder|octo-owner/);
  assert.deepEqual(JSON.parse(readFileSync(secrets, "utf8")), others);
});

test("-Remove takes out a parameter the AppHost no longer declares", (t) => {
  const { secrets, remove } = setup(t, JSON.stringify({ "Parameters:github-app-key": "pem-placeholder", "Parameters:dev-login": "octo-owner" }));
  const { status, out } = remove("github-app-key");
  assert.equal(status, 0, out);
  assert.deepEqual(JSON.parse(readFileSync(secrets, "utf8")), { "Parameters:dev-login": "octo-owner" });
});

test("-Remove of a parameter that isn't set says so and leaves the file's bytes alone", (t) => {
  const held = `{"Parameters:dev-login":   "octo-owner"}`;
  const { secrets, remove } = setup(t, held);
  const { status, out } = remove("claude-api-key");
  assert.equal(status, 0, out);
  assert.match(out, /claude-api-key: not set/);
  assert.equal(readFileSync(secrets, "utf8"), held);
});

test("-Remove with no secrets file, or an empty one, makes no change", (t) => {
  const none = setup(t, undefined);
  assert.match(none.remove("claude-api-key").out, /claude-api-key: not set/);
  assert.equal(existsSync(none.secrets), false);
  const empty = setup(t, "");
  const { status, out } = empty.remove("claude-api-key");
  assert.equal(status, 0, out);
  assert.match(out, /claude-api-key: not set/);
});

test("-Remove refuses a secrets path inside the checkout and leaves the file there alone", (t) => {
  let inside = "";
  const { remove } = setup(t, undefined, (root) => (inside = join(root, "checkout", "secrets.json")));
  const held = JSON.stringify({ "Parameters:claude-api-key": "key-placeholder" });
  writeFileSync(inside, held);
  const { status, out } = remove("claude-api-key");
  assert.notEqual(status, 0, out);
  assert.equal(readFileSync(inside, "utf8"), held);
});

const POSIX_ONLY = { skip: process.platform === "win32" && "needs POSIX file modes and limits" };

test("-Remove whose write comes up short fails and leaves the file's bytes alone", POSIX_ONLY, (t) => {
  // Under the cap as held, and over it once the script indents it, so only the new text's write comes up short.
  const keys = Object.fromEntries(Array.from({ length: 170 }, (_, i) => [`Parameters:p${i}`, "v"]));
  const held = JSON.stringify({ "Parameters:claude-api-key": "key-placeholder", ...keys });
  assert.ok(held.length < 4096 && JSON.stringify(keys, null, 2).length > 4096);
  const { secrets, remove } = setup(t, held);
  const { status, out } = remove("claude-api-key", true);
  assert.notEqual(status, 0, out);
  assert.match(out, /Secrets file: /);
  assert.doesNotMatch(out, /: removed|placeholder/);
  assert.equal(readFileSync(secrets, "utf8"), held);
  assert.deepEqual(readdirSync(dirname(secrets)), ["secrets.json"]);
});

test("-Remove keeps the file's mode and leaves no temporary file", POSIX_ONLY, (t) => {
  const { secrets, remove } = setup(t, JSON.stringify({ "Parameters:claude-api-key": "key-placeholder" }));
  chmodSync(secrets, 0o600);
  const { status, out } = remove("claude-api-key");
  assert.equal(status, 0, out);
  assert.equal(statSync(secrets).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dirname(secrets)), ["secrets.json"]);
});
