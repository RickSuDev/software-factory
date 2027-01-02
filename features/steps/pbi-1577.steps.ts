// Step definitions for features/pbi-1577-passed-dod-line-judged-on-what-changed-since.feature.
//
// Every scenario about a check runs the cell engine through #18's harness (setUp and runTheCell): a real temporary git
// repo cloned from a bare origin, a recording cell API, a scripted agent and a fake repo host. The commits a scenario
// names are labels for real commits, each made and pushed as its step runs, so the branch stands at the commit under
// test before the cell starts. No agent of the run commits anything, so the check under test, the first one the cell
// stores, is at that commit.
//
// The stage a check runs in is where the claim starts: Green unless a step says otherwise, since Green always checks.
// - Green and Open PR have no PR yet. Green's own agent and Open PR's make no commit.
// - PR review takes up a wait an earlier claim left on CI at the commit, which has passed since (#515), and checks there.
// - Address has no review comment left, so it runs no agent, reads CI and checks.
// Once the check is stored the control plane ends the claim: by a restart, which lets the stage finish, so a failed
// attempt is reported and Open PR opens its PR, or at PR review by a stop, so no reviewer runs.
//
// The contract these steps set up, which the code reads:
// - The fake control plane hands the cell the run's earlier verdicts as the cell API is to: `dodVerdicts` and
//   `dodCheckedSha` are the run's last check alone, as today, and `newestDodVerdicts` (CellContext in
//   src/cell/engine.ts) is each line's newest verdict, with the text it was judged as and the commit it was given at.
// - The judge's prompt lists the lines it asks about as today, one `{"index":<n>,"criterion":"<text>"}` per row, and
//   holds the changes to judge as a diff, so an added line of text shows whole.
// - A prompt that says the work up to a commit already passed has one paragraph that names the commit, by at least its
//   first 7 characters, and says "already passed". A reason names a commit by at least its first 7 characters.
import { Before, Given, Then, When } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sh, type Shell } from "../../src/cell/engine.ts";
import { keepLine } from "./pbi-1487.steps.ts";
import { runTheCell, setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";

const repo = process.cwd();
const LONG = { timeout: 240_000 };
const SPEC = "docs/superpowers/specs/2026-11-05-software-factory-design.html";
const START_WORKER = join(repo, "features", "fixtures", "pbi-1083", "start-worker.ts");
const JUDGED = /^\{"index":(\d+),"criterion":".*"\}$/gm;
const LINE_1_COMMAND = "npm test";

type Status = "passed" | "failed" | "person";
type Verdict = { index: number; criterion: string; status: Status; reason: string };
type Check = { sha: string; verdicts: Verdict[] };
type Stage = "green" | "open-pr" | "pr-review" | "address";
type Ask = { prompt: string; lines: number[] };
type Mine = {
  /** The Definition of Done's lines, by number. */
  lines: Map<number, string>;
  shas: Map<string, string>;
  /** The run's earlier checks, oldest first. */
  earlier: Check[];
  /** The judge's answers for a line, one per ask that names it. Past them, and for any other line, it answers "passed". */
  answers: Map<number, Status[]>;
  /** The commit line 1's command fails at. */
  commandFailsAt: string | null;
  /** The commit CI's check "ci" failed on, with the item's PR open. */
  ciFailedAt: string | null;
  /** The body Open PR's agent writes. */
  body: string;
  /** Every ask to the judge before the cell stored its first check. */
  asks: Ask[];
  /** The label of the commit the check under test runs at. */
  at: string | null;
  paragraph: string | null;
  started: string[] | null;
};

function mine(world: object): Mine {
  const { pbi1577 } = world as { pbi1577?: Mine };
  assert.ok(pbi1577, "this isn't a @pbi-1577 scenario");
  return pbi1577;
}

function cell(world: object): CellCtx {
  const { pbi18 } = world as { pbi18?: CellCtx };
  assert.ok(pbi18, "no run was set up");
  return pbi18;
}

Before({ tags: "@pbi-1577" }, function () {
  const w = this as { pbi1577?: Mine; workerStart?: () => Promise<void> };
  const m: Mine = {
    lines: new Map(), shas: new Map(), earlier: [], answers: new Map(), commandFailsAt: null, ciFailedAt: null,
    body: "## Problem\n\nItem 482 asked for it.", asks: [], at: null, paragraph: null, started: null,
  };
  w.pbi1577 = m;
  w.workerStart = () => new Promise((resolve) => {
    execFile(process.execPath, [START_WORKER, join(repo, "src", "worker", "main.ts")],
      { cwd: repo, env: { PATH: process.env.PATH, HOME: process.env.HOME }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 240_000 },
      (_e, stdout) => {
        m.started = stdout.split("\n").filter((l) => l !== "");
        resolve();
      });
  });
});

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const head = (c: CellCtx) => git(c.dir, "rev-parse", "HEAD");
const short = (sha: string) => sha.slice(0, 7);

function shaOf(world: object, label: string): string {
  const sha = mine(world).shas.get(label);
  assert.ok(sha, `no commit was made as "${label}"`);
  return sha;
}

function textOf(world: object, line: number): string {
  const text = mine(world).lines.get(line);
  assert.ok(text, `the Definition of Done has no line ${line}`);
  return text;
}

// ---- the repo and its commits ----

/** Commits the change to `path` in `cwd`. The message names the file alone, so no prompt holds the text through it. */
function commitFile(cwd: string, path: string, text: string): void {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), text);
  git(cwd, "add", "--", path);
  git(cwd, "commit", "-q", "-m", `change ${path}`);
}

/** Labels the branch's head, and pushes it, as the stage that made the commit did. */
function label(world: object, name: string): void {
  const c = cell(world);
  git(c.dir, "push", "-q", "--force", "origin", "HEAD");
  mine(world).shas.set(name, head(c));
}

/** Commits to the base as another item's merge would, from the seed clone. */
function onBase(c: CellCtx, path: string, text: (old: string) => string): void {
  const seed = join(c.root, "seed");
  git(seed, "checkout", "-q", "main");
  let old = "";
  try {
    old = readFileSync(join(seed, path), "utf8");
  } catch {
    // The base has no such file yet.
  }
  commitFile(seed, path, text(old));
  git(seed, "push", "-q", "origin", "main");
}

const withLine = (n: number, line: string) => (old: string) => old.split("\n").map((l, i) => (i === n - 1 ? line : l)).join("\n");

Given("a scratch repo whose Definition of Done has these numbered lines:", function (table: DataTable) {
  setUp(this, "green", true);
  for (const r of table.hashes()) mine(this).lines.set(Number(r.line), r.text!);
});

Given(/^the scratch repo's Definition of Done also has line (\d+), '(.+)'$/, function (n: string, text: string) {
  mine(this).lines.set(Number(n), text);
});

Given("line {int}'s text is now {string}", function (n: number, text: string) {
  assert.notEqual(textOf(this, n), text, "the line's text didn't change");
  mine(this).lines.set(n, text);
});

Given("the item's commit {string} adds the text {string} to {string}", function (name: string, text: string, path: string) {
  commitFile(cell(this).dir, path, `${text}\n`);
  label(this, name);
});

Given("the item's commit {string} changes line {int} of {string} to {string}", function (name: string, n: number, path: string, text: string) {
  const c = cell(this);
  commitFile(c.dir, path, withLine(n, text)(readFileSync(join(c.dir, path), "utf8")));
  label(this, name);
});

// The branch already holds its first commit, so it's moved on top of a base that holds the file, and its commits made
// again there. The lock commit is one of them.
Given("{string}, with {int} lines, was on the base before the item's branch left it", function (path: string, n: number) {
  const c = cell(this);
  const m = mine(this);
  assert.equal(m.earlier.length, 0, "the branch's commits change, so no check may name one yet");
  const names = [...m.shas].map(([name, sha]) => [name, Number(git(c.dir, "rev-list", "--count", `${sha}..HEAD`))] as const);
  const lockDepth = Number(git(c.dir, "rev-list", "--count", `${c.lockSha}..HEAD`));
  onBase(c, path, () => Array.from({ length: n }, (_, i) => `shared line ${i + 1}\n`).join(""));
  git(c.dir, "fetch", "-q", "origin");
  git(c.dir, "rebase", "-q", "origin/main");
  git(c.dir, "push", "-q", "--force", "origin", "HEAD");
  c.lockSha = git(c.dir, "rev-parse", `HEAD~${lockDepth}`);
  for (const [name, depth] of names) m.shas.set(name, git(c.dir, "rev-parse", `HEAD~${depth}`));
});

Given("the base gains the text {string} in {string}", function (text: string, path: string) {
  onBase(cell(this), path, () => `${text}\n`);
});

Given("the base gains the text {string} in {string}, which conflicts with commit {string}", function (text: string, path: string, name: string) {
  const c = cell(this);
  assert.ok(git(c.dir, "show", "--name-only", "--format=", shaOf(this, name)).split("\n").includes(path), `commit "${name}" doesn't change ${path}`);
  onBase(c, path, () => `${text}\n`);
});

Given("the base changes line {int} of {string} to {string}", function (n: number, path: string, text: string) {
  onBase(cell(this), path, withLine(n, text));
});

Given("the base is merged cleanly into the item's branch as commit {string}", function (name: string) {
  const c = cell(this);
  git(c.dir, "fetch", "-q", "origin");
  git(c.dir, "merge", "-q", "--no-ff", "-m", "merge the base", "origin/main");
  label(this, name);
});

Given("the base is merged into the item's branch as commit {string}, with the conflict settled as {string}", function (name: string, text: string) {
  const c = cell(this);
  git(c.dir, "fetch", "-q", "origin");
  assert.throws(() => git(c.dir, "merge", "-q", "--no-ff", "-m", "merge the base", "origin/main"), "the merge of the base left no conflict");
  const paths = git(c.dir, "diff", "--name-only", "--diff-filter=U").split("\n").filter(Boolean);
  assert.equal(paths.length, 1, `the merge left these files in conflict: ${paths.join(", ") || "none"}`);
  writeFileSync(join(c.dir, paths[0]!), `${text}\n`);
  git(c.dir, "add", "--", paths[0]!);
  git(c.dir, "commit", "-q", "-m", "merge the base");
  label(this, name);
});

// ---- the run's earlier checks ----

const REASON: Record<Status, string> = { passed: "it held", failed: "it didn't hold", person: "only a person can tell" };

/** Records a verdict on a line at a commit: in the run's last check when that was at the same commit, else in a new one. */
function record(world: object, line: number, status: Status, sha: string): void {
  const m = mine(world);
  const v: Verdict = { index: line, criterion: textOf(world, line), status, reason: REASON[status] };
  const last = m.earlier.at(-1);
  if (last?.sha === sha && !last.verdicts.some((x) => x.index === line)) last.verdicts.push(v);
  else m.earlier.push({ sha, verdicts: [v] });
}

Given("no Definition of Done line has a verdict in the run yet", function () {
  assert.deepEqual(mine(this).earlier, []);
});

Given(/^line (\d+) (passed|failed) at commit "([^"]+)" (?:earlier in the run|in that same check)$/, function (line: string, status: Status, name: string) {
  record(this, Number(line), status, shaOf(this, name));
});

Given("lines {int} and {int} passed at commit {string} earlier in the run", function (a: number, b: number, name: string) {
  for (const line of [a, b]) record(this, line, "passed", shaOf(this, name));
});

Given("the judge passed line {int} at commit {string} earlier in the run", function (line: number, name: string) {
  record(this, line, "passed", shaOf(this, name));
});

Given("a check at commit {string} then recorded a verdict on line {int} alone", function (name: string, line: number) {
  mine(this).earlier.push({ sha: shaOf(this, name), verdicts: [{ index: line, criterion: textOf(this, line), status: "passed", reason: REASON.passed }] });
});

Given(/^line (\d+) was then recorded as (failed|left for a person to decide) at commit "([^"]+)"$/, function (line: string, verdict: string, name: string) {
  record(this, Number(line), verdict === "failed" ? "failed" : "person", shaOf(this, name));
});

// The commit holds the same files as the branch's head, so a check that rested on it would leave those changes out.
Given("line {int} passed earlier in the run at a commit that the branch's history no longer holds", function (line: number) {
  const c = cell(this);
  const sha = git(c.dir, "commit-tree", "HEAD^{tree}", "-p", "HEAD~1", "-m", "a commit the branch lost");
  assert.ok(!git(c.dir, "rev-list", "HEAD").split("\n").includes(sha), "the branch's history holds the commit");
  record(this, line, "passed", sha);
});

Given("line {int} passed earlier in the run at a commit that the cell's copy of the repo doesn't have", function (line: number) {
  const sha = "1577".repeat(10);
  assert.throws(() => git(cell(this).dir, "cat-file", "-e", sha), "the cell's copy of the repo has the commit");
  record(this, line, "passed", sha);
});

// ---- the judge, the commands, CI and the PR body ----

Given(/^the judge answers the prompt for line (\d+) "(passed|failed)" and the second prompt for line (\d+) "(passed|failed)"$/,
  function (line: string, first: Status, again: string, second: Status) {
    assert.equal(line, again, "the two prompts are for different lines");
    mine(this).answers.set(Number(line), [first, second]);
  });

Given("line {int}'s command fails at commit {string}", function (line: number, name: string) {
  assert.ok(textOf(this, line).includes(`run: ${LINE_1_COMMAND}`), `line ${line} doesn't run ${LINE_1_COMMAND}`);
  mine(this).commandFailsAt = shaOf(this, name);
});

Given("the item's PR is open, and CI's check {string} failed on commit {string}", function (check: string, name: string) {
  assert.equal(check, "ci");
  const c = cell(this);
  c.prNumber = 7;
  mine(this).ciFailedAt = shaOf(this, name);
});

Given("the item has no PR yet, so CI has reported nothing on its commits", function () {
  assert.equal(cell(this).prNumber, null);
});

Given("the PR body's {string} section now says {string}", function (section: string, text: string) {
  mine(this).body += `\n\n## ${section}\n\n${text}`;
});

// ---- running the check ----

const checksStored = (c: CellCtx) => c.calls.filter((x) => x.route === "/policy-results" && x.body.file === "dod");

/** What the cell API hands the claim about the run's earlier checks. */
function earlierContext(m: Mine): Record<string, unknown> {
  const newest = new Map<number, Verdict & { checkedSha: string }>();
  for (const { sha, verdicts } of m.earlier) for (const v of verdicts) newest.set(v.index, { ...v, checkedSha: sha });
  const last = m.earlier.at(-1);
  return {
    dodVerdicts: [...(last?.verdicts ?? [])].sort((a, b) => a.index - b.index), dodCheckedSha: last?.sha ?? null,
    newestDodVerdicts: [...newest.values()].sort((a, b) => a.index - b.index),
  };
}

async function runCheck(world: object, name: string, stage: Stage): Promise<void> {
  const c = cell(world);
  const m = mine(world);
  const sha = shaOf(world, name);
  assert.equal(head(c), sha, `the branch isn't at commit "${name}"`);
  m.at = name;
  c.nextStage = stage;
  if (stage === "pr-review" || stage === "address") c.prNumber = 7;
  const numbers = [...m.lines.keys()].sort((a, b) => a - b);
  assert.deepEqual(numbers, numbers.map((_, i) => i + 1), "the Definition of Done's lines aren't numbered from 1 on");
  c.dod = numbers.map((n) => `- [ ] ${m.lines.get(n)}\n`).join("");

  // The engine's waits on CI pass on a fake clock.
  let clock = Date.parse("2027-01-02T09:00:00Z");
  c.now = () => new Date(clock);
  c.sleep = async (ms) => { clock += ms; };
  c.context = {
    ...c.context, ...earlierContext(m),
    ...(stage === "pr-review" ? { ciWait: { stageId: "pr-review", sha, since: new Date(clock).toISOString() } } : {}),
  };

  const stored = () => checksStored(c).length > 0;
  let summaryWritten = false;
  c.checks = (async () => {
    // No CI has run on an item's commits before its PR. A CI that fails does so after Open PR's agent has run, since
    // one that had failed before sends the item back to Green with no check.
    if (c.prNumber === null && stage === "green") return "none";
    if (m.ciFailedAt !== null) return summaryWritten ? "failure" : "none";
    return "success";
  });
  c.apiExtra = {
    ...c.apiExtra,
    async lease() {
      c.calls.push({ route: "/lease", body: {} });
      if (!stored()) return { stop: false };
      return stage === "pr-review" ? { stop: true } : { stop: false, restarting: true };
    },
    async release() { c.calls.push({ route: "/release", body: {} }); },
    async ciChecks(at: string) {
      if (c.prNumber === null && stage === "green") return null;
      return [{ name: "ci", conclusion: at === m.ciFailedAt ? "failure" : "success", url: "https://github.com/acme/app/actions/runs/1" }];
    },
  };
  const shell: Shell = async (command, cwd, ...rest) => {
    if (command !== LINE_1_COMMAND) return sh(command, cwd, ...rest);
    const fails = m.commandFailsAt !== null && git(cwd, "rev-parse", "HEAD") === m.commandFailsAt;
    return { code: fails ? 1 : 0, out: "", all: "" };
  };
  c.deps = { ...c.deps, shell };

  const asked = new Map<number, number>();
  c.agent = async (a, base) => {
    const prompt = String(a.prompt);
    const before = head(c);
    const r = await base(a);
    const lines = a.agent === undefined && a.mode !== "judge" ? [...prompt.matchAll(JUDGED)].map((g) => Number(g[1])) : [];
    if (lines.length) {
      if (!stored()) m.asks.push({ prompt, lines });
      const text = lines.map((index) => {
        const nth = asked.get(index) ?? 0;
        asked.set(index, nth + 1);
        return JSON.stringify({ index, status: m.answers.get(index)?.[nth] ?? "passed", reason: `the judge's answer ${nth + 1} on this line` });
      }).join("\n");
      return { ...r, text };
    }
    if (c.stage === "open-pr" && a.mode !== "judge") {
      summaryWritten = true;
      return { ...r, text: m.body };
    }
    // #18's agents commit a change to app.txt, which would move the head past the commit under test.
    if (head(c) !== before) git(c.dir, "reset", "-q", "--hard", before);
    return r;
  };
  await runTheCell(world);
}

const STAGES: Record<string, Stage> = { Green: "green", "Open PR": "open-pr", "PR review": "pr-review", Address: "address" };

When(/^the cell's next Definition of Done check runs at "([^"]+)"(?: in (Green|Open PR|PR review|Address))?$/, LONG, async function (name: string, stage?: string) {
  // An open PR's failed CI reaches a check at Open PR. Green would have been sent to fix it.
  await runCheck(this, name, stage ? STAGES[stage]! : mine(this).ciFailedAt !== null ? "open-pr" : "green");
});

When("Open PR checks the Definition of Done at {string} and opens the PR", LONG, async function (name: string) {
  await runCheck(this, name, "open-pr");
});

// ---- what the judge was asked ----

/** The check under test, as the cell stored it. It must have run at the commit the When named. */
function checked(world: object): Check {
  const c = cell(world);
  const m = mine(world);
  const stored = checksStored(c)[0]?.body;
  assert.ok(stored, `the cell stored no Definition of Done check: it ended ${c.error ? `with ${String(c.error)}` : c.result}`);
  assert.equal(stored.checkedSha, shaOf(world, m.at!), `the check didn't run at commit "${m.at}"`);
  return { sha: stored.checkedSha, verdicts: stored.verdicts };
}

function promptFor(world: object, which: string | undefined, line: string): Ask {
  checked(world);
  const nth = which ? 2 : 1;
  const ask = mine(world).asks.filter((a) => a.lines.includes(Number(line)))[nth - 1];
  assert.ok(ask, `the judge was asked about line ${line} fewer than ${nth} time${nth === 1 ? "" : "s"} in the check`);
  return ask;
}

Then(/^the (second )?prompt for line (\d+) (holds|doesn't hold) the change "([^"]+)"$/, function (which: string | undefined, line: string, verb: string, text: string) {
  const { prompt } = promptFor(this, which, line);
  assert.equal(prompt.includes(text), verb === "holds", `the ${which ?? ""}prompt for line ${line} ${verb === "holds" ? "doesn't hold" : "holds"} "${text}":\n${prompt}`);
});

Then("the second prompt for line {int} doesn't ask about line {int}", function (line: number, other: number) {
  assert.ok(!promptFor(this, "second ", String(line)).lines.includes(other), `the second prompt for line ${line} asks about line ${other}`);
});

Then("the prompt for line {int} names commit {string} and says the work up to it already passed", function (line: number, name: string) {
  const { prompt } = promptFor(this, undefined, String(line));
  const sha = short(shaOf(this, name));
  assert.ok(prompt.split(/\n\s*\n/).some((p) => p.includes(sha) && /\balready\s+passed\b/i.test(p)),
    `no paragraph of the prompt for line ${line} names commit "${name}", ${sha}, and says the work up to it already passed:\n${prompt}`);
});

Then("the prompt for line {int} holds the PR body's text {string}", function (line: number, text: string) {
  const { prompt } = promptFor(this, undefined, String(line));
  assert.ok(prompt.includes(text), `the prompt for line ${line} doesn't hold "${text}":\n${prompt}`);
});

Then(/^the judge gets no prompt for line (\d+)(?: or line (\d+))? in that check$/, function (a: string, b?: string) {
  checked(this);
  for (const line of [a, b].filter((x) => x !== undefined).map(Number)) {
    const n = mine(this).asks.filter((x) => x.lines.includes(line)).length;
    assert.equal(n, 0, `the judge was asked about line ${line} ${n} time${n === 1 ? "" : "s"} in the check`);
  }
});

// ---- what the check recorded ----

function verdictOn(world: object, line: string, status: string, name: string): Verdict {
  const { sha, verdicts } = checked(world);
  assert.equal(sha, shaOf(world, name), `the check ran at ${short(sha)}, not at commit "${name}"`);
  const v = verdicts.find((x) => x.index === Number(line));
  assert.ok(v, `the check recorded no verdict on line ${line}`);
  assert.equal(v.status, status, `line ${line} was recorded as ${v.status}: ${v.reason}`);
  return v;
}

Then(/^line (\d+) is recorded as (passed|failed) at commit "([^"]+)"$/, function (line: string, status: string, name: string) {
  verdictOn(this, line, status, name);
});

Then(/^line (\d+) is recorded as passed at commit "([^"]+)" with a reason that names commit "([^"]+)"$/, function (line: string, name: string, named: string) {
  const { reason } = verdictOn(this, line, "passed", name);
  const sha = short(shaOf(this, named));
  assert.ok(reason.includes(sha), `line ${line}'s reason doesn't name commit "${named}", ${sha}: ${reason}`);
});

Then("that Definition of Done check fails on line {int}", function (line: number) {
  checked(this);
  const c = cell(this);
  const from = c.calls.indexOf(checksStored(c)[0]!);
  const ended = c.calls.slice(from).find((x) => x.route === "/stage" && x.body.status !== "started")?.body;
  assert.ok(ended, "the attempt the check ran in never ended");
  assert.equal(ended.status, "failed", `the attempt the check ran in ended ${ended.status}`);
  assert.ok(String(ended.failureReason ?? "").includes(`Definition of Done line ${line} failed`), `the attempt didn't fail on line ${line}: ${ended.failureReason}`);
});

// ---- the PR's checklist ----

/** The Definition of Done section of the PR's body. */
function checklist(world: object): string[] {
  const c = cell(world);
  const body = c.prBodies.at(-1);
  assert.ok(body, `no PR was opened: the cell ended ${c.error ? `with ${String(c.error)}` : c.result}`);
  const section = body.split(/^## /m).find((s) => s.startsWith("Definition of Done\n"));
  assert.ok(section, `the PR's body has no Definition of Done section:\n${body}`);
  return section.split("\n");
}

Then("the PR's checklist says it was checked at commit {string}", function (name: string) {
  const lines = checklist(this);
  const sha = shaOf(this, name);
  assert.ok(lines.some((l) => /\bchecked\b/.test(l) && l.includes(sha)), `the checklist doesn't say it was checked at ${sha}:\n${lines.join("\n")}`);
});

Then("the PR's checklist has lines {int} and {int} ticked", function (a: number, b: number) {
  const lines = checklist(this);
  for (const n of [a, b]) assert.ok(lines.includes(`- [x] ${textOf(this, n)}`), `the checklist doesn't have line ${n} ticked:\n${lines.join("\n")}`);
});

// ---- the spec ----

When("a reader reads the {string} paragraph in spec §6 of the design spec", function (title: string) {
  const html = readFileSync(join(repo, SPEC), "utf8");
  const section = html.split(/<section\b/).find((s) => /<span class="n">06<\/span>/.test(s)) ?? "";
  const item = section.split(/<li>/).find((l) => l.startsWith(`<b>${title}.</b>`));
  mine(this).paragraph = item === undefined ? null
    : item.split("</li>")[0]!.replace(/<[^>]+>/g, "").replace(/&#39;|&rsquo;|’/g, "'").replace(/\s+/g, " ").trim();
});

/** Asserts that one sentence of the paragraph matches every pattern. */
function says(world: object, what: string, ...patterns: RegExp[]): void {
  const { paragraph } = mine(world);
  assert.ok(paragraph, "spec §6 has no such paragraph");
  assert.ok(paragraph.split(/(?<=\.)\s+(?=[A-Z])/).some((s) => patterns.every((p) => p.test(s))), `the paragraph doesn't say ${what}:\n${paragraph}`);
}

Then("the paragraph says a judged line whose newest verdict in the run is a pass is judged only on what the item's branch changed since", function () {
  says(this, "what a passed line is judged on", /\bnewest verdict in the run\b/, /\bjudged line\b/, /\bis a pass\b/, /\bonly what the item's branch changed since\b/);
});

Then("the paragraph says the line passes with no judge call when the item changed nothing since", function () {
  says(this, "that a line passes with no judge call", /\bchanged nothing since\b/, /\bpasses\b/, /\bno judge call\b/);
});

Then("the paragraph says the second ask about a line that fails on those changes gets the whole branch diff", function () {
  says(this, "what the second ask gets", /\bfails on those changes\b/, /\bsecond ask\b/, /\bwhole branch diff\b/);
});

Then("the paragraph says when the judge reads the whole branch diff from the start", function () {
  says(this, "when the judge reads the whole branch diff from the start", /\bwhole branch diff from the start\b/, /\bno earlier verdict in the run\b/,
    /\bnewest verdict isn't a pass\b/, /\btext has changed\b/, /\bno longer in the branch's history\b/);
});

// ---- the worker's start line ----

Then("exactly one line it prints as it starts says that a passed Definition of Done line is judged again only on what changed since", function () {
  const { started } = mine(this);
  assert.ok(started?.length, "the worker printed no line as it started");
  const saying = started.filter((l) => /\bpassed Definition of Done line\b/i.test(l) && /\bjudged again only on what changed since\b/i.test(l));
  assert.equal(saying.length, 1, `the worker printed ${saying.length} lines saying so:\n${started.join("\n")}`);
  keepLine(this, saying[0]!);
});
