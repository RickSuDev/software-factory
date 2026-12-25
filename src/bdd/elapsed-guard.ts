// #783: the guard that stops scenarios from asserting elapsed time. A check of elapsed time fails on a busy test machine
// with nothing wrong, and each run of it waits on real timers. Fake timers, or a count of the work in flight, show the
// same thing without either.
//
// The guard reads every `.feature` file under `features/` and every step definition under `features/steps/` of a repo.
// - A feature file's step bounds elapsed time when it says something finishes, arrives or is done within a time:
//   "in under 1.5 seconds", "in under 500 ms", "in less than 2 seconds". A time that bounds nothing, such as "began
//   waiting 5 minutes ago" or "the step's time limit is 60 seconds", isn't one.
// - A step definition bounds elapsed time when it compares a difference of two clock readings, `Date.now()` or
//   `performance.now()` less an earlier reading, to a limit, inline or through a name it kept the difference in. A
//   difference it only logs, or a time it builds from `Date.now()`, isn't one. The comparison counts when its line, or
//   the line after it, asserts or throws, so a loop that polls until a deadline isn't one.
// Text in double quotes in a step is the step's data, not its claim, so a step that quotes another isn't read as one.
// Each such check is a finding naming the file and its line, with the alternative: fake timers, or a count of the work
// in flight, in place of a time limit.
//
// The allowlist, ALLOWLIST_FILE in the repo, is a JSON object from a file's repo-relative path to the number of such
// checks it held before the guard: `{ "features/pbi-123-x.feature": 2 }`. A file on it may hold up to that many. One
// that holds more is a finding naming the file, saying how many it holds and how many its allowlist lets it hold. A
// file not on it may hold none. A repo without the file has an empty allowlist.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const ALLOWLIST_FILE = "src/bdd/elapsed-guard-allowlist.json";

/** What a finding suggests in place of a time limit. */
export const ALTERNATIVE = "use fake timers, or a count of the work in flight, in place of a time limit";

/** One elapsed-time check the guard turned down, or one file holding more than its allowlist lets it. */
export type ElapsedFinding = { file: string; line?: number; message: string };

/** What the guard says of a repo: whether it passes, each finding, and the report it prints. */
export type GuardResult = { ok: boolean; findings: ElapsedFinding[]; report: string };

const STEP = /^\s*(?:Given|When|Then|And|But|\*)\s/;
const BOUNDS_TIME = /\bin (?:under|less than|at most|no more than) [0-9][0-9._]* ?(?:ms|milliseconds?|s|secs?|seconds?|minutes?)\b/i;

/** The lines, by number, of a feature file's steps that bound elapsed time. */
export function featureChecks(text: string): number[] {
  const out: number[] = [];
  text.split("\n").forEach((l, i) => {
    if (STEP.test(l) && BOUNDS_TIME.test(l.replace(/"[^"]*"/g, '""'))) out.push(i + 1);
  });
  return out;
}

const CLOCK_DIFF = /\b(?:performance|Date)\.now\(\)\s*-\s*(?:[A-Za-z_$][\w$]*\.)*[A-Za-z_$][\w$]*/;
const KEPT = /\b([A-Za-z_$][\w$]*)\s*=\s*(?:performance|Date)\.now\(\)\s*-\s*[A-Za-z_$]/;
const COMPARES = /(?:<=?|>=?)/;
/** A string on one line, whose text is data, not code: code a step definition writes to a file isn't its own check. */
const STRINGS = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
const ASSERTS = /\bassert\b|\bexpect\(|\bthrow\b/;

/** The lines, by number, of a step definition that compare a difference of two clock readings to a limit. */
export function clockChecks(code: string): number[] {
  const lines = code.split("\n").map((l) =>
    /^\s*\/\//.test(l) ? "" : l.replace(STRINGS, '""').replace(/=>/g, "  ").replace(/<</g, "  ").replace(/>>/g, "  "));
  const kept = new Set<string>();
  for (const l of lines) {
    const m = KEPT.exec(l);
    if (m) kept.add(m[1]);
  }
  const keptCompared = (l: string) =>
    [...kept].some((k) => new RegExp(`(?<![\\w$.])${k}\\s*(?:<=?|>=?)|(?:<=?|>=?)\\s*${k}(?![\\w$])`).test(l));
  const out: number[] = [];
  lines.forEach((l, i) => {
    if (!COMPARES.test(l)) return;
    const asserts = ASSERTS.test(l) || ASSERTS.test(lines[i + 1] ?? "");
    if (!asserts) return;
    const inline = CLOCK_DIFF.test(l) && /(?:performance|Date)\.now\(\)\s*-[^;]*?(?:<=?|>=?)|(?:<=?|>=?)[^;]*?(?:performance|Date)\.now\(\)\s*-/.test(l);
    if (inline || keptCompared(l)) out.push(i + 1);
  });
  return out;
}

/** The repo's allowlist, each file with the number of elapsed-time checks it may hold, or null for none read. */
export function readAllowlist(root: string): Map<string, number> | null {
  const file = join(root, ALLOWLIST_FILE);
  if (!existsSync(file)) return null;
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  const out = new Map<string, number>();
  for (const [path, n] of Object.entries(raw)) {
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0) throw new Error(`${ALLOWLIST_FILE}: "${path}" holds ${JSON.stringify(n)}, not a count`);
    out.set(path, n);
  }
  return out;
}

function walk(dir: string, keep: (name: string) => boolean): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, keep));
    else if (keep(e.name)) out.push(p);
  }
  return out;
}

const rel = (root: string, p: string) => relative(root, p).split(sep).join("/");

/** Runs the guard over the repo at `root`. */
export function elapsedGuard(root: string): GuardResult {
  const allow = readAllowlist(root) ?? new Map<string, number>();
  const files: { file: string; lines: number[]; kind: string }[] = [];
  for (const p of walk(join(root, "features"), (n) => n.endsWith(".feature")).sort()) {
    files.push({ file: rel(root, p), lines: featureChecks(readFileSync(p, "utf8")), kind: "a step that bounds elapsed time" });
  }
  for (const p of walk(join(root, "features", "steps"), (n) => /\.[cm]?[jt]s$/.test(n)).sort()) {
    files.push({ file: rel(root, p), lines: clockChecks(readFileSync(p, "utf8")), kind: "a comparison of a clock difference to a limit" });
  }
  const findings: ElapsedFinding[] = [];
  for (const f of files) {
    if (f.lines.length === 0) continue;
    const may = allow.get(f.file);
    if (may === undefined) {
      for (const line of f.lines) findings.push({ file: f.file, line, message: `${f.kind}: ${ALTERNATIVE}` });
    } else if (f.lines.length > may) {
      findings.push({
        file: f.file,
        message: `holds ${f.lines.length} elapsed-time checks, on lines ${f.lines.join(", ")}, where its allowlist lets it hold ${may}: ${ALTERNATIVE}`,
      });
    }
  }
  const report = findings.length === 0
    ? "no scenario or step definition asserts elapsed time beyond the allowlist"
    : `scenarios and step definitions that assert elapsed time:\n${findings.map((f) => `  ${f.file}${f.line ? `:${f.line}` : ""}: ${f.message}`).join("\n")}`;
  return { ok: findings.length === 0, findings, report };
}
