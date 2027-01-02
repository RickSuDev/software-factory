// Step definitions for features/pbi-928-open-pr-ci-wait-claim-skips-clean-base-merge.feature.
//
// Every scenario runs one claim of the engine from open-pr through PBI 807's harness: PBI 18's real bare origin and
// working clone, PBI 128's fake repo host and PR reviewer, PBI 389's gate commands and Definition of Done, a fake npm,
// fake CI by label and a fake clock. A @pbi-928 scenario starts that harness itself, since this feature's Background
// names none of PBI 807's Givens. On top of it:
//
// - Green's gate passed at "c0ffee1", which the self-reviewer approved: PBI 807's Green commit, labelled "c0ffee1". It
//   also adds "src/app.ts", so a base commit that adds its own "src/app.ts" conflicts with the branch there.
// - "An earlier claim's Open PR pushed beef002 ... and ended its claim while CI on it was still running" is PBI 807's:
//   main first moves on with the commit labelled "b4se001", the earlier claim's merge of it is made and pushed as
//   "beef002", and the claim's context hands it the wait, `ciWait: { stageId: "open-pr", sha: beef002 }`, with
//   open-pr's one attempt spent. "The run reaches open-pr for the first time in a new claim" is a claim from open-pr
//   with no earlier open-pr attempt and no wait: main hasn't moved before "b4se002".
// - "main has (since) gained the commit b4se002" pushes a commit to origin's main once the earlier claim's commits are
//   on origin, just before the claim runs: one adding a file of its own when it doesn't conflict, or its own
//   "src/app.ts" when it conflicts with the branch there.
// - CI on a commit no step names is still running, as on a commit just pushed, unless "CI passes on every commit the
//   (next) claim pushes", when it passes. "CI has since passed on <c>" is the check "ci" passing on <c>.
// - The merge agent is the scripted agent while the engine reports the `merge` stage started. It resolves the conflict
//   and commits, or leaves the markers (PBI 18's default agent, which does nothing at `merge`).
// - "The next claim" is the claim the When runs. Once it is about to run, PBI 809's and PBI 423's next-claim contexts
//   are filled in from it, so their Thens ("in the next claim the cell merged no base into the branch", "the next
//   claim's first stages ...") read it: PBI 809's `before` is where origin's branch and the agents' calls stood then.
// - "When the open-pr stage begins" is the moment the engine reports open-pr's first attempt `started`; the steps read
//   the clone's HEAD and origin's copy of the branch then. "A PR is opened with <c> as its head" when the cell reported
//   a PR opened while origin's item branch was at <c>.
// - Two items, 482 and 483, are two cells with two origins, each in a world of its own, as PBI 754's are. Each has its
//   own "main", which gains a commit labelled "b4se002"; the label names each origin's own commit.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { next, type ItemEvent } from "../../src/core/states.ts";
import { ctx as pr128, type Ctx as ReviewCtx } from "./pbi-128.steps.ts";
import { setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { type Ctx as Ctx389 } from "./pbi-389.steps.ts";
import { pbi807 } from "./pbi-807.steps.ts";

const BRANCH = "factory/pbi-482-r1";
const LONG = { timeout: 180_000 };
const GREEN = "c0ffee1";
const BRANCH_APP = "export const side = 'branch';\n";
const BASE_APP = "export const side = 'base';\n";
const RESOLVED_APP = "export const side = 'branch and base';\n";
const PASSED_URL = "https://github.com/acme/widgets/actions/runs/7300";

type At = { head: string; origin: string };
type Base = { label: string; conflictsIn: string | null };

type Item = {
  n: number;
  /** The world PBI 807's harness keeps this item's run in. */
  world: object;
  /** The head the item's earlier claim pushed and waited on. */
  waited: string;
  base: Base | null;
  ran: boolean;
};

type Mine = {
  /** The commit main gains before the claim, for the scenario's one item. */
  base: Base | null;
  agent: "resolves" | "markers" | null;
  /** The items of a scenario that names two. */
  items: Map<number, Item>;
};

/** What a run of the harness recorded, in the world it ran in. */
type Seen = { starts: Map<string, At>; prOpenedAt: string[]; ran: boolean };

function mine(world: object): Mine {
  const w = world as { pbi928?: Mine };
  assert.ok(w.pbi928, "this isn't a PBI 928 scenario");
  return w.pbi928;
}

function seen(world: object): Seen {
  const w = world as { pbi928Seen?: Seen };
  w.pbi928Seen ??= { starts: new Map(), prOpenedAt: [], ran: false };
  return w.pbi928Seen;
}

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

function m389(world: object): Ctx389 {
  const w = world as { pbi389?: Ctx389 };
  assert.ok(w.pbi389, "this scenario has no PBI 389 context");
  return w.pbi389;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const short = (sha: string) => sha.slice(0, 7);
const originHead = (c: CellCtx) => git(c.root, "--git-dir", c.origin, "rev-parse", BRANCH);
function holds(c: CellCtx, tip: string, sha: string): boolean {
  try {
    execFileSync("git", ["--git-dir", c.origin, "merge-base", "--is-ancestor", sha, tip], { cwd: c.root, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
const parents = (c: CellCtx, sha: string) => git(c.root, "--git-dir", c.origin, "rev-list", "--parents", "-n", "1", sha).split(" ").slice(1);

function settled(c: CellCtx) {
  assert.equal(c.error, null, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
}

/** The real commit a label names in a world's run. */
function shaIn(world: object, label: string): string {
  return pbi807.shaOf(world, label);
}

/** Sets up PBI 807's harness on a world as this feature's runs have it. */
function startHarness(world: object) {
  const m = pbi807.start(world);
  m389(world).greenLabel = GREEN;
  m.resumesFrom = "open-pr";
  m.mergeLabel = "beef002";
  m.branchFiles = { "src/app.ts": BRANCH_APP };
}

Before({ tags: "@pbi-928" }, function () {
  startHarness(this);
  (this as { pbi928?: Mine }).pbi928 = { base: null, agent: null, items: new Map() };
});

After({ tags: "@pbi-928" }, function () {
  const m = (this as { pbi928?: Mine }).pbi928;
  if (!m) return;
  for (const it of [...m.items.values()].reverse()) {
    const c = (it.world as { pbi18?: CellCtx }).pbi18;
    if (!c) continue;
    if (c.secrets) for (const [k, v] of Object.entries(c.secrets)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    rmSync(c.root, { recursive: true, force: true });
  }
});

// ---- the run ----

function write(dir: string, path: string, text: string) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

/** Pushes a commit to origin's main, as main gaining `base`, and labels it. */
function mainGains(world: object, base: Base) {
  const c = cell(world);
  const tmp = mkdtempSync(join(c.root, "main-"));
  git(c.root, "clone", "-q", "-b", "main", c.origin, tmp);
  git(tmp, "config", "user.email", "someone@example.com");
  git(tmp, "config", "user.name", "someone");
  if (base.conflictsIn) {
    assert.equal(base.conflictsIn, "src/app.ts", "only src/app.ts is on the branch for a base commit to conflict with");
    write(tmp, base.conflictsIn, BASE_APP);
  } else {
    write(tmp, `docs/${base.label}.md`, `${base.label}\n`);
  }
  git(tmp, "add", "-A");
  git(tmp, "commit", "-q", "-m", base.label);
  git(tmp, "push", "-q", "origin", "main");
  m389(world).labels.set(base.label, git(tmp, "rev-parse", "HEAD"));
}

/** The merge agent, while the engine reports the `merge` stage started. */
function installAgent(world: object, how: Mine["agent"]) {
  if (how !== "resolves") return;
  const c = cell(world);
  const prev = c.agent;
  c.agent = async (a, base) => {
    if (c.stage === "merge") {
      writeFileSync(join(a.cwd, "src/app.ts"), RESOLVED_APP);
      git(a.cwd, "add", "-A");
      git(a.cwd, "commit", "-q", "--no-edit");
      return base(a);
    }
    return prev ? prev(a, base) : base(a);
  };
}

/** Records where the branch stood when each stage began, and when the cell reported a PR opened. */
function installWatch(world: object) {
  const c = cell(world);
  const s = seen(world);
  const extra = c.apiExtra ?? {};
  const stage = extra.stage as (b: Record<string, any>) => Promise<void>;
  const pr = extra.pr as (b: Record<string, any>) => Promise<void>;
  c.apiExtra = {
    ...extra,
    async stage(b: Record<string, any>) {
      if (b.status === "started" && !s.starts.has(String(b.stageId))) s.starts.set(String(b.stageId), { head: git(c.dir, "rev-parse", "HEAD"), origin: originHead(c) });
      return stage(b);
    },
    async pr(b: Record<string, any>) {
      s.prOpenedAt.push(originHead(c));
      return pr(b);
    },
  };
}

/** PBI 809's and PBI 423's next-claim contexts, from the claim about to run, so their Thens read it. */
function asNextClaim(world: object, base: Base | null) {
  const c = cell(world);
  const p = m389(world);
  const r = (world as { pbi128?: ReviewCtx }).pbi128;
  const known = new Set(git(c.root, "--git-dir", c.origin, "rev-list", "--all").split("\n").filter(Boolean));
  (world as { pbi809?: unknown }).pbi809 = {
    base: base?.label ?? null, labels: new Map(p.labels), pushedRunning: false, pendingReads: new Map(),
    before: { origin: originHead(c), known, agentCalls: r?.agentCalls.length ?? 0, reviewerCalls: r?.reviewerCalls.length ?? 0 },
  };
}

/** Runs a world's claim from open-pr through PBI 807's harness, with main gaining `base` just before. */
async function runClaim(world: object, base: Base | null, agent: Mine["agent"]) {
  const m = pbi807.ctx(world);
  // The earlier claim's merge of main brought in b4se001.
  if (m.earlier) m.mainMoves = true;
  m.afterBranch = (w) => {
    const p = m389(w);
    if (m.mainMoves && m.mainTip) p.labels.set("b4se001", m.mainTip);
    if (base) mainGains(w, base);
    installAgent(w, agent);
    installWatch(w);
    asNextClaim(w, base);
  };
  await pbi807.runFromOpenPr(world);
  seen(world).ran = true;
  const c = cell(world);
  (world as { pbi315?: unknown }).pbi315 = { next: { calls: c.calls, error: c.error, startedOn: null } };
}

function ran(world: object): CellCtx {
  assert.ok(seen(world).ran, "the claim's cell didn't run");
  const c = cell(world);
  settled(c);
  return c;
}

// ---- what the shared steps hand over to ----

export const pbi928 = {
  active: (world: object) => (world as { pbi928?: Mine }).pbi928 !== undefined,
  async runFromOpenPr(world: object) {
    const m = mine(world);
    await runClaim(world, m.base, m.agent);
  },
  mainGains(world: object, label: string, conflictsIn: string | null) {
    const m = mine(world);
    assert.equal(m.base, null, "main already gained a commit in this scenario");
    m.base = { label, conflictsIn };
  },
  ciPassed(world: object, label: string, url = PASSED_URL) {
    pbi807.ciReported(world, "ci", label, url, "passed");
  },
  ciFailed(world: object, check: string, label: string, url: string) {
    pbi807.ciReported(world, check, label, url, "failed");
  },
  agent(world: object, how: "resolves" | "markers", path: string) {
    assert.equal(path, "src/app.ts");
    mine(world).agent = how;
  },
  sha(world: object, label: string): string {
    return shaIn(world, label);
  },
  readCi(world: object, label: string) {
    pbi807.readCi(world, label);
  },
  reviewerReviewed(world: object, label: string) {
    ran(world);
    const s = shaIn(world, label);
    const before = (world as { pbi809?: { before: { reviewerCalls: number } } }).pbi809?.before.reviewerCalls ?? 0;
    const reviews = pr128(world).reviewerCalls.slice(before);
    assert.ok(reviews.length > 0, "the PR reviewer didn't run in the next claim");
    assert.ok(reviews.some((r) => r.head === s), `the PR reviewer didn't review ${label} (${short(s)}) in the next claim: it reviewed ${reviews.map((r) => short(r.head)).join(", ")}`);
  },
  attemptPassed(world: object, stage: string) {
    const c = ran(world);
    const ends = c.calls.filter((x) => x.route === "/stage" && x.body.stageId === stage && x.body.status !== "started").map((x) => x.body.status);
    assert.ok(ends.length > 0, `no "${stage}" attempt ended`);
    assert.equal(ends.at(-1), "passed", `the "${stage}" attempt ended ${ends.at(-1)}`);
  },
  stageBeginsOnMerge(world: object, stage: string) {
    const c = ran(world);
    const at = seen(world).starts.get(stage);
    assert.ok(at, `the ${stage} stage never began`);
    assert.ok(parents(c, at.head).length >= 2 && at.head !== c.startHead, `when the ${stage} stage began, the branch head ${short(at.head)} wasn't a new merge commit`);
  },
  mergeHasParent(world: object, stage: string, label: string) {
    const c = ran(world);
    const at = seen(world).starts.get(stage);
    assert.ok(at, `the ${stage} stage never began`);
    const ps = parents(c, at.head);
    const want = shaIn(world, label);
    assert.ok(ps.includes(want), `the merge's parents ${JSON.stringify(ps.map(short))} don't include ${label} (${short(want)})`);
  },
  needsInput(world: object, question: string) {
    const c = ran(world);
    const last = c.calls.filter((x) => x.route === "/transition").at(-1);
    assert.ok(last, "the cell sent no transition");
    assert.equal(next("InProgress", last.body.event as ItemEvent), "NeedsInput", `the last transition was ${last.body.event}`);
    assert.equal(last.body.question?.body, question);
  },
  noPr(world: object) {
    const c = ran(world);
    assert.deepEqual(c.prBodies, [], "a PR was opened");
    assert.ok(!c.calls.some((x) => x.route === "/pr" || (x.route === "/transition" && x.body.event === "pr_opened")), "the cell reported a PR opened");
  },
};

// ---- Givens ----

Given("the run reaches open-pr for the first time in a new claim", function () {
  const m = pbi807.ctx(this);
  assert.ok(!m.earlier, "an earlier claim already reached open-pr");
  m.resumesFrom = "open-pr";
});

Given(/^"main" has gained the commit "([^"]+)" since "([^"]+)" was made, which doesn't conflict with the branch$/, function (label: string, made: string) {
  assert.equal(made, m389(this).greenLabel, `no step made "${made}"`);
  pbi928.mainGains(this, label, null);
});

Given(/^"main" has gained the commit "([^"]+)" since "([^"]+)" was made, which conflicts with the branch in "([^"]+)"$/, function (label: string, made: string, path: string) {
  assert.equal(made, m389(this).greenLabel, `no step made "${made}"`);
  pbi928.mainGains(this, label, path);
});

Given("CI has since reported the check {string} passed on {string}", function (check: string, label: string) {
  pbi807.ciReported(this, check, label, PASSED_URL, "passed");
});

Given(/^CI passes on every commit the (?:next )?claim pushes$/, function () {
  // #1763's claims read a CI of their own.
  const own = (this as { ciPassesOnPushes?: () => void }).ciPassesOnPushes;
  if (own) return own();
  pbi807.ctx(this).ciDefault = "passed";
});

When("the cell runs the claim from open-pr", LONG, async function () {
  assert.ok(!pbi807.ctx(this).earlier, "an earlier claim reached open-pr: the claim to run is the next claim");
  await pbi928.runFromOpenPr(this);
});

// ---- two items ----

function item(world: object, n: number): Item {
  const it = mine(world).items.get(n);
  assert.ok(it, `no item ${n} was set up`);
  return it;
}

Given("item {int} with no PR had an earlier claim at Open PR push {string} and end while CI on it was still running", function (n: number, label: string) {
  const m = mine(this);
  assert.ok(!m.items.has(n), `item ${n} was already set up`);
  const sub = {};
  setUp(sub, "red", true);
  startHarness(sub);
  // The repo's commands and Definition of Done the Background gave, for this item's run too.
  const from = m389(this);
  Object.assign(m389(sub), { lines: new Map(from.lines), bddRun: from.bddRun, test: from.test, lint: from.lint });
  const m807 = pbi807.ctx(sub);
  m807.mergeLabel = label;
  m807.earlier = true;
  m807.pr = null;
  m807.ci.set(label, { check: "ci", status: "running", url: "https://github.com/acme/widgets/actions/runs/7000" });
  m.items.set(n, { n, world: sub, waited: label, base: null, ran: false });
});

Given(/^CI has since passed on "([^"]+)" and on "([^"]+)"$/, function (a: string, b: string) {
  const items = [...mine(this).items.values()];
  for (const label of [a, b]) {
    const it = items.find((x) => x.waited === label);
    assert.ok(it, `no item's earlier claim pushed "${label}"`);
    pbi928.ciPassed(it.world, label);
  }
});

Given(/^"main" has since gained the commit "([^"]+)", which conflicts with item (\d+)'s branch in "([^"]+)" and not with item (\d+)'s branch$/,
  function (label: string, conflicting: string, path: string, clean: string) {
    item(this, Number(conflicting)).base = { label, conflictsIn: path };
    item(this, Number(clean)).base = { label, conflictsIn: null };
  });

When("the cells run both items' next claims from open-pr", LONG, async function () {
  const m = mine(this);
  assert.equal(m.items.size, 2, "the scenario didn't set up two items");
  for (const it of m.items.values()) {
    it.ran = true;
    await runClaim(it.world, it.base, m.agent);
    // Each item's fake npm went first on PATH for its own run only.
    const c = cell(it.world);
    if (c.secrets) for (const [k, v] of Object.entries(c.secrets)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    c.secrets = null;
  }
});

function itemRan(world: object, n: number): Item {
  const it = item(world, n);
  assert.ok(it.ran, `item ${n}'s claim didn't run`);
  return it;
}

Then("in item {int}'s next claim the cell merged {string} into the branch", function (n: number, label: string) {
  const it = itemRan(this, n);
  const c = cell(it.world);
  const s = shaIn(it.world, label);
  assert.ok(!holds(c, c.startHead, s), `item ${n}'s claim started on a head that already held ${label}`);
  assert.ok(holds(c, originHead(c), s), `item ${n}'s branch on the repo host doesn't hold ${label}${c.error ? `: the cell failed: ${String(c.error)}` : ""}`);
});

Then("in item {int}'s next claim the cell merged no base into the branch", function (n: number) {
  const it = itemRan(this, n);
  const c = cell(it.world);
  settled(c);
  assert.ok(it.base, `main gained no commit for item ${n}`);
  const s = shaIn(it.world, it.base.label);
  assert.ok(!c.calls.some((x) => x.route === "/stage" && x.body.stageId === "merge"), `item ${n}'s claim ran a merge attempt`);
  assert.ok(!holds(c, git(c.dir, "rev-parse", "HEAD"), s), `item ${n}'s checkout holds ${it.base.label}: the cell merged it`);
  assert.ok(!holds(c, originHead(c), s), `item ${n}'s branch on the repo host holds ${it.base.label}: the cell merged it and pushed`);
});

Then("item {int}'s PR is opened with {string} as its head", function (n: number, label: string) {
  const it = itemRan(this, n);
  prOpenedWith(it.world, shaIn(it.world, label), label);
});

// ---- Thens ----

function prOpenedWith(world: object, sha: string, what: string) {
  const c = ran(world);
  const at = seen(world).prOpenedAt;
  assert.ok(at.length > 0 && c.prBodies.length > 0, `no PR was opened; the item's branch on the repo host is at ${short(originHead(c))}`);
  assert.ok(at.includes(sha), `the PR was opened with ${at.map(short).join(", ")} as its head, not ${what} (${short(sha)})`);
}

Then("a PR is opened for the item with {string} as its head", function (label: string) {
  prOpenedWith(this, shaIn(this, label), label);
});

Then("a PR is opened for the item with the head that merges {string}", function (label: string) {
  const c = ran(this);
  const s = shaIn(this, label);
  const at = seen(this).prOpenedAt;
  assert.ok(at.length > 0 && c.prBodies.length > 0, "no PR was opened");
  assert.ok(at.some((h) => holds(c, h, s)), `the PR was opened with ${at.map(short).join(", ")} as its head, none of which merges ${label}`);
});

Then("the head of the item's branch on the repo host is still {string}", function (label: string) {
  const c = ran(this);
  const want = shaIn(this, label);
  assert.equal(short(originHead(c)), short(want), `the head of the item's branch on the repo host isn't ${label}`);
});

Then("the head of the item's branch on the repo host merges {string}", function (label: string) {
  const c = ran(this);
  assert.ok(holds(c, originHead(c), shaIn(this, label)), `the head of the item's branch on the repo host doesn't hold ${label}`);
});
