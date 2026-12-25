import assert from "node:assert/strict";
import { test } from "node:test";
import { checkGitProcessLimit, countedGitProcesses, parseGitLog, type GitStart } from "./git-processes.ts";

const line = (at: number, left: string, scenario: string, ...args: string[]) => [String(at), left, scenario, "", "/tmp/r/work", ...args].join("\x1f");
const start = (at: number, scenario: string | null, ...args: string[]): GitStart => ({ at, leftRunningBy: null, scenario, byGit: false, cwd: "/tmp/r/work", args });
const window = { scenario: "Green once", start: 100, end: 200 };

test("a log line gives the time, the left-running marker, the scenario the process came from and its arguments", () => {
  const text = `${line(150, "", "Green once", "status", "--short")}\n${line(160, "Leaves git running", "Leaves git running", "--version")}\n`;
  assert.deepEqual(parseGitLog(text), [
    { at: 150, leftRunningBy: null, scenario: "Green once", byGit: false, cwd: "/tmp/r/work", args: ["status", "--short"] },
    { at: 160, leftRunningBy: "Leaves git running", scenario: "Leaves git running", byGit: false, cwd: "/tmp/r/work", args: ["--version"] },
  ]);
});

test("a log line marked as started by another git process reads as byGit", () => {
  const text = [String(150), "", "Green once", "1", "/tmp/r/work", "maintenance", "run", "--auto"].join("\x1f");
  assert.deepEqual(parseGitLog(text), [{ at: 150, leftRunningBy: null, scenario: "Green once", byGit: true, cwd: "/tmp/r/work", args: ["maintenance", "run", "--auto"] }]);
});

test("a git process that another git process started isn't counted, even the scenario's own within the window", () => {
  const starts = [start(120, "Green once", "commit"), { ...start(125, "Green once", "maintenance", "run", "--auto"), byGit: true }, start(140, "Green once", "push")];
  assert.deepEqual(countedGitProcesses(starts, window).map((s) => s.args[0]), ["commit", "push"]);
});

test("a log line with no directory reads as a null cwd", () => {
  assert.equal(parseGitLog([String(150), "", "A", "", "", "status"].join("\x1f"))[0].cwd, null);
});

test("given the scenario's directories, a git process run outside them isn't counted, even one carrying the scenario's name", () => {
  const starts = [
    start(120, "Green once", "commit"),
    { ...start(130, "Green once", "push"), cwd: "/tmp/other/work" },
    { ...start(135, "Green once", "status"), cwd: "/tmp/rest" },
    { ...start(140, "Green once", "fetch"), cwd: "/tmp/r" },
    { ...start(145, null, "diff"), cwd: null },
  ];
  assert.deepEqual(countedGitProcesses(starts, { ...window, dirs: ["/tmp/r"] }).map((s) => s.args[0]), ["commit", "fetch"]);
});

test("given other scenarios' directories, a git process run in one isn't counted, but one run anywhere else or in no known directory is", () => {
  const starts = [
    start(120, "Green once", "commit"),
    { ...start(125, "Green once", "status"), cwd: "/tmp/other" },
    { ...start(130, "Green once", "fetch"), cwd: "/tmp/other/work" },
    { ...start(135, null, "worktree", "add"), cwd: "/tmp/factory-base-abc" },
    { ...start(140, null, "diff"), cwd: null },
    { ...start(145, "Green once", "push"), cwd: "/tmp/otherwise" },
  ];
  assert.deepEqual(countedGitProcesses(starts, { ...window, othersDirs: ["/tmp/other"] }).map((s) => s.args[0]), ["commit", "worktree", "diff", "push"]);
});

test("without the scenario's directories, a git process is counted wherever it ran", () => {
  assert.equal(countedGitProcesses([{ ...start(150, "Green once", "status"), cwd: "/elsewhere" }], window).length, 1);
});

test("an argument with spaces in it stays one argument", () => {
  assert.deepEqual(parseGitLog(line(150, "", "A", "commit", "-m", "two words"))[0].args, ["commit", "-m", "two words"]);
});

test("a git process that another scenario's process started isn't counted, even within the window", () => {
  const starts = [start(120, "Green once", "status"), start(130, "Leaves git running", "--version"), start(140, "Green once", "push")];
  assert.deepEqual(countedGitProcesses(starts, window).map((s) => s.args[0]), ["status", "push"]);
});

test("a git process outside the window isn't counted, even the scenario's own", () => {
  const starts = [start(99, "Green once", "a"), start(100, "Green once", "b"), start(200, "Green once", "c"), start(201, "Green once", "d")];
  assert.deepEqual(countedGitProcesses(starts, window).map((s) => s.args[0]), ["b", "c"]);
});

test("a git process whose scenario wasn't passed on, such as one a cleaned environment started, is counted within the window", () => {
  assert.equal(countedGitProcesses([start(150, null, "status")], window).length, 1);
});

test("counting the same starts in any order gives them in the order they started", () => {
  const starts = [start(150, "Green once", "b"), start(120, "Green once", "a")];
  assert.deepEqual(countedGitProcesses(starts, window).map((s) => s.args[0]), ["a", "b"]);
});

test("a count within its limit passes", () => {
  assert.doesNotThrow(() => checkGitProcessLimit("A", [start(1, "A", "status")], 1));
});

test("a count one over its limit fails, saying the count and the limit and listing each process with its arguments", () => {
  const counted = [start(1, "A", "status", "--short"), start(2, "A", "commit", "--allow-empty", "-m", "two words")];
  assert.throws(
    () => checkGitProcessLimit("A", counted, 1),
    (e: Error) => {
      assert.match(e.message, /"A" counted 2 git processes, more than its limit of 1/);
      const listed = e.message.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("git "));
      assert.deepEqual(listed, ["git status --short", 'git commit --allow-empty -m "two words"']);
      return true;
    },
  );
});
