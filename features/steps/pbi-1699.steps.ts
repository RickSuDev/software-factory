// Step definitions for features/pbi-1699-self-review-leaves-its-fixes-on-the-branch-when-it-stops.feature.
//
// Every engine scenario runs the real engine on #713's harness, itself on #18's: a real temporary checkout cloned from
// a bare origin, which is the repo host, a recording cell API and a scripted agent. #713's steps own "the run's branch
// on the repo host is at", the commit that lands while the self-reviewer reviews, the declined push and "the branch on
// the repo host holds commit"; #741's own "the cell runs self-review", which hands over to #713's claim. That claim
// starts at self-review, with the SOP's 5 rounds. This file gives it its own agent and reads the question.
//
// - The scripted self-reviewer holds one finding open per round, ends the round after the last of them with DEADLOCK
//   when the scenario says so, and otherwise answers APPROVED. Its words never speak of fixes or a branch, so no Then
//   can pass on what a question quotes from them.
// - The fix pass of a round with a label makes one commit, which appends a line naming that label to src/a.ts. In any
//   other round it commits nothing and answers with a rebuttal.
// - "When the factory asked" is the moment the cell sent its `blocked` transition: the branch's head on the repo host is
//   read there, before the call is recorded.
// - "The question names L as the last fix commit" when a sentence of it holds the first 7 characters of L's commit
//   beside a word such as "last", and no such sentence holds another fix commit's.
// - "An earlier claim's Self-review" is a whole claim of its own. "That claim's cell was removed" deletes its checkout,
//   and the next claim runs in a fresh clone from the repo host, with the owner's answer as its decision, as
//   src/cell/main.ts clones for each claim. Its self-reviewer answers APPROVED at once.
// - "The worker starts" runs the worker's real main in a process of its own, as #1083's scenarios do, and reads stdout.
import { Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { keepLine } from "./pbi-1487.steps.ts";
import { pbi713 } from "./pbi-713.steps.ts";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";

const repo = process.cwd();
const LONG = { timeout: 180_000 };
const SPEC = "docs/superpowers/specs/2026-11-05-software-factory-design.html";
const START_WORKER = join(repo, "features", "fixtures", "pbi-1083", "start-worker.ts");
const FIXED_FILE = "src/a.ts";

type Mine = {
  /** The rounds in which the self-reviewer holds its finding open, from the first. */
  heldRounds: number;
  /** Whether the round after those ends with DEADLOCK rather than APPROVED. */
  deadlock: boolean;
  /** The label of each fix pass's commit, by round. */
  fixes: Map<number, string>;
  /** Each fix commit made, in order. */
  made: { label: string; sha: string }[];
  /** The branch's head on the repo host each time the factory asked its question. */
  askedAt: string[];
  /** What the next claim's self-reviewer first read, or null while it read nothing. */
  nextReview: { head: string; file: string } | null;
  specRow: string | null;
  started: string[] | null;
};

function mine(world: object): Mine {
  const { pbi1699 } = world as { pbi1699?: Mine };
  assert.ok(pbi1699, "this isn't a @pbi-1699 scenario");
  return pbi1699;
}

function cell(world: object): CellCtx {
  const { pbi18 } = world as { pbi18?: CellCtx };
  assert.ok(pbi18, "no run was set up");
  return pbi18;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const short = (sha: string) => sha.slice(0, 7);
const fixLine = (label: string) => `fixed by self-review, ${label}`;

Before({ tags: "@pbi-1699" }, function () {
  const w = this as { pbi1699?: Mine; workerStart?: () => Promise<void> };
  const m: Mine = { heldRounds: 0, deadlock: false, fixes: new Map(), made: [], askedAt: [], nextReview: null, specRow: null, started: null };
  w.pbi1699 = m;
  w.workerStart = () => new Promise((resolve) => {
    execFile(process.execPath, [START_WORKER, join(repo, "src", "worker", "main.ts")],
      { cwd: repo, env: { PATH: process.env.PATH, HOME: process.env.HOME }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 240_000 },
      (_e, stdout) => {
        m.started = stdout.split("\n").filter((l) => l !== "");
        resolve();
      });
  });
});

// ---- the scripted agent ----

/** Scripts the self-reviewer and the fix pass, and reads the branch on the repo host as the factory asks. */
function script(world: object): void {
  const c = cell(world);
  const m = mine(world);
  const host = pbi713.mine(world);
  let round = 0;
  host.agent = async (a: any, base: (a: any) => Promise<any>) => {
    const r = await base(a);
    if (a.agent === "factory-self-reviewer") {
      round++;
      if (round === 1) for (const x of host.duringReview) pbi713.land(c, host, x);
      const verdicts = String(r.text).split("\n").filter((l) => l.startsWith("{")).join("\n");
      const finding = '- app.txt:1: the greeting reads "foo", and the item asks for "bar".';
      if (round <= m.heldRounds) return { ...r, text: `${verdicts}\n${finding}\nOPEN: 1` };
      if (m.deadlock) return { ...r, text: `${verdicts}\n${finding}\nDEADLOCK` };
      return r;
    }
    if (a.mode !== "cell" || a.agent || c.stage !== "self-review") return r;
    const label = m.fixes.get(round);
    if (label === undefined) return { ...r, text: 'The finding is wrong: the item asks for "foo".' };
    appendFileSync(join(a.cwd, FIXED_FILE), `${fixLine(label)}\n`);
    git(a.cwd, "add", "-A");
    git(a.cwd, "commit", "-q", "-m", `Correct the greeting (${label})`);
    const sha = git(a.cwd, "rev-parse", "HEAD");
    m.made.push({ label, sha });
    host.labels.set(label, sha);
    return { ...r, text: "Corrected the greeting." };
  };
  c.apiExtra = {
    ...c.apiExtra,
    async transition(body: Record<string, any>) {
      if (body.event === "blocked") m.askedAt.push(pbi713.hostHead(c, host));
      c.calls.push({ route: "/transition", body });
    },
  };
}

// ---- Given ----

Given("the self-reviewer holds a finding open in every round", function () {
  mine(this).heldRounds = Infinity;
  script(this);
});

Given("the self-reviewer holds a finding open in rounds 1 and 2 and ends round 3 with DEADLOCK", function () {
  Object.assign(mine(this), { heldRounds: 2, deadlock: true });
  script(this);
});

Given("the fix passes of rounds 1 to 5 commit {string}, {string}, {string}, {string} and {string}", function (a: string, b: string, c: string, d: string, e: string) {
  [a, b, c, d, e].forEach((label, i) => mine(this).fixes.set(i + 1, label));
});

Given("the fix passes of rounds 1 and 2 commit {string} and {string}", function (a: string, b: string) {
  mine(this).fixes.set(1, a).set(2, b);
});

Given("the fix pass of round 1 commits {string}, and the later ones commit nothing", function (label: string) {
  mine(this).fixes.set(1, label);
});

Given("the fix passes of rounds 3 to 5 commit nothing and rebut the finding", function () {
  for (const round of [3, 4, 5]) mine(this).fixes.delete(round);
});

Given("every fix pass commits nothing and rebuts the finding", function () {
  mine(this).fixes.clear();
});

Given(/^an earlier claim's Self-review made the fix commits "([^"]+)" and "([^"]+)", then (ran out of rounds|deadlocked) and asked its question$/, LONG, async function (a: string, b: string, stopped: string) {
  const m = mine(this);
  Object.assign(m, stopped === "deadlocked" ? { heldRounds: 2, deadlock: true } : { heldRounds: Infinity });
  m.fixes.set(1, a).set(2, b);
  script(this);
  await pbi713.runSelfReview(this);
  assert.deepEqual(m.made.map((x) => x.label), [a, b], "the earlier claim's fix passes didn't make both commits");
  const asked = question(this);
  assert.ok(asked.includes(stopped === "deadlocked" ? "Self-review deadlocked" : "Self-review didn't approve in 5 rounds"), `the earlier claim asked another question: ${asked}`);
});

Given("that claim's cell was removed", function () {
  const c = cell(this);
  rmSync(c.dir, { recursive: true, force: true });
  assert.ok(!existsSync(c.dir), "the earlier claim's checkout is still there");
});

// ---- When ----

When("the owner answers the question, and the next claim runs Self-review in a new cell", LONG, async function () {
  const c = cell(this);
  const m = mine(this);
  const host = pbi713.mine(this);
  c.earlierCalls = [...(c.earlierCalls ?? []), ...c.calls];
  Object.assign(c, { calls: [], agentCalls: [], error: null, result: null, decision: { kind: "answer", text: "Carry on with the review." } });
  c.dir = pbi713.freshClone(c, host);
  c.startHead = git(c.dir, "rev-parse", "HEAD");
  host.agent = async (a: any, base: (a: any) => Promise<any>) => {
    if (a.agent === "factory-self-reviewer") {
      m.nextReview ??= { head: git(a.cwd, "rev-parse", "HEAD"), file: readFileSync(join(a.cwd, FIXED_FILE), "utf8") };
    }
    return base(a);
  };
  await pbi713.claimSelfReview(this, { red: 1, green: 1, "self-review": 1 });
  assert.equal(c.error, null, `the next claim failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
});

When("a reader reads the self-review row of the stage table in spec §6 of the design spec", function () {
  const html = readFileSync(join(repo, SPEC), "utf8");
  const start = html.search(/<h2><span class="n">06<\/span>/);
  const end = html.search(/<h2><span class="n">07<\/span>/);
  assert.ok(start >= 0 && end > start, "the design spec has no section §6");
  const section = html.slice(start, end);
  const table = section.slice(section.indexOf("<table"), section.indexOf("</table>"));
  const row = table.split(/<tr>/).find((r) => /<td>\s*Self-review\s*<\/td>/i.test(r));
  assert.ok(row, "spec §6's stage table has no self-review row");
  mine(this).specRow = row.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
});

// ---- Then: the question ----

/** The one question the claim asked the owner. */
function question(world: object): string {
  const c = cell(world);
  assert.equal(c.error, null, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  const asked = c.calls.filter((x) => x.route === "/transition");
  assert.equal(asked.length, 1, `the cell sent ${asked.length} transitions, not one question: ${JSON.stringify(asked.map((x) => x.body))}`);
  const { event, question: q } = asked[0]!.body;
  assert.equal(event, "blocked", `the cell asked no question, and sent ${event}`);
  assert.equal(q?.kind, "needs_input");
  return String(q.body);
}

const sentences = (s: string) => s.split(/\n+|(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);

/** A sentence that says the fixes are on the branch, such as "The fixes are on the item's branch, the last at abc1234." */
const saysOnBranch = (s: string) => /\bfix(?:es)?\b.*\b(?:are|is)\b(?!\s+not\b).*\bon\b.*\bbranch\b/i.test(s)
  && !/\b(?:aren't|isn't|are not|is not|none of|no fix(?:es)?)\b/i.test(s);

/** A sentence that says the fixes aren't on the branch. */
const saysNotOnBranch = (s: string) => /\bfix(?:es)?\b.*\b(?:aren't|isn't|are not|is not)\b.*\bon\b.*\bbranch\b/i.test(s);

Then("the factory asks one question, which says Self-review didn't approve in {int} rounds", function (n: number) {
  const q = question(this);
  assert.ok(q.includes(`Self-review didn't approve in ${n} rounds`), `the question doesn't say so: ${q}`);
});

Then("the factory asks one question, which says Self-review deadlocked", function () {
  const q = question(this);
  assert.ok(q.includes("Self-review deadlocked"), `the question doesn't say so: ${q}`);
});

Then("the question says the fixes are on the item's branch", function () {
  const q = question(this);
  assert.ok(sentences(q).some(saysOnBranch), `the question doesn't say the fixes are on the item's branch: ${q}`);
});

Then("the question doesn't say that fixes are on the item's branch", function () {
  assert.deepEqual(sentences(question(this)).filter(saysOnBranch), [], "the question says fixes are on the item's branch");
});

Then("the question says the fixes aren't on the item's branch", function () {
  const q = question(this);
  assert.ok(sentences(q).some(saysNotOnBranch), `the question doesn't say the fixes aren't on the item's branch: ${q}`);
});

Then("the question names {string} as the last fix commit", function (label: string) {
  const q = question(this);
  const { made } = mine(this);
  const last = made.at(-1);
  assert.equal(last?.label, label, "the scenario's last fix commit is another one");
  const naming = sentences(q).filter((s) => /\b(?:last|latest|newest|up to)\b/i.test(s));
  const named = made.filter((x) => naming.some((s) => s.includes(short(x.sha)))).map((x) => x.label);
  assert.deepEqual(named, [label], `the question doesn't name ${label} (${short(last.sha)}), and only it, as the last fix commit: ${q}`);
});

// ---- Then: the branch on the repo host ----

/** The branch's head on the repo host at the moment the factory asked, and the fix commits made before it. */
function whenAsked(world: object): { head: string; made: Mine["made"] } {
  const m = mine(world);
  question(world);
  assert.equal(m.askedAt.length, 1, "the branch on the repo host wasn't read once, as the factory asked");
  assert.equal(m.made.length, m.fixes.size, `the fix passes made ${m.made.length} commits, not ${m.fixes.size}`);
  assert.ok(m.made.length, "the fix passes made no commit");
  return { head: m.askedAt[0]!, made: m.made };
}

Then("when the factory asked, the branch on the repo host already held every fix commit on top of {string}", function (label: string) {
  const { head, made } = whenAsked(this);
  const from = pbi713.mine(this).labels.get(label);
  assert.ok(from, `no commit is labelled ${label}`);
  const { origin } = cell(this);
  git(origin, "merge-base", "--is-ancestor", from, head);
  const held = git(origin, "rev-list", "--reverse", `${from}..${head}`).split("\n").filter(Boolean);
  const missing = made.filter((x) => !held.includes(x.sha)).map((x) => x.label);
  assert.deepEqual(missing, [], `when the factory asked, the branch on the repo host was at ${short(head)}, without these fix commits`);
});

Then("when the factory asked, the branch on the repo host already held the change of every fix commit", function () {
  const { head, made } = whenAsked(this);
  const lines = git(cell(this).origin, "show", `${head}:${FIXED_FILE}`).split("\n");
  const missing = made.filter((x) => !lines.includes(fixLine(x.label))).map((x) => x.label);
  assert.deepEqual(missing, [], `when the factory asked, ${FIXED_FILE} on the repo host's branch lacked the change of these fix commits`);
});

Then("self-review made no push to the repo host", function () {
  const host = pbi713.mine(this);
  assert.ok(host.timeline.some((x) => x.type === "git"), "the cell's git commands weren't recorded");
  assert.deepEqual(pbi713.pushRuns(host).map((r) => r.args.join(" ")), [], "self-review ran a push");
  assert.equal(pbi713.hostHead(cell(this), host), cell(this).startHead, "the branch on the repo host moved");
});

Then("the run's branch on the repo host hasn't moved from {string}", function (label: string) {
  pbi713.hostHeadIsStill(this, label);
});

// ---- Then: the next claim ----

function nextReview(world: object): { head: string; file: string } {
  const r = mine(world).nextReview;
  assert.ok(r, "the next claim never asked its self-reviewer");
  return r;
}

Then("the commit the next claim's self-reviewer first reviews holds {string} and {string}", function (a: string, b: string) {
  const { head } = nextReview(this);
  const held = git(cell(this).dir, "rev-list", head).split("\n");
  const missing = mine(this).made.filter((x) => !held.includes(x.sha)).map((x) => x.label);
  assert.deepEqual(mine(this).made.map((x) => x.label), [a, b]);
  assert.deepEqual(missing, [], `the next claim's self-reviewer first reviews ${short(head)}, without these fix commits`);
});

Then("the files that reviewer reads hold both fixes", function () {
  const lines = nextReview(this).file.split("\n");
  const missing = mine(this).made.filter((x) => !lines.includes(fixLine(x.label))).map((x) => x.label);
  assert.deepEqual(missing, [], `${FIXED_FILE}, as the next claim's self-reviewer reads it, lacks these fixes`);
});

// ---- Then: the spec and the start line ----

Then("the row says the fixes made so far are pushed to the item's branch before the item goes to Needs input", function () {
  const row = mine(this).specRow;
  assert.ok(row, "no step read the row");
  const says = sentences(row).some((s) => /\bgoes to Needs input\b/i.test(s) && /\bfixes made so far\b/i.test(s)
    && /\bpushed to the item's branch\b/i.test(s) && /\b(?:once|after|before)\b/i.test(s));
  assert.ok(says, `the self-review row doesn't say the fixes made so far are pushed before the item goes to Needs input: ${row}`);
});

Then("exactly one line it prints as it starts says that a Self-review that runs out of rounds leaves its fixes on the item's branch", function () {
  const { started } = mine(this);
  assert.ok(started?.length, "the worker printed no line as it started");
  const saying = started.filter((l) => /\bself-review\b/i.test(l) && /\bruns out of rounds\b/i.test(l) && /\bleaves its fixes on the item's branch\b/i.test(l));
  assert.equal(saying.length, 1, `the worker printed ${saying.length} lines saying so:\n${started.join("\n")}`);
  keepLine(this, saying[0]!);
});
