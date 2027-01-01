// The docs guidance guard (#652): `CLAUDE.md` tells whoever writes code that the docs move with the behaviour, and the
// pull request template asks for it. src/docs-guidance.test.ts runs it over the repo, so neither is dropped silently.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { safeMentions } from "./core/mentions.ts";

export const DOCS_HEADING = "## Docs move with behaviour";
export const DOCS_CHECKBOX = "- [ ] If this changes behaviour, the spec and Phase 0 plan doc are updated in this same commit.";

/**
 * Whether a heading or list entry that follows the lines `before` is read as Markdown, so not as part of a code block, an
 * HTML comment or an HTML block. safeMentions knows those blocks: it puts a name in backticks only where Markdown is
 * read, leaves it bare in code and comments, and uses a `<code>` element in HTML. So a name stands in for the line's text.
 */
const isMarkdownAfter = (before: string[], mark: string) => safeMentions([...before, `${mark} @probe`].join("\n")).endsWith(`${mark} \`@probe\``);

/** Whether the file at `path` is there and one of its lines is exactly `line`, where Markdown reads it as a heading or a list entry. */
function hasLine(path: string, line: string): boolean {
  if (!existsSync(path)) return false;
  const mark = line.slice(0, line.indexOf(" "));
  const lines = readFileSync(path, "utf8").split(/\r?\n/);
  return lines.some((l, i) => l === line && isMarkdownAfter(lines.slice(0, i), mark));
}

/** What is missing from the guidance under `root`, one line for each file that lacks its part. Empty when both are there. */
export function docsGuidanceProblems(root: string): string[] {
  const problems: string[] = [];
  if (!hasLine(join(root, "CLAUDE.md"), DOCS_HEADING)) problems.push(`CLAUDE.md has no section headed "${DOCS_HEADING}"`);
  const template = ".github/pull_request_template.md";
  if (!hasLine(join(root, template), DOCS_CHECKBOX)) problems.push(`${template} has no line "${DOCS_CHECKBOX}"`);
  return problems;
}
