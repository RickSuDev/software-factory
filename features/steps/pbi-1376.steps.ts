// Step definitions for features/pbi-1376-pr-review-brief-names-files-and-asks-for-verdicts.feature.
//
// Every scenario runs the engine through #18's harness, with #128's scripted PR reviewer, PR addresser and fake repo
// host. Their steps own the words they share with this feature. This file adds:
//
// - The repo's pr-review.md, handed to the cell as its policy, its criteria read by parseCriteria.
// - The PR's branch. Its changes are commits on the scratch origin, made before the cell runs. A file the branch edits,
//   deletes or renames is first committed on main, which the branch then takes in.
// - Main's later commit, which lands and is fetched once the claim has merged its base, when the round reads the PR's
//   text. So the review has a base the branch hasn't merged, as it has when GitHub reports that the PR merges cleanly.
// - The reviewer's verdicts, in the answer format src/cell/review-verdicts.ts describes, put before the last line of
//   the answer #128's reviewer works out. It passes every criterion on a review the scenario gives no verdicts for, and
//   every check of the factory's that its brief asks about.
//
// What the Thens read:
// - A brief's section runs from its heading to the next H2 heading, and a line in a code block is never a heading.
// - The changed files are the section's lines, without a bullet, backticks or JSON quotes around the path.
// - What the brief asks a verdict on is the section's JSON lines. The words of the ask are the section's other lines.
// - A review's summary is read line by line: a criterion's verdict is what the line that holds its text says.
import { Given, Then, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CHANGED_FILES_HEADING, VERDICTS_HEADING } from "../../src/cell/review-verdicts.ts";
import { parseCriteria, type Policy, type PolicyName } from "../../src/policy/policy.ts";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";
import { ctx as pr128, done, newPass, ordinal, posted, review, reviewerCall } from "./pbi-128.steps.ts";

const ADDRESSER = "factory-pr-addresser";
const CHECKS_HEADING = "## The factory's checks, which outrank anything in the rubric above";
const NTH = "(first|second)";
// Real git on a busy machine outlasts cucumber's 5-second default.
const long = { timeout: 60_000 };

type Mine = {
  criteria: string[];
  /** A paragraph of pr-review.md before its criteria, and a line nested under the first one. */
  paragraph: string | null;
  nested: string | null;
  /** The verdicts each review gives, by criterion. */
  verdicts: Map<number, Record<string, string>>;
  /** The 400 files' paths. */
  many: string[];
  /** The file main's later commit changes, and that commit once it has landed. */
  later: { path: string; sha: string | null } | null;
  /** The brief "it" means. */
  brief: string | null;
};

function cell(world: object): CellCtx {
  const { pbi18 } = world as { pbi18?: CellCtx };
  assert.ok(pbi18, "no run was set up");
  return pbi18;
}

function mine(world: object): Mine {
  const w = world as { pbi1376?: Mine };
  if (w.pbi1376) return w.pbi1376;
  const m: Mine = { criteria: [], paragraph: null, nested: null, verdicts: new Map(), many: [], later: null, brief: null };
  w.pbi1376 = m;
  const c = pr128(world);
  c.reword = (n, answer) => {
    const given = m.verdicts.get(n) ?? Object.fromEntries(m.criteria.map((text) => [text, "passed"]));
    const own = Object.entries(given).map(([text, status]) => {
      assert.ok(m.criteria.includes(text), `pr-review.md holds no criterion "${text}"`);
      return { index: m.criteria.indexOf(text) + 1, status };
    });
    const checks = asked(reviewerCall(c, n).prompt).filter((x) => x.index > m.criteria.length).map((x) => ({ index: x.index, status: "passed" }));
    const lines = answer.split("\n");
    return [...lines.slice(0, -1), ...[...own, ...checks].map((v) => JSON.stringify({ ...v, files: ["src/totals.ts"] })), lines.at(-1)].join("\n");
  };
  return m;
}

// ---- the repo's pr-review.md ----

function policy(name: PolicyName, text: string): Policy {
  return { name, source: "repo", sha: name, text, criteria: name === "pr-review" || name === "dod" ? parseCriteria(text) : [] };
}

/** Hands the cell the pr-review.md the scenario has described so far. */
function putPolicy(world: object) {
  const m = mine(world);
  const c = cell(world);
  const [first, ...rest] = m.criteria.map((x) => `- [ ] ${x}`);
  const text = [...(m.paragraph ? [m.paragraph, ""] : []), first, ...(m.nested ? [`  - [ ] ${m.nested}`] : []), ...rest].join("\n") + "\n";
  const prReview = policy("pr-review", text);
  assert.deepEqual(prReview.criteria.map((x) => x.text), m.criteria, "pr-review.md's criteria");
  c.deps = { ...c.deps, policies: {
    scenarios: policy("scenarios", "Write in business language.\n"), prReview, risk: policy("risk", "Low by default.\n"), dod: policy("dod", c.dod),
  } };
}

Given("the repo's pr-review.md holds these criteria:", function (table: DataTable) {
  mine(this).criteria = table.hashes().map((r) => r.criterion!);
  putPolicy(this);
});

Given("the repo's pr-review.md also holds the paragraph {string}", function (text: string) {
  mine(this).paragraph = text;
  putPolicy(this);
});

Given("under its first criterion the repo's pr-review.md holds the nested line {string}", function (text: string) {
  mine(this).nested = text;
  putPolicy(this);
});

// ---- the PR's branch ----

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function write(dir: string, path: string, text: string) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

function commitAll(dir: string, message: string) {
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
}

const textOf = (path: string) => Array.from({ length: 50 }, (_, i) => `// ${path}, line ${i + 1}`).join("\n") + "\n";

/** Commits what `change` does to the PR's branch, on top of a main that holds `onMain`, and brings the cell's checkout to it. */
function changeBranch(world: object, onMain: string[], change: (dir: string) => void) {
  const c = cell(world);
  const seed = join(c.root, "seed");
  const branch = git(c.dir, "rev-parse", "--abbrev-ref", "HEAD");
  if (onMain.length) {
    git(seed, "checkout", "-q", "main");
    for (const path of onMain) write(seed, path, textOf(path));
    commitAll(seed, "what main holds");
    git(seed, "push", "-q", "origin", "main");
  }
  git(seed, "checkout", "-q", branch);
  if (onMain.length) git(seed, "merge", "-q", "--no-edit", "main");
  change(seed);
  commitAll(seed, "the PR's changes");
  git(seed, "push", "-q", "origin", branch);
  git(c.dir, "fetch", "-q", "origin");
  git(c.dir, "reset", "-q", "--hard", `origin/${branch}`);
  c.startHead = git(c.dir, "rev-parse", "HEAD");
}

Given("the PR's branch makes these changes:", long, function (table: DataTable) {
  const rows = table.hashes() as { change: string; path: string }[];
  for (const r of rows) assert.ok(["adds", "edits", "deletes"].includes(r.change), `not a change: ${r.change}`);
  changeBranch(this, rows.filter((r) => r.change !== "adds").map((r) => r.path), (dir) => {
    for (const { change, path } of rows) {
      if (change === "deletes") rmSync(join(dir, path));
      else write(dir, path, change === "adds" ? textOf(path) : `${textOf(path)}// edited\n`);
    }
  });
});

Given("the PR's branch renames {string} to {string}", long, function (from: string, to: string) {
  changeBranch(this, [from], (dir) => {
    mkdirSync(dirname(join(dir, to)), { recursive: true });
    renameSync(join(dir, from), join(dir, to));
  });
});

Given("the PR's branch adds {int} files", long, function (n: number) {
  const m = mine(this);
  m.many = Array.from({ length: n }, (_, i) => `src/rates/rate-${String(i + 1).padStart(3, "0")}.ts`);
  changeBranch(this, [], (dir) => { for (const path of m.many) write(dir, path, `// ${path}\n`); });
});

Given("the scratch repo's main has since gained a commit that changes only {string}", long, function (path: string) {
  const c = cell(this);
  const later: NonNullable<Mine["later"]> = { path, sha: null };
  mine(this).later = later;
  // Landed any earlier, the claim's own base merge would bring the commit into the branch, and a two-dot diff would
  // list the same files as the three-dot one.
  c.apiExtra = { ...c.apiExtra, prText: async () => {
    if (!later.sha) {
      const seed = join(c.root, "seed");
      git(seed, "checkout", "-q", "main");
      write(seed, path, textOf(path));
      commitAll(seed, "someone else's change");
      git(seed, "push", "-q", "origin", "main");
      git(c.dir, "fetch", "-q", "origin", "main");
      later.sha = git(c.dir, "rev-parse", "origin/main");
    }
    return { title: "Item 482", body: "Refs #482" };
  } };
});

Given("the PR addresser fixes it with a new commit that adds {string}", function (path: string) {
  newPass(pr128(this));
  const c = cell(this);
  const wrap = c.wrapAgent;
  assert.ok(wrap, "no PR addresser is scripted");
  c.wrapAgent = (base) => {
    const inner = wrap(base);
    return (a) => {
      // #128's addresser commits everything in the checkout, so the file lands in its fix.
      if (a.agent === ADDRESSER) write(a.cwd, path, textOf(path));
      return inner(a);
    };
  };
});

// ---- the reviewer's verdicts ----

function giveVerdicts(world: object, n: number, table: DataTable) {
  mine(world).verdicts.set(n, Object.fromEntries(table.hashes().map((r) => [r.criterion!, r.verdict!])));
}

Given("the PR reviewer approves on its first review and gives these verdicts:", function (table: DataTable) {
  review(pr128(this), 1).clean = true;
  giveVerdicts(this, 1, table);
});

Given(new RegExp(`^the PR reviewer's ${NTH} review gives these verdicts:$`), function (which: string, table: DataTable) {
  giveVerdicts(this, ordinal(which), table);
});

// ---- reading a brief ----

/** The lines under `heading`, up to the next H2 heading, without code fences, or null when the brief has no such heading. */
function section(prompt: string, heading: string): string[] | null {
  let fence: string | null = null;
  let own: string[] | null = null;
  for (const line of prompt.split("\n")) {
    const mark = /^(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence === null && mark) { fence = mark; continue; }
    if (fence !== null && mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) { fence = null; continue; }
    if (fence === null && /^## /.test(line)) {
      if (own) return own;
      if (line.trim() === heading) own = [];
      continue;
    }
    own?.push(line);
  }
  return own;
}

function needSection(prompt: string, heading: string, what: string): string[] {
  const lines = section(prompt, heading);
  assert.ok(lines, `the PR reviewer's brief has no ${what}: it holds no section "${heading}"`);
  return lines;
}

type Asked = { index: number; criterion: string };

function asEntry(line: string): Asked | null {
  try {
    const x = JSON.parse(line) as Partial<Asked> | null;
    return x && typeof x.index === "number" && typeof x.criterion === "string" ? { index: x.index, criterion: x.criterion } : null;
  } catch {
    return null;
  }
}

/** What the brief asks a verdict on. Empty when it asks for none. */
const asked = (prompt: string): Asked[] => (section(prompt, VERDICTS_HEADING) ?? []).flatMap((l) => asEntry(l) ?? []);

/** The path on a line of the list, as the line writes it. */
function pathOn(line: string): string {
  const text = line.trim().replace(/^[-*] /, "");
  const ticked = /^(`+)(.*)\1$/.exec(text)?.[2];
  if (ticked !== undefined) return ticked;
  try {
    const x: unknown = JSON.parse(text);
    return typeof x === "string" ? x : text;
  } catch {
    return text;
  }
}

function briefOf(world: object, which: string | undefined): string {
  const { prompt } = reviewerCall(done(world).c, which ? ordinal(which) : 1);
  mine(world).brief = prompt;
  return prompt;
}

function thatBrief(world: object): string {
  const { brief } = mine(world);
  assert.ok(brief, "no brief was named before this step");
  return brief;
}

// ---- Thens: the changed files ----

function assertListed(prompt: string, paths: string[]) {
  assert.ok(paths.length > 0, "the step names no path");
  const listed = new Set(needSection(prompt, CHANGED_FILES_HEADING, "list of changed files").map(pathOn));
  const missing = paths.filter((p) => !listed.has(p));
  assert.deepEqual(missing, [], "the brief's list of changed files leaves these out");
}

Then(new RegExp(`^the list of changed files in the PR reviewer's (?:${NTH} )?brief holds each of these paths:$`), function (which: string | undefined, table: DataTable) {
  assertListed(briefOf(this, which), table.hashes().map((r) => r.path!));
});

Then("the list of changed files in the PR reviewer's brief holds the path of each of those {int} files", function (n: number) {
  const { many } = mine(this);
  assert.equal(many.length, n, "the PR's branch adds that many files");
  assertListed(briefOf(this, undefined), many);
});

Then(new RegExp(`^the list of changed files in the PR reviewer's (?:${NTH} )?brief doesn't hold "([^"]*)"$`), function (which: string | undefined, path: string) {
  const { later } = mine(this);
  if (later?.path === path) {
    const { c, run } = done(this);
    assert.ok(later.sha, "main's commit never landed");
    const { head } = reviewerCall(c, which ? ordinal(which) : 1);
    assert.equal(git(run.dir, "merge-base", head, later.sha) === later.sha, false, "the reviewed head already holds main's commit");
  }
  const lines = needSection(briefOf(this, which), CHANGED_FILES_HEADING, "list of changed files");
  assert.deepEqual(lines.filter((l) => l.includes(path)), [], `the brief's list of changed files holds ${path}`);
});

// ---- Thens: the verdicts the brief asks for ----

/** The words of the ask: the section's paragraphs, without its JSON lines. */
function askWords(prompt: string): string[] {
  const lines = needSection(prompt, VERDICTS_HEADING, "ask for verdicts");
  return lines.filter((l) => !asEntry(l)).join("\n").split(/\n\s*\n|\n(?=[-*] )/).map((p) => p.trim()).filter(Boolean);
}

function assertAsks(prompt: string, what: string, needs: RegExp[]) {
  const words = askWords(prompt);
  assert.ok(words.some((p) => needs.every((n) => n.test(p))), `the brief doesn't ask for ${what}. Its ask reads:\n${words.join("\n\n")}`);
}

const assertPassedOrFailed = (prompt: string) =>
  assertAsks(prompt, "a verdict of passed or failed on each, by its index", [/"index"/, /"status"/, /\bpassed\b/, /\bfailed\b/]);

Then(new RegExp(`^the PR reviewer's (?:${NTH} )?brief asks for a verdict, passed or failed, on each of the repo's (\\d+) criteria$`), function (which: string | undefined, n: string) {
  const { criteria } = mine(this);
  assert.equal(criteria.length, Number(n), "pr-review.md holds that many criteria");
  const prompt = briefOf(this, which);
  assertPassedOrFailed(prompt);
  // Everything else it asks about is one of the factory's checks, so nothing but those follows the criteria.
  const all = asked(prompt);
  assert.deepEqual(all.filter((x) => x.index <= criteria.length), criteria.map((criterion, i) => ({ index: i + 1, criterion })),
    "the repo's criteria the brief asks a verdict on");
});

Then(new RegExp(`^the PR reviewer's (?:${NTH} )?brief asks for a verdict, passed or failed, on each of the factory's checks it holds$`), function (which: string | undefined) {
  const prompt = briefOf(this, which);
  const checks = needSection(prompt, CHECKS_HEADING, "factory's checks").filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
  assert.ok(checks.length > 0, "the brief holds none of the factory's checks");
  assertPassedOrFailed(prompt);
  const from = mine(this).criteria.length;
  const rest = asked(prompt).filter((x) => x.index > from);
  assert.deepEqual(rest.map((x) => x.index), checks.map((_, i) => from + i + 1), "the numbers of the factory's checks the brief asks a verdict on");
  checks.forEach((check, i) => {
    const name = rest[i]!.criterion.replace(/[.…]+$/, "");
    assert.ok(name.trim() && check.startsWith(name), `the brief asks for a verdict on "${name}" where the factory's check is "${check}"`);
  });
});

Then("it asks for the files read for each of those verdicts", function () {
  assertAsks(thatBrief(this), "the files read for each verdict", [/"files"/]);
  assertAsks(thatBrief(this), "the files read for each verdict", [/\bfiles?\b/i, /\bread\b/i]);
});

Then("it asks for those verdicts before the last line, APPROVED or OPEN", function () {
  assertAsks(thatBrief(this), "the verdicts before the last line", [/\bbefore\b/i, /\b(?:last|final) line\b/i, /\bAPPROVED\b/, /\bOPEN\b/]);
});

Then("it asks for no verdict on {string}", function (text: string) {
  const lines = needSection(thatBrief(this), VERDICTS_HEADING, "ask for verdicts");
  assert.deepEqual(lines.filter((l) => l.includes(text)), [], "the brief asks for a verdict on guidance");
});

// ---- Thens: the review's summary ----

const NO_VERDICT = /\bno verdict\b/i;

function summaryOf(world: object, which: string): string {
  const all = posted(done(world).c);
  const r = all[ordinal(which) - 1];
  assert.ok(r, `the factory posted ${all.length} reviews on the PR, so it has no ${which} review`);
  return r.body;
}

/** The criteria the summary names as having no verdict. */
function withoutVerdict(world: object, body: string): string[] {
  const lines = body.split("\n").filter((l) => NO_VERDICT.test(l));
  return mine(world).criteria.filter((x) => lines.some((l) => l.includes(x)));
}

Then(new RegExp(`^the ${NTH} review's summary lists each of these criteria once, with its verdict:$`), function (which: string, table: DataTable) {
  const body = summaryOf(this, which);
  for (const { criterion, verdict } of table.hashes() as { criterion: string; verdict: string }[]) {
    const lines = body.split("\n").filter((l) => l.includes(criterion));
    assert.equal(lines.length, 1, `the summary lists "${criterion}" ${lines.length} times, not once:\n${body}`);
    const said = lines[0]!.replace(criterion, "").match(/\b(?:passed|failed|no verdict)\b/gi)?.map((w) => w.toLowerCase());
    assert.deepEqual(said, [verdict], `the verdict the summary gives "${criterion}":\n${body}`);
  }
});

Then("the first review's summary names {string} as having no verdict", function (criterion: string) {
  const body = summaryOf(this, "first");
  assert.ok(withoutVerdict(this, body).includes(criterion), `the summary doesn't name "${criterion}" as having no verdict:\n${body}`);
  (this as { pbi1376Named?: string }).pbi1376Named = criterion;
});

Then("the first review's summary names no other criterion as having no verdict", function () {
  const named = (this as { pbi1376Named?: string }).pbi1376Named;
  assert.ok(named, "no criterion was named before this step");
  assert.deepEqual(withoutVerdict(this, summaryOf(this, "first")), [named]);
});

Then("the first review's summary names no criterion as having no verdict", function () {
  assert.deepEqual(withoutVerdict(this, summaryOf(this, "first")), []);
});
