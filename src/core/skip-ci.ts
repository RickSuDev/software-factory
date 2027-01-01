// #1132: GitHub's skip-CI markers. GitHub runs no workflow for a push whose head commit's message holds one of
// "[skip ci]", "[ci skip]", "[no ci]", "[skip actions]" or "[actions skip]", in any case, or a "skip-checks: true"
// trailer. A message that only quotes one, as an agent's describing this very behaviour does, would stop CI on the
// item's branch, and a squash merge would carry it into main's commit. The cell takes the markers out of the commits it
// pushes, and the poller out of the squash commit it asks GitHub for. #1610: that squash commit loses its mentions too.
import { holdsBareMention, plainMentions } from "./mentions.ts";

// Every pair of brackets round the words goes, so "[[skip ci]]" doesn't come out as "[skip ci]".
const BRACKETED = /(?:\[\s*)+(skip ci|ci skip|no ci|skip actions|actions skip)(?:\s*\])+/gi;
const SKIP_CHECKS = /^[ \t]*skip-checks[ \t]*:[ \t]*true[ \t]*$/i;

/** Whether `text` holds any of GitHub's skip-CI markers: a bracketed marker or a `skip-checks: true` line. */
export function holdsSkipMarker(text: string): boolean {
  return new RegExp(BRACKETED.source, "i").test(text) || text.split(/\r?\n/).some((l) => SKIP_CHECKS.test(l));
}

/**
 * `text` with no skip-CI marker: a bracketed marker loses its brackets, so "[skip ci]" reads "skip ci", and a
 * `skip-checks: true` line is dropped, with any blank lines that then end the message. A message with no marker comes
 * back unchanged.
 */
export function dropSkipMarkers(text: string): string {
  if (!holdsSkipMarker(text)) return text;
  const lines = text.replace(BRACKETED, (_m, words: string) => words).split("\n").filter((l) => !SKIP_CHECKS.test(l.replace(/\r$/, "")));
  while (lines.length > 1 && lines.at(-1)!.trim() === "") lines.pop();
  return `${lines.join("\n")}${text.endsWith("\n") ? "\n" : ""}`;
}

/**
 * `text` with no skip-CI marker and no mention. Taking one out can make the other, as "[@skip ci]" and "@[skip ci]"
 * show, so it goes on until nothing changes. Each pass only takes characters out, so it ends.
 */
function plainMessage(text: string): string {
  const out = plainMentions(dropSkipMarkers(text));
  return out === text ? out : plainMessage(out);
}

/** One of a PR's commits, as its squash message needs it: the message, and who wrote it. */
export type PrCommit = {
  message: string;
  /** The author git recorded, and the login GitHub links to that address, null when it links none. Null when unknown. */
  author: { name: string; email: string; login: string | null } | null;
};

const CO_AUTHOR = /^\s*co-authored-by:\s*(.*<([^<>]+)>)\s*$/i;

/**
 * The `Co-authored-by` lines GitHub credits people with in a squash commit: one for each commit author but the PR's own,
 * who is the squash commit's author, then one for each co-author the commits name. Each address gets one line.
 */
function creditLines(commits: PrCommit[], prAuthor: string | null): string[] {
  const own = (c: PrCommit) => !!c.author?.login && c.author.login.toLowerCase() === prAuthor?.toLowerCase();
  const seen = new Set(commits.filter(own).map((c) => c.author!.email.toLowerCase()));
  const lines: string[] = [];
  const add = (who: string, email: string) => {
    if (seen.has(email.toLowerCase())) return;
    seen.add(email.toLowerCase());
    lines.push(`Co-authored-by: ${who}`);
  };
  for (const c of commits) if (c.author && !own(c)) add(`${c.author.name} <${c.author.email}>`, c.author.email);
  for (const line of commits.flatMap((c) => c.message.split(/\r?\n/))) {
    const m = CO_AUTHOR.exec(line);
    if (m) add(m[1], m[2]);
  }
  return lines;
}

/**
 * The squash commit's subject and body as GitHub writes them: the PR's title and number, then each commit's message as a
 * `* ` item, then a line of dashes and the credit lines. A PR with one commit reads as that commit: its subject and the
 * PR's number, then the rest of its message, which ends with its author's credit line too when the PR is someone else's.
 * `prAuthor` is the login that opened the PR, and `commits` holds no merge commit.
 */
export function gitHubSquash(title: string, prNumber: number, commits: PrCommit[], prAuthor: string | null): { commitTitle: string; commitMessage: string } {
  const credits = creditLines(commits, prAuthor);
  if (commits.length === 1) {
    const [subject, ...rest] = commits[0].message.split("\n");
    const body = rest.join("\n").trim();
    const lines = body ? body.split("\n") : [];
    // Git reads trailers only from the last paragraph, so a line the message lacks joins the credits it ends with.
    let end = lines.length;
    while (end > 0 && CO_AUTHOR.test(lines[end - 1])) end--;
    const named = new Set(lines.slice(end).map((l) => CO_AUTHOR.exec(l)![2].toLowerCase()));
    const missing = credits.filter((l) => !named.has(CO_AUTHOR.exec(l)![2].toLowerCase()));
    if (missing.length > 0) lines.splice(end, 0, ...(end > 0 && end === lines.length ? [""] : []), ...missing);
    return { commitTitle: `${subject.trim()} (#${prNumber})`, commitMessage: lines.join("\n") };
  }
  const items = commits.map((c) => `* ${c.message.trim()}`);
  return {
    commitTitle: `${title} (#${prNumber})`,
    commitMessage: [...items, ...(credits.length > 0 ? ["---------", credits.join("\n")] : [])].join("\n\n"),
  };
}

/**
 * The squash commit's subject and body the factory sends when it merges PR `prNumber`, or null when neither its title
 * nor any commit's message holds a marker or (#1610) a mention outside backticks, so GitHub's own message stands. They
 * read as GitHub's own would (gitHubSquash), its co-author credits included, with no marker and no mention. GitHub adds
 * no credits to a message the merge sends.
 */
export function squashMessage(title: string, prNumber: number, commits: PrCommit[], prAuthor: string | null): { commitTitle: string; commitMessage: string } | null {
  if (![title, ...commits.map((c) => c.message)].some((t) => holdsSkipMarker(t) || holdsBareMention(t))) return null;
  const clean = commits.map((c) => ({
    message: plainMessage(c.message),
    author: c.author && { ...c.author, name: plainMessage(c.author.name) },
  }));
  return gitHubSquash(plainMessage(title), prNumber, clean, prAuthor);
}

/** #1132: the line the worker prints as it starts, as live evidence that the poller and the cell keep markers out. */
export const SKIP_MARKERS_LINE = "skip-CI markers: the cell takes them out of the commits it pushes, and the poller out of the squash commits it merges with";
