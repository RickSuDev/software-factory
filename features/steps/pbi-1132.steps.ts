// Step definitions for features/pbi-1132-skip-ci-marker-in-commit-message.feature.
//
// The push scenarios run PBI 18's engine harness as PBI 152's steps set it up: a real temporary git repo cloned from a
// bare origin, which stands in for GitHub, a recording cell API and a scripted agent. "a run for item 482 that resumes
// at red|green" is PBI 152's step. On top of it these steps script the stage's agent to commit with the scenario's
// message, as a real agent does: Green's default call commits "green: implementation", which the scripted commit takes
// the place of. The commit's tree is kept, so a Then can compare the files GitHub holds with what the agent committed.
// The origin's post-receive hook logs each push's ref, new and old SHA, so a Then can tell a fast-forward. When the
// stage reports passed, the branch's tip on the origin is kept as "the newest commit on the branch on GitHub", so a
// later stage's push can't stand in for it.
//
// Givens that come before the run is set up, such as a commit already on GitHub's copy of the branch or on main, are
// queued and applied by the first step after it, once the clone and the origin exist.
//
// The merge scenarios run PBI 12's poller against its fake repo host, through PBI 181's steps. The fake holds each PR's
// commits' messages and builds the squash commit's message as GitHub does: the commit title the merge sent or the PR's
// title and number, then the commit message the merge sent or each commit's message as a `* ` item.
import { Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runTheCell, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { ensure, pushedHead } from "./pbi-152.steps.ts";
import { prOf } from "./pbi-181.steps.ts";
import { ctx as pollCtx, polled } from "./pbi-12.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const BRANCH = "factory/pbi-482-r1";
const BRACKETED = /\[(?:skip ci|ci skip|no ci|skip actions|actions skip)\]/i;
const TRAILER = (name: string) => new RegExp(`^\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:`, "im");
const SKIP_CHECKS = /^\s*skip-checks\s*:\s*true\s*$/im;

type Stage = "red" | "green";
type Ctx = {
  /** Set-up waiting for the run to exist, applied once by `ready`. */
  pending: ((c: CellCtx, m: Ctx) => void)[];
  ready: boolean;
  /** The trees of the commits the stage's agent made, in order. */
  trees: string[];
  /** The messages the stage's agent committed with, in order. */
  messages: string[];
  /** SHAs of commits set up on the origin, by a name the steps give them. */
  shas: Map<string, string>;
  /** The stage whose push the scenario is about, and the origin's branch tip when it passed. */
  stage: Stage | null;
  tip: string | null;
  /** The branch's tip on the origin, and the push log's length, when the cell started. */
  before: string | null;
  logFrom: number;
  pushLog: string;
};

function mine(world: object): Ctx {
  const w = world as { pbi1132?: Ctx };
  w.pbi1132 ??= { pending: [], ready: false, trees: [], messages: [], shas: new Map(), stage: null, tip: null, before: null, logFrom: 0, pushLog: "" };
  return w.pbi1132;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const origin = (c: CellCtx, ...args: string[]) => git(c.root, "--git-dir", c.origin, ...args);

/** The run PBI 152's step set up, with every queued Given applied, the push log in place and the stage's tip kept. */
function ready(world: object): { c: CellCtx; m: Ctx } {
  const { c } = ensure(world);
  const m = mine(world);
  if (m.ready) return { c, m };
  m.ready = true;
  m.pushLog = join(c.root, "pushes-1132.log");
  writeFileSync(m.pushLog, "");
  const hook = join(c.origin, "hooks", "post-receive");
  const before = readFileSync(hook, "utf8");
  // PBI 152's hook reads stdin, so a second reader would get nothing. One loop writes both logs.
  const pbi152Log = /"([^"]+pushes\.log)"/.exec(before)?.[1];
  writeFileSync(hook, `#!/bin/sh\nwhile read old new ref; do\n${pbi152Log ? `  echo "$ref $new" >> "${pbi152Log}"\n` : ""}  echo "$ref $new $old" >> "${m.pushLog}"\ndone\n`);
  chmodSync(hook, 0o755);
  for (const f of m.pending) f(c, m);
  m.pending = [];
  const stage = c.apiExtra?.stage as ((b: Record<string, any>) => Promise<void>) | undefined;
  c.apiExtra = {
    ...c.apiExtra,
    async stage(b: Record<string, any>) {
      if (stage) await stage(b);
      else {
        c.calls.push({ route: "/stage", body: b, at: (c.now ?? (() => new Date()))().getTime() });
        if (b.status === "started") c.stage = b.stageId;
      }
      if (b.status === "passed" && b.stageId === m.stage) m.tip = pushedHead(c);
    },
  };
  return { c, m };
}

function queue(world: object, f: (c: CellCtx, m: Ctx) => void): void {
  const m = mine(world);
  if (m.ready) {
    const { c } = ready(world);
    f(c, m);
  } else m.pending.push(f);
}

/** Commits `paths` with `msg` in `cwd`, as the agent would, and keeps the commit's tree and message. */
function agentCommit(m: Ctx, cwd: string, msg: string, file: string, text: string): void {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), text);
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", msg);
  m.trees.push(git(cwd, "rev-parse", "HEAD^{tree}"));
  m.messages.push(msg);
}

/** Scripts the stage's first agent call to commit each message in turn, in place of what the default agent committed. */
function stageCommits(world: object, stage: Stage, messages: string[]): void {
  const { c, m } = ready(world);
  ensure(world).m.actions.push({ role: stage, n: 1, act: (cwd) => {
    if (git(cwd, "log", "-1", "--format=%s") === "green: implementation" && git(cwd, "rev-parse", "HEAD") !== c.startHead) {
      git(cwd, "reset", "-q", "--soft", "HEAD~1");
    }
    messages.forEach((msg, i) => {
      if (stage === "red") agentCommit(m, cwd, msg, `features/steps/pbi-482-orders-${i}.steps.ts`, `// red's step definitions, part ${i + 1}\n`);
      else agentCommit(m, cwd, msg, "src/orders.txt", `order totals, pass ${i + 1}\n`);
    });
  } });
}

function newest(world: object): { c: CellCtx; m: Ctx; sha: string } {
  const { c, m } = ready(world);
  assert.ok(m.tip, `the ${m.stage} stage never passed${c.error ? `: the cell failed: ${String(c.error)}` : ""}`);
  return { c, m, sha: m.tip };
}

const message = (c: CellCtx, sha: string) => origin(c, "log", "-1", "--format=%B", sha).replace(/\s+$/, "");
const holdsMarker = (text: string) => BRACKETED.test(text) || SKIP_CHECKS.test(text);
const isAncestor = (c: CellCtx, a: string, b: string) => {
  try {
    origin(c, "merge-base", "--is-ancestor", a, b);
    return true;
  } catch {
    return false;
  }
};

// ---- before the run ----

Given("CI runs green's gate", function () {
  queue(this, (c) => {
    c.dod = "- [ ] Typecheck passes. `run: true` `ci: ci`\n";
    c.apiExtra = { ...c.apiExtra, async ciChecks() { return [{ name: "ci", conclusion: "success", url: "https://ci.example/runs/1" }]; } };
  });
});

function onGitHubBranch(world: object, name: string, msg: string, file: string) {
  queue(world, (c, m) => {
    writeFileSync(join(c.dir, file), `${name}\n`);
    git(c.dir, "add", "-A");
    git(c.dir, "commit", "-q", "-m", msg);
    git(c.dir, "push", "-q", "origin", `HEAD:refs/heads/${BRANCH}`);
    m.shas.set(name, git(c.dir, "rev-parse", "HEAD"));
  });
}

Given("item {int}'s branch on GitHub also holds the commit {string}", function (_item: number, msg: string) {
  onGitHubBranch(this, msg, msg, "earlier.txt");
});

Given("item {int}'s branch on GitHub also holds a commit whose last line is {string}", function (_item: number, line: string) {
  onGitHubBranch(this, "trailer", `Add failing order tests\n\n${line}`, "earlier.txt");
});

Given("origin\\/main holds the commit {string} that item {int}'s branch doesn't", function (msg: string, _item: number) {
  queue(this, (c, m) => {
    git(c.dir, "checkout", "-q", "-b", "pbi-1132-main", "origin/main");
    writeFileSync(join(c.dir, "refunds.txt"), "refund rules\n");
    git(c.dir, "add", "-A");
    git(c.dir, "commit", "-q", "-m", msg);
    git(c.dir, "push", "-q", "origin", "HEAD:refs/heads/main");
    m.shas.set(msg, git(c.dir, "rev-parse", "HEAD"));
    m.shas.set("main", git(c.dir, "rev-parse", "HEAD"));
    git(c.dir, "checkout", "-q", BRANCH);
    git(c.dir, "branch", "-q", "-D", "pbi-1132-main");
  });
});

Given("the claim merges origin\\/main into the branch", function () {
  const { c, m } = ready(this);
  assert.ok(m.shas.get("main"), "origin/main holds no commit the branch lacks");
  // The claim's merge, as the engine's mergeAt makes it: the fetched base merged into the branch, not yet pushed.
  git(c.dir, "fetch", "-q", "origin", "main");
  const at = git(c.dir, "rev-parse", "origin/main");
  git(c.dir, "merge", "-q", "--no-edit", "-m", `Merge origin/main at ${at.slice(0, 7)}`, at);
});

// ---- the agent's commits ----

Given(/^(red|green)'s agent commits with the message "([^"]*)"$/, function (stage: Stage, msg: string) {
  stageCommits(this, stage, [msg]);
});

Given("green's agent commits with the subject {string} and the body {string}", function (subject: string, body: string) {
  stageCommits(this, "green", [`${subject}\n\n${body}`]);
});

Given("green's agent commits {string} and then {string}", function (a: string, b: string) {
  stageCommits(this, "green", [a, b]);
});

Given("green's agent commits with a message whose last lines are {string} and then {string}", function (a: string, b: string) {
  stageCommits(this, "green", [`Make order tests pass\n\n${a}\n${b}`]);
});

// ---- the push ----

When(/^the cell pushes (red|green)'s work$/, { timeout: 60_000 }, async function (stage: Stage) {
  const { c, m } = ready(this);
  m.stage = stage;
  m.before = pushedHead(c);
  m.logFrom = readFileSync(m.pushLog, "utf8").split("\n").filter(Boolean).length;
  await runTheCell(this);
});

Then("the newest commit on the branch on GitHub reads {string}", function (text: string) {
  const { c, sha } = newest(this);
  assert.equal(message(c, sha), text);
});

Then("the newest commit on the branch on GitHub has the subject {string}", function (subject: string) {
  const { c, sha } = newest(this);
  assert.equal(origin(c, "log", "-1", "--format=%s", sha), subject);
});

Then("its body reads {string}", function (body: string) {
  const { c, sha } = newest(this);
  assert.equal(origin(c, "log", "-1", "--format=%b", sha).trim(), body);
});

Then("the files of that commit are exactly the files green's agent committed", function () {
  const { c, m, sha } = newest(this);
  assert.ok(m.trees.length, "green's agent committed nothing");
  assert.equal(origin(c, "rev-parse", `${sha}^{tree}`), m.trees.at(-1), "the commit on GitHub holds other files than the agent's commit");
});

Then("the files at the branch's tip on GitHub are exactly the files green's agent left", function () {
  const { c, m, sha } = newest(this);
  assert.ok(m.trees.length, "green's agent committed nothing");
  assert.equal(origin(c, "rev-parse", `${sha}^{tree}`), m.trees.at(-1), "the branch's tip on GitHub holds other files than the agent left");
});

Then("the branch on GitHub holds the commits {string} and {string}, in that order", function (a: string, b: string) {
  const { c, m, sha } = newest(this);
  const subjects = origin(c, "log", "--reverse", "--format=%s", `${m.before}..${sha}`).split("\n");
  const i = subjects.indexOf(a);
  const j = subjects.indexOf(b);
  assert.ok(i >= 0 && j >= 0 && i < j, `the push added these commits, oldest first:\n${subjects.join("\n")}`);
});

Then("no commit on the branch on GitHub holds a marker", function () {
  const { c, sha } = newest(this);
  for (const at of origin(c, "rev-list", sha).split("\n")) {
    assert.ok(!holdsMarker(message(c, at)), `commit ${at} on GitHub holds a marker: ${message(c, at)}`);
  }
});

Then("the newest commit on the branch on GitHub holds no marker", function () {
  const { c, sha } = newest(this);
  const text = message(c, sha);
  assert.ok(!holdsMarker(text), `the newest commit on GitHub holds a marker: ${text}`);
});

Then("its message still reads {string} apart from the marker's words", function (text: string) {
  const { c, m, sha } = newest(this);
  const marker = BRACKETED.exec(m.messages.at(-1) ?? "")?.[0];
  assert.ok(marker, "the agent's message held no marker");
  const words = marker.slice(1, -1).split(" ");
  let left = message(c, sha).replace(BRACKETED, " ");
  for (const w of words) left = left.replace(new RegExp(`\\b${w}\\b`, "i"), " ");
  assert.equal(left.replace(/[[\]]/g, " ").replace(/\s+/g, " ").trim(), text);
});

Then("the newest commit on the branch on GitHub holds the line {string}", function (line: string) {
  const { c, sha } = newest(this);
  const text = message(c, sha);
  assert.ok(text.split("\n").some((l) => l.trim() === line), `the newest commit on GitHub has no line "${line}":\n${text}`);
});

Then(/^(?:that commit|the newest commit on the branch on GitHub) has no "([^"]*)" trailer$/, function (name: string) {
  const { c, sha } = newest(this);
  const text = message(c, sha);
  assert.ok(!TRAILER(name).test(text), `the newest commit on GitHub has a ${name} trailer:\n${text}`);
});

Then("the commit the cell asks CI about is the newest commit on the branch on GitHub", function () {
  const { c, sha } = newest(this);
  const started = c.calls.findIndex((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status === "started");
  const passed = c.calls.findIndex((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status === "passed");
  const asked = c.calls.slice(started, passed).filter((x) => x.route === "/checks").map((x) => x.body.sha as string);
  assert.ok(asked.length, "the cell asked CI about no commit at green");
  assert.equal(asked.at(-1), sha, `the cell asked CI about ${asked.at(-1)}, not ${sha}, the newest commit on GitHub`);
});

/** Whether the scenario is one of these push scenarios, whose steps PBI 614's shared wording hands on to. */
export function isPbi1132(world: object): boolean {
  return (world as { pbi1132?: Ctx }).pbi1132?.stage != null;
}

/** "the green stage's push is a fast-forward", PBI 614's step: every push of the branch since the cell started. */
export function pushIsFastForward(world: object): void {
  const { c, m } = newest(world);
  const pushes = readFileSync(m.pushLog, "utf8").split("\n").filter(Boolean).slice(m.logFrom)
    .map((l) => l.split(" ")).filter(([ref]) => ref === `refs/heads/${BRANCH}`);
  assert.ok(pushes.length, "the cell never pushed the branch");
  for (const [, now, was] of pushes) assert.ok(isAncestor(c, was, now), `the push from ${was} to ${now} isn't a fast-forward`);
}

Then("the commit {string} on GitHub keeps its SHA", function (name: string) {
  const { c, m, sha } = newest(this);
  const kept = m.shas.get(name);
  assert.ok(kept, `no commit "${name}" was set up on GitHub`);
  assert.ok(isAncestor(c, kept, sha), `the branch on GitHub no longer holds ${kept}, "${name}"`);
});

Then("the earlier commit with the {string} trailer keeps its SHA", function (_name: string) {
  const { c, m, sha } = newest(this);
  const kept = m.shas.get("trailer");
  assert.ok(kept, "no commit with the trailer was set up on GitHub");
  assert.ok(isAncestor(c, kept, sha), `the branch on GitHub no longer holds ${kept}, the commit with the trailer`);
});

Then("{string} is on the branch on GitHub with the SHA it has on main", function (msg: string) {
  const { c, m, sha } = newest(this);
  const kept = m.shas.get(msg);
  assert.ok(kept, `no commit "${msg}" was set up on main`);
  assert.equal(origin(c, "rev-parse", "refs/heads/main"), kept, "main on GitHub moved");
  assert.ok(isAncestor(c, kept, sha), `the branch on GitHub doesn't hold ${kept}, "${msg}" as it is on main`);
});

Then("the merge commit on the branch on GitHub still has both its parents", function () {
  const { c, m, sha } = newest(this);
  const main = m.shas.get("main")!;
  const merges = origin(c, "rev-list", "--merges", "--parents", sha).split("\n").filter(Boolean).map((l) => l.split(" "));
  assert.ok(merges.some(([, ...parents]) => parents.length === 2 && parents.includes(main)), "no merge commit on the branch on GitHub has main's commit as one of two parents");
});

// ---- the factory's merge ----

Before({ tags: "@pbi-1132 and (@ac-5 or @ac-6)", ...long }, async function () {
  const d = await testDb();
  if (d) await d.pool.query('truncate item, backlog_source, repo, "user" cascade');
});

Given("PR {int} is ready for the factory to merge", long, async function (n: number) {
  await need().pool.query(`insert into "user" (issuer, subject, role, github_login) values ('https://unsigned.test/dev', 'kim', 'owner', 'kim')`);
  const p = prOf(this, n);
  p.reviews.push({ state: "approved", submittedAt: new Date(Date.now() - 20 * 60_000).toISOString(), author: "kim" });
  p.mergeState = "clean";
  p.mergeAs = `m${n}`;
});

Given("PR {int}'s commits have the messages {string} and {string}", function (n: number, a: string, b: string) {
  (prOf(this, n) as { commits?: string[] }).commits = [a, b];
});

Given("one of PR {int}'s commits has a message whose last lines are {string} and then {string}", function (n: number, a: string, b: string) {
  (prOf(this, n) as { commits?: string[] }).commits = ["Add order scenarios", `Make order tests pass\n\n${a}\n${b}`];
});

Given("PR {int}'s title is {string}", function (n: number, title: string) {
  prOf(this, n).title = title;
});

function mergeMessage(world: object): string {
  const c = pollCtx(world);
  polled(c);
  const p = prOf(world, c.pr!) as { merged: boolean; mergeMessage?: string };
  assert.ok(p.merged && p.mergeMessage !== undefined, `PR ${c.pr} has no merge commit`);
  return p.mergeMessage;
}

Then("the merge commit's message holds no marker", function () {
  const text = mergeMessage(this);
  assert.ok(!holdsMarker(text), `the merge commit's message holds a marker:\n${text}`);
});

Then("the merge commit's whole message, its subject included, holds no marker", function () {
  const text = mergeMessage(this);
  assert.ok(!holdsMarker(text), `the merge commit's message holds a marker:\n${text}`);
});

Then("the merge commit's message holds {string}", function (text: string) {
  const whole = mergeMessage(this);
  assert.ok(whole.includes(text), `the merge commit's message doesn't hold "${text}":\n${whole}`);
});

Then("the merge commit's message has no {string} trailer", function (name: string) {
  const text = mergeMessage(this);
  assert.ok(!TRAILER(name).test(text), `the merge commit's message has a ${name} trailer:\n${text}`);
});

Then("the factory sent no commit message with the merge", function () {
  const c = pollCtx(this);
  polled(c);
  const made = c.host!.mergeCalls.filter((x) => x.prNumber === c.pr && x.merged) as { commitTitle?: string; commitMessage?: string }[];
  assert.equal(made.length, 1, `the factory made ${made.length} merges of PR ${c.pr}`);
  assert.equal(made[0].commitTitle, undefined, `the factory sent the commit title "${made[0].commitTitle}"`);
  assert.equal(made[0].commitMessage, undefined, `the factory sent a commit message:\n${made[0].commitMessage}`);
});
