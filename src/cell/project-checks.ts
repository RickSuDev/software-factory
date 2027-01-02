// #534: a repo's project-wide checks, the fast static checks that hold for the whole repo, as Green is told of them and
// as the cell runs them on the files the item's branch changed, before the full test suite.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ProjectCheck } from "../config/repo-config.ts";
import type { ProjectChecksRun } from "./api-client.ts";

/** How many times one Green attempt hands its agent the checks' failures before it fails on them. */
export const PROJECT_CHECK_HAND_BACKS = 3;

/** Green's "Project-wide rules" block: each check's rule with its command, on one line. Empty when the repo defines none. */
export function projectRulesNote(checks: ProjectCheck[]): string {
  if (!checks.length) return "";
  return [
    "## Project-wide rules",
    "These rules hold for the whole repo. Once you hand over your commit, the factory runs each rule's command on the files the branch changed, given as arguments, before the full test suite. The full suite starts only once every one passes, so run them yourself before you commit.",
    checks.map((c) => `- ${c.rule}: \`${c.command}\``).join("\n"),
  ].join("\n\n");
}

const quoted = (path: string) => `'${(path.startsWith("-") ? `./${path}` : path).replaceAll("'", "'\\''")}'`;

/** The most characters of file paths one run of a check's command gets, since Linux caps one argument at 128 KiB. */
const PATHS_CHARS = 60_000;

/** A check's command with `files` as its arguments, split into several commands when they're too long for one. */
export function checkCommands(command: string, files: string[]): string[] {
  const out: string[] = [];
  let line = command;
  for (const f of files.map(quoted)) {
    if (line !== command && line.length + f.length > PATHS_CHARS) {
      out.push(line);
      line = command;
    }
    line += ` ${f}`;
  }
  return line === command ? out : [...out, line];
}

/** Each `<file>:<line>: <message>` line of a check's output whose file is in the checkout at `dir`. */
export function violationsIn(output: string, dir: string): { file: string; line: number; message: string }[] {
  return output.split(/\r?\n/).flatMap((l) => {
    const m = /^\s*(.+?):(\d+):(?:\d+:)?\s*(.*)$/.exec(l);
    if (!m) return [];
    const root = `${dir}/`;
    const file = (m[1]!.startsWith(root) ? m[1]!.slice(root.length) : m[1]!).replace(/^\.\//, "");
    return existsSync(join(dir, file)) ? [{ file, line: Number(m[2]), message: m[3]! }] : [];
  });
}

/**
 * A failed check's finding: each violation on a line of its own with the rule, its file and line, or, when the output
 * names none, `why` the command failed.
 */
export function checkFinding(check: ProjectCheck, output: string, dir: string, why: string): string {
  const found = violationsIn(output, dir);
  return found.length
    ? `The project-wide check \`${check.command}\` failed:\n${found.map((v) => `  - ${check.rule}: ${v.file}:${v.line}${v.message ? `: ${v.message}` : ""}`).join("\n")}`
    : `The project-wide check "${check.rule}" failed without naming a violation: ${why}`;
}

/** What Green's agent is told, in the same attempt, of the checks that failed on its commit `sha`. */
export function failedChecksNote(findings: string[], sha: string): string {
  return [
    `## Project-wide checks failed at ${sha.slice(0, 7)}`,
    "The factory ran the repo's project-wide checks on your commit, and the full test suite hasn't started:",
    findings.map((f) => `- ${f}`).join("\n"),
    "Fix each one and commit. The factory then runs the checks again, and the full suite starts only once every check passes. If you commit nothing, this attempt fails.",
  ].join("\n\n");
}

/** A Green attempt's runs of the checks in words, such as "the project-wide checks failed after 4 seconds, then passed after 3 seconds". */
export function projectChecksText(runs: ProjectChecksRun[]): string {
  const took = (ms: number) => {
    const s = Math.round(ms / 100) / 10;
    return `${s} second${s === 1 ? "" : "s"}`;
  };
  return `the project-wide checks ${runs.map((r) => `${r.result} after ${took(r.ms)}`).join(", then ")}`;
}
