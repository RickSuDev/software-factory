// #1139: Open PR reads the PR body's "Live evidence" section as the factory will read it after the PR merges, with
// parseLiveEvidence, and checks that the factory can find what it reads. A route, or what its answer holds, fails when
// it holds a placeholder such as `<A's id>`.
// #1487: in a repo with a start lines folder, a log line passes when it has at least three words, ends with the item's
// issue number and stands in the item's own file there, as written or as a template string whose values take any text.
// In any other repo it passes when it has at least three words and a code file on the branch prints it.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describeCheck, parseLiveEvidence, type LiveEvidence } from "../core/live-evidence-reading.ts";

const run = promisify(execFile);

/** What the check found for a PR body's "Live evidence" section, on the branch checked out in `dir`. */
export type LiveEvidenceFindable = {
  /** What the factory would look for after merge, or null when the section names nothing it reads. */
  evidence: LiveEvidence | null;
  /** The files on the branch, relative to `dir`, that give the log line: the item's own start line file, or in a repo with no start lines folder each code file that prints it. */
  printedBy: string[];
  /** Why the factory couldn't find the evidence, naming what it would look for, or null when it could. */
  problem: string | null;
  /**
   * #1322: set when the problem is a log line that only a change to the branch can put right: the branch holds no start
   * line of the item's own that counts (#1487), or, in a repo with no start lines folder, no code file prints the line.
   * Code the section's prose names, such as `main()`, doesn't set it: a new body on the same commit can leave it out.
   */
  branchOnly?: true;
};

/** The fewest words a log line has: code the section's prose names, such as `main()`, has fewer. */
export const LOG_LINE_MIN_WORDS = 3;

/**
 * Printed once as the worker starts, as #1139's live evidence: Open PR's check runs in a cell, not in the worker, so
 * the worker shows that the code it runs has the check.
 */
export const LIVE_EVIDENCE_FINDABLE_LINE = "live evidence: Open PR fails a PR body whose log line has under three words, is printed by no file on the branch, or whose route holds a placeholder (#1139)";

/** A placeholder such as `<A's id>` or `<id>`, which no answer of the running factory ever holds. */
const PLACEHOLDER = /<[^<>\s][^<>]*>/;

/** A file that runs: code, not a test, a feature file or prose. Only such a file prints a line the worker logs. */
const CODE = /\.(?:[cm]?[jt]sx?|cs|py|go|rs|java|kt|rb|sh)$/;
const NOT_RUN = /(?:^|\/)(?:features|__tests__)\/|\.(?:test|spec)\.[^/]+$/;

/** #1487: the folder whose every file gives a line the worker prints as it starts (#1083), one file per issue. */
const START_LINES_FOLDER = "src/worker/start-lines/";

/** #1487: where an item's own start line stands, and how it ends. */
export type StartLineRule = { file: string; ending: string };

/** The rule a log line meets for issue `item`, or null when the branch in `dir` has no start lines folder. */
export async function startLineRule(dir: string, item: string): Promise<StartLineRule | null> {
  return (await tracked(dir, START_LINES_FOLDER)).length ? { file: `${START_LINES_FOLDER}${item}.ts`, ending: `(#${item})` } : null;
}

/** For an agent's brief, or a finding: the one log line that counts as the item's Live evidence. */
export const startLineNote = (r: StartLineRule): string =>
  `A log line counts as Live evidence only when it's the item's own start line: its text stands in \`${r.file}\` itself, as one string or template string, has at least three words and ends with \`${r.ending}\`. ` +
  "The worker prints it as it starts. An ordinary log message carries no issue number and doesn't count. Nor does another item's start line, or text the file takes from another module.";

/** Reads the section as the factory will after merge, and checks that the factory can find what it reads, for issue `item`. */
export async function checkLiveEvidenceFindable(d: { dir: string; item: string; body: string }): Promise<LiveEvidenceFindable> {
  const evidence = parseLiveEvidence(d.body);
  if (evidence === null) return { evidence, printedBy: [], problem: null };
  if (evidence.kind === "route") {
    const placeholder = PLACEHOLDER.exec(evidence.route)?.[0] ?? PLACEHOLDER.exec(evidence.holds)?.[0];
    const problem = placeholder === undefined ? null
      : `After merge the factory would wait for ${describeCheck(evidence)}, which holds the placeholder \`${placeholder}\`. ` +
        "No answer ever holds a placeholder, so the item would wait for text that never appears. Name the route and what its answer holds as the running factory will answer.";
    return { evidence, printedBy: [], problem };
  }
  const line = evidence.line;
  const rule = await startLineRule(d.dir, d.item);
  if (rule) return { evidence, ...await checkStartLine(d.dir, rule, line) };
  if (tooShort(line)) return { evidence, printedBy: [], problem: `${shortProblem(line)} Put the log line the worker prints in backticks on a line of its own.` };
  const printedBy = await printing(d.dir, line);
  if (printedBy.length) return { evidence, printedBy, problem: null };
  return {
    evidence, printedBy, branchOnly: true,
    problem: `After merge the factory would look for the log line \`${line}\` in the worker's output, but no file on the branch prints it, as written or from a template string. ` +
      "Name a line the worker prints, in backticks on a line of its own.",
  };
}

/** #1487: whether the branch gives `line` as a log line that can count for issue `item`: its own start line, or in a repo with no start lines folder one a code file prints. */
export async function branchGives(dir: string, item: string, line: string): Promise<boolean> {
  const rule = await startLineRule(dir, item);
  return rule ? (await checkStartLine(dir, rule, line)).problem === null : (await printing(dir, line)).length > 0;
}

const tooShort = (line: string) => line.split(/\s+/).filter(Boolean).length < LOG_LINE_MIN_WORDS;

const shortProblem = (line: string) =>
  `After merge the factory would look for the log line \`${line}\`, the section's first text in backticks, but a log line needs at least three words, so \`${line}\` reads as code, not a line the worker prints.`;

/** #1487: `line` checked against the item's own start line file. */
async function checkStartLine(dir: string, rule: StartLineRule, line: string): Promise<Omit<LiveEvidenceFindable, "evidence">> {
  const text = (await tracked(dir, rule.file)).length ? await readFile(join(dir, rule.file), "utf8").catch(() => null) : null;
  const own = text === null ? [] : startLines(text, rule.ending);
  const ends = line.endsWith(rule.ending);
  if (!tooShort(line) && ends && own.some((l) => l.gives(line))) return { printedBy: [rule.file], problem: null };
  const looked = `After merge the factory would look for the log line \`${line}\` in the worker's output, but`;
  const why = tooShort(line) ? shortProblem(line)
    : !ends ? `${looked} the line must end with \`${rule.ending}\`, the item's issue number.`
      : `${looked} the file \`${rule.file}\` must hold the line's text itself, and ${text === null ? "the branch has no such file" : "it doesn't"}.`;
  // Text this short without the item's ending is code the section's prose names, which a new body can put right.
  const prose = tooShort(line) && !ends;
  const fix = prose ? "Put the log line on a line of its own, in backticks. When the change touches no file the factory runs, such as docs or tests alone, say so and name nothing in backticks." : "";
  const has = own.length ? `The file holds ${own.map((l) => `\`${l.source}\``).join(" and ")}: name that line, with any value filled in.` : "";
  return { printedBy: [], problem: [why, fix, startLineNote(rule), has].filter(Boolean).join(" "), ...(own.length || prose ? {} : { branchOnly: true as const }) };
}

/**
 * The start lines a file's `text` holds that can count: each string or template string of at least LOG_LINE_MIN_WORDS
 * words that ends with `ending`. A comment holds none. `gives` says whether a body's line, which ends with `ending`,
 * is that line, with a template's values filled in.
 */
function startLines(text: string, ending: string): { source: string; gives: (line: string) => boolean }[] {
  return strings(text).flatMap(({ source, template }) => {
    if (template && source.includes("${")) {
      const fixed = fixedParts(source);
      const last = fixed.at(-1)!;
      const enough = !tooShort(last) || fixed.reduce((n, f) => n + words(f), 0) >= LOG_LINE_MIN_WORDS;
      return last.endsWith(ending) && enough ? [{ source, gives: (line: string) => templateEmits(source, line) }] : [];
    }
    const held = unescape(source);
    return held.endsWith(ending) && !tooShort(held) ? [{ source: held, gives: (line: string) => held.endsWith(line) }] : [];
  });
}

/** A comment, a string between double or single quotes, or the backtick that opens a template string, whichever starts first. */
const COMMENT_OR_STRING = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"((?:[^"\\\n]|\\[\s\S])*)"|'((?:[^'\\\n]|\\[\s\S])*)'|`/g;

/** The strings in the code `text`, as written between their quotes. One inside a template string's value is part of that template. */
function strings(text: string): { source: string; template: boolean }[] {
  const found: { source: string; template: boolean }[] = [];
  const next = new RegExp(COMMENT_OR_STRING);
  for (let m = next.exec(text); m; m = next.exec(text)) {
    const quoted = m[1] ?? m[2];
    if (quoted !== undefined) found.push({ source: quoted, template: false });
    if (m[0] !== "`") continue;
    const end = templateEnd(text, next.lastIndex);
    if (end >= text.length) continue; // Never closed, so it opens no template string.
    found.push({ source: text.slice(next.lastIndex, end), template: true });
    next.lastIndex = end + 1;
  }
  return found;
}

/** Where the template string whose text starts at `i` ends: the index of its closing backtick, or past the end of `text`. */
function templateEnd(text: string, i: number): number {
  while (i < text.length && text[i] !== "`") {
    if (text[i] === "\\") i += 2;
    else if (text[i] === "$" && text[i + 1] === "{") i = valueEnd(text, i + 2);
    else i++;
  }
  return i;
}

/**
 * Where the `${...}` value whose code starts at `i` ends: the index after the `}` that closes it, counting braces and
 * skipping the quoted strings and template strings in its code.
 */
function valueEnd(text: string, i: number): number {
  for (let depth = 1; i < text.length && depth > 0; i++) {
    const c = text[i]!;
    if (c === "`") i = templateEnd(text, i + 1);
    else if (c === "'" || c === "\"") {
      i++;
      while (i < text.length && text[i] !== c) i += text[i] === "\\" ? 2 : 1;
    } else if (c === "{") depth++;
    else if (c === "}") depth--;
  }
  return i;
}

/** The files tracked in `dir`, under `path` when given, or none when git can't say. */
async function tracked(dir: string, path?: string): Promise<string[]> {
  try {
    const { stdout } = await run("git", ["ls-files", "-z", ...(path === undefined ? [] : ["--", path])], { cwd: dir, maxBuffer: 64 * 1024 * 1024 });
    return stdout.split("\0").filter(Boolean);
  } catch {
    return [];
  }
}

/** The code files tracked in `dir` that print `line`, as written or from a template string. */
export async function printing(dir: string, line: string): Promise<string[]> {
  const found: string[] = [];
  for (const f of (await tracked(dir)).filter((x) => CODE.test(x) && !NOT_RUN.test(x))) {
    let text: string;
    try {
      text = await readFile(join(dir, f), "utf8");
    } catch {
      continue;
    }
    if (text.includes(line) || unescape(text).includes(line) || templates(text).some((t) => templateEmits(t, line))) found.push(f);
  }
  return found;
}

/** The template strings in `text` that hold a value, as written between backticks. */
function templates(text: string): string[] {
  return [...text.matchAll(/`((?:[^`\\]|\\[\s\S])*)`/g)].map((m) => m[1]!).filter((t) => t.includes("${"));
}

const unescape = (s: string) => s.replace(/\\([\s\S])/g, (_, c: string) => (c === "n" ? "\n" : c === "t" ? "\t" : c));

/**
 * The fixed text of the template string `template`, as written between backticks, split where each `${...}` value
 * stands, as valueEnd finds its end.
 */
export function fixedParts(template: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let i = 0;
  while (i < template.length) {
    const c = template[i]!;
    if (c === "\\") {
      cur += template.slice(i, i + 2);
      i += 2;
    } else if (c === "$" && template[i + 1] === "{") {
      parts.push(cur);
      cur = "";
      i = valueEnd(template, i + 2);
    } else {
      cur += c;
      i++;
    }
  }
  parts.push(cur);
  return parts.map(unescape);
}

/** The words in `s`: runs without spaces that hold a letter. */
const words = (s: string) => s.split(/\s+/).filter((w) => /\p{L}/u.test(w)).length;

/**
 * Whether the template string `template`, as written between backticks, prints a line holding `line`. Each value takes
 * any text, and `line` may start inside the fixed text before a value and end inside the fixed text after one. The
 * fixed text `line` takes must hold at least LOG_LINE_MIN_WORDS words, so a template of values alone, or a line whose
 * fixed words differ, prints no line the check can tell. It matches with plain string search, so a long template
 * costs time in proportion to its length.
 */
export function templateEmits(template: string, line: string): boolean {
  const fixed = fixedParts(template);
  if (fixed.some((f) => f.includes(line))) return true;
  if (fixed.length < 2) return false;
  // How much of `line` each fixed part can start it with (a suffix of the part) or end it with (a prefix of the part).
  const starts = (f: string) => {
    const out: number[] = [];
    for (let n = Math.min(f.length, line.length); n >= 0; n--) if (f.endsWith(line.slice(0, n))) out.push(n);
    return out;
  };
  const ends = (f: string) => {
    const out: number[] = [];
    for (let n = Math.min(f.length, line.length); n >= 0; n--) if (f.startsWith(line.slice(line.length - n))) out.push(n);
    return out;
  };
  const endsOf = fixed.map(ends);
  for (let i = 0; i < fixed.length - 1; i++) {
    for (const s of starts(fixed[i]!)) {
      // Fixed parts between part i and part j are found leftmost, after the start, each after a value.
      let pos = s;
      let taken = words(line.slice(0, s));
      for (let j = i + 1; j < fixed.length; j++) {
        for (const e of endsOf[j]!) {
          if (pos <= line.length - e && taken + words(line.slice(line.length - e)) >= LOG_LINE_MIN_WORDS) return true;
        }
        const at = line.indexOf(fixed[j]!, pos);
        if (at < 0) break;
        pos = at + fixed[j]!.length;
        taken += words(fixed[j]!);
      }
    }
  }
  return false;
}
