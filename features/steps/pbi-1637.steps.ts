// Step definitions for features/pbi-1637-addresser-judges-by-scope-and-answers-every-comment.feature.
//
// The cell scenarios run the engine through PBI 18's harness, with PBI 128's fake repo host and PR reviewer, PBI 152's
// run at address and PBI 258's people's threads, or, where a claim ends while CI still runs, PBI 130's run and thread
// with PBI 515's first claim and fake clock and PBI 423's next claim. The allowlist is the cell context's
// `trustedLogins`, through PBI 328's hook. Thens other files own, such as "the factory resolved the thread <t>", hand
// this feature's scenarios to this file through `pbi1637Thens` on the world. On top of those:
//
// - The PR addresser at address is this file's. A step scripts what its first, second and later calls do with each thread
//   their brief holds, in the reply file the brief names, one JSON line per thread:
//     {"threadId":"PT-1","fixed":true,"commit":"<sha>","body":"<what changed>"}   fixed by that commit, with its account
//     {"threadId":"PT-1","fixed":true,"body":"<what changed>"}                    fixed by a new `prSummary`, no commit
//     {"threadId":"PT-1","body":"<the evidence>"}                                 declined
//     {"threadId":"PT-1","needsPerson":true,"body":"<what blocks it>"}            left for a person
//   A fix with no account has no `body`, and a blank account is a `body` of spaces. Each fix is a commit of its own,
//   and `commit` is its SHA in the cell's checkout when the addresser made it, before any rewording for the push. A
//   later call adds its lines to the same file, and the last line for a thread stands.
// - Each claim's context is as the cell API hands it: the open threads' comments by the people the repo trusts and by its
//   trusted bot, each thread's comment count, and the bot's login. The next claim's `ciWait` is the first claim's
//   `ciPending` as the cell API's own ciPendingOf reads it, so a field that function drops never reaches the claim.
// - The owner's answer to a question is the context's `answered`, as #1102 has it. Its question is the one the
//   factory asks about the thread, and the context's `answeredThreads` is what the cell API's own function makes of both.
//
// What the Thens read:
// - The factory's replies, resolves and reads of CI are logged in order, with how many calls the cell had made by then.
//   "The factory's reply in the thread" is its newest one there in the scenario. "That reply" is the one the Then before
//   counted.
// - A reply links a commit when it holds https://github.com/acme/app/commit/<sha>.
// - A question names a thread when it holds the thread's first comment.
// - A brief, or the agent file, is read one entry at a time: a list entry or a paragraph, its fenced blocks left out. It
//   "tells the addresser to <instruction>" when one entry holds every part of that instruction. Its outcomes are the
//   entries of the list right after the entry or heading that says "outcomes", each opening with its name in bold.
// - The addresser's second brief "says the account is missing" for a thread when a section it has and the first brief
//   hasn't says so and names the thread, by its id or its first comment.
//
// A Given never fails on what the factory did in an earlier claim: it's kept, and the Thens fail on it.
import { Before, BeforeStep, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ADDRESS_DONE } from "../../src/cell/address-end.ts";
import { NEW_SUMMARY_KEY, SUMMARY_THREADS_KEY } from "../../src/cell/pr-body.ts";
import { answeredThreads, personQuestion } from "../../src/cell/thread-answers.ts";
import type { AnsweredQuestion } from "../../src/core/answered-question.ts";
import { ciPendingOf } from "../../src/control/cell-api.ts";
import { ctx as pr128, done, ordinal, question, type AgentRecord } from "./pbi-128.steps.ts";
import { runTheCell, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { shaOf } from "./pbi-292.steps.ts";
import { beginNextClaim, mine as mine515 } from "./pbi-515.steps.ts";

const REPO = "acme/app";
const PR = 57;
const KEY = `${REPO}#${PR}`;
const BRANCH = "factory/pbi-482-r1";
const BOT = "factory[bot]";
const ADDRESSER = "factory-pr-addresser";
const PEOPLE = ["owner", "octo"];
const LONG = { timeout: 180_000 };

type Act =
  /** `commit`: a new one of its own, the one an earlier call made for the thread, or none, as for the PR's description. */
  | { kind: "fix"; account: string | null; commit: "new" | "same" | "none"; message?: string; summary?: string }
  | { kind: "decline"; body: string }
  | { kind: "person"; reason: string };
type Logged = { kind: "checks" | "reply" | "resolve"; calls: number; threadId?: string; body?: string; sha?: string; result?: string };
type Mine = {
  /** What the addresser's calls do, by call, then by the thread's first comment. */
  passes: Map<string, Act>[];
  /** What every call does with a thread its pass says nothing about. */
  always: Map<string, Act>;
  calls: (AgentRecord & { attempt: number })[];
  /** The commits each thread's fixes made, oldest first, by the thread's first comment. */
  commits: Map<string, string[]>;
  log: Logged[];
  /** The replies the log held when the first claim ended, once a step asks. */
  repliesAtClaimEnd: { threadId: string; count: number } | null;
  that: Logged | null;
  installedOn: CellCtx | null;
  loaded: { brief?: string; "agent file"?: string };
};

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function mine(world: object): Mine {
  const { pbi1637: m } = world as { pbi1637?: Mine };
  assert.ok(m, "this isn't a #1637 scenario");
  return m;
}

function cell(world: object): CellCtx {
  const { pbi18 } = world as { pbi18?: CellCtx };
  assert.ok(pbi18, "no run was set up");
  return pbi18;
}

function threadId(world: object, body: string): string {
  const all = pr128(world).personThreads;
  const t = all.find((x) => x.body === body);
  assert.ok(t, `no person's thread "${body}"; they are ${JSON.stringify(all.map((x) => x.body))}`);
  return t.threadId;
}

// ---- the fakes, put on the run just before its first claim ----

Before({ tags: "@pbi-1637" }, function () {
  (this as { pbi1637?: Mine }).pbi1637 = {
    passes: [], always: new Map(), calls: [], commits: new Map(), log: [], repliesAtClaimEnd: null, that: null, installedOn: null, loaded: {},
  };
  (this as Pbi1637World).pbi1637Thens = thens;
});

function addresser(world: object, a: { prompt: string; cwd: string; model: string; mode: string; agent?: string }) {
  const m = mine(world);
  const c = pr128(world);
  const run = cell(world);
  const k = m.calls.length;
  const started = run.calls.filter((x) => x.route === "/stage" && x.body.status === "started" && x.body.stageId === "address").at(-1);
  const rec: AgentRecord = {
    stage: run.stage, agent: a.agent, prompt: a.prompt, mode: a.mode, index: run.calls.length,
    head: git(a.cwd, "rev-parse", "HEAD"), originHead: git(run.root, "--git-dir", run.origin, "rev-parse", BRANCH),
  };
  m.calls.push({ ...rec, attempt: Number(started?.body.attempt ?? 0) });
  // PBI 515 counts the next claim's calls in PBI 128's record.
  c.agentCalls.push(rec);
  c.addresserCalls.push(rec);
  const replyFile = /reply file is `([^`]+)`/.exec(a.prompt)?.[1];
  const write = (line: Record<string, unknown>) => { if (replyFile) appendFileSync(replyFile, JSON.stringify(line) + "\n"); };
  for (const t of c.personThreads) {
    if (!a.prompt.includes(t.threadId)) continue;
    const act = m.passes[k]?.get(t.body) ?? m.always.get(t.body);
    if (!act) continue;
    if (act.kind === "decline") write({ threadId: t.threadId, body: act.body });
    else if (act.kind === "person") write({ threadId: t.threadId, needsPerson: true, body: act.reason });
    else {
      const made = m.commits.get(t.body) ?? [];
      if (act.commit === "new" || (act.commit === "same" && !made.length)) made.push(commitFix(world, a.cwd, t.body, act.message));
      m.commits.set(t.body, made);
      if (act.summary !== undefined) write({ [NEW_SUMMARY_KEY]: act.summary, [SUMMARY_THREADS_KEY]: [t.threadId] });
      write({ threadId: t.threadId, fixed: true, ...(made.length ? { commit: made.at(-1) } : {}), ...(act.account === null ? {} : { body: act.account }) });
    }
  }
  return { ok: true, text: `Worked each comment.\n${ADDRESS_DONE}`, costUsd: 0.5, tokensIn: 10, tokensOut: 5, model: a.model, limit: null, usage: null,
    transcript: "{}\n", sessionId: `addresser-${k + 1}` };
}

function commitFix(world: object, cwd: string, body: string, message?: string): string {
  const shas = pr128(world).addresserShas;
  mkdirSync(join(cwd, "src"), { recursive: true });
  writeFileSync(join(cwd, "src", `fix-${shas.length + 1}.txt`), `${body}\n`);
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", message ?? `address a comment, fix ${shas.length + 1}`);
  shas.push(git(cwd, "rev-parse", "HEAD"));
  return shas.at(-1)!;
}

/** The context's review text and CI wait, as the cell API hands them to the claim that is about to run. */
function handOver(world: object) {
  const run = cell(world);
  const open = (pr128(world).host.reviewComments.get(KEY) ?? []).filter((x) => !x.resolved);
  const threadCommentCounts: Record<string, number> = {};
  for (const x of open) threadCommentCounts[x.threadId] = (threadCommentCounts[x.threadId] ?? 0) + 1;
  const waited = (run.earlierCalls ?? []).filter((x) => x.route === "/stage" && x.body.status === "stopped" && x.body.ciPending).at(-1);
  const trustedComments = open.filter((x) => x.author === BOT || PEOPLE.includes(x.author)).map(({ threadId, path, line, author, body }) => ({ threadId, path, line, author, body }));
  const answered = run.context?.answered as AnsweredQuestion | undefined;
  run.context = {
    ...run.context, threadCommentCounts, trustedBot: BOT, trustedLogins: PEOPLE, trustedComments,
    ...(answered ? { answeredThreads: answeredThreads(trustedComments, BOT, [answered]) } : {}),
    ...(waited ? { ciWait: { stageId: String(waited.body.stageId), ...ciPendingOf(waited.body.ciPending, new Date(mine515(world).t)) } } : {}),
  };
}

function install(world: object) {
  const m = mine(world);
  const run = cell(world);
  if (m.installedOn === run) return;
  m.installedOn = run;
  pr128(world);
  const host = run.repoHost!;
  run.repoHost = new Proxy(host, {
    get(target, key) {
      const real = Reflect.get(target, key) as unknown;
      if (typeof real !== "function") return real;
      if (key === "replyToThread") {
        return async (repo: string, id: string, body: string) => {
          const r: unknown = await real.call(target, repo, id, body);
          m.log.push({ kind: "reply", threadId: id, body, calls: run.calls.length });
          return r;
        };
      }
      if (key === "resolveThread") {
        return async (repo: string, id: string) => {
          const r: unknown = await real.call(target, repo, id);
          m.log.push({ kind: "resolve", threadId: id, calls: run.calls.length });
          return r;
        };
      }
      return real.bind(target);
    },
  });
  const checks = run.checks!;
  run.checks = async (sha: string) => {
    const result = await checks(sha);
    m.log.push({ kind: "checks", sha, result, calls: run.calls.length });
    return result;
  };
  const wrapped = run.wrapAgent!;
  run.wrapAgent = (base) => {
    const others = wrapped(base);
    return async (a: any) => (a.agent === ADDRESSER && run.stage === "address" ? addresser(world, a) : others(a));
  };
  run.prelude = async () => handOver(world);
}

BeforeStep({ tags: "@pbi-1637" }, function ({ pickleStep }) {
  if (!(this as { pbi18?: CellCtx }).pbi18) return;
  const text = pickleStep.text;
  if (text === "the cell runs" || text === "the cell builds the PR addresser's brief" || /^address pushed the commit .* and ended its claim/.test(text)) install(this);
  if (text === "the next claim's cell runs from address") beginNextClaim(this);
});

// ---- Givens: what the PR addresser does ----

/** Scripts the addresser's call `n`, from 1, on the thread. */
function on(world: object, n: number, body: string, act: Act) {
  threadId(world, body);
  const { passes } = mine(world);
  while (passes.length < n) passes.push(new Map());
  passes[n - 1].set(body, act);
}

const fix = (account: string | null, message?: string): Act => ({ kind: "fix", account, commit: "new", ...(message ? { message } : {}) });

Given("the PR addresser fixes the thread {string} with a new commit, with the account {string}", function (body: string, account: string) {
  on(this, 1, body, fix(account));
});

Given("the PR addresser fixes each of these threads with a commit of its own:", function (table: DataTable) {
  for (const r of table.hashes()) on(this, 1, r.thread, fix(r.account));
});

Given("the PR addresser fixes the thread {string} with a commit whose message holds {string}, with the account {string}", function (body: string, marker: string, account: string) {
  on(this, 1, body, fix(account, `address a comment ${marker}`));
});

Given("the PR addresser's first fix of the thread {string} is a commit CI fails on", function (body: string) {
  pr128(this).ci.addresserFirstFails = true;
  pr128(this).last = body;
  on(this, 1, body, fix("Totals now read the rate."));
});

Given("the PR addresser's second attempt fixes the thread with another commit, with the account {string}", function (account: string) {
  const body = pr128(this).last;
  assert.ok(body, "no thread was named before this step");
  on(this, 2, body, fix(account));
});

Given("CI passes on that second commit", function () {
  const { ci } = pr128(this);
  assert.ok(ci.addresserFirstFails && !ci.addresserAllFail, "the scenario's CI doesn't fail on the first fix alone");
});

Given(/^the PR addresser first marks the thread "([^"]*)" fixed by a new commit, with (no|a blank) account$/, function (body: string, which: string) {
  pr128(this).last = body;
  on(this, 1, body, fix(which === "no" ? null : "   "));
});

Given("the PR addresser first fixes both threads, with the account {string} for {string} and no account for {string}", function (account: string, given: string, missing: string) {
  on(this, 1, given, fix(account));
  on(this, 1, missing, fix(null));
  pr128(this).last = missing;
});

Given("the PR addresser first fixes the thread {string} by a new summary for PR {int}'s description, with no commit and no account", function (body: string, _pr: number) {
  const c = pr128(this);
  c.last = body;
  // The description the factory last wrote, on the PR and in the context, as the cell API hands it over (#1202).
  const summary = "## Problem\n\nItem 482 asked for it.";
  const pr = c.host.prs.find((x) => x.repo === REPO && x.number === PR);
  assert.ok(pr, `the repo host holds no PR ${PR}`);
  pr.body = `${summary}\n\nRefs #482\n\nReviewed against the factory's default \`pr-review.md\`.`;
  const run = cell(this);
  run.context = { ...run.context, prWrittenFrom: { summary, tier: "Low", reasons: ["the fake classifier's call"], selfReviewRounds: 1, scenarios: [["Criterion 1 holds", "failed", "passed"]] } };
  on(this, 1, body, { kind: "fix", account: null, commit: "none", summary: "## Problem\n\nItem 482 asked for it. The flat rate stays, since refunds need it." });
});

Given("handed the thread back, the PR addresser gives the account {string}", function (account: string) {
  const body = pr128(this).last;
  assert.ok(body, "no thread was named before this step");
  const first = mine(this).passes[0]?.get(body);
  assert.ok(first?.kind === "fix", "the PR addresser's first call doesn't fix that thread");
  on(this, 2, body, { kind: "fix", account, commit: first.commit === "none" ? "none" : "same" });
});

Given("the PR addresser marks the thread {string} fixed by a new commit and gives no account however often it's asked", function (body: string) {
  threadId(this, body);
  mine(this).always.set(body, { kind: "fix", account: null, commit: "same" });
});

Given("the PR addresser declines the thread {string} with the evidence {string}", function (body: string, evidence: string) {
  on(this, 1, body, { kind: "decline", body: evidence });
});

Given("the PR addresser declines both threads, writing {string} itself only for {string}", function (opening: string, body: string) {
  threadId(this, body);
  for (const t of pr128(this).personThreads) {
    on(this, 1, t.body, { kind: "decline", body: `${t.body === body ? `${opening} ` : ""}The issue leaves this out of scope.` });
  }
});

Given("the PR addresser declines the thread {string} and fixes the thread {string} with a new commit", function (declined: string, fixed: string) {
  on(this, 1, declined, { kind: "decline", body: "The issue leaves the tax table out of scope." });
  on(this, 1, fixed, fix("The limit is now called maxRetries."));
});

Given("the PR addresser would mark that thread fixed if it was given it", function () {
  const t = pr128(this).personThreads.at(-1);
  assert.ok(t, "no person's thread was set up");
  mine(this).always.set(t.body, { kind: "fix", account: "Refunds read the tax table too.", commit: "same" });
});

Given("the owner answered the question about that thread with {string}", function (answer: string) {
  const t = pr128(this).personThreads.at(-1);
  assert.ok(t, "no person's thread was set up");
  const run = cell(this);
  run.decision = { kind: "answer", text: answer };
  const [first] = (pr128(this).host.reviewComments.get(KEY) ?? []).filter((x) => x.threadId === t.threadId);
  assert.ok(first, "the repo host holds no such thread");
  run.context = { ...run.context, answered: {
    question: personQuestion({ repo: REPO, prNumber: PR, threads: [{ ...first, reason: "The factory has answered this thread twice already." }] }), answer, at: new Date().toISOString(),
  } };
});

Given("the PR addresser leaves the thread {string} for a person, because {string}", function (body: string, reason: string) {
  on(this, 1, body, { kind: "person", reason });
});

Given("the PR addresser leaves these threads for a person:", function (table: DataTable) {
  for (const r of table.hashes()) on(this, 1, r.thread, { kind: "person", reason: r.reason });
});

// ---- Givens: a claim that ended while CI still ran ----

Given("a trusted person's thread {string} on line {int} of {string} is also open on the PR", function (body: string, line: number, path: string) {
  const c = pr128(this);
  const id = `PT-${c.personThreads.length + 1}`;
  const list = c.host.reviewComments.get(KEY) ?? [];
  list.push({ threadId: id, path, line, author: "owner", body, submittedAt: new Date(Date.now() - 3_600_000).toISOString() });
  c.host.reviewComments.set(KEY, list);
  c.personThreads.push({ threadId: id, body });
});

/** PBI 515's "address pushed the commit" has the person's first thread answered by a reply unless PBI 128's script names it. */
function scriptedHere(world: object) {
  const c = pr128(world);
  c.addresses.push({ actions: new Map([[c.personThreads[0].body, { kind: "fix" }]]) });
}

Given("the PR addresser fixed that thread with the commit {string}, with the account {string}", function (_label: string, account: string) {
  // "Address pushed the commit <label>" labels the commit, the head address pushed.
  on(this, 1, pr128(this).personThreads[0].body, fix(account));
  scriptedHere(this);
});

Given("the PR addresser fixed the thread {string} with the commit {string}, and left {string} for a person, because {string}",
  function (fixed: string, _label: string, left: string, reason: string) {
    on(this, 1, fixed, fix("The limit is now called maxRetries."));
    on(this, 1, left, { kind: "person", reason });
    scriptedHere(this);
  });

Given("the factory had posted no reply in that thread when that claim ended", function () {
  const m = mine(this);
  const id = pr128(this).personThreads[0].threadId;
  m.repliesAtClaimEnd = { threadId: id, count: m.log.filter((x) => x.kind === "reply" && x.threadId === id).length };
});

// ---- Whens ----

When("the cell builds the PR addresser's brief", LONG, async function () {
  await runTheCell(this);
});

When(/^a cell loads the PR addresser's (brief|agent file)$/, function (source: "brief" | "agent file") {
  const file = source === "brief" ? "sop/prompts/address.md" : "cell/claude/agents/factory-pr-addresser.md";
  mine(this).loaded[source] = readFileSync(join(process.cwd(), file), "utf8").replace(/^---\n[\s\S]*?\n---\n/, "");
});

// ---- Thens: what the addresser is told ----

const withoutFences = (text: string) => text.replace(/^(`{3,})[^\n`]*\n[\s\S]*?\n\1[ \t]*$/gm, "");

type Entry = { text: string; list: boolean; indent: number };

/** The list entries, headings and paragraphs of a text, each on one line. */
function entries(text: string): Entry[] {
  return withoutFences(text).split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.|#+)\s)/).filter((x) => x.trim()).map((raw) => {
    const line = raw.replace(/^\n+/, "");
    const marker = /^(\s*)(?:[-*]|\d+\.)\s+/.exec(line);
    return { text: (marker ? line.slice(marker[0].length) : line).replace(/\s+/g, " ").trim(), list: !!marker, indent: marker?.[1].length ?? 0 };
  });
}

const SCOPE = [/\b(?:hold|judge)\b.*\bcomment\b.*\bitem's issue\b/i, /\bfirst\b/i];
const TRACE = [/\btrace\b.*\bproblem\b/i, /\bbranch's head\b/i, /\bbefore\b.*\bchang/i];
const SEVERAL = [/\bseveral\b/i, /\bjudge (?:each|every)\b/i, /\bone reply\b/i];
const CLAIM = [/\bclaim to check\b/i, /\bwhoever wrote it\b/i];
const SMALLEST = [/\bsmallest change\b/i, /\bproblem\b/i, /\bone commit (?:for each|per) comment\b/i];
const ASK = [/\bask(?:s|ing)? (?:for )?a person\b/i, /\btwice\b/i, /\bc[ao]mes? back\b/i, /\bno fix passes its tests\b/i];

/** What one entry has to hold for each instruction the scenarios name. */
const INSTRUCTIONS: Record<string, RegExp[]> = {
  "hold each comment against the item's issue first": SCOPE,
  "trace the problem at the branch's head next, before it changes any code": TRACE,
  "trace the problem at the branch's head before it changes any code": TRACE,
  "treat a comment as a claim to check, whoever wrote it": CLAIM,
  "make the smallest change that removes the problem, with one commit for each comment": SMALLEST,
  "change nothing for a comment it declines": [/\bdeclin/i, /\bchange nothing\b/i],
  "decline with the line of the issue the comment falls outside, or the file, line and commit that show the claim is wrong":
    [/\bdeclin/i, /\bline of the issue\b.*\boutside\b/i, /\bfile, (?:the )?line and (?:the )?commit\b/i, /\bclaim\b/i],
  "judge each point of a comment that makes several, and answer them all in one reply": SEVERAL,
  "say what changed for each thread it fixes": [/\bwhat changed\b/i, /\bfix/i, /\b(?:each|every|a) (?:thread|comment)\b/i],
  "say what blocks a comment it leaves for a person": [/\bwhat blocks\b/i, /\bperson\b/i],
  "make every issue, PR, commit and file a reply names a link": [/\b(?:each|every)\b.*\bissue, PR, commit and file\b/i, /\breply\b/i, /\blink/i],
  "decline a comment that falls outside the item or whose claim doesn't hold, with the evidence":
    [/\bdeclin/i, /\boutside the item\b/i, /\bclaim (?:doesn't|does not) hold\b/i, /\bevidence\b/i],
  "ask a person when the factory has answered the thread twice and it came back, or no fix passes its tests": ASK,
};

/** The text of the source: what a step loaded, or the brief the cell gave its first call of the addresser. */
function told(world: object, source: "brief" | "agent file"): string {
  const m = mine(world);
  const loaded = m.loaded[source];
  if (loaded !== undefined) return loaded;
  return brief(world, 1);
}

Then(/^the (brief|agent file) tells the addresser to (.+)$/, function (source: "brief" | "agent file", instruction: string) {
  const parts = INSTRUCTIONS[instruction];
  assert.ok(parts, `this file reads no instruction to "${instruction}"`);
  const all = entries(told(this, source));
  const at = all.findIndex((e) => parts.every((p) => p.test(e.text)));
  assert.ok(at >= 0, `no entry of the ${source} tells the addresser to ${instruction}`);
  if (!/\bnext\b/.test(instruction)) return;
  const scope = all.findIndex((e) => SCOPE.every((p) => p.test(e.text)));
  assert.ok(scope >= 0 && (scope < at || (scope === at && all[at].text.search(/item's issue/i) < all[at].text.search(/\btrace\b/i))),
    `the ${source} tells the addresser to trace the problem before it holds the comment against the item's issue`);
});

const WHEN: Record<string, RegExp[]> = {
  "the comment is inside the item and its claim holds": [/\binside the item\b/i, /\bclaim holds\b/i],
  "the comment falls outside the item, or its claim doesn't hold": [/\boutside the item\b/i, /\bclaim (?:doesn't|does not) hold\b/i],
  "the factory has answered the thread twice and it came back, or no fix passes its tests":
    [/\banswered\b.*\btwice\b/i, /\bc[ao]mes? back\b/i, /\bno fix passes its tests\b/i],
};

Then("the brief gives exactly these outcomes for a comment:", function (table: DataTable) {
  const all = entries(told(this, "brief"));
  const intro = all.findIndex((e, i) => /\boutcomes\b/i.test(e.text) && all[i + 1]?.list === true);
  assert.ok(intro >= 0, "the brief lists no outcomes for a comment");
  const outcomes: { name: string; text: string }[] = [];
  const indent = all[intro + 1].indent;
  for (const e of all.slice(intro + 1)) {
    if (!e.list || e.indent < indent) break;
    if (e.indent > indent) { outcomes.at(-1)!.text += ` ${e.text}`; continue; }
    outcomes.push({ name: (/^\*\*(.+?)[.:]?\*\*/.exec(e.text)?.[1] ?? e.text).toLowerCase(), text: e.text });
  }
  const want = table.hashes();
  assert.deepEqual(outcomes.map((o) => o.name), want.map((r) => r.outcome), "the brief's outcomes for a comment");
  want.forEach((r, i) => {
    const parts = WHEN[r.when];
    assert.ok(parts, `this file reads no outcome for "${r.when}"`);
    assert.ok(parts.every((p) => p.test(outcomes[i].text)), `the brief doesn't say to ${r.outcome} when ${r.when}: ${outcomes[i].text}`);
  });
});

// ---- Thens: the addresser's calls ----

function brief(world: object, n: number): string {
  done(world);
  const { calls } = mine(world);
  assert.ok(calls[n - 1], `the PR addresser ran ${calls.length} time(s), so it has no brief ${n}`);
  return calls[n - 1].prompt;
}

/** The sections of the addresser's second brief that its first one doesn't hold and that say an account is missing. */
function missingAccount(world: object): string[] {
  const first = brief(world, 1);
  return withoutFences(brief(world, 2)).split(/^(?=#{1,6} )/m).filter((s) => !first.includes(s.trim()))
    .filter((s) => /\baccount\b|\bwhat changed\b/i.test(s) && /\bmissing\b|\b(?:no|without an?) account\b/i.test(s));
}

const names = (world: object, text: string, body: string) => text.includes(body) || new RegExp(`\\b${threadId(world, body)}\\b`).test(text);

Then("the PR addresser's second brief names the thread {string} and says its account of what changed is missing", function (body: string) {
  const said = missingAccount(this);
  assert.ok(said.some((s) => names(this, s, body)), `the PR addresser's second brief doesn't say the account for "${body}" is missing`);
});

Then("the PR addresser's second brief doesn't say the account for {string} is missing", function (body: string) {
  const said = missingAccount(this);
  assert.ok(said.length > 0, "the PR addresser's second brief says no account is missing");
  assert.ok(!said.some((s) => names(this, s, body)), `the PR addresser's second brief says the account for "${body}" is missing`);
});

// ---- Thens: the factory's replies ----

function replies(world: object, body: string): Logged[] {
  done(world);
  const id = threadId(world, body);
  return mine(world).log.filter((x) => x.kind === "reply" && x.threadId === id);
}

/** The factory's newest reply in the thread in this scenario. */
function reply(world: object, body: string): string {
  const all = replies(world, body);
  assert.ok(all.length > 0, `the factory posted no reply in the thread "${body}"`);
  return all.at(-1)!.body!;
}

function that(world: object): Logged & { body: string } {
  done(world);
  const r = mine(world).that;
  assert.ok(r, "no reply was named before this step");
  return r as Logged & { body: string };
}

const opens = (text: string, opening: string) => assert.ok(text.startsWith(opening), `the reply doesn't open with "${opening}": ${text}`);
const holds = (text: string, part: string) => assert.ok(text.includes(part), `the reply doesn't hold "${part}": ${text}`);
const linked = (text: string) => [...text.matchAll(/https:\/\/github\.com\/acme\/app\/commit\/([0-9a-f]{7,40})\b/g)].map((m) => m[1]);

/** The reply links this commit and no other. */
function linksOnly(text: string, sha: string) {
  const all = linked(text);
  assert.ok(all.length > 0 && all.every((x) => sha.startsWith(x)), `the reply doesn't link ${sha} alone: ${text}`);
}

/** Commit `n` of the PR addresser's in the scenario, from 1. */
function commitN(world: object, n: number): string {
  const shas = pr128(world).addresserShas;
  assert.ok(shas[n - 1], `the PR addresser made ${shas.length} commit(s), so it has no commit ${n}`);
  return shas[n - 1];
}

Then("the factory posted {int} reply in the thread {string}", function (n: number, body: string) {
  const all = replies(this, body);
  const before = mine(this).repliesAtClaimEnd;
  if (before?.threadId === threadId(this, body)) assert.equal(before.count, 0, `the earlier claim had already replied in the thread "${body}"`);
  assert.equal(all.length, n, `the factory's replies in the thread "${body}" are ${JSON.stringify(all.map((x) => x.body))}`);
  mine(this).that = all.at(-1) ?? null;
});

Then("that reply opens with {string}", function (opening: string) {
  opens(that(this).body, opening);
});

Then("that reply holds {string}", function (text: string) {
  holds(that(this).body, text);
});

Then("that reply links the addresser's commit on GitHub", function () {
  linksOnly(that(this).body, commitN(this, 1));
});

Then("that reply links the second commit on GitHub", function () {
  linksOnly(that(this).body, commitN(this, 2));
});

Then("that reply links the commit {string} on GitHub", function (label: string) {
  linksOnly(that(this).body, shaOf(this, label));
});

Then("that reply links no commit", function () {
  const { body } = that(this);
  assert.deepEqual(linked(body), [], `the reply links a commit: ${body}`);
});

Then("the commit that reply links is on PR {int}'s branch on GitHub", function (_pr: number) {
  const { body } = that(this);
  const shas = [...new Set(linked(body))];
  assert.equal(shas.length, 1, `the reply links ${shas.length} commits: ${body}`);
  const run = cell(this);
  // Only the commits the run added to GitHub's copy, so a link to an older commit of the branch doesn't count.
  const added = git(run.root, "--git-dir", run.origin, "rev-list", `${run.startHead}..${BRANCH}`).split("\n").filter(Boolean);
  assert.ok(added.some((x) => x.startsWith(shas[0])), `${shas[0]} isn't a commit the run added to the PR's branch on GitHub: ${added.join(", ")}`);
});

Then(/^the factory posted that reply only after CI passed on the (addresser's|second) commit$/, function (which: string) {
  const r = that(this);
  const { log } = mine(this);
  const sha = commitN(this, which === "second" ? 2 : 1);
  const passed = log.findIndex((x) => x.kind === "checks" && x.sha === sha && x.result === "success");
  assert.ok(passed >= 0, `CI never passed on ${sha}`);
  assert.ok(log.indexOf(r) > passed, `the factory posted the reply before CI passed on ${sha}`);
});

Then("the factory's replies open with {string}, and each links only its own thread's commit and holds its account:", function (opening: string, table: DataTable) {
  for (const r of table.hashes()) {
    const text = reply(this, r.thread);
    opens(text, opening);
    const made = mine(this).commits.get(r.thread) ?? [];
    assert.equal(made.length, 1, `the PR addresser made ${made.length} commits for "${r.thread}"`);
    linksOnly(text, made[0]);
    holds(text, r.account);
  }
});

Then("the factory posted no reply that opens with {string}", function (opening: string) {
  done(this);
  const all = mine(this).log.filter((x) => x.kind === "reply" && x.body!.startsWith(opening));
  assert.deepEqual(all.map((x) => x.body), [], `the factory posted a reply that opens with "${opening}"`);
});

Then(/^the factory's (?:newest )?reply in the thread "([^"]*)" opens with "([^"]*)"$/, function (body: string, opening: string) {
  opens(reply(this, body), opening);
});

Then("the factory's reply in the thread {string} holds {string}", function (body: string, text: string) {
  holds(reply(this, body), text);
});

Then("the factory's reply in each of these threads opens with {string} and holds it once:", function (opening: string, table: DataTable) {
  for (const r of table.hashes()) {
    const text = reply(this, r.thread);
    opens(text, opening);
    assert.equal(text.split(opening).length - 1, 1, `the reply holds "${opening}" more than once: ${text}`);
  }
});

Then("the factory posted exactly {int} reply that opens with {string} in the thread {string}", function (n: number, opening: string, body: string) {
  const all = replies(this, body);
  assert.equal(all.filter((x) => x.body!.startsWith(opening)).length, n, `the factory's replies in the thread "${body}" are ${JSON.stringify(all.map((x) => x.body))}`);
});

// ---- Thens: the question ----

Then("the question says the factory has already answered that thread twice", function () {
  const q = question(done(this).run);
  assert.match(q, /\banswered\b[^.]*\b(?:twice|two times|2 times)\b/i, "the question doesn't say the factory has answered the thread twice");
});

Then("the question holds {string}", function (text: string) {
  const q = question(done(this).run);
  assert.ok(q.includes(text), `the question doesn't hold "${text}": ${q}`);
});

Then("the item moves to NeedsInput with {int} question, which names each of those threads and its reason", function (n: number) {
  const { run } = done(this);
  const q = question(run);
  assert.equal(run.calls.filter((x) => x.route === "/transition" && x.body.question).length, n, "the questions the item moved with");
  const left = [...mine(this).passes[0]].filter((x): x is [string, Act & { kind: "person" }] => x[1].kind === "person");
  assert.ok(left.length > 0, "the scenario left no thread for a person");
  for (const [body, act] of left) assert.ok(q.includes(body) && q.includes(act.reason), `the question doesn't name the thread "${body}" and its reason: ${q}`);
});

Then("the item moved to NeedsInput only after the factory resolved the thread {string}", function (body: string) {
  const { run } = done(this);
  question(run);
  const id = threadId(this, body);
  const resolved = mine(this).log.find((x) => x.kind === "resolve" && x.threadId === id);
  assert.ok(resolved, `the factory never resolved the thread "${body}"`);
  const asked = run.calls.findIndex((x) => x.route === "/transition" && x.body.event === "blocked");
  assert.ok(asked >= resolved.calls, `the item moved to NeedsInput before the factory resolved the thread "${body}"`);
});

// ---- for the steps other files define ----

function resolvedAt(world: object, body: string): number {
  done(world);
  const id = threadId(world, body);
  const at = mine(world).log.findLastIndex((x) => x.kind === "resolve" && x.threadId === id);
  const cs = (pr128(world).host.reviewComments.get(KEY) ?? []).filter((x) => x.threadId === id);
  assert.ok(at >= 0 && cs.every((x) => x.resolved), `the factory didn't resolve the thread "${body}"`);
  return at;
}

/**
 * The checks the steps of PBI 128, PBI 258 and #1074 hand this feature's scenarios to. They reach them on the scenario's
 * world, and import only the type: importing this file from there would load PBI 515's harness early, and so change the
 * order the step files' hooks run in for every other feature.
 */
export type Pbi1637World = { pbi1637Thens?: typeof thens };
const thens = {
  /** PBI 258's "the factory resolved the thread <t>". */
  resolvedThread(world: object, body: string) {
    resolvedAt(world, body);
  },
  /** PBI 258's "the factory resolved the thread <t> after posting that reply". */
  resolvedAfterReply(world: object, body: string) {
    const r = that(world);
    assert.equal(r.threadId, threadId(world, body), `that reply isn't in the thread "${body}"`);
    assert.ok(resolvedAt(world, body) > mine(world).log.indexOf(r), `the factory resolved the thread "${body}" before it posted that reply`);
  },
  /** PBI 128's "the item moves to NeedsInput, with a question that names the thread for <t>". */
  questionNames(world: object, body: string) {
    threadId(world, body);
    const q = question(done(world).run);
    assert.ok(q.includes(body), `the question doesn't name the thread for "${body}": ${q}`);
  },
  /** PBI 128's "the question doesn't name the thread for <t>". */
  questionLeavesOut(world: object, body: string) {
    const q = question(done(world).run);
    assert.ok(!names(world, q, body), `the question names the thread for "${body}": ${q}`);
  },
  /** #1074's "the PR addresser ran <n> times in address's first attempt". */
  ranInFirstAttempt(world: object, n: number) {
    done(world);
    const { calls } = mine(world);
    assert.equal(calls.filter((x) => x.attempt === 1).length, n, `the PR addresser ran in address attempts ${calls.map((x) => x.attempt).join(", ") || "none"}`);
  },
  /** #1074's "the PR addresser's <nth> brief holds <text>". */
  briefHolds(world: object, which: string, text: string) {
    assert.ok(brief(world, ordinal(which)).includes(text), `the PR addresser's ${which} brief doesn't hold "${text}"`);
  },
  /** #1074's "address ran <n> attempt(s)". */
  ranAttempts(world: object, n: number) {
    const { run } = done(world);
    const started = new Set(run.calls.filter((x) => x.route === "/stage" && x.body.stageId === "address" && x.body.status === "started").map((x) => Number(x.body.attempt)));
    assert.equal(started.size, n, `address ran attempts ${[...started].join(", ") || "none"}`);
  },
};
