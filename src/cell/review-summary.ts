// #1533: the body of the factory's PR review: its first line, then a bullet for each finding, the most severe first,
// each thread the reviewer still holds, or each thing an approving reviewer says it checked.
//
// - A finding is in the layout when its text opens with `### <icon> <kind> · <title>`, the heading the PR review's prompt
//   asks for, with one of SEVERITY_ICONS as its icon.
// - The reviewer names each thing it checked on a JSON line of its own, `{"checked":"<what>"}`.

/** How bad a finding is, the worst first. */
export type Severity = "High" | "Medium" | "Low";

/** Each severity's icon, as the Markdown the PR review's prompt gives the reviewer to copy. */
export const SEVERITY_ICONS: Record<Severity, string> = { High: "", Medium: "", Low: "" };

/**
 * The first line of a review's body: "Changes requested" or "Approved", the reviewed commit as a link, the round and the
 * counts of new findings and earlier threads still open.
 */
export function reviewFirstLine(_p: { repo: string; head: string; round: number; findings: number; held: number }): string {
  return "";
}
