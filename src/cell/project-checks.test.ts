// #534: how a check's command, its output and its runs read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fullAddresses, isSpaCode } from "../../scripts/spa-address-lint.ts";
import { checkCommands, checkFinding, projectChecksText, projectRulesNote } from "./project-checks.ts";

const check = { rule: "No BAD", command: "npm run check" };

test("a repo with no check gets no block", () => {
  assert.equal(projectRulesNote([]), "");
});

test("a check gets each file as one argument, whatever its name holds", () => {
  const files = ["src/a b.ts", "it's.ts", "-x.ts", "$(id).ts"];
  const [command] = checkCommands(`"${process.execPath}" -e "console.log(JSON.stringify(process.argv.slice(1)))" --`, files);
  assert.deepEqual(JSON.parse(execFileSync("sh", ["-c", command!], { encoding: "utf8" })), ["src/a b.ts", "it's.ts", "./-x.ts", "$(id).ts"]);
});

test("no file runs no command, and too many files for one command run several that hold each once", () => {
  assert.deepEqual(checkCommands("c", []), []);
  const files = Array.from({ length: 3000 }, (_, i) => `src/some/long/folder/name/file-${i}.ts`);
  const commands = checkCommands("c", files);
  assert.ok(commands.length > 1 && commands.every((c) => c.length < 128 * 1024));
  assert.deepEqual(commands.flatMap((c) => c.split(" ").slice(1)), files.map((f) => `'${f}'`));
});

test("a finding names each violation in a file the checkout holds, and otherwise says why the command failed", () => {
  const dir = mkdtempSync(join(tmpdir(), "project-checks-"));
  try {
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "a.ts"), "");
    assert.equal(checkFinding(check, `noise\nsrc/a.ts:3: bad\n./src/a.ts:4:7: worse\n${dir}/src/a.ts:5: worst\n`, dir, "x"),
      "The project-wide check `npm run check` failed:\n  - No BAD: src/a.ts:3: bad\n  - No BAD: src/a.ts:4: worse\n  - No BAD: src/a.ts:5: worst");
    assert.equal(checkFinding(check, "node:internal/modules:1: boom", dir, "its command exited 1: boom"),
      'The project-wide check "No BAD" failed without naming a violation: its command exited 1: boom');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the runs read in order with their seconds", () => {
  assert.equal(projectChecksText([{ result: "failed", ms: 1000 }, { result: "passed", ms: 3240 }]),
    "the project-wide checks failed after 1 second, then passed after 3.2 seconds");
});

test("the SPA's code is its page and the code under web/, and only an address outside the allowed hosts is named", () => {
  assert.deepEqual(["web/index.html", "web/src/a.test.ts", "web/vite.config.ts", "src/a.ts", "web/README.md"].map(isSpaCode), [true, true, true, false, false]);
  assert.deepEqual(fullAddresses('ok\n"http://www.w3.org/2000/svg" "https://a.test/x"\n`wss://b.test`'),
    [{ line: 2, address: "https://a.test/x" }, { line: 3, address: "wss://b.test" }]);
});

test("the address check passes on the SPA as it is", () => {
  const root = join(import.meta.dirname, "..", "..");
  const files = execFileSync("git", ["ls-files", "web"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
  const r = spawnSync(process.execPath, ["scripts/spa-address-lint.ts", ...files], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});
