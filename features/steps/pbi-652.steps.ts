// Step definitions for features/pbi-652-docs-move-with-behaviour.feature.
//
// "The docs guidance section" and CLAUDE.md's headings are read here, apart from the guard, so the guard isn't checked
// against itself. A line inside a code fence is no heading. A Then about what the section says looks for one sentence of
// it that holds every part of the statement; a paragraph or a list entry ends a sentence too.
//
// "The docs guidance guard" is the test file GUARD_TEST. Every scenario runs that file itself with `node --test`, started
// in the folder it runs over, since the guard reads the folder its run starts in. features/fixtures/pbi-652-results.ts
// reports each test's result and the message it failed with. "Its failure names" reads those messages only, never a
// test's name.
//
// The scratch folder holds the repo's two files with any docs guidance of their own taken out and the practice guidance
// below put in, so the scenarios start from the same guidance whatever the repo's own says.
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { keepProcess } from "../../src/bdd/scenario-processes.ts";

const REPO = process.cwd();
const GUARD_TEST = "src/docs-guidance.test.ts";
const REPORTER = pathToFileURL(join(REPO, "features", "fixtures", "pbi-652-results.ts")).href;
const GUIDE = "CLAUDE.md";
const TEMPLATE = ".github/pull_request_template.md";
const HEADING = "## Docs move with behaviour";
const CHECKBOX = "- [ ] If this changes behaviour, the spec and Phase 0 plan doc are updated in this same commit.";
const PRACTICE_TEXT = [
  "- A commit that changes observable behaviour must update, in that same commit, every passage that describes it in the spec and the Phase 0 plan doc.",
  "- A follow-up docs-only commit is not an acceptable substitute. Commit 8567cd8, which added the future-`since` clamp, is the example.",
].join("\n");
/** For a step that starts a Node process, which a busy machine can be slow to run. */
const long = { timeout: 300_000 };

type Result = { name: string; passed: boolean; skipped: boolean; message: string };
type Ctx = {
  /** The text of the repo's file a When read, or undefined when there is no such file. */
  read?: string;
  scratch?: string;
  testFiles?: string[];
  guard?: { code: number | null; results: Result[]; shown: string };
};

function ctx(world: object): Ctx {
  const w = world as { pbi652?: Ctx };
  return (w.pbi652 ??= {});
}

After({ tags: "@pbi-652" }, function () {
  const { scratch } = ctx(this);
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

function textOf(path: string): string | undefined {
  const file = join(REPO, path);
  return existsSync(file) ? readFileSync(file, "utf8").replaceAll("\r\n", "\n") : undefined;
}

// ---- the section ----

type Heading = { line: number; level: number; text: string };

function headingsOf(markdown: string): Heading[] {
  const found: Heading[] = [];
  let fence: string | undefined;
  markdown.split("\n").forEach((l, line) => {
    const mark = /^ {0,3}(```+|~~~+)/.exec(l)?.[1];
    if (mark && !fence) fence = mark;
    else if (mark && fence && mark.startsWith(fence)) fence = undefined;
    else if (!fence) {
      const level = /^(#{1,6})\s/.exec(l)?.[1]!.length;
      if (level) found.push({ line, level, text: l.trimEnd() });
    }
  });
  return found;
}

/** The lines the docs guidance section covers, its heading included: from `start` up to `end`. */
function sectionLines(markdown: string): { start: number; end: number } | undefined {
  const headings = headingsOf(markdown);
  const own = headings.find((h) => h.text === HEADING);
  if (!own) return undefined;
  const next = headings.find((h) => h.line > own.line && h.level <= own.level);
  return { start: own.line, end: next?.line ?? markdown.split("\n").length };
}

/** The text under the section's heading. Fails when CLAUDE.md has no such section. */
function section(world: object): string {
  const text = ctx(world).read;
  assert.ok(text !== undefined, `the repo has no ${GUIDE}`);
  const at = sectionLines(text);
  assert.ok(at, `${GUIDE} has no section headed "${HEADING}"`);
  return text.split("\n").slice(at.start + 1, at.end).join("\n").trim();
}

/** The section's paragraphs and list entries, each on one line. */
const blocksOf = (text: string) =>
  text.split(/\n\s*\n|\n(?=\s*(?:[-*+]|\d+\.)\s)/).map((b) => b.replace(/\s+/g, " ").trim()).filter(Boolean);
const sentencesOf = (text: string) => blocksOf(text).flatMap((b) => b.split(/(?<=[.!?])\s+/));

const holdsAll = (text: string, parts: RegExp[]) => parts.every((p) => p.test(text));

function says(world: object, what: string, parts: RegExp[]): void {
  const text = section(world);
  assert.ok(sentencesOf(text).some((s) => holdsAll(s, parts)), `no sentence of the section says ${what}. The section reads:\n${text}`);
}

const SPEC = /\bspec\b/i;
const PLAN = /\bPhase 0 plan\b/i;
const MUST_UPDATE = [/\bcommit that changes observable behaviour must update\b/i, /\b(?:that|the) same commit\b/i];

When("the repo's {string} is read for its docs guidance", function (path: string) {
  ctx(this).read = textOf(path);
});

When("the docs guidance section of the repo's {string} is read", function (path: string) {
  ctx(this).read = textOf(path);
});

Then("exactly one of its headings is {string}", function (heading: string) {
  const text = ctx(this).read;
  assert.ok(text !== undefined, `the repo has no ${GUIDE}`);
  const headings = headingsOf(text).map((h) => h.text);
  assert.equal(headings.filter((h) => h === heading).length, 1, `${GUIDE} should have the heading "${heading}" once. Its headings are:\n${headings.join("\n")}`);
});

Then("there is text under that heading", function () {
  const prose = section(this).split("\n").filter((l) => l.trim() && !/^#{1,6}\s/.test(l));
  assert.ok(prose.length > 0, `there is no text under "${HEADING}"`);
});

Then("it says that a commit that changes observable behaviour must update the docs in that same commit", function () {
  says(this, "that a commit that changes observable behaviour must update the docs in that same commit", MUST_UPDATE);
});

Then("it says that this covers every passage that describes the behaviour", function () {
  says(this, "that the update covers every passage that describes the behaviour", [/\bupdate\b/i, /\bevery passage that describes\b/i]);
});

Then("it names both the spec and the Phase 0 plan doc as the docs to update", function () {
  says(this, "that both the spec and the Phase 0 plan doc must be updated", [/\bmust update\b/i, SPEC, PLAN]);
});

Then("it lists {string} as observable behaviour", function (kind: string) {
  says(this, `that observable behaviour includes ${kind}`, [/\bobservable behaviour\b/i, new RegExp(`\\b${kind}\\b`, "i")]);
});

Then("it says to search the spec and the Phase 0 plan doc, before committing, for the changed function, field or concept", function () {
  says(this, "to search both documents before committing for the changed function, field or concept",
    [/\bbefore (?:committing|you commit)\b/i, /\bsearch\b/i, SPEC, PLAN, /\bchanged function, field or concept\b/i]);
});

Then("it says to correct any passage that no longer matches", function () {
  says(this, "to correct any passage that no longer matches", [/\b(?:correct|fix|update)\b[^.]*\b(?:any|every|each) passage that no longer matches\b/i]);
});

Then("it says that a follow-up docs-only commit is not an acceptable substitute", function () {
  says(this, "that a follow-up docs-only commit is not an acceptable substitute", [/\bfollow-up docs-only commit is not an acceptable substitute\b/i]);
});

/** The paragraph or list entry of the section that names the commit. */
function exampleOf(world: object, sha: string): string {
  const text = section(world);
  const block = blocksOf(text).find((b) => b.includes(sha));
  assert.ok(block, `the section doesn't name commit ${sha}. It reads:\n${text}`);
  return block;
}

Then("it names commit {string} and the future-`since` clamp together as its example", function (sha: string) {
  const block = exampleOf(this, sha);
  assert.ok(block.includes("future-`since` clamp"), `the section doesn't name the future-\`since\` clamp with commit ${sha}: ${block}`);
  assert.match(block, /\bexample\b/i, `the section doesn't give commit ${sha} as an example`);
});

Then("it says that the commit changed behaviour without updating the docs", function () {
  const block = exampleOf(this, "8567cd8");
  assert.match(block, /\bchang(?:ed|ing) (?:\w+ )?behaviour\b/i, "the example doesn't say that the commit changed behaviour");
  assert.match(block, /\b(?:without (?:updating|changing)|(?:did not|didn't|never) updated?)\b[^.]*\b(?:docs|spec|plan)\b/i,
    "the example doesn't say that the commit left the docs as they were");
});

// ---- the template ----

When("the repo's \".github\\/pull_request_template.md\" is read", function () {
  ctx(this).read = textOf(TEMPLATE);
});

Then("exactly one of its lines is {string}", function (line: string) {
  const text = ctx(this).read;
  assert.ok(text !== undefined, `the repo has no ${TEMPLATE}`);
  assert.equal(text.split("\n").filter((l) => l === line).length, 1, `${TEMPLATE} should have the line "${line}" once. It reads:\n${text}`);
});

// ---- the scratch folder ----

function scratchFile(world: object, path: string): string {
  const { scratch } = ctx(world);
  assert.ok(scratch, "no scratch folder was made");
  return join(scratch, path);
}

/** Replaces `from`, which the scratch folder's file must hold exactly once, with `to`. */
function change(world: object, path: string, from: string, to: string): void {
  const file = scratchFile(world, path);
  const parts = readFileSync(file, "utf8").split(from);
  assert.equal(parts.length, 2, `the scratch folder's ${path} should hold "${from}" once`);
  writeFileSync(file, parts.join(to));
}

Given("a scratch folder whose CLAUDE.md has the docs guidance section and whose template has the docs checkbox line", function () {
  ctx(this).scratch = mkdtempSync(join(tmpdir(), "pbi-652-"));
  const guide = (textOf(GUIDE) ?? "").split("\n");
  const own = sectionLines(guide.join("\n"));
  if (own) guide.splice(own.start, own.end - own.start);
  const template = (textOf(TEMPLATE) ?? "").split("\n").filter((l) => l !== CHECKBOX);
  mkdirSync(scratchFile(this, ".github"));
  writeFileSync(scratchFile(this, GUIDE), `${guide.join("\n").trimEnd()}\n\n${HEADING}\n\n${PRACTICE_TEXT}\n`);
  writeFileSync(scratchFile(this, TEMPLATE), `${template.join("\n").trimEnd()}\n\n${CHECKBOX}\n`.trimStart());
});

Given("in the scratch folder CLAUDE.md has no docs guidance section", function () {
  change(this, GUIDE, `${HEADING}\n\n${PRACTICE_TEXT}\n`, "");
});

Given("in the scratch folder CLAUDE.md has the section's text but not its heading", function () {
  change(this, GUIDE, `${HEADING}\n\n`, "");
});

Given("in the scratch folder CLAUDE.md names the heading only in the middle of a sentence", function () {
  change(this, GUIDE, `${HEADING}\n`, `Read ${HEADING} before you commit.\n`);
});

Given("in the scratch folder CLAUDE.md doesn't exist", function () {
  rmSync(scratchFile(this, GUIDE));
});

Given("in the scratch folder the template has no docs checkbox line", function () {
  change(this, TEMPLATE, `${CHECKBOX}\n`, "");
});

Given("in the scratch folder the template has the line's words but no checkbox", function () {
  change(this, TEMPLATE, CHECKBOX, CHECKBOX.replace("- [ ] ", "- "));
});

Given("in the scratch folder the template's docs checkbox line leaves out the plan doc", function () {
  change(this, TEMPLATE, CHECKBOX, CHECKBOX.replace("the spec and Phase 0 plan doc are", "the spec is"));
});

Given("in the scratch folder the template doesn't exist", function () {
  rmSync(scratchFile(this, TEMPLATE));
});

Given("in the scratch folder both files have other sections and lines before and after the guidance", function () {
  change(this, GUIDE, `${HEADING}\n\n${PRACTICE_TEXT}\n`,
    `## Practice section before\n\nPractice text.\n\n${HEADING}\n\n${PRACTICE_TEXT}\n\n## Practice section after\n\nMore practice text.\n`);
  change(this, TEMPLATE, CHECKBOX, `## Practice checks\n\n- [ ] A practice check before.\n${CHECKBOX}\n- [ ] A practice check after.\n\nA practice line.`);
});

// ---- the guard ----

async function runGuard(world: object, folder: string): Promise<void> {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // or the run would report to a parent test run, not through its reporter
  const child = spawn(process.execPath, ["--test", `--test-reporter=${REPORTER}`, "--test-reporter-destination=stdout", join(REPO, GUARD_TEST)],
    { cwd: folder, env, stdio: ["ignore", "pipe", "pipe"] });
  keepProcess(child);
  let stdout = "", stderr = "";
  child.stdout.setEncoding("utf8").on("data", (s: string) => { stdout += s; });
  child.stderr.setEncoding("utf8").on("data", (s: string) => { stderr += s; });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  const results = stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l) as Result);
  ctx(world).guard = { code, results, shown: `${stdout}${stderr}` };
}

Given("the test files that \"npm test\" runs", function () {
  const { scripts } = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { scripts: Record<string, string> };
  const args = /\bnode --test\s+([^&|;]*)/.exec(scripts.test ?? "")?.[1] ?? "";
  const patterns = args.split(/\s+/).map((a) => a.replace(/^["']|["']$/g, "")).filter((a) => a && !a.startsWith("-"));
  const files = patterns.flatMap((p) => globSync(p, { cwd: REPO })).map((f) => f.split(sep).join("/"));
  assert.ok(files.length > 0, "`npm test` runs no test files");
  ctx(this).testFiles = files;
});

When("the docs guidance guard among them runs over the repo", long, async function () {
  assert.ok(ctx(this).testFiles?.includes(GUARD_TEST), `\`npm test\` doesn't run ${GUARD_TEST}`);
  await runGuard(this, REPO);
});

When("the docs guidance guard runs over the scratch folder", long, async function () {
  await runGuard(this, scratchFile(this, ""));
});

function guard(world: object): NonNullable<Ctx["guard"]> {
  const g = ctx(world).guard;
  assert.ok(g, "the docs guidance guard never ran");
  return g;
}

Then("the docs guidance guard fails", function () {
  const g = guard(this);
  assert.ok(g.code !== 0 && g.results.some((r) => !r.passed), `the docs guidance guard passed:\n${g.shown}`);
});

Then("the docs guidance guard passes", function () {
  const g = guard(this);
  assert.ok(g.code === 0 && g.results.every((r) => r.passed), `the docs guidance guard failed:\n${g.shown}`);
});

Then("it ran at least one test and skipped none", function () {
  const g = guard(this);
  assert.ok(g.results.length > 0, `the docs guidance guard ran no test:\n${g.shown}`);
  assert.deepEqual(g.results.filter((r) => r.skipped).map((r) => r.name), [], "the docs guidance guard skipped tests");
});

function failureNames(world: object, file: string, missing: string): void {
  const g = guard(world);
  const messages = g.results.filter((r) => !r.passed).map((r) => r.message);
  assert.ok(messages.some((m) => m.includes(file) && m.includes(missing)), `no failure names both ${file} and "${missing}":\n${messages.join("\n")}`);
}

Then("its failure names {string} and {string}", function (file: string, missing: string) {
  failureNames(this, file, missing);
});

Then("its failure names {string} and the docs checkbox line", function (file: string) {
  failureNames(this, file, CHECKBOX);
});
