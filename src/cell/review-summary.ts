// #1533: the body of the factory's PR review: its first line, then a bullet for each finding, the most severe first,
// each thread the reviewer still holds, or each thing an approving reviewer says it checked. #1376: the repo's pr-review.md
// criteria close it, each with the reviewer's verdict and the files read for it, then the factory's checks it judged.
//
// - A finding is in the layout when its text opens with `### <icon> <kind> · <title>`, the heading the PR review's prompt
//   asks for, with one of SEVERITY_ICONS as its icon.
// - The reviewer names each thing it checked on a JSON line of its own, `{"checked":"<what>"}`.
// - A comment's page is known only once the review is posted, so the engine posts the body without the new findings'
//   links and then edits it to add them.
import type { LineComment, OpenedThread } from "../adapters/types.ts";
import { codeSpan } from "../core/fence.ts";
import { safeMentions } from "../core/mentions.ts";
import type { ShownVerdict } from "./review-verdicts.ts";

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

/** What ends the bullet of a held finding whose text only an earlier review's body holds. */
const IN_EARLIER = " (still open, in full in an earlier review)";
/** What ends the bullet of a finding held in full whose text is its heading alone, so it doesn't read as a line comment's (#1549). */
const HEADING_ONLY = " (this is its whole text)";
/** Why a review's body holds findings in full. */
const WHY_IN_FULL = {
  diff: "Each finding given in full below names a line outside the PR's diff, so GitHub can't place it as a line comment.",
  "422": "GitHub turned down this review with its line comments, so every new finding is here in full instead.",
};

/** What opens each list of verdicts, at the body's end. Every line of a finding after its first is indented or blank, so none can be one of these. */
const VERDICTS_INTRO = "The reviewer's verdict on each `pr-review.md` criterion:";
const CHECKS_INTRO = "The reviewer's verdict on each of the factory's own checks it judged:";

/** How many of a verdict's files its line names. GitHub turns down a body over 65,536 characters, and a PR may change hundreds of files. */
const FILES_SHOWN = 10;

/** A verdict's line: its number, the verdict, what it's on, and the files read for it, or that the reviewer named none. */
function verdictLine({ index, status, criterion, files }: ShownVerdict): string {
  const more = files.length - FILES_SHOWN;
  const read = files.length ? `read ${files.slice(0, FILES_SHOWN).map(codeSpan).join(", ")}${more > 0 ? ` and ${more} more` : ""}` : "no file named";
  return `${index}. **${status}** · ${criterion}${status === "no verdict" ? "" : ` · ${read}`}`;
}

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
  if (!f.outside || !layout) return line;
  return layout.rest ? `${line}\n\n  ${underBullet(layout.rest)}` : `${line}${HEADING_ONLY}`;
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
 * Last, whatever is open, comes each criterion with its verdict, or with "no verdict", then each of the factory's checks
 * that has a verdict (#1376).
 */
export function reviewBody(p: {
  repo: string; round: number; head: string; findings: ListedFinding[]; held: HeldFinding[]; checked: string[]; verdicts?: ShownVerdict[]; why: "diff" | "422";
}): string {
  const first = reviewFirstLine({ ...p, findings: p.findings.length, held: p.held.length });
  const bullets = p.findings.length || p.held.length ? [
    ...bySeverity(p.findings).map(bullet),
    ...bySeverity(p.held).map((t) => `${bullet(t)}${t.inSummary ? IN_EARLIER : " (still open)"}`),
  ] : p.checked.map((c) => `- ${c.trim().replace(/\s*\n\s*/g, " ")}`);
  const why = !p.findings.some((f) => f.outside) ? [] : [WHY_IN_FULL[p.why]];
  const verdicts = [{ intro: VERDICTS_INTRO, check: false }, { intro: CHECKS_INTRO, check: true }].flatMap(({ intro, check }) => {
    const own = (p.verdicts ?? []).filter((v) => v.check === check);
    return own.length ? [intro, own.map(verdictLine).join("\n")] : [];
  });
  return [first, ...why, ...(bullets.length ? [bullets.join("\n")] : []), ...verdicts].join("\n\n");
}

/**
 * #1549: the findings only a review's summary holds, read back from the body reviewBody wrote: each one outside the diff,
 * then each held one whose text an earlier review has, taken from `earlier`, those reviews' bodies, oldest first. Every
 * line of a finding after its first is indented, so a line that starts with "- " always starts a bullet. The body alone
 * tells them from the line comments' bullets, so it doesn't matter which threads a person has resolved since.
 */
export function summaryFindings(body: string, earlier: string[]): LineComment[] {
  const { whole, held } = readBullets(body);
  const texts = earlier.map((b) => readBullets(b).whole).reverse().flat();
  return [...whole, ...held.flatMap((name) => texts.find((f) => bullet(f) === name) ?? [])];
}

/** A body's findings in full, and the bullet, without its ending, of each held one an earlier review has in full. */
function readBullets(body: string): { whole: LineComment[]; held: string[] } {
  const whole: LineComment[] = [];
  const held: string[] = [];
  // The verdicts after the last bullet are no part of it (#1376).
  const flat = body.replace(/\r\n/g, "\n");
  const ends = [VERDICTS_INTRO, CHECKS_INTRO].map((intro) => flat.indexOf(`\n\n${intro}\n`)).filter((i) => i >= 0);
  const text = flat.slice(0, Math.min(flat.length, ...ends));
  for (const item of text.split(/\n(?=- )/).slice(1)) {
    const [first = ""] = item.split("\n", 1);
    const rest = item.slice(first.length).replace(/\n {2}/g, "\n").trim();
    if (first.endsWith(IN_EARLIER)) { held.push(first.slice(0, -IN_EARLIER.length)); continue; }
    const plain = /^- `([^`]+):(\d+)`:(.*)$/.exec(first);
    if (plain) { whole.push({ path: plain[1]!, line: Number(plain[2]), body: `${plain[3]!.trim()}\n${rest}`.trim() }); continue; }
    const icon = ICONS.find((i) => first.startsWith(`- ${i} `));
    const headingOnly = first.endsWith(HEADING_ONLY);
    const m = icon && /^ \*\*(.+?)\*\* · (.+) · `([^`]+):(\d+)`$/.exec(first.slice(2 + icon.length, headingOnly ? -HEADING_ONLY.length : undefined));
    // A line comment's bullet is a heading with nothing after it, neither text nor HEADING_ONLY.
    if (m && (rest || headingOnly)) {
      whole.push({ path: m[3]!, line: Number(m[4]), body: `### ${icon} ${m[1]} · ${m[2]}${rest ? `\n\n${rest}` : ""}` });
    }
  }
  return { whole, held };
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
