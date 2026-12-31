// #1588: `scripts/set-local-secrets.ps1 -Remove <name>` takes one parameter out of the file the AppHost reads. A save and
// a removal both swap the new file in whole.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test, type TestContext } from "node:test";

const SCRIPT = join(import.meta.dirname, "..", "scripts", "set-local-secrets.ps1");

/** Runs the script with a Read-Host that answers the claude-api-key prompt with TYPED and any other as Enter does. */
const TYPING = String.raw`
function global:Read-Host {
  param([Parameter(Position = 0)] $Prompt, [switch] $AsSecureString)
  $value = if ("$Prompt" -like 'claude-api-key *') { $env:TYPED } else { '' }
  if ($AsSecureString) { [Net.NetworkCredential]::new('', $value).SecurePassword } else { $value }
}
& $env:SCRIPT -AppHost $env:CHECKOUT
`;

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
  const run = (script: string[], limited: boolean, extra: NodeJS.ProcessEnv = {}) => {
    const pwsh = ["pwsh", "-NoProfile", "-NonInteractive", ...script];
    // POSIX sh counts `ulimit -f` in 512-byte blocks. With XFSZ ignored, a write past the cap fails instead of killing pwsh.
    // Write-xor-execute is off below, because .NET backs it with a memory file the cap would stop it creating.
    const [command = "", ...args] = limited ? ["sh", "-c", `trap '' XFSZ; ulimit -f 8; exec "$@"`, "sh", ...pwsh] : pwsh;
    const r = spawnSync(command, args, {
      encoding: "utf8",
      timeout: 120_000,
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`, APPDATA: join(root, "appdata"), ...(limited && { DOTNET_EnableWriteXorExecute: "0" }), ...extra },
    });
    assert.equal(r.error, undefined);
    return { status: r.status, out: r.stdout + r.stderr };
  };
  const remove = (name: string, limited = false, script = SCRIPT) => run(["-File", script, "-AppHost", checkout, "-Remove", name], limited);
  /** Types `value` for claude-api-key and presses Enter for the rest. */
  const save = (value: string, limited = false) => run(["-Command", TYPING], limited, { TYPED: value, SCRIPT, CHECKOUT: checkout });
  return { root, secrets, remove, save };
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

test("-Remove takes out a key whatever its case, as .NET configuration reads it", (t) => {
  const { secrets, remove } = setup(t, JSON.stringify({ "parameters:CLAUDE-api-key": "key-placeholder", "Parameters:dev-login": "octo-owner" }));
  const { status, out } = remove("claude-api-key");
  assert.equal(status, 0, out);
  assert.match(out, /claude-api-key: removed/);
  assert.deepEqual(JSON.parse(readFileSync(secrets, "utf8")), { "Parameters:dev-login": "octo-owner" });
});

test("-Remove takes out a parameter nested under Parameters, in any case and beside the flat form", (t) => {
  const { secrets, remove } = setup(
    t,
    JSON.stringify({
      Parameters: { "claude-api-key": "key-placeholder", "dev-login": "octo-owner" },
      parameters: { "CLAUDE-api-key": "key-placeholder" },
      "Parameters:claude-api-key": "key-placeholder",
      OtherTool: { "claude-api-key": "kept" },
    }),
  );
  const { status, out } = remove("claude-api-key");
  assert.equal(status, 0, out);
  assert.match(out, /claude-api-key: removed/);
  assert.doesNotMatch(out, /placeholder|octo-owner/);
  assert.deepEqual(JSON.parse(readFileSync(secrets, "utf8")), { Parameters: { "dev-login": "octo-owner" }, parameters: {}, OtherTool: { "claude-api-key": "kept" } });
});

test("a swap that fails with the original gone keeps the temporary file and names it", (t) => {
  const { root, secrets, remove } = setup(t, JSON.stringify({ "Parameters:claude-api-key": "key-placeholder", "Parameters:dev-login": "octo-owner" }));
  // Windows can't be made to fail this way on demand, so a copy of the script leaves the state ReplaceFile's error 1176 does.
  const swap = "[IO.File]::Replace($tmp, $target, [NullString]::Value)";
  const source = readFileSync(SCRIPT, "utf8");
  assert.ok(source.includes(swap), "the script no longer swaps the file in with that call");
  const failing = join(root, "failing-swap.ps1");
  writeFileSync(failing, source.replace(swap, () => "Remove-Item -LiteralPath $target; throw 'stand-in for error 1176'"));
  const { status, out } = remove("claude-api-key", false, failing);
  assert.notEqual(status, 0, out);
  assert.doesNotMatch(out, /: removed|placeholder|octo-owner/);
  const [left = "", ...more] = readdirSync(dirname(secrets));
  assert.deepEqual(more, []);
  assert.match(left, /^secrets\.json\.\w+\.tmp$/);
  assert.ok(out.includes(left), out);
  assert.deepEqual(JSON.parse(readFileSync(join(dirname(secrets), left), "utf8")), { "Parameters:dev-login": "octo-owner" });
});

const POSIX_ONLY = { skip: process.platform === "win32" && "needs POSIX file modes, limits and links" };

/** Under the cap as held, and over it once the script indents it, so only the new text's write comes up short. */
function nearCap() {
  const keys = Object.fromEntries(Array.from({ length: 170 }, (_, i) => [`Parameters:p${i}`, "v"]));
  const held = JSON.stringify({ "Parameters:claude-api-key": "key-placeholder", ...keys });
  assert.ok(held.length < 4096 && JSON.stringify(keys, null, 2).length > 4096);
  return held;
}

test("a save whose write comes up short fails and leaves the file's bytes alone", POSIX_ONLY, (t) => {
  const held = nearCap();
  const { secrets, save } = setup(t, held);
  const { status, out } = save("typed-value", true);
  assert.notEqual(status, 0, out);
  // The value was taken, so the run got as far as the write.
  assert.match(out, /^ {2}saved$/m);
  assert.doesNotMatch(out, /typed-value|placeholder/);
  assert.equal(readFileSync(secrets, "utf8"), held);
  assert.deepEqual(readdirSync(dirname(secrets)), ["secrets.json"]);
  // Without the cap the same save goes through, so the cap is what failed it.
  const free = save("typed-value");
  assert.equal(free.status, 0, free.out);
  assert.equal((JSON.parse(readFileSync(secrets, "utf8")) as Record<string, unknown>)["Parameters:claude-api-key"], "typed-value");
});

test("-Remove through a symlinked secrets file changes the file it points to and keeps the link", POSIX_ONLY, (t) => {
  const { secrets, remove } = setup(t, "{}");
  const real = join(dirname(secrets), "real.json");
  writeFileSync(real, JSON.stringify({ "Parameters:claude-api-key": "key-placeholder", "Parameters:dev-login": "octo-owner" }));
  rmSync(secrets);
  symlinkSync(real, secrets);
  const { status, out } = remove("claude-api-key");
  assert.equal(status, 0, out);
  assert.ok(lstatSync(secrets).isSymbolicLink(), "the link became a regular file");
  assert.deepEqual(JSON.parse(readFileSync(real, "utf8")), { "Parameters:dev-login": "octo-owner" });
  assert.deepEqual(readdirSync(dirname(secrets)).sort(), ["real.json", "secrets.json"]);
});

test("-Remove whose write comes up short fails and leaves the file's bytes alone", POSIX_ONLY, (t) => {
  const held = nearCap();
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
