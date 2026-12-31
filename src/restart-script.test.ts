// #1324: `npm test` runs the restart script's own self-test, so a change that breaks the script fails CI.
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkRestartScript, RESTART_SCRIPT, SELFTEST_LIMIT_MS } from "./restart-script.ts";

test("the restart script passes its self-test", async () => {
  await checkRestartScript(RESTART_SCRIPT);
});

/** Runs the check on a script that holds `text`, and returns its failure's message, or null when it passes. */
async function failureOf(text: string, started?: (child: ChildProcess) => void): Promise<string | null> {
  const dir = mkdtempSync(join(tmpdir(), "restart-script-"));
  try {
    const script = join(dir, "script.mjs");
    writeFileSync(script, text);
    return await checkRestartScript(script, started).then(() => null, (e: Error) => e.message);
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
  // The test sends it: on Windows, Node reports no signal for a process that kills itself.
  assert.match(await failureOf(`setInterval(() => {}, 1000);`, (c) => { c.kill("SIGKILL"); }) ?? "passed", /SIGKILL/);
});

test("a self-test that never ends is stopped at the limit, and fails the check with what it printed so far", { timeout: 120_000 }, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let child: ChildProcess | undefined;
  // Not a `finally`: when the limit is broken, `failure` never settles, and only a hook still runs after the timeout.
  t.after(() => { child?.kill("SIGKILL"); });
  const printed = Promise.withResolvers<void>();
  const failure = failureOf(`console.log("watching Floor"); setInterval(() => {}, 1000);`, (c) => {
    child = c;
    c.stdout?.once("data", () => printed.resolve());
  });
  await Promise.race([printed.promise, failure]);
  t.mock.timers.tick(SELFTEST_LIMIT_MS - 1);
  assert.equal(child?.killed, false, "the check stopped the script before its limit");
  t.mock.timers.tick(1);
  const message = await failure;
  assert.match(message ?? "passed", /didn't end within 120 seconds/);
  assert.match(message ?? "passed", /^watching Floor$/m);
});
