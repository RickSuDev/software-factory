// Step definitions for features/pbi-666-retro-checks-its-own-earlier-filings.feature.
//
// The contract these steps read (src/control/retro-filing.ts):
// - The factory, its fake repos, fake board and fake Retro agent are PBI 451's and PBI 452's, with their steps and PBI
//   547's and 1028's; the steps here add problems that are the same problem, a worker that stops between filing and
//   recording, and what the scenarios check of the comments on a retro PBI.
// - "The problem A is the same problem as B" makes PBI 452's deps.covering answer, when asked about A or B, each
//   candidate whose body holds the other's text, such as the retro PBI filed for it. "A different problem" changes
//   nothing, and checks no scenario made them the same.
// - "No issue in <repo> covers the problem P" checks no issue the scenario seeded there is said to cover P.
// - "The worker will stop after it files the first retro PBI in <repo> and before it records that filing": the fake
//   issue host files that issue, then throws, and every call the factory makes to it fails until the next sweep, as a
//   worker that died there would make none. The next sweep runs as a worker started again.
// - A comment on a retro PBI "describes" an improvement in a stage when its body holds the improvement's text and
//   "in the <stage> stage", and "names the record" when it holds the record's name.
// - "The Retro of X records Y as filed as / commented on that retro PBI" reads retroView (PBI 453): the improvement
//   whose text is Y goes to that retro PBI with that action.
// - "The issues the factory weighs for P" are the candidates PBI 452's deps.covering was given each time it was asked
//   about P. The item at Human Review has its own issue open in its repo, as GitHub would have it.
import { AfterStep, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { retroView } from "../../src/control/retro-filing.ts";
import { item } from "./pbi-451.steps.ts";
import { ctx as filingCtx, filedIn, issue, repo, seedIssue, that } from "./pbi-452.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

// The item at Human Review is open, so its own issue is open on its repo.
AfterStep({ tags: "@pbi-666" }, async function ({ pickleStep, result }) {
  const m = /^"(.+)" is at Human Review$/.exec(pickleStep.text);
  if (!m || result.status !== "PASSED") return;
  const r = (await need().pool.query<{ repo: string; external_id: string }>(
    "select repo, external_id from item where id = $1", [item(this, m[1]).id],
  )).rows[0];
  const n = Number(r.external_id);
  if (!repo(this, r.repo).issues.has(n)) seedIssue(this, r.repo, n, m[1], true, ["factory"]);
});

// ---- problems ----

function addSame(world: object, a: string, b: string): void {
  const same = filingCtx(world).same;
  for (const [x, y] of [[a, b], [b, a]]) {
    const s = same.get(x) ?? new Set<string>();
    s.add(y);
    same.set(x, s);
  }
}

Given("no issue in {string} covers the problem {string}", function (name: string, problem: string) {
  const c = filingCtx(this);
  for (const n of repo(this, name).issues.keys()) {
    assert.ok(!c.covers.get(`${name}#${n}`)?.has(problem), `issue ${n} in ${name} covers "${problem}"`);
  }
});

Given("the problem {string} is the same problem as {string}", function (a: string, b: string) {
  addSame(this, a, b);
});

Given("the problem {string} is a different problem from {string}", function (a: string, b: string) {
  assert.ok(!filingCtx(this).same.get(a)?.has(b), `"${a}" was said to be the same problem as "${b}"`);
});

Given("the worker will stop after it files the first retro PBI in {string} and before it records that filing", function (name: string) {
  filingCtx(this).stopAfterFiling = name;
});

// ---- comments on the retro PBI ----

function commentsOn(world: object): string[] {
  return that(world).comments;
}

function nameComment(world: object, body: string): void {
  filingCtx(world).thatComment = body;
}

function theComment(world: object): string {
  const body = filingCtx(world).thatComment;
  assert.ok(body !== undefined, "no comment was named before");
  return body;
}

function countComments(world: object, n: number): void {
  const i = that(world);
  assert.equal(i.comments.length, n, `${i.repo}#${i.number} got ${i.comments.length} comments:\n${i.comments.join("\n---\n")}`);
  if (n === 1) nameComment(world, i.comments[0]);
}

Then("that retro PBI gets one comment", function () {
  countComments(this, 1);
});

Then("that retro PBI gets {int} comments", function (n: number) {
  countComments(this, n);
});

Then("that retro PBI gets no comment", function () {
  countComments(this, 0);
});

const describes = (body: string, text: string, stage: string) => body.includes(text) && body.includes(`in the ${stage} stage`);

Then("that comment describes {string} in the Self Review stage", function (text: string) {
  const body = theComment(this);
  assert.ok(describes(body, text, "Self Review"), `the comment doesn't describe "${text}" in the Self Review stage:\n${body}`);
});

Then("that comment names the record {string}", function (record: string) {
  const body = theComment(this);
  assert.ok(body.includes(record), `the comment doesn't name the record "${record}":\n${body}`);
});

function oneCommentDescribes(world: object, text: string, stage: string, record: string): void {
  const all = commentsOn(world);
  const matching = all.filter((b) => describes(b, text, stage) && b.includes(record));
  const i = that(world);
  assert.equal(matching.length, 1,
    `${matching.length} comments on ${i.repo}#${i.number} describe "${text}" in the ${stage} stage and name "${record}":\n${all.join("\n---\n")}`);
}

Then("one comment on that retro PBI describes {string} in the Self Review stage and names the record {string}", function (text: string, record: string) {
  oneCommentDescribes(this, text, "Self Review", record);
});

Then("one comment on that retro PBI describes {string} in the Specify stage and names the record {string}", function (text: string, record: string) {
  oneCommentDescribes(this, text, "Specify", record);
});

Then("no comment on that retro PBI describes {string}", function (text: string) {
  const i = that(this);
  const matching = i.comments.filter((b) => b.includes(text));
  assert.equal(matching.length, 0, `a comment on ${i.repo}#${i.number} describes "${text}":\n${matching.join("\n---\n")}`);
});

Then("no retro PBI filed in {string} gets a comment", function (name: string) {
  const filed = filedIn(this, name);
  assert.ok(filed.length > 0, `no retro PBI is filed in ${name}`);
  for (const i of filed) assert.equal(i.comments.length, 0, `${i.repo}#${i.number} got comments:\n${i.comments.join("\n---\n")}`);
});

// ---- the Retro's page ----

async function recordsAs(world: object, title: string, text: string, action: "filed" | "commented"): Promise<void> {
  const view = await retroView(need().pool, item(world, title).id);
  assert.equal(view.state, "recorded", `the Retro of "${title}" is ${view.state}`);
  if (view.state !== "recorded") return;
  const imp = view.canBeImproved.find((x) => x.text === text);
  assert.ok(imp, `the Retro of "${title}" has no improvement "${text}"`);
  const i = that(world);
  assert.deepEqual(imp.pbi && { repo: imp.pbi.repo, number: imp.pbi.number, action: imp.pbi.action },
    { repo: i.repo, number: i.number, action }, `the Retro of "${title}" records "${text}" as ${JSON.stringify(imp.pbi)}`);
}

Then("the Retro of {string} records {string} as filed as that retro PBI", long, async function (title: string, text: string) {
  await recordsAs(this, title, text, "filed");
});

Then("the Retro of {string} records {string} as commented on that retro PBI", long, async function (title: string, text: string) {
  await recordsAs(this, title, text, "commented");
});

// ---- the issues weighed ----

Then("issue {int} in {string} isn't among the issues the factory weighs for {string}", function (n: number, name: string, problem: string) {
  issue(this, name, n);
  const asked = filingCtx(this).weighed.filter((w) => w.text === problem);
  for (const w of asked) {
    assert.ok(!w.candidates.some((i) => i.repo === name && i.number === n),
      `the factory weighed issue ${n} in ${name} for "${problem}": ${w.candidates.map((i) => `${i.repo}#${i.number}`).join(", ")}`);
  }
});

// ---- the retro PBIs filed ----

Then("one retro PBI filed in {string} describes {string}", function (name: string, text: string) {
  const filed = filedIn(this, name);
  const matching = filed.filter((i) => i.body.includes(text));
  assert.equal(matching.length, 1,
    `${matching.length} retro PBIs filed in ${name} describe "${text}": ${filed.map((i) => `${i.repo}#${i.number}`).join(", ") || "none filed"}`);
});
