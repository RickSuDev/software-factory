// #1533: the body of the factory's PR review: its first line, then a bullet for each finding, the most severe first,
// each thread the reviewer still holds, or each thing an approving reviewer says it checked.
//
// - A finding is in the layout when its text opens with `### <icon> <kind> · <title>`, the heading the PR review's prompt
//   asks for, with one of SEVERITY_ICONS as its icon.
// - The reviewer names each thing it checked on a JSON line of its own, `{"checked":"<what>"}`.
// - A comment's page is known only once the review is posted, so the engine posts the body without the new findings'
//   links and then edits it to add them.
import type { LineComment, OpenedThread } from "../adapters/types.ts";
import { safeMentions } from "../core/mentions.ts";

/** How bad a finding is, the worst first. */
export type Severity = "High" | "Medium" | "Low";

/** Each severity's icon, an image as the Markdown the PR review's prompt gives the reviewer to copy. */
export const SEVERITY_ICONS: Record<Severity, string> = {
  High: "![High severity](https://github.githubassets.com/static/images/icons/copilot-code-review/high-v2-dark.svg)",
  Medium: "![Medium severity](https://github.githubassets.com/static/images/icons/copilot-code-review/medium-v2-dark.svg)",
  Low: "![Low severity](https://github.githubassets.com/static/images/icons/copilot-code-review/low-v2-dark.svg)",
};
const ICONS = Object.values(SEVERITY_ICONS);

/** A finding in the body: `url` is its comment's page, and `outside` says GitHub can't place it, so the body holds its whole text. */
export type ListedFinding = LineComment & { url?: string; outside?: boolean };

/** An open thread the reviewer still holds: `inSummary` says an earlier review's body holds it, so it has no comment. */
export type HeldFinding = LineComment & { url?: string; inSummary?: boolean };

const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/**
 * The first line of a review's body: "⌛ Changes requested on" or "✅ Approved", the reviewed commit as a link, the
 * round and the counts of new findings and earlier threads still open.
 */
export function reviewFirstLine(p: { repo: string; head: string; round: number; findings: number; held: number }): string {
  const verdict = p.findings || p.held ? "⌛ Changes requested on" : "✅ Approved";
  return `${verdict} [${p.head.slice(0, 7)}](https://github.com/${p.repo}/commit/${p.head}), round ${p.round}: `
    + `${counted(p.findings, "new finding")}, ${counted(p.held, "earlier thread")} still open.`;
}

/** The round a review's first line names, as reviewFirstLine writes it or as the factory wrote it before #1533, or null. */
export function roundIn(body: string): number | null {
  const m = /^(?:The factory's PR review, round (\d+), |(?:⌛ Changes requested on|✅ Approved) \[[^\]\n]*\]\([^)\n]*\), round (\d+): )/.exec(body);
  return m ? Number(m[1] ?? m[2]) : null;
}

/** A finding's text in the layout, read apart, or null when its first line isn't in it. */
function readLayout(body: string): { icon: string; kind: string; title: string; rest: string } | null {
  const [first = ""] = body.split(/\r?\n/, 1);
  const heading = /^### +(.*)$/.exec(first.trimEnd())?.[1] ?? "";
  const icon = ICONS.find((i) => heading.startsWith(i));
  const m = icon && /^ +([A-Za-z][A-Za-z -]*?) +· +(\S.*)$/.exec(heading.slice(icon.length));
  if (!m) return null;
  return { icon, kind: m[1]!, title: m[2]!, rest: body.slice(first.length).replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd() };
}

/**
 * A title as Markdown that shows the same text and holds no link, so it can stand whole inside one: outside a code span
 * its brackets and `<` are escaped, and so is a backtick or a backslash that would reach past the title's end.
 */
function plainTitle(title: string): string {
  return title.replace(/(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)|\\[!-/:-@[-`{-~]|[\\[\]<`]/g, (m) => m.length > 1 ? m : `\\${m}`);
}

/**
 * A finding's place, then its text. Text of more than one line starts a paragraph of its own, so its first line is read
 * as the Markdown it is, such as a code block's fence.
 */
export const placedFinding = (f: LineComment) => `\`${f.path}:${f.line}\`:${f.body.includes("\n") ? "\n\n" : " "}${f.body}`;

/** `text` with each line after its first indented to a bullet's text, so Markdown keeps it in the bullet (#413). Blank lines stay blank. */
export const underBullet = (text: string) => text.replace(/\n(?=[^\r\n])/g, "\n  ");

/** A finding as a summary bullet or a list item: its place, then its whole text, every paragraph in the bullet. */
export const findingLine = (f: LineComment) => `- ${underBullet(placedFinding(f))}`;

/** A finding's bullet: its icon, kind and title, or its place when it isn't in the layout, linked to its comment. */
function bullet(f: ListedFinding): string {
  const layout = readLayout(f.body);
  if (f.outside && !layout) return findingLine(f);
  // An outdated thread has no line on the head any more, which the engine keeps as 0.
  const place = `\`${f.path}${f.line ? `:${f.line}` : ""}\``;
  const name = layout ? plainTitle(layout.title) : place;
  const shown = f.url ? `[${name}](${f.url})` : layout ? `${name} · ${place}` : name;
  const line = `- ${layout ? `${layout.icon} **${layout.kind}** · ` : ""}${shown}`;
  return f.outside && layout?.rest ? `${line}\n\n  ${underBullet(layout.rest)}` : line;
}

/** The findings, the most severe first, and those not in the layout last. */
function bySeverity<F extends LineComment>(findings: F[]): F[] {
  const rank = (f: F) => {
    const layout = readLayout(f.body);
    return layout ? ICONS.indexOf(layout.icon) : ICONS.length;
  };
  return [...findings].sort((a, b) => rank(a) - rank(b));
}

/**
 * The body of the factory's review for a round: its first line, then a bullet for each new finding and each thread still
 * held, or, when nothing is open, for each thing the reviewer checked. A finding GitHub can't place as a line comment is
 * whole under its bullet, and `why` says why it's there: its line is outside the diff, or GitHub's 422 (PBI 266).
 */
export function reviewBody(p: {
  repo: string; round: number; head: string; findings: ListedFinding[]; held: HeldFinding[]; checked: string[]; why: "diff" | "422";
}): string {
  const first = reviewFirstLine({ ...p, findings: p.findings.length, held: p.held.length });
  const bullets = p.findings.length || p.held.length ? [
    ...bySeverity(p.findings).map(bullet),
    ...bySeverity(p.held).map((t) => `${bullet(t)} (still open${t.inSummary ? ", in full in an earlier review" : ""})`),
  ] : p.checked.map((c) => `- ${c.trim().replace(/\s*\n\s*/g, " ")}`);
  const why = !p.findings.some((f) => f.outside) ? [] : [p.why === "diff"
    ? "Each finding given in full below names a line outside the PR's diff, so GitHub can't place it as a line comment."
    : "GitHub turned down this review with its line comments, so every new finding is here in full instead."];
  return [first, ...why, ...(bullets.length ? [bullets.join("\n")] : [])].join("\n\n");
}

/**
 * Each finding with the page of the comment that holds it, from the threads the posted review opened, which come in no
 * promised order. A thread is one finding's only. One GitHub gives no line for, or another line, still matches by its text.
 * #1560: the comment on GitHub holds the finding with its mentions made safe, so both texts are compared that way.
 */
export function linkFindings(findings: LineComment[], threads: Omit<OpenedThread, "threadId">[]): ListedFinding[] {
  const left = [...threads];
  const text = (s: string) => safeMentions(s.replace(/\r\n/g, "\n").trim());
  const take = (f: LineComment, sameLine: boolean) => {
    const i = left.findIndex((t) => t.path === f.path && (!sameLine || t.line === f.line) && text(t.body) === text(f.body));
    return i < 0 ? undefined : left.splice(i, 1)[0];
  };
  const exact = findings.map((f) => take(f, true));
  return findings.map((f, i) => {
    const url = (exact[i] ?? take(f, false))?.url;
    return url ? { ...f, url } : { ...f };
  });
}
