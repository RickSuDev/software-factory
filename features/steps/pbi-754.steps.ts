// Step definitions for features/pbi-754-claim-merges-base-only-when-pr-is-near.feature.
//
// Every scenario runs the engine through PBI 18's harness: a real bare origin, a working clone the engine runs in, its
// scripted agent and recording cell API, and a fake repo host. Each item a scenario names gets a harness of its own,
// held in a world of its own, so two items are two cells with two origins. A scenario that names no item has item 482.
//
// The contract these steps read:
// - The item's branch last merged "main" at its setup: b4se001 is origin's main then. "main has moved on to commit
//   b4se002" pushes a commit to origin's main from a clone of its own, so the claim's fetch finds the base moved on.
//   With a conflict, the item's branch first gets its own "src/app.ts", pushed, and b4se002 changes it too.
// - "An item with no PR open" runs with no PR number in its context; "with PR 57 open" runs with PR 57, which the fake
//   repo host reports open.
// - "When the <stage> stage begins" is the moment the engine reports that stage's first attempt `started` to the cell
//   API, before the stage's agent runs. The steps then read the clone's HEAD and origin's copy of the item's branch.
//   "Nothing was pushed before the stage began" is origin's branch at that moment being what it was before the claim.
// - A claim covers the stage it's claimed at: once that stage has begun, the lease answers that a restart is being
//   prepared, so the cell starts no further stage and releases the claim at the next stage boundary.
// - The merge agent is the scripted agent while the engine reports the `merge` stage started. It resolves the conflict
//   and commits, leaves the markers (PBI 18's default agent, which does nothing at `merge`), or aborts the merge and
//   commits something else.
// - "Waits in Needs input on a question saying the base fails in the cell at b4se001": b4se001 is a commit of main
//   that adds a test "parses the config", tests/parses-the-config.sh, which fails, and the branch merged it in an earlier
//   claim. "b4se002 fixes the test" changes the test so it passes. A test passes on the branch when its script, as the
//   branch holds it when the stage begins, exits 0.
// - The claim after the base passed carries the decision the cell API's context hands the cell then: an `answer`
//   whose text is PBI 260's poller's answer, naming the commit CI passed on and the one the cell failed on. The claim
//   after the owner answered carries the owner's answer.
// - A blocked item is the cell's `blocked` transition, whose question body is the reason; it leads to Needs input.
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { next, type ItemEvent } from "../../src/core/states.ts";
import { runTheCell, setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { pbi941 } from "./pbi-941.steps.ts";
import { pbi928 } from "./pbi-928.steps.ts";

const BRANCH = "factory/pbi-482-r1";
const PR = 57;
const LONG = { timeout: 180_000 };
const ITEM = 482;

/** What the engine's clone and origin held when a stage's first attempt started. */
type AtStart = { head: string; origin: string };

type Item = {
  n: number;
  /** The world PBI 18's harness keeps this item's run in. */
  world: { pbi18?: CellCtx };
  cell: CellCtx;
  stage: string;
  /** Commits of main by the feature's names. */
  labels: Map<string, string>;
  /** The clone's HEAD and origin's branch just before the claim ran. */
  before?: AtStart;
  starts: Map<string, AtStart>;
  /** The test main's red commit broke, by name, as tests/<slug>.sh. */
  test?: string;
  ciPassed: Set<string>;
  ran: boolean;
  /** Whether GitHub reports that the item's PR merges cleanly with its base: null until a step says (#941). */
  mergeable: boolean | null;
};

type Ctx = { items: Map<number, Item> };

function mine(world: object): Ctx {
  const w = world as { pbi754?: Ctx };
  w.pbi754 ??= { items: new Map() };
  return w.pbi754;
}

/** True when a PBI 754 scenario set up a claim, so steps it shares with PBI 331, 260 and 215 act on it. */
export const pbi754 = {
  active(world: object): boolean {
    return ((world as { pbi754?: Ctx }).pbi754?.items.size ?? 0) > 0;
  },
  runClaim: (world: object) => runAll(world),
  /** #941: the next claim of the item waiting in Needs input, at the stage it waits at. */
  claimAgain: (world: object, stage: string) => { only(world); return claimsAgain(world, stage); },
  /** #941: GitHub reports that PR <n> merges cleanly with its base. */
  mergesCleanly: (world: object, pr: number) => mergesCleanly(world, pr),
  resolves: (world: object, path: string) => mergeAgent(world, "resolves", path),
  leavesMarkers: (world: object, path: string) => mergeAgent(world, "markers", path),
  aborts: (world: object, base: string) => { assert.equal(base, "main"); mergeAgent(world, "aborts", "src/app.ts"); },
  attemptPassed: (world: object, stage: string) => attemptPassed(world, stage),
  notBlocked: (world: object) => notBlocked(world),
  noMarkers: (world: object) => noMarkers(world),
  fixesTest: (world: object, label: string, base: string, test: string) => fixesTest(world, label, base, test),
  ciPasses: (world: object, label: string, base: string) => ciPasses(world, label, base),
  ownerAnswers: (world: object, n: number) => ownerAnswers(world, n),
  /** #1073: item `n` claimed at `stage` with PR `pr` open, for a scenario whose claim another feature's steps set up. */
  claimAt: (world: object, n: number, stage: string, pr: number | null): CellCtx => claimed(world, n, stage, pr).cell,
  /** #1073: "main" moves on to commit b4se002 for every item set up, as "has moved on to commit" does. */
  moveMain: (world: object) => { for (const it of items(world)) moveMain(it); },
};

After(function () {
  const m = (this as { pbi754?: Ctx }).pbi754;
  if (!m) return;
  for (const it of m.items.values()) rmSync(it.cell.root, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const short = (s: string) => s.slice(0, 7);
const slug = (test: string) => test.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
const isAncestor = (cwd: string, a: string, b: string) =>
  spawnSync("git", ["merge-base", "--is-ancestor", a, b], { cwd, stdio: "ignore" }).status === 0;

function write(dir: string, path: string, text: string): void {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), text);
}

function commit(dir: string, files: Record<string, string>, msg: string): string {
  for (const [p, t] of Object.entries(files)) write(dir, p, t);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", msg);
  return git(dir, "rev-parse", "HEAD");
}

function originHead(cell: CellCtx): string {
  return git(cell.root, "--git-dir", cell.origin, "rev-parse", BRANCH);
}

/** Pushes a commit with `files` to origin's main from a clone of its own, and returns it. */
function pushToMain(cell: CellCtx, files: Record<string, string>, msg: string): string {
  const tmp = mkdtempSync(join(cell.root, "main-"));
  git(cell.root, "clone", "-q", "-b", "main", cell.origin, tmp);
  git(tmp, "config", "user.email", "someone@example.com");
  git(tmp, "config", "user.name", "someone");
  const sha = commit(tmp, files, msg);
  git(tmp, "push", "-q", "origin", "main");
  return sha;
}

// ---- the items ----

/** An item claimed at `stage`, with PR `pr` open or none. */
function claimed(world: object, n: number, stage: string, pr: number | null): Item {
  const m = mine(world);
  assert.ok(!m.items.has(n), `item ${n} was set up twice`);
  const sub: { pbi18?: CellCtx } = {};
  const cell = setUp(sub, stage, true);
  cell.prNumber = pr;
  const it: Item = { n, world: sub, cell, stage, labels: new Map(), starts: new Map(), ciPassed: new Set(), ran: false, mergeable: null };
  it.labels.set("b4se001", git(cell.root, "--git-dir", cell.origin, "rev-parse", "main"));
  cell.repoHost = {
    async openOrUpdatePr(p: { body: string }) { cell.prBodies.push(p.body); return { number: PR, url: `https://github.com/acme/app/pull/${PR}` }; },
    async requestReviewers() { return []; },
    async openReviewComments() { return []; },
    // GitHub can't yet say whether the PR merges cleanly, so a claim at address merges the base: PBI 809 skips that
    // merge only when the PR is reported to merge cleanly, which its own scenarios cover. #941's say how it reports.
    async prState() { return { open: true, merged: false, mergeSha: null, mergeable: it.mergeable, lastChangesRequestedAt: null }; },
  };
  // The cell API: each stage's first `started` report reads the clone and origin, and once the claimed stage began the
  // lease says a restart is being prepared, so the claim ends at the next stage boundary.
  const record = (route: string, body: Record<string, any> = {}) => cell.calls.push({ route, body, at: Date.now() });
  cell.apiExtra = {
    async stage(b: Record<string, any>) {
      record("/stage", b);
      if (b.status !== "started") return;
      cell.stage = b.stageId;
      if (!it.starts.has(b.stageId)) it.starts.set(b.stageId, { head: git(cell.dir, "rev-parse", "HEAD"), origin: originHead(cell) });
    },
    async lease() {
      record("/lease");
      return { stop: false, restarting: it.starts.has(it.stage) };
    },
    async release() { record("/release"); },
  };
  m.items.set(n, it);
  return it;
}

function item(world: object, n = ITEM): Item {
  const it = mine(world).items.get(n);
  assert.ok(it, `no item ${n} was set up`);
  return it;
}

function items(world: object): Item[] {
  const all = [...mine(world).items.values()];
  assert.ok(all.length > 0, "no item was set up");
  return all;
}

/** The single item a scenario that names none means. */
function only(world: object): Item {
  const all = items(world);
  assert.equal(all.length, 1, "the scenario names more than one item");
  return all[0];
}

/**
 * The item waited in Needs input at `stage`. With `redBase`, its question said the base fails in the cell at b4se001:
 * main gained a failing test "parses the config" there, and the earlier claim merged it into the branch and pushed.
 */
function waiting(world: object, n: number, stage: string, label: string | null, pr: number | null = null): Item {
  const it = claimed(world, n, stage, pr);
  if (label !== null) {
    assert.equal(label, "b4se001");
    const cell = it.cell;
    it.test = "parses the config";
    const b1 = pushToMain(cell, { [`tests/${slug(it.test)}.sh`]: "echo 'not ok - parses the config'\nexit 1\n" }, "b4se001");
    git(cell.dir, "fetch", "-q", "origin", "main");
    git(cell.dir, "merge", "-q", "--no-edit", "origin/main");
    git(cell.dir, "push", "-q", "origin", `HEAD:refs/heads/${BRANCH}`);
    cell.startHead = git(cell.dir, "rev-parse", "HEAD");
    it.labels.set("b4se001", b1);
  }
  return it;
}

Given("an item with no PR open is claimed at the {word} stage", function (stage: string) {
  claimed(this, ITEM, stage, null);
});

Given("item {int} with no PR open is claimed at the {word} stage", function (n: number, stage: string) {
  claimed(this, n, stage, null);
});

Given("an item with PR {int} open is claimed at the {word} stage", function (pr: number, stage: string) {
  assert.equal(pr, PR);
  claimed(this, ITEM, stage, pr);
});

Given("item {int} with PR {int} open is claimed at the {word} stage", function (n: number, pr: number, stage: string) {
  assert.equal(pr, PR);
  claimed(this, n, stage, pr);
});

Given("an item with no PR open waits in Needs input at the {word} stage on the question {string}", function (stage: string, _q: string) {
  waiting(this, ITEM, stage, null);
});

Given("item {int} with no PR open waits in Needs input at the {word} stage on the question {string}", function (n: number, stage: string, _q: string) {
  waiting(this, n, stage, null);
});

Given("an item with no PR open waits in Needs input at the {word} stage on a question saying the base fails in the cell at commit {string}", function (stage: string, label: string) {
  waiting(this, ITEM, stage, label);
});

Given("item {int} with no PR open waits in Needs input at the {word} stage on a question saying the base fails in the cell at commit {string}", function (n: number, stage: string, label: string) {
  waiting(this, n, stage, label);
});

// #941: the item's run has PR 57 open, as its Background says.
Given("the item waits in Needs input at the {word} stage on a question saying the base fails in the cell at commit {string}", function (stage: string, label: string) {
  waiting(this, ITEM, stage, label, PR);
});

Given("item {int} waits in Needs input at the {word} stage on a question saying the base fails in the cell at commit {string}", function (n: number, stage: string, label: string) {
  waiting(this, n, stage, label, PR);
});

function mergesCleanly(world: object, pr: number): void {
  const mine754 = items(world).filter((it) => it.cell.prNumber === pr);
  assert.ok(mine754.length > 0, `no item with PR ${pr} open was set up`);
  for (const it of mine754) it.mergeable = true;
}

Given("GitHub reports that PR {int} and PR {int} each merge cleanly with their base", function (a: number, b: number) {
  for (const pr of [a, b]) {
    if (items(this).some((it) => it.cell.prNumber === pr)) mergesCleanly(this, pr);
    else pbi941.mergesCleanly(this, pr);
  }
});

// ---- main moves on ----

function moveMain(it: Item, files: Record<string, string> = { "base.txt": "moved on\n" }): string {
  assert.ok(!it.labels.has("b4se002"), `main already moved on for item ${it.n}`);
  const sha = pushToMain(it.cell, files, "b4se002");
  it.labels.set("b4se002", sha);
  return sha;
}

Given("{string} has moved on to commit {string}", function (base: string, label: string) {
  assert.deepEqual([base, label], ["main", "b4se002"]);
  for (const it of items(this)) moveMain(it);
});

Given("{string} has moved on to commit {string}, which conflicts with the branch in {string}", function (base: string, label: string, path: string) {
  assert.deepEqual([base, label, path], ["main", "b4se002", "src/app.ts"]);
  for (const it of items(this)) {
    const cell = it.cell;
    commit(cell.dir, { [path]: "export const side = 'branch';\n" }, "the branch's work");
    git(cell.dir, "push", "-q", "origin", `HEAD:refs/heads/${BRANCH}`);
    cell.startHead = git(cell.dir, "rev-parse", "HEAD");
    const b2 = moveMain(it, { [path]: "export const side = 'base';\n" });
    const r = spawnSync("git", ["--git-dir", cell.origin, "merge-tree", "--write-tree", "--name-only", "--no-messages", BRANCH, b2], { cwd: cell.root, encoding: "utf8" });
    assert.equal(r.status, 1, `merging main into item ${it.n}'s branch doesn't conflict: ${r.stdout}${r.stderr}`);
    assert.deepEqual(r.stdout.split("\n").slice(1).filter(Boolean), [path]);
  }
});

function fixesTest(world: object, label: string, base: string, test: string): void {
  assert.deepEqual([label, base], ["b4se002", "main"]);
  for (const it of items(world)) {
    assert.equal(it.test, test, `item ${it.n}'s base doesn't fail "${test}"`);
    moveMain(it, { [`tests/${slug(test)}.sh`]: `echo 'ok - ${test}'\nexit 0\n` });
  }
}

function ciPasses(world: object, label: string, base: string): void {
  assert.deepEqual([label, base], ["b4se002", "main"]);
  // CI passing on b4se002 means main moved on to it; the fake CI the cell reads passes every commit.
  for (const it of items(world)) {
    if (!it.labels.has(label)) moveMain(it);
    it.ciPassed.add(label);
  }
}

// ---- the decisions the next claim carries ----

/** PBI 260's poller's answer, the decision the cell API's context hands the claim after the base passed. */
function requeue(it: Item): void {
  assert.ok(it.ciPassed.has("b4se002"), `CI hasn't passed on b4se002 of main for item ${it.n}`);
  const green = it.labels.get("b4se002")!;
  const failed = it.labels.get("b4se001")!;
  it.cell.decision = {
    kind: "answer",
    text: `CI passed on ${green}, a newer commit of the base main than ${failed}, where the cell failed. The factory picks the item up again at its stage and merges the base first.`,
    // The cell API's context marks a decision that answered a question saying the base fails in the cell.
    baseFailure: true,
  };
}

When("the factory re-queues the item after the base passed", function () {
  requeue(only(this));
});

When("the factory re-queues item {int} after the base passed", function (n: number) {
  requeue(item(this, n));
});

function ownerAnswers(world: object, n: number): void {
  const it = item(world, n);
  // The cell API's context marks an answer to a question that blamed the base, the owner's as well as the poller's.
  it.cell.decision = { kind: "answer", text: "config/app.yml wins.", ...(it.test ? { baseFailure: true } : {}) };
}

When("the owner answers the item's question", function () {
  // #941's item asked the pending-CI question on PBI 809's run, which its own steps hold.
  if (!pbi754.active(this) && pbi941.active(this)) return pbi941.ownerAnswers(this);
  ownerAnswers(this, only(this).n);
});

// #941: one item on PBI 754's claims, and one on #941's.
When("the owner answers both items' questions", function () {
  const all = [...mine(this).items.values()];
  assert.equal(all.length + pbi941.others(this), 2, "the scenario doesn't have two items");
  for (const it of all) ownerAnswers(this, it.n);
  pbi941.ownerAnswersOthers(this);
});

// ---- the merge agent ----

function mergeAgent(world: object, how: "resolves" | "markers" | "aborts", path: string): void {
  assert.equal(path, "src/app.ts");
  for (const it of items(world)) {
    const cell = it.cell;
    cell.agent = async (a, base) => {
      if (cell.stage === "merge") {
        if (how === "resolves") {
          write(a.cwd, path, "export const side = 'branch and base';\n");
          git(a.cwd, "add", "-A");
          git(a.cwd, "commit", "-q", "--no-edit");
        } else if (how === "aborts") {
          git(a.cwd, "merge", "--abort");
          commit(a.cwd, { "NOTES.md": "Left main unmerged.\n" }, "skip the merge");
        }
      }
      return base(a);
    };
  }
}

// ---- the claims ----

async function run(it: Item): Promise<void> {
  assert.ok(!it.ran, `item ${it.n}'s claim already ran`);
  it.ran = true;
  it.before = { head: git(it.cell.dir, "rev-parse", "HEAD"), origin: originHead(it.cell) };
  await runTheCell(it.world);
}

async function runAll(world: object): Promise<void> {
  for (const it of items(world)) await run(it);
}

function claimsAgain(world: object, stage: string): Promise<void> {
  const all = items(world);
  for (const it of all) assert.equal(it.stage, stage, `item ${it.n} waits at the ${it.stage} stage`);
  return runAll(world);
}

When("the cells run both claims", LONG, async function () {
  assert.equal(items(this).length, 2);
  await runAll(this);
});

When("the cell claims the item again at the {word} stage", LONG, async function (stage: string) {
  only(this);
  await claimsAgain(this, stage);
});

When("the cells claim both items again at the {word} stage", LONG, async function (stage: string) {
  // #941 runs one of the two on its own steps, after PBI 754's.
  const others = pbi941.others(this);
  assert.equal(items(this).length + others, 2);
  await claimsAgain(this, stage);
  if (others) await pbi941.claimOthers(this, stage);
});

// ---- what the claim did ----

function cellError(it: Item): string {
  const e = it.cell.error;
  return e ? `; item ${it.n}'s cell failed: ${e instanceof Error ? e.message : String(e)}` : "";
}

function stageStarts(it: Item): string[] {
  return it.cell.calls.filter((x) => x.route === "/stage" && x.body.status === "started").map((x) => String(x.body.stageId));
}

/** What the branch held when `stage` began. */
function atStart(it: Item, stage: string): AtStart {
  assert.ok(it.ran, `item ${it.n}'s claim didn't run`);
  const s = it.starts.get(stage);
  assert.ok(s, `item ${it.n}'s ${stage} stage never began; the stages started were ${JSON.stringify(stageStarts(it))}${cellError(it)}`);
  return s;
}

function label(it: Item, name: string): string {
  const s = it.labels.get(name);
  assert.ok(s, `no commit "${name}" of main was set up for item ${it.n}`);
  return s;
}

function parents(it: Item, sha: string): string[] {
  return git(it.cell.dir, "rev-list", "--parents", "-n", "1", sha).split(" ").slice(1);
}

function noNewMerge(it: Item, stage: string): void {
  const s = atStart(it, stage);
  const merges = git(it.cell.dir, "rev-list", "--merges", `${it.before!.head}..${s.head}`).split("\n").filter(Boolean);
  assert.deepEqual(merges.map(short), [], `when item ${it.n}'s ${stage} stage began, its branch had new merge commits`);
}

function holds(it: Item, stage: string, name: string): boolean {
  return isAncestor(it.cell.dir, label(it, name), atStart(it, stage).head);
}

function isMergeWith(it: Item, stage: string, name: string): void {
  const s = atStart(it, stage);
  const ps = parents(it, s.head);
  assert.ok(ps.length >= 2 && s.head !== it.before!.head,
    `when item ${it.n}'s ${stage} stage began, its branch head ${short(s.head)} wasn't a new merge commit (parents ${JSON.stringify(ps.map(short))})`);
  assert.ok(ps.includes(label(it, name)), `the merge ${short(s.head)}'s parents ${JSON.stringify(ps.map(short))} don't include ${name} (${short(label(it, name))})`);
}

Then("when the {word} stage begins, the item's branch has no new merge commit", function (stage: string) {
  noNewMerge(only(this), stage);
});

Then("when the {word} stage begins, the branch doesn't hold commit {string} of {string}", function (stage: string, name: string, base: string) {
  assert.equal(base, "main");
  const it = only(this);
  assert.ok(!holds(it, stage, name), `when the ${stage} stage began, the branch held ${name}`);
});

Then("nothing was pushed to the item's branch before the {word} stage began", function (stage: string) {
  const it = only(this);
  const s = atStart(it, stage);
  assert.equal(short(s.origin), short(it.before!.origin), `origin's ${BRANCH} moved from ${short(it.before!.origin)} to ${short(s.origin)} before the ${stage} stage began`);
});

Then("no {string} attempt is recorded for the claim", function (stage: string) {
  const it = only(this);
  assert.ok(it.ran, "the claim didn't run");
  const recorded = it.cell.calls.filter((x) => x.route === "/stage" && x.body.stageId === stage);
  assert.deepEqual(recorded.map((x) => x.body.status), [], `the claim recorded a "${stage}" attempt`);
});

function transitions(it: Item): Record<string, any>[] {
  assert.equal(it.cell.error, null, `item ${it.n}'s cell failed: ${it.cell.error instanceof Error ? it.cell.error.stack : String(it.cell.error)}`);
  return it.cell.calls.filter((x) => x.route === "/transition").map((x) => x.body);
}

function notBlocked(world: object): void {
  const blocked = transitions(only(world)).filter((t) => t.event === "blocked");
  assert.deepEqual(blocked.map((t) => t.question?.body), [], "the item was blocked");
}

Then("the green stage runs on the branch as it was before the claim", function () {
  const it = only(this);
  const s = atStart(it, "green");
  assert.equal(short(s.head), short(it.before!.head), `the green stage began at ${short(s.head)}, not the branch's ${short(it.before!.head)}`);
});

Then("when the {word} stage begins, the item's branch head is a merge commit", function (stage: string) {
  // PBI 928's claim at open-pr runs on PBI 807's harness.
  if (pbi928.active(this)) return pbi928.stageBeginsOnMerge(this, stage);
  const it = only(this);
  const s = atStart(it, stage);
  const ps = parents(it, s.head);
  assert.ok(ps.length >= 2 && s.head !== it.before!.head, `when the ${stage} stage began, the branch head ${short(s.head)} wasn't a new merge commit`);
});

Then("one of that merge's parents is commit {string} of {string}", function (name: string, base: string) {
  assert.equal(base, "main");
  if (pbi928.active(this)) return pbi928.mergeHasParent(this, "open-pr", name);
  const it = only(this);
  const stage = it.stage;
  const ps = parents(it, atStart(it, stage).head);
  assert.ok(ps.includes(label(it, name)), `the merge's parents ${JSON.stringify(ps.map(short))} don't include ${name} (${short(label(it, name))})`);
});

Then("when the {word} stage begins, one of the branch head's parents is commit {string} of {string}", function (stage: string, name: string, base: string) {
  assert.equal(base, "main");
  const it = only(this);
  const ps = parents(it, atStart(it, stage).head);
  assert.ok(ps.includes(label(it, name)), `the branch head's parents ${JSON.stringify(ps.map(short))} don't include ${name} (${short(label(it, name))})${cellError(it)}`);
});

function attemptPassed(world: object, stage: string): void {
  const it = only(world);
  assert.ok(it.ran, "the claim didn't run");
  const ends = it.cell.calls.filter((x) => x.route === "/stage" && x.body.stageId === stage && x.body.status !== "started").map((x) => x.body.status);
  assert.ok(ends.length > 0, `no "${stage}" attempt ended${cellError(it)}`);
  assert.equal(ends.at(-1), "passed", `the "${stage}" attempt ended ${ends.at(-1)}`);
}

Then("when item {int}'s {word} stage begins, its branch head is a merge with commit {string} of {string} as a parent", function (n: number, stage: string, name: string, base: string) {
  assert.equal(base, "main");
  isMergeWith(item(this, n), stage, name);
});

Then("when item {int}'s {word} stage begins, its branch has no new merge commit", function (n: number, stage: string) {
  noNewMerge(item(this, n), stage);
});

Then("when item {int}'s {word} stage begins, its branch holds commit {string} of {string}", function (n: number, stage: string, name: string, base: string) {
  assert.equal(base, "main");
  const it = item(this, n);
  assert.ok(holds(it, stage, name), `when item ${n}'s ${stage} stage began, its branch didn't hold ${name}`);
});

Then("when item {int}'s {word} stage begins, its branch doesn't hold commit {string} of {string}", function (n: number, stage: string, name: string, base: string) {
  assert.equal(base, "main");
  const it = item(this, n);
  assert.ok(!holds(it, stage, name), `when item ${n}'s ${stage} stage began, its branch held ${name}`);
});

Then("when the {word} stage begins, the item's branch holds commit {string} of {string}", function (stage: string, name: string, base: string) {
  assert.equal(base, "main");
  // #1073's claim runs on these items once its poller left the item Queued, and says why when no cell could claim it.
  const refused = (this as { claimRefused?: string }).claimRefused;
  if (refused) assert.fail(refused);
  const it = only(this);
  assert.ok(holds(it, stage, name), `when the ${stage} stage began, the item's branch didn't hold ${name}${cellError(it)}`);
});

Then("the test {string} passes on the item's branch", function (test: string) {
  const it = only(this);
  assert.equal(it.test, test);
  const head = atStart(it, it.stage).head;
  const script = spawnSync("git", ["show", `${head}:tests/${slug(test)}.sh`], { cwd: it.cell.dir, encoding: "utf8" });
  assert.equal(script.status, 0, `the branch at ${short(head)} has no test "${test}"`);
  const r = spawnSync("sh", ["-c", script.stdout], { cwd: it.cell.dir, encoding: "utf8" });
  assert.equal(r.status, 0, `"${test}" fails on the branch at ${short(head)}: ${r.stdout}${r.stderr}`);
});

Then("the item moves to Needs input with the question {string}", function (question: string) {
  if (pbi928.active(this)) return pbi928.needsInput(this, question);
  const last = transitions(only(this)).at(-1);
  assert.ok(last, "the cell sent no transition");
  assert.equal(next("InProgress", last.event as ItemEvent), "NeedsInput", `the last transition was ${last.event}`);
  assert.equal(last.question?.body, question);
});

function noMarkers(world: object): void {
  const it = only(world);
  assert.ok(it.ran, "the claim didn't run");
  const marked = /^(<{7}|={7}|>{7})( |$)/m;
  for (const ref of [originHead(it.cell), git(it.cell.dir, "rev-parse", "HEAD")]) {
    const files = git(it.cell.dir, "ls-tree", "-r", "--name-only", ref).split("\n").filter(Boolean);
    for (const f of files) assert.doesNotMatch(git(it.cell.dir, "show", `${ref}:${f}`), marked, `${f} at ${short(ref)} holds conflict markers`);
  }
}

Then("no PR is opened for the item", function () {
  if (pbi928.active(this)) return pbi928.noPr(this);
  const it = only(this);
  assert.ok(it.ran, "the claim didn't run");
  assert.deepEqual(it.cell.prBodies, [], "a PR was opened");
  assert.ok(!it.cell.calls.some((x) => x.route === "/pr" || (x.route === "/transition" && x.body.event === "pr_opened")), "the cell reported a PR opened");
});
