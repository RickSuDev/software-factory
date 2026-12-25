// Step definitions for features/pbi-1155-page-steps-allow-more-than-5-seconds.feature.
//
// A page step is run here as cucumber-js runs it: its definition is the one cucumber-js registered for the step's text,
// its `this` a world of the scenario's own, and its time limit the one cucumber-js gives it, its own `timeout` when it
// sets one and the runner's default otherwise, with cucumber-js's own time-out message. Nothing else is stood in for.
//
// The world it runs in holds only what PBI 265's page steps read: the item, by name, and a control plane whose BFF is a
// server of this scenario's own. Each person in the step has a browser signed in to it. That server answers the item's
// read, /bff/v1/items/<id>, after the scenario's delay, with its status and its answer: for a 200, the item as the
// API's read gives it, which the step draws with the SPA's own Run detail page.
//
// The step files are read as they are in the repo, with their comments blanked out. A step definition is a call of
// Given, When, Then or defineStep at the top of a file: its pattern, its options when it has three arguments, and its
// function. Its own time limit is the `timeout` its options give, written there, through a spread such as `...long`,
// or as a constant such as `long`, in its file or imported from another step file. A helper is a function of the same
// file, declared or a const arrow function, whose body calls `fetchPage` or `openItem`, itself or through another
// such helper, or a helper of another step file that the file imports, such as PBI 265's `nextUpNames`.
import { After, Given, Then, When, supportCodeLibraryBuilder, wrapPromiseWithTimeout } from "@cucumber/cucumber";
import { CucumberExpression, ParameterTypeRegistry } from "@cucumber/cucumber-expressions";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join, relative, resolve, sep } from "node:path";
import { blankComments } from "../../src/bdd/fixed-ports.ts";
import { cucumberArgs } from "../../src/bdd/run.ts";
import { testDb } from "./pbi-8.steps.ts";

const ROOT = process.cwd();
const DEFAULT_TIMEOUT = 5000;
const PAGE_HELPERS = ["fetchPage", "openItem"];
const own = { timeout: 120_000 };
const re = (s: string) => new RegExp(`^${s}$`);

type Answer = { status: number; body: string; delayMs: number };
type Outcome = { passed: boolean; error?: Error; startedAt: number; endedAt: number };

type Ctx = {
  item?: { name: string; id: string; title: string };
  answer?: Answer;
  server?: Server;
  origin?: string;
  /** When the scenario's BFF sent its answer to the item's read. */
  answeredAt?: number;
  outcome?: Outcome;
  /** The world the page step ran in. */
  world?: Record<string, unknown>;
  root?: string;
  steps?: StepDef[];
  /** Whether the step files were read for steps that call a helper, rather than `fetchPage` or `openItem` themselves. */
  throughHelper?: boolean;
  defaultTimeout?: number;
};

function ctx(world: object): Ctx {
  const w = world as { pbi1155?: Ctx };
  w.pbi1155 ??= {};
  return w.pbi1155;
}

// ---- the scenario's BFF ----

/** The item's read, as the API answers it, for an item named `name`. */
function itemJson(id: string, title: string): unknown {
  return {
    item: { id, title, state: "Queued", external_id: "1", repo: "octo/repo" },
    run: null,
    policies: [],
    stages: [],
    readiness: [],
    question: null,
    criteria: null,
    scope: null,
    pending: [],
    features: [],
    verdicts: [],
    linkBlobs: false,
    controls: null,
  };
}

async function startBff(world: object): Promise<void> {
  const c = ctx(world);
  if (c.server) return;
  const server = createServer((req, res) => {
    const a = c.answer;
    const id = /\/v1\/items\/([^/?]+)$/.exec(req.url ?? "")?.[1];
    if (!a || !c.item || id !== c.item.id) {
      res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "not found" }));
      return;
    }
    const timer = setTimeout(() => {
      res.writeHead(a.status, { "content-type": a.status === 200 ? "application/json" : "text/plain" });
      res.end(a.body, () => (c.answeredAt = Date.now()));
    }, a.delayMs);
    res.on("close", () => clearTimeout(timer));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  c.server = server;
  c.origin = `http://127.0.0.1:${addr.port}`;
}

/** A browser signed in to the scenario's BFF: it sends a request there and gives back what it answered. */
function browser() {
  return {
    async request(url: URL, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
      const r = await fetch(url, { method: init.method ?? "GET", headers: init.headers, body: init.body });
      return { url, method: init.method ?? "GET", status: r.status, headers: r.headers, setCookies: [], body: await r.text() };
    },
  };
}

// ---- running a step as cucumber-js does ----

type Registered = { code: (...args: unknown[]) => unknown; options: { timeout?: number }; pattern: string | RegExp; uri: string; line: number };

function registered(): Registered[] {
  return (supportCodeLibraryBuilder as unknown as { stepDefinitionConfigs: Registered[] }).stepDefinitionConfigs;
}

function runnerDefault(): number {
  return (supportCodeLibraryBuilder as unknown as { defaultTimeout: number }).defaultTimeout;
}

/** The one definition cucumber-js registered for `text`, with the arguments it would pass it. */
function definitionFor(text: string): { def: Registered; args: unknown[] } {
  const registry = (supportCodeLibraryBuilder as unknown as { parameterTypeRegistry: ParameterTypeRegistry }).parameterTypeRegistry;
  const found: { def: Registered; args: unknown[] }[] = [];
  for (const def of registered()) {
    if (def.pattern instanceof RegExp) {
      const m = def.pattern.exec(text);
      if (m) found.push({ def, args: m.slice(1) });
    } else {
      let args: ReturnType<CucumberExpression["match"]>;
      try {
        args = new CucumberExpression(def.pattern, registry).match(text);
      } catch {
        continue;
      }
      if (args) found.push({ def, args: args.map((a) => a.getValue(null)) });
    }
  }
  assert.equal(found.length, 1, `${found.length} step definitions match "${text}": ${found.map((f) => `${f.def.uri}:${f.def.line}`).join(", ")}`);
  return found[0];
}

When(re("the step `(.+)` runs under the test runner's time limits"), own, async function (text: string) {
  const c = ctx(this);
  assert.ok(c.item && c.answer, "no item and answer were set up");
  await startBff(this);
  const { def, args } = definitionFor(text);
  const viewer = /^"([^"]+)", a viewer,/.exec(text)?.[1];
  // A viewer's step records their role in the database first, as PBI 265's does. The database starts before the step.
  if (viewer) await testDb();
  const logins = ["operator", ...(viewer ? [viewer] : [])];
  const world: Record<string, unknown> = {
    pbi89: { dash: { origin: c.origin, browsers: new Map(logins.map((l) => [l, browser()])) }, origin: c.origin, login: "operator" },
    pbi265: { items: new Map([[c.item.name, { id: c.item.id, ext: "1", rank: 1 }]]), nextRank: 2, boardCalls: [], pages: new Map() },
  };
  c.world = world;
  const timeout = def.options.timeout ?? runnerDefault();
  const startedAt = Date.now();
  const run = Promise.resolve().then(() => def.code.apply(world, args));
  try {
    await (timeout >= 0 ? wrapPromiseWithTimeout(run, timeout, `function timed out, ensure the promise resolves within ${timeout} milliseconds`) : run);
    c.outcome = { passed: true, startedAt, endedAt: Date.now() };
  } catch (e) {
    c.outcome = { passed: false, error: e as Error, startedAt, endedAt: Date.now() };
  }
  // The step's own promise settles before the scenario ends, so nothing it does outlives it.
  await run.catch(() => {});
});

Given(re(`item "([^"]+)" is on the board`), function (name: string) {
  const c = ctx(this);
  assert.equal(c.item, undefined, `item "${c.item?.name}" is already on this scenario's board`);
  c.item = { name, id: randomUUID(), title: `The slow page of item ${name}` };
});

Given(re(`the API takes (\\d+) seconds to answer item "([^"]+)"'s page`), function (s: string, name: string) {
  const c = ctx(this);
  assert.equal(c.item?.name, name, `item "${name}" isn't on the board`);
  c.answer = { status: 200, body: JSON.stringify(itemJson(c.item.id, c.item.title)), delayMs: Number(s) * 1000 };
});

Given(re(`the API answers item "([^"]+)"'s page at once with status (\\d+) and the answer "([^"]*)"`), function (name: string, status: string, body: string) {
  const c = ctx(this);
  assert.equal(c.item?.name, name, `item "${name}" isn't on the board`);
  c.answer = { status: Number(status), body, delayMs: 0 };
});

Given(re(`the API answers item "([^"]+)"'s page after (\\d+) seconds with status (\\d+) and the answer "([^"]*)"`), function (name: string, s: string, status: string, body: string) {
  const c = ctx(this);
  assert.equal(c.item?.name, name, `item "${name}" isn't on the board`);
  c.answer = { status: Number(status), body, delayMs: Number(s) * 1000 };
});

After(async function () {
  const c = (this as { pbi1155?: Ctx }).pbi1155;
  if (!c?.server) return;
  c.server.closeAllConnections();
  await new Promise<void>((done) => c.server!.close(() => done()));
});

function outcome(world: object): Outcome {
  const o = ctx(world).outcome;
  assert.ok(o, "the step hasn't run");
  return o;
}

Then("the step passes", function () {
  const o = outcome(this);
  assert.ok(o.passed, `the step failed after ${o.endedAt - o.startedAt} ms: ${o.error?.message}`);
});

Then("the step fails", function () {
  const o = outcome(this);
  assert.ok(!o.passed, "the step passed");
});

Then(re(`item "([^"]+)"'s page is opened`), function (name: string) {
  const c = ctx(this);
  const pages = (c.world?.pbi265 as { pages: Map<string, string>; page?: string } | undefined);
  const page = pages?.pages.get(name);
  assert.ok(page, `item "${name}"'s page wasn't opened`);
  assert.equal(pages?.page, page, `item "${name}"'s page isn't the one last opened`);
  assert.ok(page.includes(c.item!.title), `item "${name}"'s page doesn't show its title "${c.item!.title}":\n${page.slice(0, 500)}`);
});

Then("the step waited for the API's answer", function () {
  const c = ctx(this);
  const o = outcome(this);
  assert.ok(c.answeredAt, "the API never answered");
  assert.ok(c.answeredAt <= o.endedAt, `the step ended ${c.answeredAt - o.endedAt} ms before the API answered`);
  assert.ok(o.endedAt - o.startedAt >= c.answer!.delayMs, `the step ended after ${o.endedAt - o.startedAt} ms, before the API's ${c.answer!.delayMs} ms`);
});

Then(re(`the failure gives the status (\\d+)`), function (status: string) {
  const o = outcome(this);
  assert.ok(!o.passed && o.error, "the step didn't fail");
  assert.match(o.error.message, new RegExp(`\\b${status}\\b`), `the failure doesn't give the status ${status}: ${o.error.message}`);
});

Then(re(`the failure gives the answer "([^"]*)"`), function (body: string) {
  const o = outcome(this);
  assert.ok(!o.passed && o.error, "the step didn't fail");
  assert.ok(o.error.message.includes(body), `the failure doesn't give the answer "${body}": ${o.error.message}`);
});

Then("the failure is not a time-out", function () {
  const o = outcome(this);
  assert.ok(!o.passed && o.error, "the step didn't fail");
  assert.doesNotMatch(o.error.message, /timed out|did not complete within/i, `the failure is a time-out: ${o.error.message}`);
});

// ---- reading the step files ----

export type StepDef = {
  file: string;
  line: number;
  pattern: string;
  /** The options' text, or null when the definition has none. */
  options: string | null;
  /** The time limit the options give, in ms, or null when they give none. */
  timeout: number | null;
  body: string;
};

/** Where `source[open]`, an opening bracket, closes, skipping strings, template literals and regular expressions. */
function closing(source: string, open: number): number {
  const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  const stack: string[] = [];
  let i = open;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '"' || ch === "'") {
      i = skipQuoted(source, i, ch);
      continue;
    }
    if (ch === "`") {
      i = skipTemplate(source, i);
      continue;
    }
    if (ch === "/" && regexCanStart(source, i)) {
      i = skipRegex(source, i);
      continue;
    }
    if (pairs[ch]) stack.push(pairs[ch]);
    else if (ch === ")" || ch === "]" || ch === "}") {
      stack.pop();
      if (stack.length === 0) return i;
    }
    i++;
  }
  return -1;
}

function skipQuoted(s: string, i: number, q: string): number {
  i++;
  while (i < s.length && s[i] !== q) i += s[i] === "\\" ? 2 : 1;
  return i + 1;
}

function skipTemplate(s: string, i: number): number {
  i++;
  while (i < s.length && s[i] !== "`") {
    if (s[i] === "\\") i += 2;
    else if (s[i] === "$" && s[i + 1] === "{") i = closing(s, i + 1) + 1;
    else i++;
  }
  return i + 1;
}

function regexCanStart(s: string, i: number): boolean {
  if (s[i + 1] === "/" || s[i + 1] === "*") return false;
  let j = i - 1;
  while (j >= 0 && /\s/.test(s[j])) j--;
  if (j < 0) return true;
  if ("(,=:[!&|?{};+-*%<>~^".includes(s[j])) return true;
  return /\b(?:return|typeof|case|of|in|void|yield|await)$/.test(s.slice(Math.max(0, j - 6), j + 1));
}

function skipRegex(s: string, i: number): number {
  i++;
  let inClass = false;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "\\") i += 2;
    else if (ch === "[") (inClass = true), i++;
    else if (ch === "]") (inClass = false), i++;
    else if (ch === "/" && !inClass) break;
    else if (ch === "\n") return i;
    else i++;
  }
  i++;
  while (i < s.length && /[a-z]/i.test(s[i])) i++;
  return i;
}

/** `text` split at its top-level commas. */
function topLevel(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'") i = skipQuoted(text, i, ch);
    else if (ch === "`") i = skipTemplate(text, i);
    else if (ch === "/" && regexCanStart(text, i)) i = skipRegex(text, i);
    else if (ch === "(" || ch === "[" || ch === "{") i = closing(text, i) + 1;
    else if (ch === ",") {
      parts.push(text.slice(start, i).trim());
      start = ++i;
    } else i++;
  }
  const last = text.slice(start).trim();
  if (last) parts.push(last);
  return parts;
}

const lineAt = (s: string, i: number) => s.slice(0, i).split("\n").length;

/** The step definitions of the step file `file`, a path from the root. */
export function stepDefinitions(root: string, file: string): StepDef[] {
  const source = blankComments(readFileSync(join(root, file), "utf8"));
  const out: StepDef[] = [];
  for (const m of source.matchAll(/^(?:Given|When|Then|defineStep)\(/gm)) {
    const open = m.index + m[0].length - 1;
    const close = closing(source, open);
    if (close < 0) continue;
    const args = topLevel(source.slice(open + 1, close));
    if (args.length < 2) continue;
    const options = args.length >= 3 ? args.slice(1, -1).join(", ") : null;
    out.push({
      file,
      line: lineAt(source, m.index),
      pattern: args[0],
      options,
      timeout: options === null ? null : timeoutOf(root, file, source, options, new Set()),
      body: args[args.length - 1],
    });
  }
  return out;
}

/** The value of a numeric expression such as `300_000` or `5 * 60_000`, or null. */
function numeric(expr: string): number | null {
  const e = expr.replace(/_/g, "").replace(/\s+as\s+const$/, "").trim();
  if (!/^[\d\s*+()]+$/.test(e) || !/\d/.test(e)) return null;
  return Number(new Function(`return (${e});`)());
}

/** The time limit, in ms, the options `expr` give in `file`, whose source is `source`, or null when they give none. */
function timeoutOf(root: string, file: string, source: string, expr: string, seen: Set<string>): number | null {
  const e = expr.trim();
  if (e.startsWith("{")) {
    let found: number | null = null;
    for (const part of topLevel(e.slice(1, closing(e, 0)))) {
      const t = /^timeout\s*:\s*([\s\S]+)$/.exec(part);
      if (t) found = numeric(t[1]) ?? constant(root, file, source, t[1].trim(), seen, true);
      else if (part.startsWith("...")) found = timeoutOf(root, file, source, part.slice(3), seen) ?? found;
    }
    return found;
  }
  if (/^[A-Za-z_$][\w$]*$/.test(e)) {
    const v = constant(root, file, source, e, seen, false);
    return v;
  }
  return null;
}

/**
 * The constant `name` of `file`, or one it imports from another step file: a number when `number`, else the time limit
 * the options it holds give.
 */
function constant(root: string, file: string, source: string, name: string, seen: Set<string>, number: boolean): number | null {
  const key = `${file}#${name}`;
  if (seen.has(key)) return null;
  seen.add(key);
  const decl = new RegExp(`(?:^|\\n)\\s*(?:export\\s+)?const\\s+${name.replace(/\$/g, "\\$")}\\s*(?::[^=]+)?=\\s*`).exec(source);
  if (decl) {
    const start = decl.index + decl[0].length;
    const end = source[start] === "{" ? closing(source, start) + 1 : source.indexOf(";", start) < 0 ? source.length : source.indexOf(";", start);
    const value = source.slice(start, end).trim();
    return number ? numeric(value) ?? (/^[A-Za-z_$][\w$]*$/.test(value) ? constant(root, file, source, value, seen, true) : null) : timeoutOf(root, file, source, value, seen);
  }
  for (const imp of source.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
    for (const spec of imp[1].split(",")) {
      const s = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(spec);
      if (!s || (s[2] ?? s[1]) !== name || !imp[2].startsWith(".")) continue;
      const target = relative(root, resolve(root, dirname(file), imp[2])).split(sep).join("/");
      if (!existsSync(join(root, target))) return null;
      const other = blankComments(readFileSync(join(root, target), "utf8"));
      return constant(root, target, other, s[1], seen, number);
    }
  }
  return null;
}

const calls = (body: string, names: Iterable<string>) => [...names].some((n) => new RegExp(`(?<![\\w$])${n.replace(/\$/g, "\\$")}\\s*\\(`).test(body));

/** A file's function bodies by name, and the names it imports from other step files. */
interface HelperFile {
  bodies: Map<string, string>;
  imports: { local: string; target: string; name: string }[];
}

/** The functions `source` declares, by name, each with its body. */
function functionBodies(source: string): Map<string, string> {
  const bodies = new Map<string, string>();
  for (const m of source.matchAll(/^(?:export\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)\s*(?:<[^>]*>)?\(/gm)) {
    const paramsClose = closing(source, m.index + m[0].length - 1);
    const open = source.indexOf("{", paramsClose);
    if (open < 0) continue;
    const close = closing(source, open);
    bodies.set(m[1], source.slice(open, close + 1));
  }
  for (const m of source.matchAll(/^(?:export\s+)?const\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[\w$]+)\s*(?::[^=]+)?=>\s*/gm)) {
    const start = m.index + m[0].length;
    const end = source[start] === "{" || source[start] === "(" ? closing(source, start) + 1 : source.indexOf("\n", start);
    bodies.set(m[1], source.slice(start, end < 0 ? undefined : end));
  }
  return bodies;
}

/** The names `source`, the file `file`, imports from other files of the repo, each with the file and its own name. */
function localImports(root: string, file: string, source: string): HelperFile["imports"] {
  const out: HelperFile["imports"] = [];
  for (const imp of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
    if (!imp[2].startsWith(".")) continue;
    const target = relative(root, resolve(root, dirname(file), imp[2])).split(sep).join("/");
    if (!existsSync(join(root, target))) continue;
    for (const spec of imp[1].split(",")) {
      const s = /^\s*([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(spec);
      if (s && !PAGE_HELPERS.includes(s[1])) out.push({ local: s[2] ?? s[1], target, name: s[1] });
    }
  }
  return out;
}

/** The page helpers of each file under `dir` and of each file they import, worked out once per root and dir. */
const helperCache = new Map<string, Map<string, Set<string>>>();

/**
 * The page helpers of each step file under `dir`, by file, each by the name its file knows it by: a function that calls
 * `fetchPage` or `openItem`, itself or through another page helper, or a page helper it imports from another file.
 *
 * One set per file for all the files, gone over until a pass adds nothing, so files that import each other see each
 * other's helpers in full, whatever order they're read in.
 */
function pageHelpersByFile(root: string, dir: string): Map<string, Set<string>> {
  const key = `${root}\0${dir}`;
  const known = helperCache.get(key);
  if (known) return known;
  const files = new Map<string, HelperFile>();
  const queue = stepFiles(root, dir);
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    const source = blankComments(readFileSync(join(root, file), "utf8"));
    const imports = localImports(root, file, source);
    files.set(file, { bodies: functionBodies(source), imports });
    for (const i of imports) if (!files.has(i.target)) queue.push(i.target);
  }
  const helpers = new Map([...files.keys()].map((f) => [f, new Set<string>()]));
  for (let grew = true; grew; ) {
    grew = false;
    for (const [file, { bodies, imports }] of files) {
      const mine = helpers.get(file)!;
      for (const i of imports) {
        if (!mine.has(i.local) && helpers.get(i.target)!.has(i.name)) {
          mine.add(i.local);
          grew = true;
        }
      }
      for (const [name, body] of bodies) {
        if (mine.has(name) || PAGE_HELPERS.includes(name)) continue;
        if (calls(body, [...PAGE_HELPERS, ...mine])) {
          mine.add(name);
          grew = true;
        }
      }
    }
  }
  helperCache.set(key, helpers);
  return helpers;
}

function stepFiles(root: string, dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...stepFiles(root, p));
    else if (/\.(?:ts|mts|js|mjs)$/.test(e.name)) out.push(p);
  }
  return out.sort();
}

/** The steps under `dir` that call `fetchPage` or `openItem`, or, when `throughHelper`, a helper of their file that does. */
export function pageSteps(root: string, dir: string, throughHelper: boolean): StepDef[] {
  const out: StepDef[] = [];
  const byFile = throughHelper ? pageHelpersByFile(root, dir) : new Map<string, Set<string>>();
  for (const file of stepFiles(root, dir)) {
    const helpers = byFile.get(file) ?? new Set<string>();
    for (const s of stepDefinitions(root, file)) {
      if (throughHelper ? calls(s.body, helpers) : calls(s.body, PAGE_HELPERS)) out.push(s);
    }
  }
  return out;
}

Given(re(`the step files under "([^"]+)"`), function (dir: string) {
  assert.ok(existsSync(join(ROOT, dir)), `${dir} doesn't exist`);
  ctx(this).root = dir;
});

/** Asserts the step files under `dir` hold step definitions to read, so an empty scan can't pass for a clean one. */
function assertStepFilesRead(dir: string): void {
  const defs = stepFiles(ROOT, dir).flatMap((f) => stepDefinitions(ROOT, f));
  assert.ok(defs.length > 0, `no step definitions were read under ${dir}`);
}

When("each step that calls `fetchPage` or `openItem` is read", function () {
  const c = ctx(this);
  assertStepFilesRead(c.root!);
  c.steps = pageSteps(ROOT, c.root!, false);
  c.throughHelper = false;
});

When("each step that opens a page through a helper that calls `fetchPage` or `openItem` is read", function () {
  const c = ctx(this);
  assertStepFilesRead(c.root!);
  c.steps = pageSteps(ROOT, c.root!, true);
  c.throughHelper = true;
});

/**
 * The default time limit a step gets in a run of the suite: cucumber-js's 5 seconds, unless a support or step file the
 * run loads, or a configuration file at the root, sets another.
 */
function suiteDefault(): number {
  let found = DEFAULT_TIMEOUT;
  const dirs = [...new Set(cucumberArgs(1, []).flatMap((a, i, all) => (all[i - 1] === "--import" ? [a.split("/**")[0]] : [])))];
  for (const dir of dirs) {
    if (!existsSync(join(ROOT, dir))) continue;
    for (const file of stepFiles(ROOT, dir)) {
      const source = blankComments(readFileSync(join(ROOT, file), "utf8"));
      for (const m of source.matchAll(/(?<![\w$.])setDefaultTimeout\s*\(\s*([^)]+)\)/g)) {
        const v = numeric(m[1]) ?? constant(ROOT, file, source, m[1].trim(), new Set(), true);
        assert.ok(v !== null, `${file}:${lineAt(source, m.index)} sets a default time limit this can't read: ${m[0]}`);
        found = v;
      }
    }
  }
  for (const name of ["cucumber.js", "cucumber.mjs", "cucumber.cjs", "cucumber.json", "cucumber.yaml", "cucumber.yml"]) {
    if (!existsSync(join(ROOT, name))) continue;
    const m = /timeout["']?\s*:\s*([\d_]+)/.exec(readFileSync(join(ROOT, name), "utf8"));
    if (m) found = numeric(m[1])!;
  }
  return found;
}

When("the test runner's settings and support files are read", function () {
  const c = ctx(this);
  c.defaultTimeout = suiteDefault();
  c.steps = [...pageSteps(ROOT, c.root!, false), ...pageSteps(ROOT, c.root!, true)];
});

const where = (s: StepDef) => `${s.file}:${s.line} ${s.pattern}`;

Then("at least one such step is found", function () {
  assert.ok((ctx(this).steps ?? []).length > 0, "no step calls fetchPage or openItem");
});

Then("each such step sets a time limit of its own", function () {
  const missing = (ctx(this).steps ?? []).filter((s) => s.timeout === null);
  assert.deepEqual(missing.map(where), [], `${missing.length} page steps set no time limit of their own`);
});

Then("each such step's time limit is longer than 5 seconds", function () {
  const short = (ctx(this).steps ?? []).filter((s) => s.timeout === null || s.timeout <= DEFAULT_TIMEOUT);
  assert.deepEqual(short.map((s) => `${where(s)}: ${s.timeout ?? "none"}`), [], `${short.length} page steps allow 5 seconds or less`);
});

Then("the default time limit for a step is still 5 seconds", function () {
  const c = ctx(this);
  assert.equal(c.defaultTimeout, DEFAULT_TIMEOUT, `the suite's step files set a default time limit of ${c.defaultTimeout} ms`);
  assert.equal(runnerDefault(), DEFAULT_TIMEOUT, `the running suite's default time limit is ${runnerDefault()} ms`);
});

Then("the steps that open a page each name their own time limit", function () {
  const steps = ctx(this).steps ?? [];
  assert.ok(steps.length > 0, "no step opens a page");
  const unnamed = steps.filter((s) => s.options === null || s.timeout === null);
  assert.deepEqual(unnamed.map(where), [], `${unnamed.length} page steps name no time limit of their own`);
});
