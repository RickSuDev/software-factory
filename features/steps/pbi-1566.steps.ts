// Step definitions for features/pbi-1566-watch-floor-sets-priority-by-board-entry.feature. The scenarios of
// features/pbi-1648-watch-floor-priority-costs-few-points.feature use them too, with those in pbi-1648.steps.ts.
//
// The command scenarios run the real .claude/skills/watch-floor/watch-floor.mjs with a stand-in `gh` first on PATH,
// features/fixtures/pbi-1566-stand-in-gh.ts, which holds the board and records every call.
//
// FLOOR_URL names a stand-in Floor on a port of this scenario's own. A run that asks it for anything has started
// watching the Floor, which never ends, so the step kills the run and records it as watching. Such a run neither
// succeeded nor ended with an error.
//
// "The watch-floor command's error" is the message the run printed, without a stack trace, whose line numbers could
// pass for an issue or a priority.
//
// The skill's "Set" step is the numbered step of .claude/skills/watch-floor/SKILL.md that starts "**Set.**".
import { After, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { Board, Call, Entry } from "../fixtures/pbi-1566-stand-in-gh.ts";

export const SKILL_DIR = join(process.cwd(), ".claude", "skills", "watch-floor");
const STAND_IN = join(process.cwd(), "features", "fixtures", "pbi-1566-stand-in-gh.ts");

type Run = { status: number | null; signal: string | null; watching: boolean; stdout: string; stderr: string };
type Ctx = { board?: Board; dir?: string; child?: ChildProcess; run?: Run; skill?: string; setStep?: string };

export function ctx(world: object): Ctx {
  const w = world as { pbi1566?: Ctx };
  return (w.pbi1566 ??= {});
}

After({ tags: "@pbi-1566 or @pbi-1648" }, async function () {
  const { child, dir } = ctx(this);
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  }
  if (dir) rmSync(dir, { recursive: true, force: true });
});

// ---- The stand-in gh -----------------------------------------------------------------------------------------------

export function boardOf(world: object): Board {
  const b = ctx(world).board;
  assert.ok(b, "the scenario set up no board");
  return b;
}

/** Sets the scenario's board up, once it has checked that each entry is one a board could hold. */
export function holds(world: object, entries: Entry[]): void {
  assert.equal(ctx(world).board, undefined, "the scenario already set up a board");
  for (const e of entries) {
    const shown = JSON.stringify(e);
    assert.ok(Number.isInteger(e.issue) && e.issue > 0, `a board entry needs an issue number: ${shown}`);
    assert.ok(e.entry, `a board entry needs an ID: ${shown}`);
    assert.ok(e.priority === null || /^[1-5]$/.test(e.priority), `a board entry's priority is 1 to 5, or none: ${shown}`);
  }
  ctx(world).board = { entries };
}

Given("a stand-in gh whose board lists issue {int} as entry {string} with priority {string}", function (issue: number, entry: string, priority: string) {
  holds(this, [{ issue, entry, priority }]);
});

Given("a stand-in gh whose board lists issue {int} as entry {string} with no priority", function (issue: number, entry: string) {
  holds(this, [{ issue, entry, priority: null }]);
});

Given("a stand-in gh whose board lists these issues:", function (table: DataTable) {
  holds(this, table.hashes().map((r) => ({ issue: Number(r["issue"]), entry: r["entry"]!, priority: r["priority"]! })));
});

Given("a stand-in gh whose board lists no issues", function () {
  holds(this, []);
});

Given("the stand-in gh's board lists {int} other issues before issue {int}", function (count: number, issue: number) {
  const b = boardOf(this);
  const at = b.entries.findIndex((e) => e.issue === issue);
  assert.ok(at >= 0, `the board doesn't list issue ${issue}`);
  b.entries.splice(at, 0, ...Array.from({ length: count }, (_, i) => ({ issue: 1000 + i, entry: `E${1000 + i}`, priority: "3" })));
});

function sticks(world: object, issue: number, priority: string | null): void {
  const b = boardOf(world);
  assert.equal(b.entries.find((e) => e.issue === issue)?.priority, priority, `issue ${issue} should show that priority from the start`);
  assert.equal(issue, 7, "the stand-in gh holds only issue 7's priority");
  b.stuck = { priority };
}

Given("the stand-in gh accepts each edit but goes on showing issue {int} with priority {string}", function (issue: number, priority: string) {
  sticks(this, issue, priority);
});

Given("the stand-in gh accepts each edit but goes on showing issue {int} with no priority", function (issue: number) {
  sticks(this, issue, null);
});

// ---- The command ---------------------------------------------------------------------------------------------------

When("the watch-floor command {string} runs", async function (line: string) {
  // Windows passes over a shell script named gh and runs the machine's own gh.exe, which would edit the real board.
  if (process.platform === "win32") return "skipped";
  const c = ctx(this);
  const dir = (c.dir = mkdtempSync(join(tmpdir(), "pbi-1566-")));
  writeFileSync(join(dir, "board.json"), JSON.stringify(boardOf(this)));
  writeFileSync(join(dir, "gh"), `#!/bin/sh\nexec "${process.execPath}" "${STAND_IN}" "$@"\n`);
  chmodSync(join(dir, "gh"), 0o755);

  let watching = false;
  const floor = createServer((_req, res) => {
    watching = true;
    c.child?.kill("SIGKILL");
    res.destroy();
  });
  floor.listen(0, "127.0.0.1");
  await once(floor, "listening");
  try {
    const child = (c.child = spawn(process.execPath, [join(SKILL_DIR, "watch-floor.mjs"), ...line.split(" ")], {
      env: {
        ...process.env,
        PATH: `${dir}${delimiter}${process.env["PATH"] ?? ""}`,
        PBI1566_DIR: dir,
        FLOOR_URL: `http://127.0.0.1:${(floor.address() as AddressInfo).port}`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    }));
    let stdout = "";
    let stderr = "";
    child.stdout!.setEncoding("utf8").on("data", (d: string) => (stdout += d));
    child.stderr!.setEncoding("utf8").on("data", (d: string) => (stderr += d));
    const [status, signal] = (await once(child, "close")) as [number | null, string | null];
    c.run = { status, signal, watching, stdout, stderr };
  } finally {
    floor.closeAllConnections();
    floor.close();
  }
});

function ran(world: object): Run {
  const r = ctx(world).run;
  assert.ok(r, "the watch-floor command didn't run");
  return r;
}

export function calls(world: object): Call[] {
  const file = join(ctx(world).dir!, "calls.ndjson");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Call);
}

/** What the run did, for a failed assertion's message. */
export function story(world: object): string {
  const r = ran(world);
  const end = r.watching ? "it started watching the Floor" : `it exited with ${r.status ?? r.signal}`;
  const asked = calls(world).map((c) => `  gh ${c.args.join(" ")}`).join("\n") || "  nothing";
  return `${end}\nit asked gh:\n${asked}\nstdout: ${r.stdout}\nstderr: ${r.stderr}`;
}

const edits = (world: object) => calls(world).flatMap((c) => (c.edit ? [c.edit] : []));

Then("the stand-in gh was asked to set the Priority field of entry {string} to the option named {string}", function (entry: string, option: string) {
  assert.ok(
    edits(this).some((e) => e.entry === entry && e.field === "Priority" && e.option === option),
    `gh should have been asked to set ${entry}'s Priority to ${option}; ${story(this)}`,
  );
});

Then("the stand-in gh was never asked to find a board entry by issue URL", function () {
  const byUrl = calls(this).filter((c) => c.args.some((a) => /^--url\b/.test(a) || /github\.com\/\S+\/issues\/\d+/.test(a)));
  assert.deepEqual(byUrl.map((c) => c.args.join(" ")), [], "gh should never be asked for a board entry by issue URL");
});

/** Whether a call asks for an edit, one the stand-in refused included. */
const asksToEdit = (c: Call) => c.edit !== undefined || /^item-(edit|add|delete|archive|create)$/.test(c.args[1] ?? "") || c.args.some((a) => /\bmutation\b/.test(a));

Then("the stand-in gh was asked to edit no entry other than {string}", function (entry: string) {
  const others = calls(this).filter((c) => asksToEdit(c) && c.edit?.entry !== entry);
  assert.deepEqual(others.map((c) => c.args.join(" ")), [], `gh should have been asked to edit only ${entry}`);
});

Then("the stand-in gh was asked to edit no entry", function () {
  assert.deepEqual(calls(this).filter(asksToEdit).map((c) => c.args.join(" ")), [], "gh should have been asked to edit nothing");
});

Then("the watch-floor command succeeds", function () {
  const r = ran(this);
  assert.ok(!r.watching && r.status === 0, `the command should succeed; ${story(this)}`);
});

Then("the watch-floor command ends with an error", function () {
  const r = ran(this);
  assert.ok(!r.watching && r.status !== null && r.status !== 0, `the command should end with an error; ${story(this)}`);
});

/** The run's error message: an uncaught error's own message, or all it printed on stderr when there is none. */
export function errorMessage(world: object): string {
  const { stderr } = ran(world);
  const thrown = /^(?:Uncaught )?\w*Error(?: \[\w+\])?: ([\s\S]*?)(?=\n\s+at |\n\nNode\.js v|(?![\s\S]))/m.exec(stderr);
  return thrown?.[1] ?? stderr;
}

Then("the watch-floor command's error names issue {int}", function (issue: number) {
  const m = errorMessage(this);
  assert.match(m, new RegExp(`(?:#|\\b(?:issue|item|bug)\\s+#?)${issue}\\b`, "i"), `the error should name issue ${issue}; ${story(this)}`);
});

Then("the watch-floor command's error says it read priority {string}", function (priority: string) {
  const m = errorMessage(this);
  // The scenarios ask for priority 1, so another priority in the message is the one read.
  assert.match(m, /\b(?:priority|reads?|shows?)\b/i, `the error should speak of the priority it read; ${story(this)}`);
  assert.match(m, new RegExp(`(?<![#\\w.])${priority}(?![\\w])`), `the error should say it read priority ${priority}; ${story(this)}`);
});

Then("the watch-floor command's error says it read no priority", function () {
  const m = errorMessage(this);
  assert.match(m, /\bno priority\b|\bpriority\b.*\b(?:none|unset|empty)\b|\b(?:reads?|shows?)\b.*\b(?:none|nothing)\b/i,
    `the error should say it read no priority; ${story(this)}`);
});

// ---- SKILL.md ------------------------------------------------------------------------------------------------------

Given("the text of the watch-floor skill", function () {
  const skill = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8");
  assert.ok(skill.trim(), "SKILL.md is empty");
  ctx(this).skill = skill;
});

When("its \"Set\" step is read", function () {
  const c = ctx(this);
  // From "2. **Set.**" to the next numbered step, or to the next text that isn't indented under it.
  c.setStep = /^\d+\. \*\*Set\.\*\*.*(?:\n(?:[ \t]+.*|(?=\n)))*/m.exec(c.skill ?? "")?.[0];
  assert.ok(c.setStep, 'SKILL.md has no numbered step "**Set.**"');
});

function setStep(world: object): string {
  const s = ctx(world).setStep;
  assert.ok(s, 'the "Set" step wasn\'t read');
  return s;
}

Then(
  "the \"Set\" step calls the watch-floor script's {string} command with the issue's number and its new priority",
  function (option: string) {
    const s = setStep(this);
    assert.match(s, new RegExp(`node \\.claude/skills/watch-floor/watch-floor\\.mjs ${option} <(?:n|number|issue[^>]*)> <(?:new|priority|new[ -]priority)>`),
      `the "Set" step should call the script's ${option} command: ${s}`);
  },
);

Then("the \"Set\" step doesn't have gh find the board entry by issue URL", function () {
  const s = setStep(this);
  assert.doesNotMatch(s, /--url\b|github\.com\/\S+\/issues\//, `the "Set" step shouldn't look the entry up by issue URL: ${s}`);
});

Then("the \"Set\" step says to go on to the comment only when the {string} command succeeds", function (_option: string) {
  const s = setStep(this);
  const says = s.split(/(?<=[.!?:;])\s+/).some((x) =>
    /\bcomment\b|\bstep 3\b/i.test(x) && /\bonly\b|\buntil\b|\bunless\b|\bnever\b|\bdon't\b|\bno comment\b/i.test(x)
    && /\bsucce|\bfail|\berror|\bexits?\b/i.test(x));
  assert.ok(says, `the "Set" step should say to comment only when the command succeeds: ${s}`);
});
