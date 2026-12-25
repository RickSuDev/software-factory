// Step definitions for features/pbi-1128-keep-worker-start-lines.feature.
//
// The worker keeps its output through src/worker/tee-lines.ts's teeLines, which src/worker/process-output.ts sets on
// the process's stdout and stderr, both keeping into one list of lines. Here a worker is two fake streams, its stdout
// and its stderr, each teed with teeLines into one list with its default limits, as process-output.ts does. A line is
// printed as one write of the line and its newline, to stdout unless the scenario says otherwise, at the time a fake
// clock reads. "Its kept output" is that list, read once the lines are printed. The worker's lines are "line 1",
// "line 2" and so on, numbered in the order printed, a named line taking its place in the numbering.
//
// @ac-1 and @ac-4 run on PBI 960's running factory harness (features/steps/pbi-960.steps.ts): the fake board, the fake
// repo host with main's commits "0ld0001", "m3rge01" and "n3wer01", and the fake clock, its time "2026-12-19T12:00:00Z".
// The running factory runs "n3wer01", which it began running, and its worker started, at "2026-12-19T09:00:00Z". The
// worker's output the live evidence check reads is the kept output of the worker above. PBI 960's steps put the item
// in place, pass CI on main, run the check, and read the item's state and its issue's comments.
// A line before a named one is printed a millisecond after the one before it, from when the worker started. The named
// line is printed at the time the scenario names, and each line after it a millisecond after the one before it.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { OutputLine } from "../../src/scheduler/live-evidence.ts";
import { teeLines } from "../../src/worker/tee-lines.ts";
import { long } from "./pbi-8.steps.ts";
import { mine, setUpRunningFactory } from "./pbi-960.steps.ts";

const STARTED = "2026-12-19T09:00:00Z";
const RUNS = "n3wer01";

type Worker = {
  stdout: NodeJS.WriteStream;
  stderr: NodeJS.WriteStream;
  lines: OutputLine[];
  /** The fake clock the worker's lines are printed at. */
  at: Date;
  /** How many lines it has printed. */
  printed: number;
  /** How many writes each of its streams received. */
  writes: { stdout: number; stderr: number };
  /** Its kept output, as read by the When. */
  kept?: string[];
  /** How many of the kept output's first lines a Then has checked. */
  checked?: number;
};

type World = { pbi1128?: Worker; holdsItemIn?: unknown };

function fakeStream(onWrite: () => void): NodeJS.WriteStream {
  return {
    write: () => {
      onWrite();
      return true;
    },
  } as unknown as NodeJS.WriteStream;
}

function newWorker(start: Date): Worker {
  const writes = { stdout: 0, stderr: 0 };
  const w: Worker = {
    stdout: fakeStream(() => writes.stdout++),
    stderr: fakeStream(() => writes.stderr++),
    lines: [],
    at: start,
    printed: 0,
    writes,
  };
  teeLines(w.stdout, w.lines, () => w.at);
  teeLines(w.stderr, w.lines, () => w.at);
  return w;
}

function worker(world: object): Worker {
  const w = (world as World).pbi1128;
  assert.ok(w, "the worker isn't set up");
  return w;
}

/** Prints `text` as the worker's next line at `at`, to stderr when `toStderr`. */
function print(w: Worker, text: string, at: Date, toStderr = false): void {
  w.at = at;
  w.printed++;
  (toStderr ? w.stderr : w.stdout).write(`${text}\n`);
}

/** Prints the worker's next `n` numbered lines, each a millisecond after `from`, then after the one before it. */
function printNumbered(w: Worker, n: number, from: Date, alternate = false): void {
  let t = from.getTime();
  for (let i = 0; i < n; i++) {
    const k = w.printed + 1;
    t += 1;
    print(w, `line ${k}`, new Date(t), alternate && k % 2 === 0);
  }
}

const num = (s: string) => Number(s.replace(/,/g, ""));

Before({ tags: "@pbi-1128", ...long }, async function ({ pickle }) {
  const ac = (t: string) => pickle.tags.some((x) => x.name === t);
  const start = new Date(STARTED);
  (this as World).pbi1128 = newWorker(start);
  if (ac("@ac-1") || ac("@ac-4")) {
    await setUpRunningFactory(this);
    const m = mine(this);
    m.factory.ran.push({ sha: RUNS, since: start, until: null });
    m.factory.workerStarted = start;
    // The running factory's worker output is this worker's kept output.
    m.factory.lines = (this as World).pbi1128!.lines;
  }
});

After({ tags: "@pbi-1128" }, function () {
  const w = this as World;
  delete w.pbi1128;
  delete w.holdsItemIn;
});

// ---- the worker's output, for the live evidence check ----

Given(/^the worker printed "([^"]*)" as its (\d+)(?:st|nd|rd|th) line at "([^"]*)"$/, function (text: string, nth: string, at: string) {
  const w = worker(this);
  const n = Number(nth);
  assert.equal(w.printed, 0, "the worker has already printed lines");
  const when = new Date(at);
  printNumbered(w, n - 1, new Date(STARTED));
  assert.ok(w.at < when, `the worker's first ${n - 1} lines were printed after ${at}`);
  print(w, text, when);
  assert.equal(w.printed, n);
});

Given(/^the worker has since printed ([\d,]+) more lines$/, function (count: string) {
  const w = worker(this);
  assert.ok(w.printed > 0, "the worker hasn't printed a line yet");
  printNumbered(w, num(count), w.at);
});

Given(/^the worker has printed ([\d,]+) lines, none of them "([^"]*)"$/, function (count: string, text: string) {
  const w = worker(this);
  printNumbered(w, num(count), new Date(STARTED));
  assert.ok(!w.lines.some((l) => l.text.includes(text)), `the worker printed "${text}"`);
});

// ---- a worker's kept output ----

Given(/^a worker that has printed ([\d,]+) lines?$/, function (count: string) {
  const w = worker(this);
  printNumbered(w, num(count), new Date(STARTED));
  assert.equal(w.printed, num(count), `the worker printed ${w.printed} lines, not ${num(count)}`);
  assert.ok(w.lines.length > 0, "the worker kept no lines");
});

Given(/^a worker that has printed ([\d,]+) lines, the odd-numbered ones to stdout and the even-numbered ones to stderr$/, function (count: string) {
  const w = worker(this);
  const n = num(count);
  printNumbered(w, n, new Date(STARTED), true);
  assert.equal(w.printed, n, `the worker printed ${w.printed} lines, not ${n}`);
  assert.equal(w.writes.stdout, Math.ceil(n / 2), "stdout didn't get the odd-numbered lines");
  assert.equal(w.writes.stderr, Math.floor(n / 2), "stderr didn't get the even-numbered lines");
});

When("its kept output is read", function () {
  const w = worker(this);
  assert.ok(w.printed > 0, "the worker hasn't printed a line");
  w.kept = w.lines.map((l) => l.text);
  for (const l of w.lines) {
    assert.ok(l.text, "a kept line has no text");
    assert.ok(l.at instanceof Date, `kept line "${l.text}" has no time`);
  }
});

function kept(world: object): string[] {
  const k = worker(world).kept;
  assert.ok(k, "the worker's kept output wasn't read");
  return k;
}

const lineNo = (s: string) => {
  const m = /^line (\d+)$/.exec(s);
  assert.ok(m, `"${s}" isn't a numbered line`);
  return Number(m[1]);
};

/** Asserts `got` is the numbered lines from `first` to `last`, in order. */
function assertRun(got: string[], first: string, last: string, what: string): void {
  const a = lineNo(first);
  const b = lineNo(last);
  const want = Array.from({ length: b - a + 1 }, (_, i) => `line ${a + i}`);
  assert.equal(got.length, want.length, `${what} has ${got.length} lines, not ${want.length}`);
  const at = got.findIndex((l, i) => l !== want[i]);
  assert.equal(at, -1, `${what}'s line ${at + 1} is "${got[at]}", not "${want[at]}"`);
}

Then(/^it holds ([\d,]+) lines?$/, function (count: string) {
  const k = kept(this);
  assert.equal(k.length, num(count), `the kept output holds ${k.length} lines, not ${num(count)}`);
});

Then(/^its first ([\d,]+) lines are "([^"]*)" to "([^"]*)" in order$/, function (count: string, first: string, last: string) {
  const n = num(count);
  const k = kept(this);
  assert.ok(k.length >= n, `the kept output holds only ${k.length} lines`);
  assertRun(k.slice(0, n), first, last, `its first ${count} lines`);
  worker(this).checked = n;
});

Then(/^its next ([\d,]+) lines are "([^"]*)" to "([^"]*)" in order$/, function (count: string, first: string, last: string) {
  const k = kept(this);
  // "Next" follows the first lines the step before checked.
  const start = worker(this).checked;
  assert.ok(start !== undefined, "no step before checked the kept output's first lines");
  assertRun(k.slice(start, start + num(count)), first, last, `its next ${count} lines`);
});

Then("they are {string} to {string} in order", function (first: string, last: string) {
  assertRun(kept(this), first, last, "the kept output");
});

Then("no line in it appears twice", function () {
  const k = kept(this);
  const seen = new Set<string>();
  for (const l of k) {
    assert.ok(!seen.has(l), `"${l}" appears twice in the kept output`);
    seen.add(l);
  }
});

Then("it holds {string}", function (line: string) {
  assert.ok(kept(this).includes(line), `the kept output doesn't hold "${line}"`);
});

Then("it doesn't hold {string}", function (line: string) {
  assert.ok(!kept(this).includes(line), `the kept output holds "${line}"`);
});

Then("it is {string}", function (line: string) {
  assert.deepEqual(kept(this), [line]);
});
