// #1091: Specify's agent reports a criterion only the item's own branch, diff, PR or merge base can show, and the cell
// asks the Product Owner to change it instead of locking a scenario for it.

/** Printed when the worker starts, as live evidence for the rare event this module handles. */
export const CRITERION_CHANGE_LINE =
  "worker: Specify asks for each criterion only the item's own branch, diff, PR or merge base can show to change, naming it, and locks no scenario for it (#1091)";

/**
 * PBI 1091: the Product Owner's question for each criterion Specify's agent reported, one `CRITERION CHANGE: @ac-N:
 * <why>` line per criterion, as one only the item's own branch, diff, PR or merge base can show. A scenario for such a
 * criterion passes while the item is open and fails on the default branch once it merges. Null when the reply reports
 * no criterion the item has. Each criterion gets one line that names its tag, quotes its text and gives the reason.
 */
export function criterionChangeQuestion(reply: string, criteria: string[]): string | null {
  const reasons = new Map<number, string>();
  for (const m of reply.matchAll(/^[ \t]*CRITERION CHANGE:[ \t]*@ac-(\d+)[ \t]*:[ \t]*(.*)$/gm)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= criteria.length && !reasons.has(n)) reasons.set(n, m[2]!.trim());
  }
  if (!reasons.size) return null;
  const lines = [...reasons].sort(([a], [b]) => a - b)
    .map(([n, why]) => `- Change @ac-${n}, "${criteria[n - 1]}"${why ? `: ${why}` : ""}`);
  return [
    "Specify wrote no scenarios for sign-off. A scenario stays in the suite for good, so it must pass on the default branch after the item merges and on later branches. Only the item's own branch, diff, PR or merge base can show the criteria below, so a scenario for one would turn main red once the item merges.",
    lines.join("\n"),
    "Please edit each one in the item's acceptance criteria, so that the behaviour it asks for still holds after the merge. The factory then starts a new run by itself. An answer here changes no criterion, so Specify would ask again.",
  ].join("\n\n");
}
