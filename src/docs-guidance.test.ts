import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DOCS_CHECKBOX, DOCS_HEADING, docsGuidanceProblems } from "./docs-guidance.ts";

// It reads the folder the run starts in, which `npm test` makes the repo's root. #652's scenarios start it in a scratch folder.
test("the repo's guidance says that the docs move with the behaviour", () => {
  const problems = docsGuidanceProblems(process.cwd());
  assert.equal(problems.length, 0, problems.join("\n"));
});

/** The problems in a folder whose two files hold these texts. A file given no text isn't there. */
function problemsOf(guide?: string, template?: string): string[] {
  const root = mkdtempSync(join(tmpdir(), "docs-guidance-"));
  try {
    mkdirSync(join(root, ".github"));
    if (guide !== undefined) writeFileSync(join(root, "CLAUDE.md"), guide);
    if (template !== undefined) writeFileSync(join(root, ".github", "pull_request_template.md"), template);
    return docsGuidanceProblems(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const GUIDE = `# Repo\n\n${DOCS_HEADING}\n\n- A rule.\n`;
const TEMPLATE = `${DOCS_CHECKBOX}\n`;
const NO_SECTION = [`CLAUDE.md has no section headed "${DOCS_HEADING}"`];
const NO_CHECKBOX = [`.github/pull_request_template.md has no line "${DOCS_CHECKBOX}"`];

test("both parts in place give no problem, with either kind of line ending", () => {
  assert.deepEqual(problemsOf(GUIDE, TEMPLATE), []);
  assert.deepEqual(problemsOf(GUIDE.replaceAll("\n", "\r\n"), TEMPLATE.replaceAll("\n", "\r\n")), []);
});

test("a CLAUDE.md that is missing, or holds the heading only inside another line, lacks the section", () => {
  assert.deepEqual(problemsOf(undefined, TEMPLATE), NO_SECTION);
  assert.deepEqual(problemsOf(`Read ${DOCS_HEADING} first.\n`, TEMPLATE), NO_SECTION);
  assert.deepEqual(problemsOf(`#${DOCS_HEADING}\n`, TEMPLATE), NO_SECTION);
});

test("a template that is missing, or words the line another way, lacks the checkbox", () => {
  assert.deepEqual(problemsOf(GUIDE, undefined), NO_CHECKBOX);
  assert.deepEqual(problemsOf(GUIDE, TEMPLATE.replace("- [ ] ", "- ")), NO_CHECKBOX);
});

/** What stands before and after a text that Markdown then shows as a sample, hides or reads as HTML. */
const NOT_MARKDOWN: [kind: string, before: string, after: string][] = [
  ["a backtick fence", "```markdown\n", "```\n"],
  ["a tilde fence", "~~~\n", "~~~\n"],
  ["a longer fence with a shorter one in it", "````\n```\n```\n", "````\n"],
  ["a fence that never closes", "```\n", ""],
  ["an HTML comment", "<!--\n", "-->\n"],
  ["an HTML comment with a blank line in it", "<!-- Off for now:\n\n", "\n-->\n"],
  ["a pre block", "<pre>\n\n", "</pre>\n"],
  ["an HTML block", "<div>\n", "</div>\n"],
];

for (const [kind, before, after] of NOT_MARKDOWN) {
  test(`a heading or a checkbox line inside ${kind} doesn't count`, () => {
    const guide = `# Repo\n\n${before}${DOCS_HEADING}\n\n- A rule.\n${after}`;
    const template = `${before}${DOCS_CHECKBOX}\n${after}`;
    assert.deepEqual(problemsOf(guide, template), [...NO_SECTION, ...NO_CHECKBOX]);
    assert.deepEqual(problemsOf(guide.replaceAll("\n", "\r\n"), template.replaceAll("\n", "\r\n")), [...NO_SECTION, ...NO_CHECKBOX]);
    // A sample beside the real one takes nothing away from it.
    assert.deepEqual(problemsOf(`${GUIDE}\n${guide}`, `${TEMPLATE}\n${template}`), []);
  });
}

test("a heading and a checkbox line after a closed block count", () => {
  for (const [kind, before, after] of NOT_MARKDOWN) {
    if (after) assert.deepEqual(problemsOf(`${before}x\n${after}\n${GUIDE}`, `${before}x\n${after}\n${TEMPLATE}`), [], kind);
  }
});

test("a stray backtick or a name near the lines takes nothing away from them", () => {
  assert.deepEqual(problemsOf(`Ask @octo about \`\n${GUIDE}`, `Ask @octo about \`\n${TEMPLATE}and \` more\n`), []);
});

test("each file that lacks its part is named", () => {
  assert.deepEqual(problemsOf(), [...NO_SECTION, ...NO_CHECKBOX]);
});
