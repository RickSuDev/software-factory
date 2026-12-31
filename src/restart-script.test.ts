// #1324: `npm test` runs the restart script's own self-test, so a change that breaks the script fails CI.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkRestartScript, RESTART_SCRIPT } from "./restart-script.ts";

test("the restart script passes its self-test", async () => {
  await checkRestartScript(RESTART_SCRIPT);
});

/** Runs the check on a script that holds `text`, and returns its failure's message, or null when it passes. */
async function failureOf(text: string): Promise<string | null> {
  const dir = mkdtempSync(join(tmpdir(), "restart-script-"));
  try {
    const script = join(dir, "script.mjs");
    writeFileSync(script, text);
    return await checkRestartScript(script).then(() => null, (e: Error) => e.message);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the check starts the script with --selftest alone, and passes when it ends with success", async () => {
  assert.equal(await failureOf(`process.exitCode = process.argv.slice(2).join(" ") === "--selftest" ? 0 : 1;`), null);
});

test("a failed self-test fails the check with its exit code and all it printed, on both streams", async () => {
  const message = await failureOf(`console.log("selftest passed"); console.error(" got: apples\\nwant: pears"); process.exitCode = 3;`);
  assert.match(message ?? "passed", /exit code 3/);
  assert.match(message ?? "passed", /^selftest passed$/m);
  assert.match(message ?? "passed", /^ got: apples\nwant: pears$/m);
});

test("a self-test ended by a signal fails the check, which names the signal", async () => {
  assert.match(await failureOf(`process.kill(process.pid, "SIGKILL"); setInterval(() => {}, 1000);`) ?? "passed", /SIGKILL/);
});
