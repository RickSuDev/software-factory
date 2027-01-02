// #1173: a cell call spawns its own Claude Code, whose stderr the SDK can't read, so runAgent keeps its tail for any crash.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { runAgent } from "./run.ts";

const CLI = `
import { createInterface } from "node:readline";
const raw = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
createInterface({ input: process.stdin }).on("line", (l) => { const m = JSON.parse(l);
  if (m.type === "control_request") raw({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: {} } });
  if (m.type !== "user") return;
  raw({ type: "assistant", uuid: crypto.randomUUID(), session_id: "s1", parent_tool_use_id: null, message: { id: "m1", role: "assistant", content: [{ type: "text", text: "Working on it" }], usage: { input_tokens: 5, output_tokens: 2 } } });
  setTimeout(() => { process.stderr.write("ENOSPC: no space left on device\\n"); process.exitCode = 1; process.stdin.destroy(); }, 200);
});`;

test("a call whose process crashes after its first message says what it wrote to stderr (#1173)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "crash-"));
  const cli = join(dir, "cli.mjs");
  writeFileSync(cli, CLI);
  const r = await runAgent({ prompt: "go", model: "claude-opus-5-5", effort: "low", cwd: dir, mode: "cell", signal: new AbortController().signal, interrupt: new AbortController().signal, backgroundRun: () => {} },
    ({ prompt, options }) => query({ prompt, options: { ...options, pathToClaudeCodeExecutable: cli } }));
  assert.equal(r.text, "Claude Code process exited with code 1. stderr: ENOSPC: no space left on device");
});

test("the stderr a crash names holds no part of a credential that lies across its cut (#1803)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "crash-"));
  const cli = join(dir, "cli.mjs");
  writeFileSync(cli, CLI.replace('"ENOSPC: no space left on device\\n"', '"ghp_" + "Q".repeat(36) + " " + "y".repeat(1980)'));
  const r = await runAgent({ prompt: "go", model: "claude-opus-5-5", effort: "low", cwd: dir, mode: "cell", signal: new AbortController().signal, interrupt: new AbortController().signal, backgroundRun: () => {} },
    ({ prompt, options }) => query({ prompt, options: { ...options, pathToClaudeCodeExecutable: cli } }));
  assert.equal(r.text, `Claude Code process exited with code 1. stderr: [removed] ${"y".repeat(1980)}`);
});
