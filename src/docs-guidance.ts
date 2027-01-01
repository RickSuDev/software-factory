// The docs guidance guard (#652): `CLAUDE.md` tells whoever writes code that the docs move with the behaviour, and the
// pull request template asks for it. src/docs-guidance.test.ts runs it over the repo, so neither is dropped silently.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const DOCS_HEADING = "## Docs move with behaviour";
export const DOCS_CHECKBOX = "- [ ] If this changes behaviour, the spec and Phase 0 plan doc are updated in this same commit.";

/** Whether the file at `path` is there and one of its lines is exactly `line`. */
const hasLine = (path: string, line: string) => existsSync(path) && readFileSync(path, "utf8").split(/\r?\n/).includes(line);

/** What is missing from the guidance under `root`, one line for each file that lacks its part. Empty when both are there. */
export function docsGuidanceProblems(root: string): string[] {
  const problems: string[] = [];
  if (!hasLine(join(root, "CLAUDE.md"), DOCS_HEADING)) problems.push(`CLAUDE.md has no section headed "${DOCS_HEADING}"`);
  const template = ".github/pull_request_template.md";
  if (!hasLine(join(root, template), DOCS_CHECKBOX)) problems.push(`${template} has no line "${DOCS_CHECKBOX}"`);
  return problems;
}
