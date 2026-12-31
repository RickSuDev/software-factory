// #1556: the read-only issue tool of a stage's agent. It reads one issue of the item's repo, or searches that repo's
// issues, through the cell API, and it can change nothing on GitHub.

/** The issue tool's two actions as an agent sees them, on the cell's in-process `factory` server. */
export const READ_ISSUE_TOOL = "mcp__factory__read_issue";
export const SEARCH_ISSUES_TOOL = "mcp__factory__search_issues";

/** One read of an issue: its number, a repo when the agent named one, and the character to go on from in a later part. */
export type IssueRead = { number: number; repo?: string; offset?: number };
/** One search of the repo's issues: the text, and a state or a label when the agent named one. */
export type IssueSearch = { text: string; state?: "open" | "closed"; label?: string };
