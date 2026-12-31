// Step definitions for features/pbi-1560-pushed-commit-messages-mention-no-one.feature.
//
// The contract these steps read:
// - The scratch remote is a bare git repo with the default branch, main, and the run's branch. The scratch repo is a
//   clone of it with the run's branch checked out, driven by the cell's own git (src/cell/git.ts's shellGit).
// - "The cell pushes the scratch run's branch" makes the two calls the engine makes for every push, in its order: the
//   git helper's dropSkipMarkers, which rewords the commits a push would add (#1132), and the shared push step,
//   src/cell/push.ts's pushBranch, both told the branch's tip on the remote. The @ of a tag is to go in that same pass.
// - A commit "with the message M" that a Given made is kept by its message, so a Then can compare its id.
import { After, DataTable, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { shellGit } from "../../src/cell/git.ts";
import { pushBranch } from "../../src/cell/push.ts";

const BRANCH = "factory/pbi-7-r1";
const LONG = { timeout: 120_000 };

type Mine = {
  root: string;
  remote: string;
  dir: string;
  /** The ids of the commits the Givens made, by message. */
  ids: Map<string, string>;
  /** The branch's tip in the scratch repo and on the remote as the cell started its push. */
  local?: string;
  before?: string;
};

function mine(world: object): Mine {
  const m = (world as { pbi1560Git?: Mine }).pbi1560Git;
  assert.ok(m, "no scratch repo was set up");
  return m;
}

const git = (cwd: string, args: string[], input?: string) => execFileSync("git", args, { cwd, encoding: "utf8", input }).trim();

function identify(dir: string): void {
  git(dir, ["config", "user.name", "Robin Roe"]);
  git(dir, ["config", "user.email", "robin@example.com"]);
}

/** Commits a change to `file` in `dir` with exactly `message`, and returns the commit's id. */
function commit(dir: string, message: string, file = "src/totals.ts"): string {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  appendFileSync(join(dir, file), "// one more line\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-F", "-"], message);
  return git(dir, ["rev-parse", "HEAD"]);
}

const remoteTip = (m: Mine) => git(m.remote, ["rev-parse", `refs/heads/${BRANCH}`]);
const messageOf = (m: Mine, sha: string) => git(m.remote, ["log", "-1", "--format=%B", sha]);

After({ tags: "@pbi-1560" }, function () {
  const m = (this as { pbi1560Git?: Mine }).pbi1560Git;
  if (m) rmSync(m.root, { recursive: true, force: true });
});

Given("a scratch repo with a run's branch, and a scratch remote that holds the branch's first commit", LONG, function () {
  const root = mkdtempSync(join(tmpdir(), "pbi-1560-"));
  const m: Mine = { root, remote: join(root, "remote.git"), dir: join(root, "repo"), ids: new Map() };
  (this as { pbi1560Git?: Mine }).pbi1560Git = m;
  git(root, ["init", "-q", "--bare", "-b", "main", m.remote]);
  git(root, ["init", "-q", "-b", "main", m.dir]);
  identify(m.dir);
  git(m.dir, ["remote", "add", "origin", m.remote]);
  commit(m.dir, "Start the shop", "README.md");
  git(m.dir, ["push", "-q", "origin", "main"]);
  git(m.dir, ["checkout", "-q", "-b", BRANCH]);
  commit(m.dir, "Add the totals");
  git(m.dir, ["push", "-q", "origin", BRANCH]);
});

Given("a new commit on the run's branch that changes {string}, with this message:", LONG, function (file: string, message: string) {
  const m = mine(this);
  m.ids.set(message, commit(m.dir, message, file));
});

Given("a new commit on the run's branch with the message {string}", LONG, function (message: string) {
  const m = mine(this);
  m.ids.set(message, commit(m.dir, message));
});

Given("these new commits on the run's branch, oldest first:", LONG, function (table: DataTable) {
  const m = mine(this);
  for (const { message } of table.hashes()) m.ids.set(message!, commit(m.dir, message!));
});

Given("the scratch remote's branch already holds a commit with the message {string}", LONG, function (message: string) {
  const m = mine(this);
  m.ids.set(message, commit(m.dir, message));
  git(m.dir, ["push", "-q", "origin", BRANCH]);
});

Given("the scratch remote's default branch holds a commit with the message {string} that the run's branch doesn't hold", LONG, function (message: string) {
  const m = mine(this);
  const other = join(m.root, "other");
  git(m.root, ["clone", "-q", m.remote, other]);
  identify(other);
  m.ids.set(message, commit(other, message, "src/refunds.ts"));
  git(other, ["push", "-q", "origin", "main"]);
});

Given("the run's branch merged the default branch", LONG, async function () {
  const { dir } = mine(this);
  const cell = shellGit(dir, BRANCH);
  assert.deepEqual(await cell.mergeAt("main", await cell.fetchBase("main")), [], "the merge of main left conflicts");
});

When("the cell pushes the scratch run's branch", LONG, async function () {
  const m = mine(this);
  const cell = shellGit(m.dir, BRANCH);
  m.local = await cell.head();
  m.before = remoteTip(m);
  const knownTip = await cell.pushedTip();
  await cell.dropSkipMarkers(knownTip);
  await pushBranch({ git: cell, branch: BRANCH, knownTip });
});

Then("the message of the newest commit on the scratch remote's branch is:", LONG, function (message: string) {
  const m = mine(this);
  assert.notEqual(remoteTip(m), m.before, "the push added no commit to the scratch remote's branch");
  assert.equal(messageOf(m, remoteTip(m)), message);
});

Then("that commit holds the same files and the same author as the commit the cell started from", LONG, function () {
  const m = mine(this);
  const facts = (dir: string, sha: string) => git(dir, ["log", "-1", "--format=%T%n%an <%ae> %ad", sha]);
  assert.equal(facts(m.remote, remoteTip(m)), facts(m.dir, m.local!));
});

Then("the scratch remote's branch gained commits with these messages, oldest first:", LONG, function (table: DataTable) {
  const m = mine(this);
  const gained = git(m.remote, ["rev-list", "--reverse", "--topo-order", `${m.before}..${remoteTip(m)}`]).split("\n").filter(Boolean);
  assert.deepEqual(gained.map((sha) => messageOf(m, sha)), table.hashes().map((r) => r.message));
});

/** Asserts the remote's branch holds the commit a Given made with `message`, under the id it had then. */
function assertKept(m: Mine, message: string): string {
  const id = m.ids.get(message);
  assert.ok(id, `no Given made a commit with the message "${message}"`);
  const held = git(m.remote, ["rev-list", remoteTip(m)]).split("\n");
  assert.ok(held.includes(id), `the scratch remote's branch doesn't hold ${id}, "${message}"`);
  assert.equal(messageOf(m, id), message);
  return id;
}

Then("the commit with the message {string} is still on the scratch remote's branch, with the same id", LONG, function (message: string) {
  assertKept(mine(this), message);
});

Then("the commit with the message {string} is on the scratch remote's branch, with the same id it has on the default branch", LONG, function (message: string) {
  const m = mine(this);
  assert.equal(git(m.remote, ["rev-parse", "refs/heads/main"]), assertKept(m, message), "the default branch holds the commit under another id");
});
