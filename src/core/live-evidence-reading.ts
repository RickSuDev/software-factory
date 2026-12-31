// PBI 960, #1012: how the factory reads a PR body's "Live evidence" section, and the check it names in Floor's words.
// Pure, so the cell's Open PR check (#1139) reads a section as the scheduler will after merge without loading the store.

import { isOnlyName } from "./mentions.ts";

/** What a PR body's "Live evidence" section names. */
export type LiveEvidence = { kind: "log"; line: string } | { kind: "route"; route: string; holds: string };

/**
 * The PR body's "Live evidence" section: the text under a Markdown heading "Live evidence", up to the next heading of
 * the same level or above. Null when the body has no such section.
 */
export function liveEvidenceSection(body: string): string | null {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{1,6}\s+Live evidence\s*#*\s*$/i.test(l.trim()));
  if (start < 0) return null;
  const level = /^#+/.exec(lines[start]!.trim())![0].length;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => {
    const m = /^(#{1,6})\s/.exec(l.trim());
    return m !== null && m[1]!.length <= level;
  });
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
}

/**
 * The section without the trailer the factory adds after the cell's summary (PBI 1012): a line "Refs #N" followed by
 * "Reviewed against" the review policy, which names the policy file in backticks. When "Live evidence" is the summary's
 * last section the trailer sits under its heading, and everything from it on is the factory's, not the section's.
 */
function withoutTrailer(section: string): string {
  const lines = section.split("\n");
  const at = lines.findIndex((l, i) => {
    if (!/^Refs #\d+\s*$/.test(l.trim())) return false;
    const next = lines.slice(i + 1).find((n) => n.trim() !== "");
    return next !== undefined && next.trim().startsWith("Reviewed against ");
  });
  return at < 0 ? section : lines.slice(0, at).join("\n").trim();
}

/**
 * What the PR body's "Live evidence" section names. A route is written `GET /route` in backticks, followed by what its
 * answer holds in backticks. A log line is the text in backticks on a line of its own, ahead of code the section's prose
 * names (PBI 1012), or else the first text in backticks. The factory's trailer is never read, nor is a span that
 * holds only an `@name`, since safeMentions puts a bare one in code as the factory posts the body (#1560). Null when
 * there's no section, or it names neither, as a section saying the change touches no file the factory runs does: such an
 * item is Done when CI passes on main.
 */
export function parseLiveEvidence(body: string): LiveEvidence | null {
  const found = liveEvidenceSection(body);
  if (found === null) return null;
  const section = withoutTrailer(found);
  const quoted = [...section.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!.trim()).filter((q) => q !== "" && !isOnlyName(q));
  const at = quoted.findIndex((q) => /^GET\s+\/\S*$/i.test(q));
  if (at >= 0) {
    const route = quoted[at]!.replace(/^GET\s+/i, "");
    const holds = quoted[at + 1];
    return holds === undefined ? null : { kind: "route", route, holds };
  }
  const own = section.split("\n").map((l) => /^`([^`\n]+)`$/.exec(l.trim())?.[1]?.trim()).find((q) => q && !isOnlyName(q));
  if (own) return { kind: "log", line: own };
  return quoted.length ? { kind: "log", line: quoted[0]! } : null;
}

/** The check the evidence names, in words, as Floor and the comment say it. */
export function describeCheck(e: LiveEvidence): string {
  return e.kind === "log"
    ? `the worker log line \`${e.line}\` in the worker's output since it started`
    : `\`GET ${e.route}\` answering with a body that holds \`${e.holds}\``;
}
