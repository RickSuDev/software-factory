// Step definitions for features/pbi-1419-addresser-fixes-whole-class-and-sees-earlier-findings.feature.
//
// Every scenario runs the engine through PBI 18's harness, with PBI 128's fake repo host and scripted PR reviewer and PR
// addresser. PBI 152's and PBI 258's steps set up a run at address, and PBI 318's one at the PR review. The allowlist is
// the cell context's `trustedLogins`, through PBI 328's hook, which this item's tag runs too. This file adds:
//
// - A resolved thread on PR 57, whoever opened it: a comment the fake repo host holds marked `resolved`, as it holds the
//   thread an earlier claim's PR review left. openReviewComments leaves those out, and nothing hands them to the cell.
// - What a PR addresser's brief holds. Its review comments are the entries of its fenced JSON arrays. Its earlier findings
//   are the entries, each with a `path` and a `finding`, of the fenced JSON array under a heading that names
//   "earlier findings". A brief with no earlier finding has no such entry.
// - What it tells the addresser, read a sentence at a time from its prose, with every fenced block left out, so a
//   review comment or an earlier finding never passes for an instruction.
import { Given, Then, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";
import { briefEntries, ctx as pr128, done, ordinal, type Ctx as PrCtx } from "./pbi-128.steps.ts";

const KEY = "acme/app#57";

// ---- Given ----

Given("PR 57 has a resolved thread {string} that {string} opened on line {int} of {string}", function (body: string, login: string, line: number, path: string) {
  const run = (this as { pbi18?: CellCtx }).pbi18;
  assert.ok(run, "no run was set up");
  const c = pr128(this);
  const list = c.host.reviewComments.get(KEY) ?? [];
  const threadId = `RT-${list.filter((x) => x.threadId.startsWith("RT-")).length + 1}`;
  list.push({ threadId, path, line, author: login, body, resolved: true, submittedAt: new Date(Date.now() - 5 * 3_600_000).toISOString() });
  c.host.reviewComments.set(KEY, list);
  // "The repo's trusted bot is" keeps the login on the scenario. An address run's context names it, as the cell API does.
  const bot = (this as { pbi130?: { bot: string } }).pbi130?.bot;
  assert.ok(bot, "the scenario named no trusted bot");
  run.context = { ...run.context, trustedBot: bot };
});

// ---- reading a brief ----

const WHICH = "(first|second)";

function brief(world: object, which: string): { c: PrCtx; prompt: string; who: string } {
  const { c } = done(world);
  const call = c.addresserCalls[ordinal(which) - 1];
  assert.ok(call, `the PR addresser ran ${c.addresserCalls.length} times, so it has no ${which} brief`);
  return { c, prompt: call.prompt, who: `the PR addresser's ${which} brief` };
}

const FENCED = /^(`{3,})[^\n`]*\n[\s\S]*?\n\1[ \t]*$/gm;

/** The brief's earlier findings section, from its heading to the next one, and the brief without it. */
function split(prompt: string): { earlier: string; rest: string } {
  const m = /^#{2,} [^\n]*\bearlier findings?\b[^\n]*\n[\s\S]*?(?=^#{1,6} |(?![\s\S]))/im.exec(prompt);
  return m ? { earlier: m[0], rest: prompt.slice(0, m.index) + prompt.slice(m.index + m[0].length) } : { earlier: "", rest: prompt };
}

type Earlier = { path: string; finding: string };
const earlierFindings = (prompt: string): Earlier[] =>
  briefEntries(split(prompt).earlier).map((x) => ({ path: String(x.path), finding: String(x.finding) }));
const reviewComments = (prompt: string) => briefEntries(split(prompt).rest).filter((x) => typeof x.threadId === "string");

/** The brief's prose as sentences, each on one line, with its fenced blocks left out. */
function sentences(prompt: string): string[] {
  return prompt.replace(FENCED, "").split(/\n\s*\n|\n(?=\s*(?:[-*#]|\d+\.)\s)/)
    .flatMap((p) => p.replace(/\s+/g, " ").trim().split(/(?<=[.!?:])\s+/));
}

/** One sentence of the brief matches every pattern. */
function tells(world: object, which: string, what: string, ...patterns: RegExp[]) {
  const { prompt, who } = brief(world, which);
  assert.ok(sentences(prompt).some((s) => patterns.every((p) => p.test(s))), `${who} doesn't ${what}`);
}

/** No thread's finding is anywhere in the brief, other than its own review comments' and the earlier findings `listed`. */
function holdsNoOther(c: PrCtx, prompt: string, who: string, listed: Earlier[]) {
  // By path and text, not by thread: the fake host and PBI 128's wrapper each open a thread for a posted finding.
  const answered = reviewComments(prompt);
  for (const t of c.host.reviewComments.get(KEY) ?? []) {
    // A later round's finding is checked too: its thread wasn't open yet, so an earlier brief can't hold it.
    if (answered.some((x) => x.path === t.path && x.body === t.body) || listed.some((x) => x.path === t.path && x.finding === t.body)) continue;
    assert.ok(!prompt.includes(t.body), `${who} holds "${t.body}", on ${t.path}`);
  }
}

// ---- Thens: what the brief holds ----

Then(new RegExp(`^the PR addresser's ${WHICH} brief holds "([^"]*)" among its review comments$`), function (which: string, body: string) {
  const { prompt, who } = brief(this, which);
  const bodies = reviewComments(prompt).map((x) => x.body);
  assert.ok(bodies.includes(body), `${who} lacks "${body}" among its review comments: ${JSON.stringify(bodies)}`);
});

Then(new RegExp(`^the PR addresser's ${WHICH} brief lists these earlier findings and no others:$`), function (which: string, table: DataTable) {
  const { c, prompt, who } = brief(this, which);
  const want = table.hashes().map((r) => ({ path: r.path, finding: r.finding }));
  const order = (list: Earlier[]) => list.map((x) => JSON.stringify([x.path, x.finding])).sort();
  assert.deepEqual(order(earlierFindings(prompt)), order(want), `${who} lists other earlier findings`);
  holdsNoOther(c, prompt, who, want);
});

Then(new RegExp(`^the PR addresser's ${WHICH} brief lists no earlier finding$`), function (which: string) {
  const { c, prompt, who } = brief(this, which);
  assert.deepEqual(earlierFindings(prompt), [], `${who} lists earlier findings`);
  holdsNoOther(c, prompt, who, []);
});

// ---- Thens: what the brief tells the addresser ----

const says = (rest: string) => new RegExp(`^the PR addresser's ${WHICH} brief ${rest}$`);

Then(says("tells it to name the class of inputs a finding's counterexample belongs to"), function (which: string) {
  tells(this, which, "tell it to name the class of inputs a finding's counterexample belongs to",
    /\bname\b/i, /\bclass of inputs?\b/i, /\bcounterexample\b/i);
});

Then(says("tells it to fix that whole class in one commit"), function (which: string) {
  tells(this, which, "tell it to fix the whole class in one commit", /\bfix\b/i, /\bwhole class\b/i, /\b(one|a single|the same) commit\b/i);
});

Then(says("tells it to add a test for each kind of input in the class"), function (which: string) {
  tells(this, which, "tell it to add a test for each kind of input in the class", /\btests?\b/i, /\b(each|every) kind of input\b/i);
});

Then(says("tells it to say in its thread reply which class it fixed"), function (which: string) {
  tells(this, which, "tell it to say in its thread reply which class it fixed", /\b(say|name|state)\b/i, /\breply\b/i, /\b(which|the) class\b/i, /\bfixed\b/i);
});

Then(says("tells it not to just add a case for the one input"), function (which: string) {
  tells(this, which, "tell it not to just add a case for the one input",
    /\b(don't|do not|never|not|rather than|instead of)\b.*\b(add|adding) a case\b/i, /\b(one|single) input\b/i);
});

Then(says("says repeated findings on one file mean the approach needs changing"), function (which: string) {
  tells(this, which, "say repeated findings on one file mean the approach needs changing",
    /\brepeated findings\b/i, /\b(one|the same|a) file\b/i, /\bapproach\b/i, /\b(change|changing|changed)\b/i);
});
