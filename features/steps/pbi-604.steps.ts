// Step definitions for features/pbi-604-stage-change-rule-only-when-row-no-longer-holds.feature.
//
// "This repo's .factory/dor.md" is the file in the working tree. The judge's prompt is built from it as the readiness
// check builds it: loadPolicy reads it as the repo's dor.md, and judgePrompt (src/agent/run.ts) renders it for an item.
// "The prompt's line about the factory's own rules" is each line of the prompt that carries a dor.md line, as the
// file's own "- [ ] " line or the criteria's JSON line, and that the engine reads as the rules line: RULES_LINE in
// src/gate/readiness.ts. Each must say it, and there must be at least one.
//
// A line "says that a change which leaves the words of every row of the stage table true changes no rule" when one of
// its sentences names the stage table, every (or each, or all) of its rows, their staying true (or holding), and says
// such a change changes no rule (or isn't a rule change).
//
// "Its copy on main" is the file as main had it before this item changed it, read as PBI 408's steps read it: at the
// parent of the commit that first added this item's feature file, or origin/main's copy with no such commit. On the
// branch the file is the working tree's; once the item has merged it is the copy in the commit that added the feature file, so a later
// item that changes another line of the file leaves this scenario green.
//
// The @ac-2 scenarios run on PBI 395's harness (features/steps/pbi-395.steps.ts): PBI 131's item in "acme/widgets",
// whose repo's dor.md is this repo's .factory/dor.md, the fake judge, the real readiness check and what it recorded.
// "Main holds this repo's .factory/dor.md" puts the whole file on main in the harness's factory repo, read as it is.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FactoryItem } from "../../src/adapters/types.ts";
import { judgePrompt } from "../../src/agent/run.ts";
import { RULES_LINE } from "../../src/gate/readiness.ts";
import { loadPolicy, parseCriteria, type Policy } from "../../src/policy/policy.ts";
import { ruleChangesRead } from "../../src/store/rule-changes.ts";
import { ctx as pollCtx, polled } from "./pbi-12.steps.ts";
import { ctx as itemCtx, inGitHubRepo } from "./pbi-131.steps.ts";
import { ctx as ruleCtx, isWaiting, judge, lastResults, named, showResults } from "./pbi-395.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

const repo = process.cwd();
const FEATURE = "features/pbi-604-stage-change-rule-only-when-row-no-longer-holds.feature";
const DOR = ".factory/dor.md";
/** The repo the factory's own items are issues in, in PBI 395's harness. */
const OWN_REPO = "acme/widgets";

type Ctx = { path?: string; text?: string; prompt?: string; dor?: Policy; compared?: Compared };

function ctx(world: object): Ctx {
  const w = world as { pbi604?: Ctx };
  w.pbi604 ??= {};
  return w.pbi604;
}

function thisRepos(path: string): string {
  assert.ok(existsSync(join(repo, path)), `this repo has no ${path}`);
  return readFileSync(join(repo, path), "utf8");
}

const plain = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\*\*|`/g, "").replace(/\s+/g, " ");

/** True when one sentence of `line` says a change leaving every stage table row's words true changes no rule. */
function saysRowsTrueChangeNoRule(line: string): boolean {
  return plain(line).split(/(?<=[.;])\s+/).some((s) =>
    /\bstage table\b/i.test(s)
    && /\b(every|each|all)\b[^.]*\brows?\b/i.test(s)
    && /\b(true|holds?|hold true)\b/i.test(s)
    && /\b(changes no (factory )?rules?|(is|isn't|is not) (no|not a|a) (factory )?rule change|changes none of (them|those rules|the factory's rules)|is not a change to (a|any) rule)\b/i.test(s));
}

type Compared = { path: string; here: string[]; main: string[] };

const SAYS = "says that a change which leaves the words of every row of the stage table true changes no rule";

// ---- this repo's Definition of Ready ----

Given("this repo's {string}", function (path: string) {
  const c = ctx(this);
  c.path = path;
  c.text = thisRepos(path);
});

async function asDor(c: Ctx): Promise<Policy> {
  assert.ok(c.text !== undefined && c.path === DOR, `this repo's ${DOR} wasn't read`);
  const dor = await loadPolicy(async (p) => (p === DOR ? c.text! : null), "dor");
  assert.ok(dor, `this repo's ${DOR} didn't load`);
  assert.equal(dor.source, "repo", `the factory read its default dor.md, not this repo's ${DOR}`);
  return dor;
}

When("the readiness judge's prompt is built from it for an item", async function () {
  const c = ctx(this);
  const item: FactoryItem = {
    sourceId: "", externalId: "604", title: "Cheaper reviews", body: "Reviews cost less.", acceptanceCriteria: ["A review costs less"],
    labels: [], status: "Backlog", rank: 1, repo: OWN_REPO, fields: {}, closed: false, updatedAt: new Date(0).toISOString(),
  };
  c.prompt = judgePrompt(item, await asDor(c));
});

/** The prompt's lines that carry the dor.md line the engine reads as the rules line, as Markdown or as JSON. */
function promptRulesLines(world: object): string[] {
  const p = ctx(world).prompt;
  assert.ok(p, "no prompt was built");
  const lines = p.split("\n").flatMap((l) => {
    if (l.startsWith("- [ ] ")) return [l.slice(6)];
    if (l.startsWith('{"index":')) return [(JSON.parse(l) as { criterion: string }).criterion];
    return [];
  }).filter((l) => RULES_LINE.test(l));
  assert.ok(lines.length > 0, `the prompt carries no line about the factory's own rules:\n${p}`);
  return lines;
}

Then("the prompt's line about the factory's own rules " + SAYS, function () {
  for (const l of promptRulesLines(this)) assert.ok(saysRowsTrueChangeNoRule(l), `the prompt's line about the factory's own rules doesn't say a change that leaves every stage table row true changes no rule:\n${l}`);
});

Then("that line still lists what a stage in the §{int} stage table does among the factory's rules", function (n: number) {
  const listed = `what a stage in the §${n} stage table does`;
  for (const l of promptRulesLines(this)) assert.ok(plain(l).includes(listed), `the prompt's line about the factory's own rules no longer lists "${listed}":\n${l}`);
});

When("the factory reads it as a Definition of Ready", async function () {
  const c = ctx(this);
  c.dor = await asDor(c);
});

function rulesLines(world: object): string[] {
  const dor = ctx(world).dor;
  assert.ok(dor, "the factory hasn't read the Definition of Ready");
  return dor.criteria.map((x) => x.text).filter((t) => RULES_LINE.test(t));
}

Then("exactly one of its lines is the one the engine reads as the line about the factory's own rules", function () {
  const lines = rulesLines(this);
  assert.equal(lines.length, 1, `${lines.length} lines are read as the line about the factory's own rules:\n${lines.join("\n")}`);
});

Then("that line " + SAYS, function () {
  const lines = rulesLines(this);
  assert.equal(lines.length, 1, `${lines.length} lines are read as the line about the factory's own rules`);
  assert.ok(saysRowsTrueChangeNoRule(lines[0]!), `the line about the factory's own rules doesn't say a change that leaves every stage table row true changes no rule:\n${lines[0]}`);
});

// ---- comparing the file with main ----

const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** The commit that first added this item's feature file, or null when there's none. */
function addedCommit(): string | null {
  try {
    return git("log", "--diff-filter=A", "--format=%H", "--", FEATURE).trim().split("\n").filter(Boolean).at(-1) ?? null;
  } catch {
    return null;
  }
}

/** True when `commit` is on origin/main, so this item has merged. */
function onMain(commit: string): boolean {
  try {
    git("merge-base", "--is-ancestor", commit, "origin/main");
    return true;
  } catch {
    return false;
  }
}

/**
 * The file as this item has it, and as main had it before this item. On the item's branch, "here" is the working tree.
 * Once the item has merged, "here" is the commit that added the feature file, so later items that change other lines
 * of the file don't turn this comparison red. "Main" is that commit's parent, or origin/main with no such commit.
 */
function sides(path: string): { here: string; main: string } {
  const added = addedCommit();
  const here = added && onMain(added) ? git("show", `${added}:${path}`) : thisRepos(path);
  const main = git("show", `${added ? `${added}^` : "origin/main"}:${path}`);
  return { here, main };
}

function compared(world: object): Compared {
  const c = ctx(world).compared;
  assert.ok(c, "the file wasn't compared with main");
  return c;
}

When("this repo's {string} is compared with its copy on main", function (path: string) {
  const s = sides(path);
  const here = s.here.split(/\r?\n/);
  const main = s.main.split(/\r?\n/);
  ctx(this).compared = { path, here, main };
});

/** The indexes of the lines that differ between the file here and on main. */
function differing(c: Compared): number[] {
  const d: number[] = [];
  for (let i = 0; i < Math.max(c.here.length, c.main.length); i++) if (c.here[i] !== c.main[i]) d.push(i);
  return d;
}

Then("exactly one line of the file differs", function () {
  const c = compared(this);
  const n = differing(c).length;
  assert.equal(n, 1, `${n} lines of ${c.path} differ from main`);
});

Then("the line that differs is the line about the factory's own rules", function () {
  const c = compared(this);
  const d = differing(c);
  assert.equal(d.length, 1, `${d.length} lines of ${c.path} differ from main`);
  const text = c.here[d[0]!] ?? "";
  assert.ok(text.startsWith("- [ ] ") && RULES_LINE.test(text), `the line that differs isn't the line about the factory's own rules: ${JSON.stringify(text)}`);
  const was = c.main[d[0]!] ?? "";
  assert.ok(was.startsWith("- [ ] ") && RULES_LINE.test(was), `the line that differs was, on main, ${JSON.stringify(was)}`);
});

Then("the Definition of Ready still has {int} lines", function (n: number) {
  const c = compared(this);
  const lines = parseCriteria(c.here.join("\n"));
  assert.equal(lines.length, n, `the Definition of Ready has ${lines.length} lines:\n${lines.map((x) => `${x.index}. ${x.text}`).join("\n")}`);
});

// ---- the readiness check of an item whose rules section changes .factory/dor.md ----

Given("item {string} titled {string} is an issue in the factory's own repo", long, async function (ext: string, title: string) {
  await inGitHubRepo(itemCtx(this), ext, title, OWN_REPO);
  // The factory's own repo's dor.md is this repo's, which the readiness judge checks the item against.
  const text = thisRepos(DOR);
  const w = this as { pbi348?: { dor?: Policy } };
  w.pbi348 ??= {};
  w.pbi348.dor = { name: "dor", source: "repo", sha: "pbi-604-dor", text, criteria: parseCriteria(text) };
});

Given("main holds this repo's {string}", function (path: string) {
  const c = ruleCtx(this);
  c.files ??= new Map();
  let main = c.files.get("main");
  if (!main) c.files.set("main", (main = new Map()));
  main.set(path, thisRepos(path));
});

function mainFile(world: object, path: string): string {
  const t = ruleCtx(world).files?.get("main")?.get(path);
  assert.ok(t !== undefined, `main doesn't hold ${path}`);
  return t;
}

function entry(world: object, ext: string, path: string, before: string): void {
  named(world, ext);
  const c = ruleCtx(world);
  c.section = undefined;
  c.entries.push({ place: path, before, after: `${before} Changed.` });
}

Given("item {string}'s rules section changes {string} with a Before that quotes its line about the factory's own rules word for word, and an After",
  function (ext: string, path: string) {
    const lines = parseCriteria(mainFile(this, path)).map((x) => x.text).filter((t) => RULES_LINE.test(t));
    assert.equal(lines.length, 1, `${path} on main has ${lines.length} lines about the factory's own rules`);
    entry(this, ext, path, lines[0]!);
  });

Given("item {string}'s rules section changes {string} with the Before {string} and an After", function (ext: string, path: string, before: string) {
  entry(this, ext, path, before);
});

Given("the readiness judge passes every line and finds the item changes {string}", function (path: string) {
  judge(this, [path]);
});

Then("the readiness check finds no problem with the entry for {string}", long, async function (path: string) {
  polled(pollCtx(this));
  const it = named(this, itemCtx(this).items.at(-1)!.ext);
  const read = await ruleChangesRead(need().pool, it.id);
  assert.ok(read?.some((r) => r.place.kind === "policy" && r.place.path === path), `the readiness check read no entry for ${path}: ${JSON.stringify(read)}`);
  const rs = await lastResults(this, it.ext);
  const problems = rs.filter((r) => r.status !== "passed" && `${r.criterion} ${r.reason ?? ""}`.includes(path) && !/approv/i.test(`${r.criterion} ${r.reason ?? ""}`));
  assert.deepEqual(problems.map((r) => r.reason), [], `the readiness check found a problem with the entry for ${path}:\n${showResults(rs)}`);
});

Then("the readiness check recorded the line about the factory's own rules as passed for item {string}", long, async function (ext: string) {
  polled(pollCtx(this));
  const rs = await lastResults(this, ext);
  const lines = rs.filter((r) => r.criterion_index > 0 && RULES_LINE.test(r.criterion));
  assert.equal(lines.length, 1, `the last readiness check has ${lines.length} results on the line about the factory's own rules:\n${showResults(rs)}`);
  assert.equal(lines[0]!.status, "passed", `the line about the factory's own rules ${lines[0]!.status}: ${lines[0]!.reason ?? ""}`);
});

Then("item {string} is waiting for the owner's approval of its change to {string}", long, async function (ext: string, path: string) {
  polled(pollCtx(this));
  const w = await isWaiting(this, ext);
  assert.ok(w.waiting, `item ${ext} isn't waiting for the owner's approval: ${w.why}`);
  const rs = await lastResults(this, ext);
  assert.ok(rs.some((r) => r.criterion_index === 0 && r.status !== "passed" && /approv/i.test(`${r.criterion} ${r.reason ?? ""}`) && (r.reason ?? "").includes(path)),
    `item ${ext} waits for an approval that doesn't name ${path}:\n${showResults(rs)}`);
});
