// Which step files a cucumber-js run needs (#681): the files under features/steps that define the steps of the scenarios
// it runs, so a nested run, or a bdd:repeat run, loads those and not the few hundred others.
//
// The scenarios are the pickles of the run's feature files, as cucumber-js compiles them, kept to those its --tags and
// --name select. A `file:line` path counts the whole file, which only ever loads more. The step files are read as text,
// never loaded: a definition is a call to Given, When, Then or defineStep whose first argument is a string, a regular
// expression or a template literal, and its text is matched against each step as cucumber-js would, with
// @cucumber/cucumber-expressions and the parameter types the step files define.
//
// A file is chosen when:
// - one of its definitions matches a step of the scenarios;
// - it has a hook whose tags one of the scenarios carries, since a full run would run that hook for it;
// - it defines a parameter type a chosen file's definitions use, since without it cucumber-js can't read them.
// A definition built at run time can't be read whole. One whose argument holds literals matches a step that holds their
// plain words in order, and one built from a single literal matches as that literal read as an unanchored regular
// expression; either can match a step it doesn't define, so it only ever chooses more files. A file with a definition
// that holds no literal at all is opaque, and every opaque file is chosen when some step matches no definition read
// exactly, a string, regular expression or plain template given straight to the call, so a step such a file defines is
// still found even when a broad run-time definition elsewhere also matches it. A step no file defines then stays undefined, as in a full run.
//
// A chosen file's own imports load with it, as they always do.
import { AstBuilder, compile, GherkinClassicTokenMatcher, Parser } from "@cucumber/gherkin";
import { ExpressionFactory, ParameterType, ParameterTypeRegistry, type Expression } from "@cucumber/cucumber-expressions";
import { IdGenerator, type Pickle } from "@cucumber/messages";
import parseTags from "@cucumber/tag-expressions";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

/** A literal in source code: a string, a template literal or a regular expression, with where it starts. */
type Literal = { at: number; end: number; kind: "string" | "template" | "regexp"; value: string; flags?: string; holes?: boolean };

/**
 * Reads `src` as JavaScript or TypeScript, and gives back its code with every comment and literal blanked to spaces,
 * and the literals it found at the top level of the code. A template literal is one literal, its `${}` parts blanked
 * with it, so the code a step file holds in a template, such as a practice step file it writes, is never read as its own.
 */
export function scan(src: string): { code: string; literals: Literal[] } {
  const out = src.split("");
  const literals: Literal[] = [];
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== "\n") out[k] = " ";
  };
  const regexAfter = new Set(["", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
  const regexAfterWord = new Set(["return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "yield", "await"]);

  /** Where the template literal that starts at `at` ends, just past its closing backtick, `${}` parts read as code. */
  const templateEnd = (at: number): number => {
    let i = at + 1;
    while (i < src.length) {
      const c = src[i];
      if (c === "\\") i += 2;
      else if (c === "`") return i + 1;
      else if (c === "$" && src[i + 1] === "{") i = code(i + 2, true) + 1;
      else i++;
    }
    return src.length;
  };

  /**
   * Reads code from `i` to the end, or, in a template's `${}` part, to the `}` that closes it, whose index it gives back.
   * Only the literals of top-level code are kept.
   */
  const code = (start: number, hole: boolean): number => {
    let i = start;
    let depth = 0;
    let last = ""; // the last significant character of code, to tell a regular expression from a division
    let word = ""; // the last word of code
    const keep = (l: Literal) => {
      if (!hole) literals.push(l);
    };
    while (i < src.length) {
      const ch = src[i]!;
      const next = src[i + 1];
      if (ch === "/" && next === "/") {
        const end = src.indexOf("\n", i);
        const stop = end < 0 ? src.length : end;
        blank(i, stop);
        i = stop;
      } else if (ch === "/" && next === "*") {
        const end = src.indexOf("*/", i + 2);
        const stop = end < 0 ? src.length : end + 2;
        blank(i, stop);
        i = stop;
      } else if (ch === '"' || ch === "'") {
        let j = i + 1;
        while (j < src.length && src[j] !== ch && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1;
        keep({ at: i, end: j + 1, kind: "string", value: unescape(src.slice(i + 1, j)) });
        blank(i + 1, j);
        i = j + 1;
        last = ch;
        word = "";
      } else if (ch === "`") {
        const end = templateEnd(i);
        const raw = src.slice(i + 1, end - 1);
        keep({ at: i, end, kind: "template", value: raw, holes: raw.includes("${") });
        blank(i + 1, end - 1);
        i = end;
        last = ch;
        word = "";
      } else if (ch === "/" && (regexAfter.has(last) || regexAfterWord.has(word))) {
        let j = i + 1;
        let inClass = false;
        while (j < src.length && src[j] !== "\n") {
          const c = src[j];
          if (c === "\\") j++;
          else if (c === "[") inClass = true;
          else if (c === "]") inClass = false;
          else if (c === "/" && !inClass) break;
          j++;
        }
        let k = j + 1;
        while (k < src.length && /[a-z]/.test(src[k]!)) k++;
        keep({ at: i, end: k, kind: "regexp", value: src.slice(i + 1, j), flags: src.slice(j + 1, k) });
        blank(i + 1, j);
        i = k;
        last = "/";
        word = "";
      } else if (/\s/.test(ch)) {
        i++;
      } else if (/[\w$]/.test(ch)) {
        let j = i;
        while (j < src.length && /[\w$]/.test(src[j]!)) j++;
        word = src.slice(i, j);
        last = "a";
        i = j;
      } else {
        if (hole && ch === "{") depth++;
        if (hole && ch === "}") {
          if (depth === 0) return i;
          depth--;
        }
        last = ch;
        word = "";
        i++;
      }
    }
    return src.length;
  };

  code(0, false);
  return { code: out.join(""), literals };
}

/** A JavaScript string literal's text, its escapes read. */
function unescape(body: string): string {
  return body.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, e: string) => {
    if (e[0] === "u" && e.length > 1) return String.fromCodePoint(parseInt(e.replace(/[u{}]/g, ""), 16));
    if (e[0] === "x" && e.length === 3) return String.fromCharCode(parseInt(e.slice(1), 16));
    return ({ n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\0" } as Record<string, string>)[e] ?? e;
  });
}

/** One step definition as a step file's text gives it. */
export type Definition =
  | { kind: "expression"; text: string }
  | { kind: "regexp"; source: string; flags: string }
  /**
   * Built at run time from one literal, as `re(\`...\`)` or `new RegExp("...")` builds one: the literal read as a
   * regular expression, unanchored, as written and with its escapes read, so it matches whichever way the code reads it.
   */
  | { kind: "pattern"; sources: string[] }
  /** Built at run time: the plain words of its literals, which a step it matches holds in order. */
  | { kind: "words"; words: string[] };

/** What a step file's text says about the steps, hooks and parameter types it defines. */
export type StepFileText = {
  definitions: Definition[];
  /** Whether it has a definition that holds no literal, which can't be matched by its text at all. */
  opaque: boolean;
  /** The tag expressions of its hooks that have them. */
  hookTags: string[];
  /** The parameter types it defines, by name, with their regular expressions. */
  parameterTypes: { name: string; regexps: RegExp[] }[];
};

const DEFINE = /\b(?:Given|When|Then|defineStep)\s*\(\s*/g;
const HOOK = /\b(?:Before|After|BeforeStep|AfterStep)\s*\(\s*/g;
const PARAMETER_TYPE = /\bdefineParameterType\s*\(\s*\{/g;

/** Reads a step file's text for what it defines. */
export function readStepFile(src: string): StepFileText {
  const { code, literals } = scan(src);
  const literalAt = new Map(literals.map((l) => [l.at, l]));
  const inside = (from: number, to: number) => literals.filter((l) => l.at >= from && l.end <= to);
  const definitions: Definition[] = [];
  let opaque = false;
  /** The definitions a name holds: a `const` set to a literal, or the strings a `for (const x of [...])` loop takes. */
  const valuesOf = (id: string): Definition[] | undefined => {
    const decl = new RegExp(`\\b(?:const|let|var)\\s+${id.replace(/\$/g, "\\$")}\\s*(?::[^=;\\n]*)?=\\s*`).exec(code);
    if (decl) {
      const l = literalAt.get(decl.index + decl[0].length);
      if (!l || !/^\s*(?:[;,)\n]|$)/.test(code.slice(l.end, l.end + 2))) return undefined;
      if (l.kind === "regexp") return [{ kind: "regexp", source: l.value, flags: l.flags ?? "" }];
      if (l.kind === "string" || !l.holes) return [{ kind: "expression", text: l.value }];
      return undefined;
    }
    const loop = new RegExp(`\\bfor\\s*\\(\\s*(?:const|let|var)\\s+${id.replace(/\$/g, "\\$")}\\s+of\\s*\\[`).exec(code);
    if (!loop) return undefined;
    const from = loop.index + loop[0].length;
    const to = argumentEnd(code, from - 1) ;
    const held = inside(from, to);
    if (!held.length || held.some((x) => x.kind !== "string")) return undefined;
    return held.map((x) => ({ kind: "expression", text: x.value }));
  };
  for (const m of code.matchAll(DEFINE)) {
    const at = m.index + m[0].length;
    const l = literalAt.get(at);
    const end = argumentEnd(code, at);
    if (l && /^\s*$/.test(code.slice(l.end, end))) {
      if (l.kind === "string" || (l.kind === "template" && !l.holes)) definitions.push({ kind: "expression", text: l.value });
      else if (l.kind === "regexp") definitions.push({ kind: "regexp", source: l.value, flags: l.flags ?? "" });
      else definitions.push({ kind: "words", words: plainWords([l.value.replace(/\$\{[\s\S]*?\}/g, "\u0000")]) });
      continue;
    }
    const id = /^\s*([A-Za-z_$][\w$]*)\s*$/.exec(code.slice(at, end))?.[1];
    const named = id ? valuesOf(id) : undefined;
    if (named) {
      definitions.push(...named);
      continue;
    }
    const lits = inside(at, end);
    const one = lits.length === 1 && lits[0]!.kind !== "regexp" && !lits[0]!.holes ? lits[0]! : undefined;
    const sources = one ? [...new Set(one.kind === "template" ? [one.value, unescape(one.value)] : [one.value])].filter(compiles) : [];
    if (sources.length) {
      definitions.push({ kind: "pattern", sources });
      continue;
    }
    const held = lits.map((x) => (x.kind === "template" ? x.value.replace(/\$\{[\s\S]*?\}/g, "\u0000") : x.value));
    const words = plainWords(held);
    if (words.length) definitions.push({ kind: "words", words });
    else opaque = true;
  }
  const hookTags: string[] = [];
  for (const m of code.matchAll(HOOK)) {
    const at = m.index + m[0].length;
    const end = argumentEnd(code, at);
    const l = literalAt.get(at);
    if (l?.kind === "string") {
      hookTags.push(l.value);
      continue;
    }
    if (code[at] !== "{") continue;
    const tags = /\btags\s*:\s*/.exec(code.slice(at, end));
    const t = tags && literalAt.get(at + tags.index + tags[0].length);
    if (t && t.kind !== "regexp") hookTags.push(t.value);
  }
  const parameterTypes: StepFileText["parameterTypes"] = [];
  for (const m of code.matchAll(PARAMETER_TYPE)) {
    const at = m.index + m[0].length - 1;
    const end = argumentEnd(code, at);
    const body = code.slice(at, end);
    const name = /\bname\s*:\s*/.exec(body);
    const n = name && literalAt.get(at + name.index + name[0].length);
    if (!n || n.kind === "regexp") continue;
    const re = /\bregexp\s*:\s*/.exec(body);
    const r = re ? inside(at + re.index, end) : [];
    const regexps = r.filter((x) => x.kind === "regexp").map((x) => new RegExp(x.value, (x.flags ?? "").replace(/[gy]/g, "")));
    const strings = r.filter((x) => x.kind === "string").map((x) => new RegExp(x.value));
    parameterTypes.push({ name: n.value, regexps: regexps.length || strings.length ? [...regexps, ...strings] : [/.*/] });
  }
  return { definitions, opaque, hookTags, parameterTypes };
}

/** Where the argument that starts at `at` ends: at the first `,` or `)` outside brackets. */
function argumentEnd(code: string, at: number): number {
  let depth = 0;
  for (let i = at; i < code.length; i++) {
    const c = code[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) return i;
      depth--;
    } else if (c === "," && depth === 0) return i;
  }
  return code.length;
}

/** The runs of plain words in the given literal texts, the syntax of expressions and regular expressions taken out. */
function plainWords(texts: string[]): string[] {
  return texts
    .flatMap((t) => t.split(/\u0000|\\.|\([^)]*\)|\[[^\]]*\]|\{[^}]*\}|[\\^$*+?|()[\]{}\/]/))
    .map((w) => w.trim())
    .filter((w) => w.length >= 3);
}

/** What a run selects: its feature paths and its cucumber-js arguments, read for --tags and --name. */
export type Selection = { cwd: string; paths: string[]; args?: string[] };

/** The scenarios a run selects: the pickles of its feature files that its --tags and --name keep. */
export function selectedPickles(s: Selection): Pickle[] {
  const tags: string[] = [];
  const names: RegExp[] = [];
  const args = s.args ?? [];
  for (let i = 0; i < args.length; i++) {
    const m = /^--(tags|name)(?:=([\s\S]*))?$/.exec(args[i]!);
    if (!m) continue;
    const v = m[2] ?? args[++i];
    if (v === undefined) continue;
    if (m[1] === "tags") tags.push(v);
    else names.push(new RegExp(v));
  }
  const byTags = tags.map((t) => parseTags(t));
  const files = featureFiles(s.cwd, s.paths.length ? s.paths : ["features"]);
  const out: Pickle[] = [];
  for (const file of files) {
    const text = readFileSync(join(s.cwd, file), "utf8");
    const newId = IdGenerator.incrementing();
    const doc = new Parser(new AstBuilder(newId), new GherkinClassicTokenMatcher()).parse(text);
    for (const p of compile(doc, file, newId)) {
      const t = p.tags.map((x) => x.name);
      if (!byTags.every((e) => e.evaluate(t))) continue;
      if (names.length && !names.some((n) => n.test(p.name))) continue;
      out.push(p);
    }
  }
  return out;
}

/** The feature files `paths` name from `cwd`, a `file:line` taken as its file and a directory as every feature under it. */
function featureFiles(cwd: string, paths: string[]): string[] {
  const out = new Set<string>();
  for (const raw of paths) {
    const path = raw.replace(/(?::\d+)+$/, "");
    const full = resolve(cwd, path);
    if (!existsSync(full)) continue;
    if (statSync(full).isDirectory()) {
      for (const f of filesUnder(full).filter((x) => x.endsWith(".feature"))) out.add(posix(relative(cwd, f)));
    } else out.add(posix(relative(cwd, full)));
  }
  return [...out].sort();
}

const posix = (p: string) => p.split(sep).join("/");

const filesUnder = (root: string): string[] =>
  existsSync(root) ? readdirSync(root, { recursive: true, encoding: "utf8" }).map((f) => join(root, f)).filter((f) => statSync(f).isFile()) : [];

/** The step files under `cwd`'s features/steps, relative to `cwd`: every .ts, .js and .mjs file there. */
export function allStepFiles(cwd: string): string[] {
  return filesUnder(join(cwd, "features", "steps"))
    .filter((f) => /\.(?:ts|js|mjs)$/.test(f))
    .map((f) => posix(relative(cwd, f)))
    .sort();
}

/**
 * The longest word of a Cucumber expression that every step it matches holds as written: one with no parameter,
 * optional text, alternative or escape in it. Empty when it has none.
 */
export function longestWord(expression: string): string {
  return expression
    .split(/\s+/)
    .filter((w) => /^[\w'",.:;!?#@%&*+=<>-]+$/.test(w))
    .reduce((a, b) => (b.length > a.length ? b : a), "");
}

/** Whether `source` is a regular expression. */
function compiles(source: string): boolean {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
}

/** A matcher for one definition, or undefined when its expression can't be read. */
function matcher(d: Definition, factory: ExpressionFactory): ((text: string) => boolean) | undefined {
  if (d.kind === "pattern") {
    const res = d.sources.map((x) => new RegExp(x));
    return (text) => res.some((r) => r.test(text));
  }
  if (d.kind === "words") {
    return (text) => {
      let from = 0;
      for (const w of d.words) {
        const at = text.indexOf(w, from);
        if (at < 0) return false;
        from = at + w.length;
      }
      return true;
    };
  }
  let e: Expression;
  try {
    e = factory.createExpression(d.kind === "regexp" ? new RegExp(d.source, d.flags.replace(/[gy]/g, "")) : d.text);
  } catch {
    return undefined;
  }
  // The expression's regular expression, tested alone, says whether the step matches; match() also builds its arguments.
  // A word every step it matches holds is looked for first, which is far quicker than the regular expression.
  const { regexp } = e as unknown as { regexp: RegExp };
  const re = new RegExp(regexp.source, regexp.flags.replace(/[gy]/g, ""));
  const word = d.kind === "expression" ? longestWord(d.text) : "";
  return (text) => text.includes(word) && re.test(text);
}

/** Which of `texts`' step files the scenarios of `pickles` need, from the files' texts by name. */
export function chooseStepFiles(texts: Map<string, StepFileText>, pickles: Pickle[]): string[] {
  const registry = new ParameterTypeRegistry();
  const definers = new Map<string, string[]>();
  for (const [file, t] of texts) {
    for (const p of t.parameterTypes) {
      definers.set(p.name, [...(definers.get(p.name) ?? []), file]);
      if (registry.lookupByTypeName(p.name)) continue;
      try {
        registry.defineParameterType(new ParameterType(p.name, p.regexps, null, (s: string) => s, false, false));
      } catch {
        // a type whose name clashes with a built-in one; the built-in reads the step
      }
    }
  }
  const factory = new ExpressionFactory(registry);
  // A definition is exact when cucumber-js matches a step against the very expression or regular expression read here.
  const matchers = new Map<string, { exact: boolean; test: (text: string) => boolean }[]>();
  for (const [file, t] of texts) {
    const ms: { exact: boolean; test: (text: string) => boolean }[] = [];
    let unreadable = false;
    for (const d of t.definitions) {
      const m = matcher(d, factory);
      if (m) ms.push({ exact: d.kind === "expression" || d.kind === "regexp", test: m });
      else unreadable = true;
    }
    if (unreadable) t.opaque = true;
    matchers.set(file, ms);
  }
  const chosen = new Set<string>();
  const steps = [...new Set(pickles.flatMap((p) => p.steps.map((s) => s.text)))];
  // The steps an exact definition matches. A definition built at run time can match a step it doesn't define, so a step
  // only such definitions match still brings in the opaque files, one of which may be what defines it.
  const found = new Set<string>();
  // Every file that matches some step, so two files that define one step are both chosen, as a full run loads both.
  for (const [file, ms] of matchers) {
    for (const step of steps) {
      if (chosen.has(file) && found.has(step)) continue;
      const hits = ms.filter((m) => m.test(step));
      if (hits.length) {
        chosen.add(file);
        if (hits.some((m) => m.exact)) found.add(step);
      }
    }
  }
  if (found.size < steps.length) for (const [file, t] of texts) if (t.opaque) chosen.add(file);
  const tagSets = pickles.map((p) => p.tags.map((t) => t.name));
  for (const [file, t] of texts) {
    if (chosen.has(file)) continue;
    const hooked = t.hookTags.some((h) => {
      try {
        const e = parseTags(h);
        return tagSets.some((tags) => e.evaluate(tags));
      } catch {
        return true;
      }
    });
    if (hooked) chosen.add(file);
  }
  // The parameter types the chosen files use, until no new definer comes in.
  for (let grew = true; grew; ) {
    grew = false;
    for (const file of [...chosen]) {
      for (const d of texts.get(file)?.definitions ?? []) {
        if (d.kind !== "expression") continue;
        for (const m of d.text.matchAll(/\{([^}]+)\}/g)) {
          for (const definer of definers.get(m[1]!) ?? []) {
            if (!chosen.has(definer)) {
              chosen.add(definer);
              grew = true;
            }
          }
        }
      }
    }
  }
  return [...chosen].sort();
}

/** The step files under `s.cwd`'s features/steps that the scenarios `s` selects need, relative to `s.cwd`. */
export function stepFilesFor(s: Selection): string[] {
  const texts = new Map(allStepFiles(s.cwd).map((f) => [f, readStepFile(readFileSync(join(s.cwd, f), "utf8"))]));
  return chooseStepFiles(texts, selectedPickles(s));
}
