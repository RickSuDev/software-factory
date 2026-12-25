// #783: the guard that stops scenarios from asserting elapsed time. A check of elapsed time fails on a busy test machine
// with nothing wrong, and each run of it waits on real timers. Fake timers, or a count of the work in flight, show the
// same thing without either.
//
// The guard reads every `.feature` file under `features/` and every step definition under `features/steps/` of a repo.
// - A feature file's step bounds elapsed time when it says something finishes, arrives or is done within a time:
//   "in under 1.5 seconds", "within 500 ms", "less than 2 seconds", "at most 30 seconds", "no more than 1 minute". A
//   time that bounds nothing, such as "began waiting 5 minutes ago" or "the step's time limit is 60 seconds", isn't
//   one, nor is a time on a fake clock, the step saying "fake clock" or "on its clock". A Scenario Outline's step is
//   also read with each Examples row put in for its `<placeholders>`, so a limit set through a placeholder counts.
// - A step definition bounds elapsed time when it compares a difference of two clock readings, `Date.now()` or
//   `performance.now()`, or a name holding one's reading, less an earlier reading, to a limit: inline, or through a
//   name or property it kept the difference in, bare or wrapped in a call such as `Math.round(`. A difference it only
//   logs, or a time it builds from `Date.now()`, isn't one. Each statement is judged whole, so an `assert.ok(` wrapped
//   onto several lines counts, and the comparison counts when its statement asserts or throws, or it is an `if`'s
//   condition whose block does, so a loop that polls until a deadline isn't one. The earlier reading may be a
//   method's, such as `since.getTime()`.
// Text in double quotes in a step is the step's data, not its claim, so a step that quotes another isn't read as one.
// Each such check is a finding naming the file and its line, with the alternative: fake timers, or a count of the work
// in flight, in place of a time limit.
//
// The allowlist, ALLOWLIST_FILE in the repo, is a JSON object from a file's repo-relative path to the number of such
// checks it held before the guard and the written reason they read the real clock:
// `{ "features/pbi-123-x.feature": { "checks": 2, "reason": "..." } }`. An entry without a reason is an error. A file
// on it may hold up to that many. One that holds more is a finding naming the file, saying how many it holds and how
// many its allowlist lets it hold. A file not on it may hold none. A repo without the file has an empty allowlist.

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
const TIME = String.raw`[0-9][0-9._]* ?(?:ms|milliseconds?|s|secs?|seconds?|minutes?)\b`;
/** "in under 1.5 seconds", "within 500 ms", "less than 2 seconds", "at most 30 seconds", "no more than 1 minute". */
const BOUNDS_TIME = new RegExp(String.raw`\b(?:(?:in )?(?:under|less than|at most|no more than)|within) ${TIME}`, "i");
/** A step about a fake clock: its time is the fake clock's, which no busy machine can push past a limit. */
const FAKE_CLOCK = /\bfake clock\b|\bon its clock\b/i;
/** Text in double quotes, with any `\"` inside it. */
const QUOTED = /"(?:[^"\\]|\\.)*"/g;

const OUTLINE = /^\s*Scenario (?:Outline|Template):/;
const EXAMPLES = /^\s*(?:Examples|Scenarios):/;
/** A keyword that ends a Scenario Outline: the next scenario, background, rule or feature. */
const ENDS_OUTLINE = /^\s*(?:Scenario|Background|Rule|Feature|Example):/;
const ROW = /^\s*\|/;

/** A table row's cells, trimmed, with each `\|` kept as a bar inside its cell. */
function cells(row: string): string[] {
  return row.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

/** Whether a step's text bounds elapsed time. */
function boundsTime(step: string): boolean {
  const claim = step.replace(QUOTED, '""');
  return BOUNDS_TIME.test(claim) && !FAKE_CLOCK.test(claim);
}

/**
 * The lines, by number, of a feature file's steps that bound elapsed time. A Scenario Outline's step is read once as
 * written and once with each of its Examples rows put in for its `<placeholders>`, so `in under <limit>` with
 * `| 1.5 seconds |` in its table is a check, as `in under <ms> ms` with `| 1500 |` is.
 */
export function featureChecks(text: string): number[] {
  const out = new Set<number>();
  /** The current outline's steps, by line number, while one is open. */
  let outline: { line: number; text: string }[] | null = null;
  /** The current Examples table's header, once read; null outside a table or before its header. */
  let header: string[] | null = null;
  let inExamples = false;
  text.split("\n").forEach((l, i) => {
    if (OUTLINE.test(l)) {
      outline = [];
      inExamples = false;
      header = null;
      return;
    }
    if (ENDS_OUTLINE.test(l)) {
      outline = null;
      inExamples = false;
      header = null;
      return;
    }
    if (EXAMPLES.test(l)) {
      inExamples = outline !== null;
      header = null;
      return;
    }
    if (STEP.test(l)) {
      if (boundsTime(l)) out.add(i + 1);
      if (outline && !inExamples) outline.push({ line: i + 1, text: l });
      return;
    }
    if (inExamples && outline && ROW.test(l)) {
      const row = cells(l);
      if (!header) {
        header = row;
        return;
      }
      const values = new Map(header.map((h, k) => [h, row[k] ?? ""]));
      for (const step of outline) {
        const filled = step.text.replace(/<([^<>]+)>/g, (m, name: string) => values.get(name) ?? m);
        if (boundsTime(filled)) out.add(step.line);
      }
    }
  });
  return [...out].sort((a, b) => a - b);
}

/** Keywords after which a `/` opens a regex literal rather than dividing. */
const BEFORE_REGEX_WORD = /(?:^|[^\w$])(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/;
/** Characters after which a `/` opens a regex literal rather than dividing. */
const BEFORE_REGEX_CHAR = new Set([..."(,=:[!&|?{};+-*%<>~^"]);

/**
 * The code with each comment, string, template text and regex literal blanked to spaces, keeping every newline, so
 * offsets and line numbers hold. A string's text is data, not code: code a step definition writes to a file isn't its
 * own check. A regex literal is skipped whole, `/` inside a `[...]` class included, so a quote, a backtick or a `/*` in
 * one opens nothing. A template's `${...}` is code, read as code up to its matching `}`, nested templates included.
 */
function blank(code: string): string {
  const out = code.split("");
  const wipe = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== "\n") out[k] = " ";
  };
  /** For each template `${...}` open around the scan, the depth of `{` opened inside it. */
  const holes: number[] = [];
  /** The last code that wasn't space or a comment: what tells a regex literal from a division. */
  let last = "";
  let i = 0;
  /** Scans template text from `i`, just past a backtick or a hole's `}`, to its closing backtick or next `${`. */
  const template = () => {
    let j = i;
    while (j < code.length && code[j] !== "`" && !(code[j] === "$" && code[j + 1] === "{")) j += code[j] === "\\" ? 2 : 1;
    wipe(i, Math.min(j, code.length));
    if (code[j] === "$") {
      holes.push(0);
      i = j + 2;
      last = "{";
    } else {
      i = Math.min(j + 1, code.length);
      last = "`";
    }
  };
  while (i < code.length) {
    const c = code[i];
    if (c === "/" && code[i + 1] === "/") {
      let j = code.indexOf("\n", i);
      if (j < 0) j = code.length;
      wipe(i, j);
      i = j;
    } else if (c === "/" && code[i + 1] === "*") {
      let j = code.indexOf("*/", i + 2);
      j = j < 0 ? code.length : j + 2;
      wipe(i, j);
      i = j;
    } else if (c === "/" && (last === "" || BEFORE_REGEX_CHAR.has(last.slice(-1)) || BEFORE_REGEX_WORD.test(last))) {
      let j = i + 1;
      let inClass = false;
      while (j < code.length && code[j] !== "\n" && (inClass || code[j] !== "/")) {
        if (code[j] === "\\") j++;
        else if (code[j] === "[") inClass = true;
        else if (code[j] === "]") inClass = false;
        j++;
      }
      wipe(i + 1, Math.min(j, code.length));
      i = Math.min(j + 1, code.length);
      last = "/x";
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < code.length && code[j] !== c && code[j] !== "\n") j += code[j] === "\\" ? 2 : 1;
      j = Math.min(j + 1, code.length);
      wipe(i + 1, j - 1);
      i = j;
      last = c;
    } else if (c === "`") {
      i++;
      template();
    } else if (c === "}" && holes.length && holes[holes.length - 1] === 0) {
      holes.pop();
      i++;
      template();
    } else {
      if (holes.length && c === "{") holes[holes.length - 1]++;
      else if (holes.length && c === "}") holes[holes.length - 1]--;
      if (/[\w$]/.test(c)) {
        let j = i;
        while (j < code.length && /[\w$]/.test(code[j])) j++;
        last = code.slice(i, j);
        i = j;
      } else {
        if (!/\s/.test(c)) last = c;
        i++;
      }
    }
  }
  return out.join("").replace(/=>|<<|>>/g, "  ");
}

const ID = String.raw`[A-Za-z_$][\w$]*`;
const NOW = String.raw`(?:performance|Date)\.now\(\)`;
const CMP = String.raw`(?:<=?|>=?)`;
/** What may sit between a duration and its comparison: arithmetic, numbers and closing brackets. */
const TAIL = String.raw`[\s)*/+\-\d._]*`;
/** What may sit between a comparison and a duration: arithmetic, numbers and opening brackets. */
const HEAD = String.raw`[\s(*/+\-\d._]*`;
/** Calls and brackets a duration may be wrapped in, such as `Math.round(`. */
const WRAP = String.raw`(?:[\w$.]+\(\s*|\(\s*)*`;
const ASSERTS = /\bassert\b|\bexpect\(|\bthrow\b/;
const esc = (s: string) => s.replace(/[$]/g, "\\$");

/** The offset of the bracket that closes the one at `open`, or -1. */
function closing(text: string, open: number): number {
  const o = text[open];
  const c = o === "(" ? ")" : "}";
  let depth = 0;
  for (let k = open; k < text.length; k++) {
    if (text[k] === o) depth++;
    else if (text[k] === c && --depth === 0) return k;
  }
  return -1;
}

/**
 * Whether the comparison at `at` sits in the condition of an `if (...)` opened in the statement from `from`, whose
 * `{ ... }` block asserts or throws: `if (el > 1500) { console.log(el); throw ... }` is one check, though the split
 * at `;` leaves the `throw` in a later piece.
 */
function ifBlockAsserts(text: string, from: number, at: number): boolean {
  for (const m of text.slice(from, at).matchAll(/\bif\s*\(/g)) {
    const open = from + (m.index ?? 0) + m[0].length - 1;
    const shut = closing(text, open);
    if (shut < at) continue;
    const brace = text.slice(shut + 1).search(/\S/);
    if (brace < 0 || text[shut + 1 + brace] !== "{") continue;
    const start = shut + 1 + brace;
    const end = closing(text, start);
    if (ASSERTS.test(text.slice(start, end < 0 ? text.length : end))) return true;
  }
  return false;
}

/**
 * The lines, by number, of a step definition that compare a difference of two clock readings to a limit.
 * A difference is `Date.now()` or `performance.now()`, or a name that holds one's reading, less an earlier reading. It
 * counts inline, or through a name or a property it was kept in, bare or wrapped in a call such as `Math.round(`. Each
 * statement, up to a `;` or `}`, is judged whole, so an `assert.ok(` wrapped onto several lines counts. The comparison
 * counts when its statement asserts or throws, or it is an `if`'s condition whose block does, so a loop that polls
 * until a deadline isn't one.
 */
export function clockChecks(code: string): number[] {
  const text = blank(code);
  const readings = new Set<string>();
  for (const m of text.matchAll(new RegExp(String.raw`(?<![\w$.])(${ID})\s*=\s*${NOW}\s*(?=[;,)}\n]|$)`, "g"))) readings.add(m[1]);
  const later = readings.size ? `|(?<![\\w$.])(?:${[...readings].map(esc).join("|")})` : "";
  // The earlier reading may be a name, a property, or a method's reading of one, such as `since.getTime()`.
  const diff = String.raw`(?:${NOW}${later})\s*-\s*${ID}(?:\(\s*\))?(?:\.${ID}(?:\(\s*\))?)*`;
  const names = new Set<string>();
  const props = new Set<string>();
  for (const m of text.matchAll(new RegExp(String.raw`(?:(\.)|(?<![\w$.]))(${ID})\s*(?::\s*number\s*)?=(?![=>])\s*${WRAP}${diff}`, "g"))) {
    (m[1] ? props : names).add(m[2]);
  }
  for (const m of text.matchAll(new RegExp(String.raw`(?<![\w$.?])(${ID})\s*:\s*${WRAP}${diff}`, "g"))) props.add(m[1]);
  const kept = [
    ...[...names].map((k) => String.raw`(?<![\w$.])${esc(k)}(?![\w$])`),
    ...[...props].map((k) => String.raw`\.${esc(k)}(?![\w$])`),
  ];
  const duration = kept.length ? `(?:${diff}|${kept.join("|")})` : diff;
  const compared = new RegExp(String.raw`${duration}${TAIL}${CMP}|${CMP}${HEAD}${WRAP}${duration}`, "g");
  const lineAt = (offset: number) => text.slice(0, offset).split("\n").length;
  const out = new Set<number>();
  let from = 0;
  for (const m of [...text.matchAll(/[;}]/g), { index: text.length }]) {
    const stmt = text.slice(from, m.index);
    compared.lastIndex = 0;
    const hit = compared.exec(stmt);
    if (hit && (ASSERTS.test(stmt) || ifBlockAsserts(text, from, from + hit.index))) {
      // The comparison opens the match, or closes it: its line is the check's line.
      const at = /^[<>]/.test(hit[0]) ? 0 : hit[0].search(/[<>]=?$/);
      out.add(lineAt(from + hit.index + at));
    }
    from = (m.index ?? text.length) + 1;
  }
  return [...out].sort((a, b) => a - b);
}

/** One file on the allowlist: how many elapsed-time checks it may hold, and why its checks must read the real clock. */
export type AllowEntry = { checks: number; reason: string };

/** The repo's allowlist, each file with the elapsed-time checks it may hold and the reason, or null for none read. */
export function readAllowlist(root: string): Map<string, AllowEntry> | null {
  const file = join(root, ALLOWLIST_FILE);
  if (!existsSync(file)) return null;
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  const out = new Map<string, AllowEntry>();
  for (const [path, v] of Object.entries(raw)) {
    const e = (v ?? {}) as Partial<AllowEntry>;
    const n = e.checks;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0) throw new Error(`${ALLOWLIST_FILE}: "${path}" holds ${JSON.stringify(v)}, without a count of checks`);
    if (typeof e.reason !== "string" || e.reason.trim() === "") throw new Error(`${ALLOWLIST_FILE}: "${path}" gives no reason its checks must read the real clock`);
    out.set(path, { checks: n, reason: e.reason });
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
  const allow = readAllowlist(root) ?? new Map<string, AllowEntry>();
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
    const may = allow.get(f.file)?.checks;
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
