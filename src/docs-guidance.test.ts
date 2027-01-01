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

test("each file that lacks its part is named", () => {
  assert.deepEqual(problemsOf(), [...NO_SECTION, ...NO_CHECKBOX]);
});
