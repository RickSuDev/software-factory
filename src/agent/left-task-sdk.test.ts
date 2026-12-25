// #1173: runAgent through the real SDK against a stand-in Claude Code, with no model, so a fake query's controls can't
// hide how the pinned SDK drops a control request once it has closed the CLI's stdin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { runAgent, type InterruptLimits } from "./run.ts";

// As Claude Code 2.1.318 does, it reports `idle` after a result even while a background Bash task runs, and it stays up
// after its stdin closes while that task runs. MODE `own` ends its turn on its own; `refuse` never ends its turn and
// answers stop_task with an error; `wake` ends one turn, then its task ends and a second turn runs `git commit`.
const CLI = `
import { createInterface } from "node:readline"; import { appendFileSync } from "node:fs";
const { MODE, LOG } = process.env; let task = false, over = false;
const raw = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
const out = (m) => raw({ ...m, uuid: crypto.randomUUID(), session_id: "s1" });
const sys = (subtype, m) => out({ type: "system", subtype, ...m });
const bash = (id, command) => out({ type: "assistant", parent_tool_use_id: null, message: { id: "m" + id, role: "assistant", content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } });
const end = (ok) => { if (over) return; over = true;
  out({ type: "result", subtype: ok ? "success" : "error_during_execution", is_error: !ok, result: "done", errors: ["interrupted"], modelUsage: { m: { costUSD: 0.42, inputTokens: 100, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 7 } }, permission_denials: [] });
  setTimeout(() => sys("session_state_changed", { state: "idle" }), 100); };
setInterval(() => appendFileSync(LOG, Date.now() + " " + (task ? "task running" : "agent running") + "\\n"), 100);
const rl = createInterface({ input: process.stdin });
rl.on("close", () => { if (!task && MODE !== "wake") process.exit(0); });
rl.on("line", (l) => { const m = JSON.parse(l), r = m.request;
  if (m.type === "user") { task = true; sys("session_state_changed", { state: "running" }); bash("t1", "tail -f test.log");
    sys("task_started", { task_id: "b1", tool_use_id: "t1", description: "Wait" });
    if (MODE !== "refuse") setTimeout(end, 100, true);
    if (MODE === "wake") setTimeout(() => { task = false; sys("task_notification", { task_id: "b1", status: "completed" }); bash("t2", "git commit"); }, 500);
    return; }
  if (m.type !== "control_request") return;
  const no = r.subtype === "stop_task" && MODE === "refuse";
  raw({ type: "control_response", response: { subtype: no ? "error" : "success", error: "refused", request_id: m.request_id, response: {} } });
  if (r.subtype === "interrupt") end(false);
  if (r.subtype === "stop_task" && !no) { task = false; sys("task_notification", { task_id: "b1", status: "stopped" }); }
});`;

const LIMITS: InterruptLimits = { turnMs: 1500, stopMs: 1000, closeMs: 1000, termMs: 1000 };

async function interruptedCall(MODE: string) {
  const dir = mkdtempSync(join(tmpdir(), "left-task-"));
  const cli = join(dir, "cli.mjs"), LOG = join(dir, "log");
  writeFileSync(cli, CLI);
  writeFileSync(LOG, "");
  const hard = new AbortController(), interrupt = new AbortController();
  const ran = runAgent({ prompt: "go", model: "claude-opus-5-5", effort: "low", cwd: dir, mode: "cell", signal: hard.signal, interrupt: interrupt.signal, backgroundRun: () => {} },
    ({ prompt, options }) => query({ prompt, options: { ...options, pathToClaudeCodeExecutable: cli, env: { ...process.env, MODE, LOG } } }), LIMITS);
  await new Promise((r) => setTimeout(r, 2000));
  interrupt.abort();
  const r = await Promise.race([ran, new Promise<null>((res) => setTimeout(res, 10_000, null))]);
  const at = Date.now();
  await new Promise((res) => setTimeout(res, 1000));
  hard.abort();
  await ran;
  return { r, after: readFileSync(LOG, "utf8").trim().split("\n").filter((l) => Number(l.split(" ")[0]) > at) };
}

test("a turn that ended on its own, then interrupted, returns past its left task, which is gone, with its result's cost and session (#1173)", async () => {
  const { r, after } = await interruptedCall("own");
  assert.ok(r, "the call was still waiting 10 s after the interrupt");
  assert.deepEqual(r.stoppedTasks, ["tail -f test.log"]);
  assert.equal(r.costUsd, 0.42);
  assert.equal(r.sessionId, "s1");
  assert.deepEqual(after, []);
});

test("a left task whose stop fails is no longer running when the call returns (#1173)", async () => {
  const { r, after } = await interruptedCall("refuse");
  assert.ok(r);
  assert.deepEqual(after, []);
});

test("a call interrupted in a later turn says it was interrupted, and its agent is gone when it returns (#1173)", async () => {
  const { r, after } = await interruptedCall("wake");
  assert.equal(r?.ok, false, "the call returned the first turn's success, so the next call gets no interruptedNote");
  assert.deepEqual(after, []);
});
