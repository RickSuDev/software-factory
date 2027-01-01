// Step definitions for features/pbi-1686-self-review-fix-pass-leaves-full-suite-to-ci.feature.
//
// Every scenario runs the real engine on #680's harness, itself on #389's: a real temporary git repo cloned from a bare
// origin, a recording cell API, a scripted agent and a fake repo host. #18's steps own "a run for item 482 whose
// scenarios were signed off", and #389's the repo's "bdd.run", "commands.test" and "commands.lint".
//
// - The scripted self-reviewer reports the scenario's finding in each round that has one, ending `OPEN: 1`, and answers
//   APPROVED in the round after. The scripted fix pass commits a change each time.
// - In the @ac-1 and @ac-2 scenarios the cell runs a claim from self-review, on a branch no gate ran on. Each claim ends
//   at the boundary after self-review, so no PR opens, and nothing in such a claim runs the repo's `bdd.run`.
// - Each @ac-3 run is a run of its own, in its own repo. "Passed in the cell" is a claim from Green whose gate runs the
//   repo's commands through #389's fake `npm`. "Passed on CI" is a claim from Green in a repo whose Definition of Done
//   names the CI check "ci", which passes on Green's pushed commit. "Handed back and claimed again" is #680's claimAgain:
//   Green's claim, then a claim from self-review in a fresh clone. The When checks, from what the cell reported, that
//   Green's gate passed where the scenario says it did.
//
// What the Thens read:
// - "The fix pass's brief" is the prompt of a call that starts "# Fix review findings", with the reviewer's own answer,
//   which the brief quotes, taken out. So no Then can pass on the reviewer's words.
// - "The instruction on the full suite" is each paragraph of that brief that speaks of the full suite, single scenarios
//   or single test files, or that's in a section whose heading does, in order.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runTheCell, setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { fullSuite, mine as ctx389, prepare, sentences } from "./pbi-389.steps.ts";
import { claimAgain, enter680, wire } from "./pbi-680.steps.ts";

const LONG = { timeout: 180_000 };
const FIX_PASS = "# Fix review findings";
const TAG = "@pbi-482";
const CI_URL = "https://github.com/acme/app/actions/runs/7001";
const FINDING = "app.txt:1 needs a comment.";

type Gate = "cell" | "ci" | "handed-back";
type Mine = {
  /** The reviewer's finding in each round that has one, by round. */
  findings: string[];
  /** Where Green's gate passed in each of an @ac-3 scenario's runs. */
  gates: Gate[];
  /** Each run's fix pass briefs, in order, without the reviewer's words. */
  briefs: string[][];
  /** The commands for single scenarios the last Then found. */
  commands: { start: string; found: string[] } | null;
  /** The repos of the runs beside the Background's. */
  roots: string[];
  path: string | undefined;
};

function mine(world: object): Mine {
  const { pbi1686 } = world as { pbi1686?: Mine };
  assert.ok(pbi1686, "this isn't a @pbi-1686 scenario");
  return pbi1686;
}

function cell(world: object): CellCtx {
  const { pbi18 } = world as { pbi18?: CellCtx };
  assert.ok(pbi18, "no run was set up");
  return pbi18;
}

Before({ tags: "@pbi-1686" }, function () {
  enter680(this);
  (this as { pbi1686?: Mine }).pbi1686 = { findings: [], gates: [], briefs: [], commands: null, roots: [], path: process.env.PATH };
});

After({ tags: "@pbi-1686" }, function () {
  const m = mine(this);
  // Each run's harness put a fake npm of its own first on PATH.
  process.env.PATH = m.path;
  for (const r of m.roots) rmSync(r, { recursive: true, force: true });
});

// ---- Given ----

Given("the self-reviewer reports a finding in its first round", function () {
  mine(this).findings = [FINDING];
});

Given("the self-reviewer reports a finding in its first round and another in its second", function () {
  mine(this).findings = [FINDING, "app.txt:1 has a typo in the new comment."];
});

Given("the self-reviewer reports the finding {string} in its first round", function (finding: string) {
  mine(this).findings = [finding];
});

Given("the self-reviewer reports the same finding in the first round of both runs", function () {
  assert.equal(mine(this).gates.length, 2, "the scenario set up two runs");
  mine(this).findings = [FINDING];
});

Given("one run in which Green's gate passed in the cell", function () {
  mine(this).gates.push("cell");
});

Given("another run in which Green's gate passed on CI", function () {
  mine(this).gates.push("ci");
});

Given("another run handed back after Green's gate passed and claimed again from self-review", function () {
  mine(this).gates.push("handed-back");
});

// ---- When ----

/** Scripts the self-reviewer's findings and the fix pass's change, and gives the reviewer's answers as they're made. */
function script(c: CellCtx, findings: string[]): string[] {
  const answers: string[] = [];
  let round = 0;
  let fixes = 0;
  c.wrapAgent = (base) => async (a) => {
    const r = await base(a);
    if (a.agent === "factory-self-reviewer") {
      const finding = findings[round++];
      if (finding === undefined) return r;
      const text = String(r.text).replace(/APPROVED$/, `${finding}\nOPEN: 1`);
      answers.push(text);
      return { ...r, text };
    }
    // #389's harness commits after each fix pass, and this gives each of them a change to commit.
    if (String(a.prompt).startsWith(FIX_PASS)) writeFileSync(join(a.cwd, "fixes.txt"), `fix ${++fixes}\n`);
    return r;
  };
  return answers;
}

/** The briefs of the fix passes the cell's last claim ran, one per finding, each without the reviewer's answer. */
function readBriefs(c: CellCtx, answers: string[], findings: string[]): string[] {
  assert.equal(c.error, null, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  const prompts = c.agentCalls.filter((a) => a.stage === "self-review" && a.prompt.startsWith(FIX_PASS)).map((a) => a.prompt);
  assert.equal(prompts.length, findings.length, `the cell ran ${prompts.length} fix pass(es) for ${findings.length} finding(s)`);
  return prompts.map((p, i) => {
    const parts = p.split(answers[i]!);
    assert.equal(parts.length, 2, `fix pass ${i + 1}'s brief doesn't quote the reviewer's answer once`);
    assert.ok(answers[i]!.includes(findings[i]!), "the reviewer's answer doesn't hold its finding");
    return parts.join("");
  });
}

/** One claim from self-review, on a branch no gate ran on. */
async function fromSelfReview(world: object): Promise<void> {
  const m = mine(world);
  const c = cell(world);
  const answers = script(c, m.findings);
  enterRun(world).earlier = { kind: "none", label: "c0ffee1" };
  await claimAgain(world, true);
  m.briefs = [readBriefs(c, answers, m.findings)];
}

function enterRun(world: object): ReturnType<typeof enter680> {
  const { pbi680 } = world as { pbi680?: ReturnType<typeof enter680> };
  assert.ok(pbi680, "the run isn't on #680's harness");
  return pbi680;
}

/** The gate runs the cell's claims reported on a passed Green attempt. */
const gateRuns = (c: CellCtx) => [...c.earlierCalls ?? [], ...c.calls]
  .filter((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status === "passed").map((x) => x.body.gateRun);

/** One @ac-3 run, in a repo of its own with the Background's commands, and its fix pass's briefs. */
async function runWithGate(world: object, gate: Gate): Promise<string[]> {
  const m = mine(world);
  const repo = ctx389(world);
  const own = {};
  const c = setUp(own, "red", true);
  m.roots.push(c.root);
  const run = enter680(own);
  const r = ctx389(own);
  Object.assign(r, { bddRun: repo.bddRun, test: repo.test, lint: repo.lint, greenLabel: "c0ffee1" });
  const answers = script(c, m.findings);
  if (gate === "handed-back") {
    run.earlier = { kind: "passed", label: "c0ffee1" };
    run.handBack = "before";
    await claimAgain(own, true);
  } else {
    if (gate === "ci") {
      r.lines.set(1, "Tests and scenarios pass. `ci: ci`");
      run.ci.set("c0ffee1", [{ name: "ci", conclusion: "success", url: CI_URL, completedAt: "2027-01-01T08:00:00Z" }]);
    }
    prepare(own);
    wire(own);
    // #389's harness answers that no CI ran while Green runs, which would bring the gate back to the cell.
    if (gate === "ci") c.checks = async () => "success";
    run.drainAfter = { stageId: "self-review", once: "passed" };
    await runTheCell(own);
  }
  const briefs = readBriefs(c, answers, m.findings);
  const gates = gateRuns(c);
  assert.equal(gates.length, 1, `Green's gate passed ${gates.length} time(s)`);
  assert.ok(gates[0], "Green's passed attempt reported no gate run");
  assert.equal(Boolean(gates[0].ci), gate === "ci", `Green's gate passed ${gates[0].ci ? "on CI" : "in the cell"}`);
  return briefs;
}

When("the cell builds the fix pass's brief", LONG, async function () {
  await fromSelfReview(this);
});

When("the cell builds the brief of each round's fix pass", LONG, async function () {
  await fromSelfReview(this);
});

When("the cell builds the fix pass's brief in each run", LONG, async function () {
  const m = mine(this);
  for (const gate of m.gates) m.briefs.push(await runWithGate(this, gate));
});

// ---- Then ----

function allBriefs(world: object, atLeast: number): string[] {
  const briefs = mine(world).briefs.flat();
  assert.ok(briefs.length >= atLeast, `the cell built ${briefs.length} fix pass brief(s)`);
  return briefs;
}

function theBrief(world: object): string {
  const briefs = allBriefs(world, 1);
  assert.equal(briefs.length, 1, "the scenario has one fix pass");
  return briefs[0]!;
}

function saysNoFullSuite(b: string): void {
  assert.ok(sentences(b).some((s) => /\b(?:don't|do not|never) run (?:the|a|any) full (?:test )?suite\b/i.test(s) || /\brun no full (?:test )?suite\b/i.test(s)),
    `the fix pass's brief doesn't tell the agent not to run the full suite:\n${b}`);
}

/** A sentence that says CI runs the suite on the commit Self-review pushes. It may call the suite "it". */
function saysCiRunsIt(b: string): void {
  assert.ok(sentences(b).some((s) => fullSuite.test(s) && /\bCI (?:runs|will run) (?:it|the full (?:test )?suite)\b/.test(s)
    && /\bcommit (?:that )?self-review pushes\b/i.test(s)),
  `the fix pass's brief doesn't say CI runs the full suite on the commit Self-review pushes:\n${b}`);
}

Then(/^the fix pass's brief tells the agent(?:, outside the reviewer's words,)? not to run the full suite$/, function () {
  saysNoFullSuite(theBrief(this));
});

Then(/^the fix pass's brief says(?:, outside the reviewer's words, that)? CI runs the full suite on the commit Self-review pushes$/, function () {
  saysCiRunsIt(theBrief(this));
});

Then("each fix pass's brief tells the agent not to run the full suite", function () {
  for (const b of allBriefs(this, 2)) saysNoFullSuite(b);
});

Then("each fix pass's brief says CI runs the full suite on the commit Self-review pushes", function () {
  for (const b of allBriefs(this, 2)) saysCiRunsIt(b);
});

Then("the fix pass's brief gives a command for single scenarios that starts with {string}", function (start: string) {
  const b = theBrief(this);
  // The line, since a command may hold a full stop. A bare `bdd.run` runs the whole suite, so it's no such command.
  const found = b.split("\n").filter((l) => /\bsingle scenarios?\b/i.test(l))
    .flatMap((l) => [...l.matchAll(/`([^`]+)`/g)].map((x) => x[1]!)).filter((x) => x.startsWith(`${start} `));
  assert.ok(found.length, `the fix pass's brief gives no command for single scenarios that starts with ${start}:\n${b}`);
  mine(this).commands = { start, found };
});

Then("that command adds a {string} filter that names {string}", function (flag: string, tag: string) {
  assert.equal(tag, TAG);
  const { commands } = mine(this);
  assert.ok(commands, "no step read a command");
  for (const command of commands.found) {
    const added = command.slice(commands.start.length);
    const filter = new RegExp(`^ ${flag}[ =](?:"([^"]*)"|'([^']*)'|(\\S+))`).exec(added);
    assert.ok(filter, `the command adds no ${flag} filter: ${command}`);
    const expression = filter[1] ?? filter[2] ?? filter[3] ?? "";
    assert.ok(expression.split(/[\s()]+/).includes(tag), `the command's ${flag} filter doesn't name ${tag}: ${command}`);
  }
});

Then("the fix pass's brief says the agent may run single test files", function () {
  const b = theBrief(this);
  assert.ok(sentences(b).some((s) => /\b(?:may|can)\b(?! not\b).*\bsingle test files?\b/i.test(s)),
    `the fix pass's brief doesn't say the agent may run single test files:\n${b}`);
});

Then("both fix pass briefs tell the agent not to run the full suite", function () {
  assert.equal(mine(this).briefs.length, 2, "the scenario has two runs");
  for (const b of allBriefs(this, 2)) saysNoFullSuite(b);
});

const ABOUT = /\bfull (?:test )?suite\b|\bsingle scenarios?\b|\bsingle test files?\b/i;

/** What a brief says on the full suite, paragraph by paragraph. */
function instruction(b: string): string[] {
  let inSection = false;
  return b.split(/\n{2,}/).filter((p) => {
    if (/^#{1,2} /.test(p)) inSection = ABOUT.test(p.split("\n")[0]!);
    return inSection || ABOUT.test(p);
  });
}

Then("both fix pass briefs hold the same instruction on the full suite, word for word", function () {
  const [one, other] = mine(this).briefs.map((run) => run.map(instruction));
  assert.ok(one?.[0]?.length, "the first run's fix pass brief says nothing on the full suite");
  assert.deepEqual(other, one);
});
