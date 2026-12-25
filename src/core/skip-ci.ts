// #1132: GitHub's skip-CI markers. GitHub runs no workflow for a push whose head commit's message holds one of
// "[skip ci]", "[ci skip]", "[no ci]", "[skip actions]" or "[actions skip]", in any case, or a "skip-checks: true"
// trailer. A message that only quotes one, as an agent's describing this very behaviour does, would stop CI on the
// item's branch, and a squash merge would carry it into main's commit. The cell takes the markers out of the commits it
// pushes, and the poller out of the squash commit it asks GitHub for.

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
 * The squash commit's subject and body the factory sends when it merges PR `prNumber`, or null when neither its title
 * nor any commit's message holds a marker, so GitHub's own message stands. They read as GitHub's own would, the PR's
 * title and number, then each commit's message as a `* ` item, with no marker. A PR with one commit reads as that
 * commit: its subject and the PR's number, then the rest of its message. `commits` holds no merge commit.
 */
export function squashMessage(title: string, prNumber: number, commits: string[]): { commitTitle: string; commitMessage: string } | null {
  if (!holdsSkipMarker(title) && !commits.some(holdsSkipMarker)) return null;
  // GitHub's squash title for a PR with one commit is that commit's subject, and its body the rest of the message.
  if (commits.length === 1) {
    const [subject, ...rest] = dropSkipMarkers(commits[0]).split("\n");
    return { commitTitle: `${subject.trim()} (#${prNumber})`, commitMessage: rest.join("\n").trim() };
  }
  return {
    commitTitle: `${dropSkipMarkers(title)} (#${prNumber})`,
    commitMessage: commits.map((m) => `* ${dropSkipMarkers(m).trim()}`).join("\n\n"),
  };
}

/** #1132: the line the worker prints as it starts, as live evidence that the poller and the cell keep markers out. */
export const SKIP_MARKERS_LINE = "skip-CI markers: the cell takes them out of the commits it pushes, and the poller out of the squash commits it merges with";
