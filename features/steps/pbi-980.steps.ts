// Step definitions for features/pbi-980-address-runs-addresser-on-carried-dod-findings.feature.
//
// Every scenario runs the engine through #18's harness, from #152's run that resumes at address, with #128's fake repo
// host, scripted PR reviewer and PR addresser, #194's PR 57 and #258's person's threads. On top of them:
//
// - The Definition of Done. #18's table step writes each row's "line" column as a line's text. This file writes the
//   run's dod.md from the rows' "text" instead, each at its number, with a filler line that runs `true` for a number no
//   row or step sets, so line 3 is the third line the cell reads. "The repo's Definition of Done line N is ..." (#229's
//   words) sets one more line.
// - The cell's shell. `npm test`, line 1's command, exits 0. Every other command runs in `sh`, as the engine's own does.
// - Address's first attempt. It runs in the claim, as the attempt before the one that carries its findings. With no
//   trusted review text it runs no agent. Its Definition of Done check fails line 3, and line 4 when a step says so,
//   on the judge's answers the Background gives, so the second attempt carries that line's finding.
// - The fake judge. An ask to the judge is an agent call with no named agent, not in judge mode, that lists lines to
//   judge as JSON lines `{"index":<n>,...,"criterion":...}`, as #382's steps read one. An ask that says the judge was
//   asked about the line before is an ask again. For each line the ask names, the judge first gives the answers
//   queued for that line, in order, one per ask: "address's first attempt failed on ... line N ..." queues the first
//   attempt's answers. Once the queue is empty, the line's standing answer holds: "the judge answers line N ...",
//   "on every ask about line N ...", one that tells a first ask from an ask again, or one by address's attempt. A line
//   with neither is "passed", "judged".
// - The PR addresser's runs. Each is recorded with the address attempt it ran in (the last address attempt the cell
//   reported started), its brief and the heads before and after it. #128's addresser answers the threads its brief
//   holds. Then the run does what the scenario says, by its order among the PR addresser's runs, or what it does on
//   every run: "fixes the spec" commits a change to `docs/spec.md`, "commits a change that leaves the spec as it was"
//   commits a change to another file, and "ends its attempt with no commit" commits nothing more. A run whose commit a
//   step names, as "f1x0001", labels the commit it ends on.
//
// What the Thens read:
// - An attempt's record is its last /stage report for address other than `started`. Its findings are its
//   `failureReason`, where a failed attempt's findings go (#1005), and its message is its `message`.
// - The PR addresser's brief in an attempt is the brief of its first run in that attempt. A brief names Definition of
//   Done line N as a finding when it holds "Definition of Done line N", or the words of the line before its first
//   backtick, as #1074's steps read one.
// - The owner's question is the question the cell's last transition carries.
import { Before, BeforeStep, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sh, type Shell } from "../../src/cell/engine.ts";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";
import { ctx as pr128, ordinal, reviewerCall } from "./pbi-128.steps.ts";

const ADDRESSER = "factory-pr-addresser";
const FILLER = "The change is described. `run: true`";
const ASKED_AGAIN = "You were asked about this line before";

type Status = "passed" | "failed";
type Answer = { status: Status; reason: string };
/** A line's standing answer, once its queue is empty: by whether the ask is an ask again, and by address's attempt. */
type Standing = (again: boolean, attempt: number) => Answer;
type Action = "fix" | "same" | "none";
type AddresserRun = { n: number; attempt: number; prompt: string; before: string; after: string };

type Mine = {
  /** Definition of Done lines a step set on top of the Background's table, by number. */
  extra: Map<number, string>;
  queued: Map<number, Answer[]>;
  standing: Map<number, Standing>;
  /** What the PR addresser does on its n-th run, by n, and on every other run. */
  actions: Map<number, Action>;
  every: Action;
  /** The label of the commit the PR addresser's n-th run ends on, by n. */
  labels: Map<number, string>;
  shas: Map<string, string>;
  addresser: AddresserRun[];
  /** Commands the cell's shell was handed, in order. */
  shellLog: string[];
  installed: boolean;
  /** #1217: the judge's calls report no tokens and no cost, so an attempt's spend is its PR addresser's alone. */
  judgeFree: boolean;
};

function mine(world: object): Mine {
  const w = world as { pbi980?: Mine };
  assert.ok(w.pbi980, "this isn't a #980 scenario");
  return w.pbi980;
}

// #1217's scenarios run on this file's run too, and script what the PR addresser's calls spend on top of it. So do
// #553's scenarios of a later address attempt, which read the briefs of the attempts this file fails.
Before({ tags: "@pbi-980 or @pbi-1217 or (@pbi-553 and @ac-2)" }, function () {
  (this as { pbi980?: Mine }).pbi980 = {
    extra: new Map(), queued: new Map(), standing: new Map(), actions: new Map(), every: "none", labels: new Map(), shas: new Map(),
    addresser: [], shellLog: [], installed: false, judgeFree: false,
  };
});

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const short = (sha: string) => sha.slice(0, 7);

/** Every Definition of Done line by number: the Background table's, then the ones steps set. */
function dodLines(world: object): Map<number, string> {
  const run = cell(world);
  const out = new Map<number, string>();
  for (const r of run.dodRows ?? []) if (r.line !== undefined && r.text !== undefined) out.set(Number(r.line), r.text);
  for (const [n, t] of mine(world).extra) out.set(n, t);
  return out;
}

function dodText(world: object): string {
  const all = dodLines(world);
  const max = Math.max(0, ...all.keys());
  return Array.from({ length: max }, (_, i) => `- [ ] ${all.get(i + 1) ?? FILLER}`).join("\n") + "\n";
}

function lineText(world: object, n: number): string {
  const t = dodLines(world).get(n);
  assert.ok(t, `the scenario set no Definition of Done line ${n}`);
  return t;
}

/** The address attempt the cell last reported started, or 0 before any. */
function attemptNow(run: CellCtx): number {
  const s = run.calls.filter((x) => x.route === "/stage" && x.body.status === "started" && x.body.stageId === "address").at(-1);
  return Number(s?.body.attempt ?? 0);
}

/** The lines an agent call asks the judge about, or null when it isn't an ask to the judge. */
function judgedLines(a: { prompt: string; agent?: string; mode?: string }): number[] | null {
  if (a.agent || a.mode === "judge") return null;
  const found = [...String(a.prompt).matchAll(/^\{"index":(\d+),.*"criterion"/gm)].map((m) => Number(m[1]));
  return found.length ? found : null;
}

function answerFor(m: Mine, n: number, again: boolean, attempt: number): Answer {
  const q = m.queued.get(n);
  if (q?.length) return q.shift()!;
  return m.standing.get(n)?.(again, attempt) ?? { status: "passed", reason: "judged" };
}

const answer = (text: string, model: string) =>
  ({ ok: true, text, costUsd: 0.5, tokensIn: 10, tokensOut: 5, model, limit: null, usage: null, transcript: "{}\n" });

function commitFile(cwd: string, path: string, text: string, msg: string) {
  mkdirSync(join(cwd, path, ".."), { recursive: true });
  writeFileSync(join(cwd, path), text);
  git(cwd, "add", "-A");
  if (git(cwd, "diff", "--cached", "--name-only")) git(cwd, "commit", "-q", "-m", msg);
}

/** Puts the Definition of Done, the shell, the fake judge and the PR addresser's actions on the run, just before it runs. */
function install(world: object) {
  const m = mine(world);
  if (m.installed) return;
  m.installed = true;
  const run = cell(world);
  pr128(world);
  run.dod = dodText(world);
  const shell: Shell = async (command, cwd, limitMs, signal) => {
    m.shellLog.push(command);
    if (command.trim() === "npm test") return { code: 0, out: "npm test passed", all: "npm test passed" };
    return sh(command, cwd, limitMs, signal);
  };
  run.deps = { ...(run.deps ?? {}), shell };
  const prev = run.agent;
  run.agent = async (a, base) => {
    const judged = judgedLines(a);
    if (judged) {
      const again = String(a.prompt).includes(ASKED_AGAIN);
      const attempt = attemptNow(run);
      const text = judged.map((index) => JSON.stringify({ index, ...answerFor(m, index, again, attempt) })).join("\n");
      return { ...answer(text, a.model), ...(m.judgeFree ? { costUsd: 0, tokensIn: 0, tokensOut: 0 } : {}) };
    }
    if (a.agent !== ADDRESSER || a.resume) return prev ? prev(a, base) : base(a);
    const n = m.addresser.length + 1;
    const rec: AddresserRun = { n, attempt: attemptNow(run), prompt: a.prompt, before: git(a.cwd, "rev-parse", "HEAD"), after: "" };
    m.addresser.push(rec);
    const r = prev ? await prev(a, base) : await base(a);
    const action = m.actions.get(n) ?? m.every;
    if (action === "fix") commitFile(a.cwd, "docs/spec.md", `# Spec\n\nSection 11 describes the retry (run ${n}).\n`, `address: fix the spec, run ${n}`);
    if (action === "same") commitFile(a.cwd, `notes/run-${n}.txt`, `run ${n}\n`, `address: a change that leaves the spec as it was, run ${n}`);
    rec.after = git(a.cwd, "rev-parse", "HEAD");
    const name = m.labels.get(n);
    if (name && rec.after !== rec.before) m.shas.set(name, rec.after);
    return r;
  };
}

BeforeStep({ tags: "@pbi-980 or (@pbi-553 and @ac-2)" }, function ({ pickleStep }) {
  if (pickleStep.text === "the cell runs" && (this as { pbi18?: unknown }).pbi18) install(this);
});

// ---- what the shared steps hand over to ----

export const pbi980 = {
  /** #1217's "the cell runs" puts this file's fakes on the run first, then its own in front of them. */
  install,
  /** The report address's attempt ended with, by its ordinal, such as "second" (#1217). */
  record,
  /** #1217's "the judge's calls use no tokens and cost nothing". */
  judgeIsFree(world: object) {
    mine(world).judgeFree = true;
  },
  active: (world: object) => (world as { pbi980?: Mine }).pbi980 !== undefined,
  /** #229's "the repo's Definition of Done line N is ...". */
  setLine(world: object, n: number, line: string) {
    mine(world).extra.set(n, line);
  },
  /** #229's "line N's command passes in the checkout": the cell's shell passes `npm test`, line 1's command. */
  linePasses(world: object, n: number) {
    const cmd = /`run:\s*([^`]+)`/.exec(lineText(world, n))?.[1]?.trim();
    assert.equal(cmd, "npm test", `line ${n}'s command is ${cmd ?? "none"}, and only \`npm test\` is faked here`);
  },
  /** #1074's "address ran N attempts". */
  ranAttempts(world: object, n: number) {
    const run = settled(world);
    const started = new Set(run.calls.filter((x) => x.route === "/stage" && x.body.stageId === "address" && x.body.status === "started").map((x) => Number(x.body.attempt)));
    assert.equal(started.size, n, `address ran attempts ${[...started].join(", ") || "none"}`);
  },
};

// ---- Givens ----

Given("address may retry {int} times", function (n: number) {
  const run = cell(this);
  const prev = run.editSop;
  run.editSop = (sop) => {
    prev?.(sop);
    for (const s of sop.stages) if (s.id === "address") s.retries = n;
  };
});

const unquote = (s: string) => s.replace(/\\"/g, '"');

Given(/^address's first attempt failed on Definition of Done line (\d+), judged, not run, where the judge first answered "failed" with the reason "((?:[^"\\]|\\.)*)", then, asked again, answered "failed" with the reason "((?:[^"\\]|\\.)*)"$/,
  function (n: string, first: string, second: string) {
    mine(this).queued.set(Number(n), [{ status: "failed", reason: unquote(first) }, { status: "failed", reason: unquote(second) }]);
  });

Given(/^address's first attempt also failed on Definition of Done line (\d+), judged, not run, where the judge answered "failed" with the reason "((?:[^"\\]|\\.)*)" both times$/,
  function (n: string, reason: string) {
    const a: Answer = { status: "failed", reason: unquote(reason) };
    mine(this).queued.set(Number(n), [a, { ...a }]);
  });

Given("address's attempt carries no finding from an earlier attempt", function () {
  const run = cell(this);
  assert.ok(!run.context?.retry, `the run carries findings from an earlier claim: ${JSON.stringify(run.context?.retry)}`);
  assert.equal(mine(this).queued.size, 0, "a step said an earlier attempt failed");
});

Given("the judge answers line {int} {string} with the reason {string}", function (n: number, status: string, reason: string) {
  assert.ok(status === "passed" || status === "failed", `not a status: ${status}`);
  mine(this).standing.set(n, () => ({ status: status as Status, reason }));
});

Given("on every ask about line {int} the judge answers {string} with the reason {string}", function (n: number, status: string, reason: string) {
  assert.ok(status === "passed" || status === "failed", `not a status: ${status}`);
  mine(this).standing.set(n, () => ({ status: status as Status, reason }));
});

Given("the judge first answers line {int} {string} with the reason {string} at every check, then, asked again, answers {string} with the reason {string}",
  function (n: number, s1: string, r1: string, s2: string, r2: string) {
    mine(this).standing.set(n, (again) => (again ? { status: s2 as Status, reason: r2 } : { status: s1 as Status, reason: r1 }));
  });

Given("the judge answers line {int} {string} with the reason {string} at address's second attempt, and {string} with the reason {string} at its third",
  function (n: number, s2: string, r2: string, s3: string, r3: string) {
    mine(this).standing.set(n, (_again, attempt) => (attempt >= 3 ? { status: s3 as Status, reason: r3 } : { status: s2 as Status, reason: r2 }));
  });

Given("the PR addresser fixes the spec with a new commit", function () {
  mine(this).every = "fix";
});

Given("the PR addresser fixes the spec and removes the token with a new commit", function () {
  mine(this).every = "fix";
});

Given("the PR addresser fixes the spec with the commit {string}", function (name: string) {
  const m = mine(this);
  m.every = "fix";
  m.labels.set(1, name);
});

Given(/^the PR addresser commits a change that leaves the spec as it was(?:, each time it runs)?$/, function () {
  mine(this).every = "same";
});

Given("the PR addresser commits a change that leaves the spec as it was, the first time it runs", function () {
  mine(this).actions.set(1, "same");
});

Given("the PR addresser fixes the spec with a new commit, the second time it runs", function () {
  mine(this).actions.set(2, "fix");
});

Given("the PR addresser ends its attempt with no commit", function () {
  mine(this).every = "none";
});

Given("the PR addresser fixes that thread and the spec with a new commit", function () {
  const c = pr128(this);
  assert.ok(c.last, "no thread was named before this step");
  c.addresses.push({ actions: new Map([[c.last, { kind: "fix", reported: true }]]) });
  mine(this).every = "fix";
});

// ---- Thens ----

function settled(world: object): CellCtx {
  const run = cell(world);
  assert.ok(mine(world).installed, "the cell never ran");
  assert.equal(run.error, null, `the cell failed: ${run.error instanceof Error ? run.error.stack : String(run.error)}`);
  return run;
}

function reports(run: CellCtx): Record<string, any>[] {
  return run.calls.filter((x) => x.route === "/stage" && x.body.stageId === "address" && x.body.status !== "started").map((x) => x.body);
}

function record(world: object, which: string): Record<string, any> {
  const run = settled(world);
  const n = ordinal(which);
  const r = reports(run).filter((b) => Number(b.attempt) === n).at(-1);
  assert.ok(r, `address's ${which} attempt never ended: the attempts that ended were ${JSON.stringify(reports(run).map((b) => `${b.attempt} ${b.status}`))}`);
  return r;
}

function describeAddresser(m: Mine): string {
  return m.addresser.length ? m.addresser.map((a) => `address attempt ${a.attempt}`).join(", ") : "never";
}

function addresserIn(world: object, which: string): AddresserRun {
  settled(world);
  const m = mine(world);
  const n = ordinal(which);
  const a = m.addresser.find((x) => x.attempt === n);
  assert.ok(a, `the PR addresser didn't run in address's ${which} attempt: it ran in ${describeAddresser(m)}`);
  return a;
}

function namesLine(world: object, text: string, n: number): boolean {
  const words = lineText(world, n).split("`")[0]!.trim().replace(/[.!?]+$/, "");
  return new RegExp(`Definition of Done line ${n}(?!\\d)`).test(text) || (words !== "" && text.includes(words));
}

function shaOf(world: object, name: string): string {
  const sha = mine(world).shas.get(name);
  assert.ok(sha, `no commit was made as "${name}": the PR addresser ran in ${describeAddresser(mine(world))}`);
  return sha;
}

Then(/^the PR addresser ran in address's (\w+) attempt$/, function (which: string) {
  addresserIn(this, which);
});

Then(/^the PR addresser's brief in address's (\w+) attempt names Definition of Done line (\d+) as a finding$/, function (which: string, n: string) {
  const a = addresserIn(this, which);
  assert.ok(namesLine(this, a.prompt, Number(n)), `the PR addresser's brief in address's ${which} attempt doesn't name Definition of Done line ${n}:\n${a.prompt}`);
});

Then(/^the PR addresser's brief in address's (\w+) attempt doesn't name Definition of Done line (\d+) as a finding$/, function (which: string, n: string) {
  const a = addresserIn(this, which);
  assert.ok(!namesLine(this, a.prompt, Number(n)), `the PR addresser's brief in address's ${which} attempt names Definition of Done line ${n}:\n${a.prompt}`);
});

Then(/^the PR addresser's brief in address's (\w+) attempt holds "((?:[^"\\]|\\.)*)"$/, function (which: string, quoted: string) {
  const text = unquote(quoted);
  const a = addresserIn(this, which);
  assert.ok(a.prompt.includes(text), `the PR addresser's brief in address's ${which} attempt doesn't hold ${JSON.stringify(text)}:\n${a.prompt}`);
});

Then(/^address's (\w+) attempt ends (passed|failed)$/, function (which: string, status: string) {
  const r = record(this, which);
  assert.equal(r.status, status, `address's ${which} attempt ended ${r.status}: ${String(r.failureReason ?? r.message ?? "")}`);
});

Then(/^address's (\w+) attempt's findings (name|don't name) Definition of Done line (\d+)$/, function (which: string, verb: string, n: string) {
  const r = record(this, which);
  const findings = String(r.failureReason ?? "");
  const named = new RegExp(`Definition of Done line ${n}(?!\\d)`).test(findings);
  assert.equal(named, verb === "name", `address's ${which} attempt's findings ${named ? "name" : "don't name"} Definition of Done line ${n}: ${findings || "(none)"}`);
});

Then(/^address's (\w+) attempt's findings hold "((?:[^"\\]|\\.)*)"$/, function (which: string, quoted: string) {
  const text = unquote(quoted);
  const r = record(this, which);
  const findings = String(r.failureReason ?? "");
  assert.ok(findings.includes(text), `address's ${which} attempt's findings don't hold ${JSON.stringify(text)}: ${findings || "(none)"}`);
});

Then(/^address's (\w+) attempt's message doesn't say "((?:[^"\\]|\\.)*)"$/, function (which: string, quoted: string) {
  const text = unquote(quoted);
  const r = record(this, which);
  const message = String(r.message ?? "");
  assert.ok(!message.includes(text), `address's ${which} attempt's message says ${JSON.stringify(text)}:\n${message}`);
});

Then("no message the address stage recorded says {string}", function (text: string) {
  const run = settled(this);
  const said = reports(run).filter((b) => [b.message, b.failureReason].some((x) => String(x ?? "").includes(text)));
  assert.deepEqual(said.map((b) => `attempt ${b.attempt} ${b.status}: ${String(b.message ?? b.failureReason)}`), [], `an address message says ${JSON.stringify(text)}`);
});

Then("the PR reviewer never ran", function () {
  settled(this);
  const c = pr128(this);
  assert.equal(c.reviewerCalls.length, 0, `the PR reviewer ran ${c.reviewerCalls.length} times`);
});

Then("the cell checked the Definition of Done at {string} in address's second attempt", function (name: string) {
  const run = settled(this);
  const sha = shaOf(this, name);
  const checks = run.calls.filter((x) => x.route === "/policy-results" && x.body.file === "dod" && x.body.stageId === "address" && Number(x.body.attempt) === 2);
  assert.ok(checks.some((x) => x.body.checkedSha === sha), `address's second attempt checked the Definition of Done at ${checks.map((x) => short(String(x.body.checkedSha))).join(", ") || "nothing"}, not ${name} (${short(sha)})`);
});

Then("the PR reviewer's brief names {string} as the head to review", function (name: string) {
  settled(this);
  const sha = shaOf(this, name);
  const r = reviewerCall(pr128(this), 1);
  assert.equal(r.head, sha, `the PR reviewer ran at ${short(r.head)}, not ${name} (${short(sha)})`);
  assert.ok(r.prompt.includes(sha), `the PR reviewer's brief doesn't name ${name} (${sha})`);
});

function question(world: object): string {
  const run = settled(world);
  const asked = run.calls.filter((x) => x.route === "/transition" && x.body.question).map((x) => String(x.body.question.body ?? ""));
  assert.ok(asked.length, "the owner was asked no question");
  return asked.at(-1)!;
}

Then("the owner's question quotes Definition of Done line {int} {string}", function (n: number, text: string) {
  assert.equal(lineText(this, n), text, `Definition of Done line ${n} is "${lineText(this, n)}"`);
  const q = question(this);
  assert.ok(q.includes(text), `the owner's question doesn't quote Definition of Done line ${n}:\n${q}`);
});

Then("the owner's question holds {string}", function (text: string) {
  const q = question(this);
  assert.ok(q.includes(text), `the owner's question doesn't hold ${JSON.stringify(text)}:\n${q}`);
});

Then("the owner's question says the line was judged, not run", function () {
  const q = question(this);
  assert.match(q, /judged, not run/, `the owner's question doesn't say the line was judged, not run:\n${q}`);
});
