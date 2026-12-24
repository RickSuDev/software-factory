// Step definitions for features/pbi-1005-failure-reason-from-findings-not-pr-body.feature.
//
// Every scenario runs the engine through PBI 18's harness (setUp, "the cell runs" and runTheCell). A run that "has
// passed Green and Self-review" is PBI 18's signed-off run resumed at open-pr, with no PR yet. A run "whose PR is open"
// is that run with PR #57 open in PBI 128's fake repo host, with PBI 128's scripted PR reviewer and PR addresser on it.
// A run "whose PR is in review" is PBI 130's, at address. "The run resumes at the <stage> stage" is PBI 756's step,
// which sets the claim's next stage.
//
// What this file puts on the run, just before the cell runs:
// - The open-pr agent. "The agent drafts the PR body" makes open-pr's own agent call answer with that body, on every
//   open-pr attempt. The Definition of Done judge's calls and the risk classifier's go to PBI 18's agent.
// - The Understand agent. "The agent's Understand attempt succeeds with the message M" makes Understand's call end ok,
//   its text M.
// - The PR reviewer's message. "... and ends with the message M" puts M in the reviewer's first answer, on a line of
//   its own just before its last line, which must stay APPROVED or `OPEN: <n>` for the engine to read the review.
// - The address stage's addresser message. "... and ends with the message M" makes the addresser's call at address
//   answer with M, after PBI 128's addresser has made its commit or written its reply. The answer ends with the address
//   stage's completion result on a line of its own after M, as a finished addresser's does, so address goes on to CI.
// - Fake CI, by commit and by check, through the cell API's `checks` and `ciChecks`. A commit is one of these:
//   - "open-pr's head": the first commit CI is asked about while open-pr runs, other than the base commit.
//   - "the addresser's fix" and "the addresser's commit": a commit PBI 128's PR addresser made, at pr-review or address.
//   - "the head address pushes": the first commit CI is asked about while address runs, other than the base commit and
//     the addresser's own, as when the addresser only replied and made no commit.
//   Each check the scenario names on a commit failed there, with its URL and no failing test named. Any other commit
//   has one check, "ci", which passes. `checks` answers failure when a check failed, and success otherwise.
// - The Definition of Done line "that held at Green's head but does not hold at open-pr's head" is judged failed in
//   open-pr's first attempt and passed in every other stage and attempt, as a line Green's gate passed and the head
//   open-pr checks no longer meets. A line "judged by the CI check C" is the line with `ci: C`, so CI judges it once a
//   commit is pushed.
//
// An attempt's record is its last /stage report other than `started`, as PBI 756 reads it: its status and its
// `failureReason`.
import { BeforeStep, Given, Then } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CiCheck } from "../../src/adapters/types.ts";
import { ADDRESS_DONE } from "../../src/cell/address-end.ts";
import { loadSop } from "../../src/config/sop.ts";
import { setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { ctx as pr128, newPass, raise, that } from "./pbi-128.steps.ts";

const PR = 57;
const ADDRESSER = "factory-pr-addresser";
const SOP_TEXT = readFileSync(join(process.cwd(), "sop/default.yml"), "utf8");

type Role = "open-pr head" | "addresser" | "address head";
type Check = { name: string; conclusion: "success" | "failure"; url: string; failingTests: string[] };

type Mine = {
  /** The PR body open-pr's agent drafts, once a step set it. */
  body: string | null;
  /** The message Understand's agent ends with, once a step set it. */
  understandSays: string | null;
  /** The message the addresser at address ends with, once a step set it. */
  addresserSays: string | null;
  /** The Definition of Done line that fails at open-pr's head only. */
  failsAtOpenPr: string | null;
  /** The checks that failed on each commit, by its role. */
  rules: Map<Role, Check[]>;
  /** The commit open-pr's head is, once CI was asked about it. */
  openPrHead: string | null;
  /** The commit address pushes, once CI was asked about it. */
  addressHead: string | null;
  installedOn: CellCtx | null;
};

function mine(world: object): Mine {
  const w = world as { pbi1005?: Mine };
  w.pbi1005 ??= { body: null, understandSays: null, addresserSays: null, failsAtOpenPr: null, rules: new Map(), openPrHead: null, addressHead: null, installedOn: null };
  return w.pbi1005;
}

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function fail(world: object, role: Role, name: string, url: string): void {
  const m = mine(world);
  const list = m.rules.get(role) ?? [];
  list.push({ name, conclusion: "failure", url, failingTests: [] });
  m.rules.set(role, list);
}

// ---- the runs ----

Given("a run for item {int} that has passed Green and Self-review", function (_item: number) {
  setUp(this, "open-pr", true);
  mine(this);
});

Given("a run for item {int} whose PR is open", function (_item: number) {
  const run = setUp(this, "open-pr", true);
  run.prNumber = PR;
  pr128(this);
  mine(this);
});

Given("a run for item {int} whose item has {int} acceptance criteria", function (_item: number, n: number) {
  const run = setUp(this, "understand", false);
  run.criteria = n;
  mine(this);
});

Given("a person has merged the run's PR", function () {
  const pr = pr128(this).host.prs.find((p) => p.number === PR);
  assert.ok(pr, `the repo host has no PR ${PR}`);
  Object.assign(pr, { open: false, merged: true, mergeSha: "m3rged1" });
});

// ---- the agents ----

Given("the agent drafts the PR body:", function (body: string) {
  mine(this).body = body;
});

Given("the agent drafts a PR body of {int} characters that starts {string}", function (length: number, start: string) {
  const body = `${start}\n\n${"Invoices round their totals the wrong way, and this body runs on. ".repeat(Math.ceil(length / 60))}`.slice(0, length);
  assert.equal(body.length, length);
  mine(this).body = body;
});

Given("the agent drafts a PR body that starts {string}", function (start: string) {
  mine(this).body = `${start}\n\nInvoices round their totals the wrong way.`;
});

Given("the agent's Understand attempt succeeds with the message {string}", function (text: string) {
  mine(this).understandSays = text;
});

Given("no time limit, error, exit code, failed last message or findings is known for that attempt", function () {
  const m = mine(this);
  const run = cell(this);
  assert.equal(run.nextStage, "understand", "the run doesn't resume at understand");
  assert.ok(m.understandSays !== null, "the Understand attempt's message wasn't set");
  // Understand's call ends ok, so it leaves no last message of a failed call, exit code or error, and it has no gate.
  const sop = loadSop(SOP_TEXT);
  assert.equal(sop.stages.find((s) => s.id === "understand")?.timeout, undefined, "the SOP gives understand a time limit");
});

Given("the PR reviewer finds {string} on line {int} of {string} and ends with the message {string}",
  function (body: string, line: number, path: string, message: string) {
    const c = pr128(this);
    raise(c, 1, { path, line, body });
    const prev = c.reword;
    c.reword = (n, answer) => {
      const a = prev ? prev(n, answer) : answer;
      if (n !== 1) return a;
      const lines = a.split("\n");
      return [...lines.slice(0, -1), message, lines.at(-1)!].join("\n");
    };
  });

Given("the PR addresser fixes the finding with a new commit", function () {
  const c = pr128(this);
  newPass(c).actions.set(that(c), { kind: "fix" });
});

Given("the PR addresser fixes the thread with a new commit and ends with the message {string}", function (message: string) {
  const c = pr128(this);
  const person = c.personThreads[0];
  assert.ok(person, "no person's thread was set up");
  newPass(c).actions.set(person.body, { kind: "fix" });
  mine(this).addresserSays = message;
});

Given("the PR addresser answers the thread with a reply and no new commit, and ends with the message {string}", function (message: string) {
  const c = pr128(this);
  const person = c.personThreads[0];
  assert.ok(person, "no person's thread was set up");
  newPass(c).actions.set(person.body, { kind: "reply", body: "Half to even is what the tax office asks for, so the rounding mode stays." });
  mine(this).addresserSays = message;
});

// ---- the Definition of Done ----

Given("that line held at Green's head but does not hold at open-pr's head", function () {
  const run = cell(this);
  const line = /^- \[ \] (.*)$/m.exec(run.dod)?.[1];
  assert.ok(line, "the repo's Definition of Done has no line");
  mine(this).failsAtOpenPr = line;
});

Given("the repo's Definition of Done has the line {string} judged by the CI check {string}", function (line: string, check: string) {
  cell(this).dod = `- [ ] ${line} \`ci: ${check}\`\n`;
});

// ---- CI ----

Given("CI reports the check {string} failed on open-pr's head at {string}", function (check: string, url: string) {
  fail(this, "open-pr head", check, url);
});

Given("CI reports these checks failed on open-pr's head:", function (table: DataTable) {
  for (const r of table.hashes()) fail(this, "open-pr head", r.check!, r.url!);
});

Given(/^CI reports the check "([^"]+)" failed on the addresser's (?:fix|commit) at "([^"]+)"$/, function (check: string, url: string) {
  fail(this, "addresser", check, url);
});

Given("CI reports the check {string} failed on the head address pushes at {string}", function (check: string, url: string) {
  fail(this, "address head", check, url);
});

// ---- installing it all on the run, just before it runs ----

function install(world: object, run: CellCtx): void {
  const m = mine(world);
  if (m.installedOn === run) return;
  m.installedOn = run;
  const addresserShas = () => (world as { pbi128?: { addresserShas: string[] } }).pbi128?.addresserShas ?? [];
  const roleOf = (sha: string, base?: string): Role | null => {
    if (addresserShas().includes(sha)) return "addresser";
    if (m.openPrHead === sha) return "open-pr head";
    if (m.addressHead === sha) return "address head";
    if (base === "base" || sha === git(run.origin, "rev-parse", "main")) return null;
    if (m.openPrHead === null && run.stage === "open-pr") {
      m.openPrHead = sha;
      return "open-pr head";
    }
    if (m.addressHead === null && run.stage === "address") {
      m.addressHead = sha;
      return "address head";
    }
    return null;
  };
  const checksOn = (sha: string, base?: string): Check[] => {
    const role = roleOf(sha, base);
    return (role && m.rules.get(role)) || [{ name: "ci", conclusion: "success", url: "https://github.com/acme/widgets/actions/runs/1", failingTests: [] }];
  };
  run.checks = async (sha: string) => (checksOn(sha).some((x) => x.conclusion === "failure") ? "failure" : "success");
  run.apiExtra = {
    ...run.apiExtra,
    async ciChecks(sha: string, base?: string): Promise<CiCheck[]> {
      run.calls.push({ route: "/ci-checks", body: { sha } });
      return checksOn(sha, base).map((x) => ({ ...x, failingTests: [...x.failingTests] }));
    },
  };

  const prev = run.agent;
  run.agent = async (a, base) => {
    const own = a.mode !== "judge" && a.agent === undefined && !String(a.prompt).startsWith("# Definition of Done");
    const answer = (text: string) => ({ ok: true, text, costUsd: 0.5, tokensIn: 10, tokensOut: 5, model: a.model, limit: null, usage: null, transcript: "{}\n" });
    if (own && run.stage === "open-pr" && m.body !== null) return answer(m.body);
    if (own && run.stage === "understand" && m.understandSays !== null) return answer(m.understandSays);
    if (m.failsAtOpenPr !== null && run.stage === "open-pr" && String(a.prompt).startsWith("# Definition of Done")) {
      const openPrStarts = run.calls.filter((x) => x.route === "/stage" && x.body.stageId === "open-pr" && x.body.status === "started").length;
      if (openPrStarts === 1) {
        const judged = [...String(a.prompt).matchAll(/^\{"index":(\d+),"criterion":"(.*)"\}$/gm)];
        return answer(judged.map((g) => {
          const line = JSON.parse(`"${g[2]}"`) as string;
          const failed = line === m.failsAtOpenPr;
          return JSON.stringify({ index: Number(g[1]), status: failed ? "failed" : "passed", reason: failed ? "The head open-pr checks no longer meets this line." : "judged" });
        }).join("\n"));
      }
    }
    const r = prev ? await prev(a, base) : await base(a);
    if (a.agent === ADDRESSER && run.stage === "address" && m.addresserSays !== null) return { ...r, text: `${m.addresserSays}\n${ADDRESS_DONE}` };
    return r;
  };
}

BeforeStep({ tags: "@pbi-1005" }, function ({ pickleStep }) {
  const w = this as { pbi18?: CellCtx };
  if (pickleStep.text === "the cell runs" && w.pbi18) install(this, w.pbi18);
});

// ---- the attempt records ----

function failureReasonOf(world: object, stage: string, attempt: number): string {
  const c = cell(world);
  const all = [...(c.earlierCalls ?? []), ...c.calls].filter((x) => x.route === "/stage").map((x) => x.body);
  const closing = all.filter((b) => b.stageId === stage && b.attempt === attempt && b.status !== "started").at(-1);
  assert.ok(closing, `the cell closed no ${stage} attempt ${attempt}: its reports were ${JSON.stringify(all.map((b) => `${b.stageId} ${b.attempt} ${b.status}`))}; ` +
    `the cell ${c.error ? `failed: ${String(c.error)}` : `ended ${c.result}`}`);
  assert.equal(closing.status, "failed", `${stage} attempt ${attempt} is recorded as ${closing.status}`);
  assert.equal(typeof closing.failureReason, "string", `${stage} attempt ${attempt} is recorded with no failure reason`);
  return closing.failureReason as string;
}

Then("the failure reason of {word} attempt {int} does not contain {string}", function (stage: string, attempt: number, text: string) {
  const reason = failureReasonOf(this, stage, attempt);
  assert.ok(!reason.includes(text), `${stage} attempt ${attempt}'s failure reason contains "${text}": ${JSON.stringify(reason)}`);
});
