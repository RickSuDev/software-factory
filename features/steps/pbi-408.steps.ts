// Step definitions for features/pbi-408-dod-line-4-says-what-the-diff-holds.feature.
//
// "The factory reads this repo's .factory/dod.md" is PBI 229's step: it loads this repo's own file through loadPolicy,
// as the cell does, and keeps the policy in PBI 229's context, which the Thens here read.
//
// "Its copy on `main`" is the file as main had it before this item changed it: at the parent of the commit that first
// added this item's feature file. On the item's branch that's the main the item branched from, and once the item has
// merged it's still main before the change, where origin/main itself would then hold the new line. With no such commit
// in the history, it's origin/main's copy.
//
// The judge's scenarios run PBI 382's harness from Green, PBI 18's engine with a fake shell and a fake judge, with this
// repo's own .factory/dod.md as the run's Definition of Done. "Every Definition of Done line's command passes" has the
// fake shell answer each `run:` command of that file with exit 0, and the shell's log says what the cell ran. PBI 229's
// "the cell checks the Definition of Done at Green", "Definition of Done line {int} passes with the reason" and
// "Definition of Done line {int} fails", and PBI 382's judge steps, read that harness once its context is started here.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseCriteria, type Criterion, type Policy } from "../../src/policy/policy.ts";
import { pbi382 } from "./pbi-382.steps.ts";

const repo = process.cwd();
const FEATURE = "features/pbi-408-dod-line-4-says-what-the-diff-holds.feature";

type Ctx = {
  /** The file compared with main: its path, its lines here and on main. */
  path: string | null;
  here: string[];
  main: string[];
};

function mine(world: object): Ctx {
  const w = world as { pbi408?: Ctx };
  w.pbi408 ??= { path: null, here: [], main: [] };
  return w.pbi408;
}

/** The Definition of Done PBI 229's "the factory reads this repo's" step loaded. */
function policy(world: object): Policy {
  const p = (world as { pbi229?: { policy: Policy | null } }).pbi229?.policy;
  assert.ok(p, "the factory hasn't read this repo's Definition of Done");
  return p;
}

function line(world: object, n: number): Criterion {
  const l = policy(world).criteria.find((x) => x.index === n);
  assert.ok(l, `the Definition of Done has no line ${n}`);
  return l;
}

const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** The commit whose copy of a file is main's before this item: the parent of the commit that first added the feature. */
function mainBefore(): string {
  try {
    const added = git("log", "--diff-filter=A", "--format=%H", "--", FEATURE).trim().split("\n").filter(Boolean).at(-1);
    if (added) return `${added}^`;
  } catch {
    // No history to read: fall back to origin/main.
  }
  return "origin/main";
}

// ---- Then: the lines of this repo's Definition of Done ----

Then("Definition of Done line {int} reads {string}", function (n: number, text: string) {
  const l = line(this, n);
  assert.equal(l.text, text, `Definition of Done line ${n} reads "${l.text}"`);
});

Then("no Definition of Done line reads {string}", function (text: string) {
  const hits = policy(this).criteria.filter((x) => x.text === text || x.text.includes(text));
  assert.deepEqual(hits.map((x) => x.index), [], `Definition of Done line ${hits.map((x) => x.index).join(", ")} still reads "${text}"`);
});

Then("the Definition of Done has at least {int} lines", function (n: number) {
  const lines = policy(this).criteria;
  assert.ok(lines.length >= n, `the Definition of Done has ${lines.length} lines:\n${lines.map((x) => `${x.index}. ${x.text}`).join("\n")}`);
});

// PBI 229 owns "Definition of Done line 1 still has the command {string}".
Then("Definition of Done line 2 still has the command {string}", function (command: string) {
  assert.equal(line(this, 2).run, command);
});

Then("Definition of Done line {int} has no command", function (n: number) {
  const l = line(this, n);
  assert.equal(l.run, null, `Definition of Done line ${n} has the command "${l.run}"`);
});

Then("Definition of Done line {int} names no CI check", function (n: number) {
  const l = line(this, n);
  assert.equal(l.ci ?? null, null, `Definition of Done line ${n} names the CI check "${l.ci}"`);
});

// ---- Comparing the file with main ----

When("this repo's {string} is compared with its copy on `main`", function (path: string) {
  const c = mine(this);
  assert.ok(existsSync(join(repo, path)), `this repo has no ${path}`);
  c.path = path;
  c.here = readFileSync(join(repo, path), "utf8").split(/\r?\n/);
  c.main = git("show", `${mainBefore()}:${path}`).split(/\r?\n/);
});

/**
 * A line diff of main's copy against the file here. Each change is a run of main's lines (from 0) that the file no
 * longer holds, and the lines here (from 0) that stand in their place. Lines a later item only added, with none of
 * main's lines gone, aren't a change of a line main had, so they're left out.
 */
type Change = { removed: number[]; added: number[] };

function changes(c: Ctx): Change[] {
  assert.ok(c.path, "the file wasn't compared with main");
  const a = c.main;
  const b = c.here;
  // Longest common subsequence, filled from the end.
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: Change[] = [];
  let cur: Change = { removed: [], added: [] };
  const flush = () => {
    if (cur.removed.length) out.push(cur);
    cur = { removed: [], added: [] };
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      flush();
      i++;
      j++;
    } else if (j < b.length && (i >= a.length || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) cur.added.push(j++);
    else cur.removed.push(i++);
  }
  flush();
  return out;
}

Then("exactly one of the lines main had differs", function () {
  const c = mine(this);
  const d = changes(c);
  const gone = d.flatMap((x) => x.removed);
  assert.equal(gone.length, 1, `${gone.length} of the lines main had differ in ${c.path}: ${d.map((x) => `\n${x.removed.map((i) => JSON.stringify(c.main[i])).join(", ")} -> ${x.added.map((i) => JSON.stringify(c.here[i])).join(", ")}`).join("")}`);
});

Then("the line that replaces it is Definition of Done line {int}", function (n: number) {
  const c = mine(this);
  const d = changes(c);
  assert.equal(d.length, 1, `${d.length} runs of the lines main had differ in ${c.path}`);
  // The line in the old one's place is the first of the run: a later item's line added right after it follows it.
  const at = d[0]!.added[0];
  assert.ok(at !== undefined, `no line stands in place of main's ${JSON.stringify(c.main[d[0]!.removed[0]!])}`);
  const text = c.here[at] ?? "";
  assert.ok(text.startsWith("- [ ] "), `the line that replaces it, ${JSON.stringify(text)}, isn't a Definition of Done line`);
  const index = c.here.slice(0, at + 1).filter((x) => x.startsWith("- [ ] ")).length;
  assert.equal(index, n, `the line that replaces it is Definition of Done line ${index}: ${text}`);
});

// ---- The cell's check of this repo's Definition of Done ----

Given("the repo's Definition of Done is this repo's {string}", function (path: string) {
  const c = (this as { pbi18?: { dod: string } }).pbi18;
  assert.ok(c, "no run was set up");
  assert.ok(existsSync(join(repo, path)), `this repo has no ${path}`);
  c.dod = readFileSync(join(repo, path), "utf8");
  pbi382.start(this);
});

Given("every Definition of Done line's command passes in the checkout", function () {
  const c = (this as { pbi18?: { dod: string } }).pbi18;
  assert.ok(c, "no run was set up");
  for (const l of parseCriteria(c.dod)) if (l.run) pbi382.commandCode(this, l.run, 0);
});

Given("the judge answers every line it is asked about {string} with the reason {string}", function (status: string, reason: string) {
  pbi382.answerOtherwise(this, status, reason);
});

Then("the ask to the judge names Definition of Done line {int} with the text {string}", function (n: number, text: string) {
  const asks = pbi382.firstAsks(this);
  const named: string[] = [];
  for (const a of asks) {
    for (const raw of a.prompt.split("\n")) {
      if (!raw.startsWith(`{"index":${n},`)) continue;
      const l = JSON.parse(raw) as { index: number; criterion: string };
      named.push(l.criterion);
      if (l.criterion === text) return;
    }
  }
  assert.fail(named.length
    ? `the ask to the judge names Definition of Done line ${n} with the text ${[...new Set(named)].map((x) => JSON.stringify(x)).join(", ")}`
    : `no ask to the judge names Definition of Done line ${n}; it was asked about lines ${asks.map((a) => `[${a.lines.join(", ")}]`).join(" ")}`);
});

Then("the cell ran no command for Definition of Done line {int}", function (n: number) {
  const c = (this as { pbi18?: { dod: string } }).pbi18!;
  const l = parseCriteria(c.dod).find((x) => x.index === n);
  assert.ok(l, `the run's Definition of Done has no line ${n}`);
  const log = pbi382.shellLog(this);
  // A line with no command has nothing of its own to run, so only a command of its own would show in the log.
  if (l.run) assert.ok(!log.some((x) => x.trim() === l.run!.trim()), `the cell ran line ${n}'s command "${l.run}"`);
  assert.equal(l.run, null, `Definition of Done line ${n} has the command "${l.run}"`);
});
