// #1168: every GitHub API client comes from the rate-limit tracker's module (src/adapters/github/rate-limit.ts), so
// each request keeps to the tracker's holds and reports its refusals. ownClients reads the modules under a `src/`
// folder and names, as `src/<path>`, each one that makes its own GitHub API client: an Octokit of its own, or a GitHub
// App on a client class of its own choosing, rather than one from the tracker's module.
//
// A module outside the tracker's module makes its own client when it:
// - imports a value from one of Octokit's client packages (CLIENT_PACKAGES); a type-only import makes nothing;
// - builds an @octokit/app App whose `Octokit` option isn't a name it imports from the tracker's module, or that has no
//   `Octokit` option at all, since the App then makes Octokit's own default client.
// Test files (`*.test.ts`) aren't read: a unit test builds clients against stand-ins of its own.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

/** The tracker's module, by its path under `src/`. */
export const TRACKER_MODULE = "adapters/github/rate-limit.ts";

/** Packages whose values make or send through a GitHub API client of their own. */
const CLIENT_PACKAGES = new Set(["@octokit/core", "@octokit/rest", "@octokit/graphql", "@octokit/request", "octokit"]);
const APP_PACKAGE = "@octokit/app";

/** Every `.ts` file under `dir` but test files, as absolute paths. */
function modules(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "node_modules") out.push(...modules(path));
    } else if (e.isFile() && e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") && !e.name.endsWith(".d.ts")) {
      out.push(path);
    }
  }
  return out;
}

/** `text` with its comments blanked, leaving string literals as they are. */
function withoutComments(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; ) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
      out += " ";
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

type Import = { from: string; typeOnly: boolean; names: Map<string, string> };

/** The module's `import ... from "..."` statements: each local name a value import binds, by the name it imports. */
function imports(code: string): Import[] {
  const out: Import[] = [];
  for (const m of code.matchAll(/(?:^|[;\n])\s*import\s+(type\s+)?([^;"'`]*?)\s+from\s+["']([^"']+)["']/g)) {
    const names = new Map<string, string>();
    const clause = m[2];
    const braces = /\{([^}]*)\}/.exec(clause);
    for (const part of braces ? braces[1].split(",") : []) {
      const p = part.trim();
      if (!p || p.startsWith("type ")) continue;
      const [imported, local] = p.split(/\s+as\s+/).map((s) => s.trim());
      names.set(local ?? imported, imported);
    }
    const bare = clause.replace(/\{[^}]*\}/, "").replace(/\*\s+as\s+([\w$]+)/, (_, n: string) => (names.set(n, "*"), "")).replace(/,/g, " ").trim();
    if (bare) names.set(bare, "default");
    out.push({ from: m[3], typeOnly: Boolean(m[1]) || (names.size === 0 && Boolean(braces)), names });
  }
  return out;
}

/** The text between the parenthesis at `open` and the one that closes it. */
function argsAt(code: string, open: number): string {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === "(") depth++;
    else if (code[i] === ")" && --depth === 0) return code.slice(open + 1, i);
  }
  return code.slice(open + 1);
}

/** Whether the module at `file`, whose text is `text`, makes its own GitHub API client. `tracker` is the tracker's module. */
function makesOwnClient(file: string, text: string, tracker: string): boolean {
  const code = withoutComments(text);
  const found = imports(code);
  if (found.some((i) => CLIENT_PACKAGES.has(i.from) && !i.typeOnly)) return true;
  const fromTracker = new Set<string>();
  for (const i of found) {
    if (!i.typeOnly && i.from.startsWith(".") && resolve(dirname(file), i.from) === tracker) for (const n of i.names.keys()) fromTracker.add(n);
  }
  const apps = found.filter((i) => i.from === APP_PACKAGE && !i.typeOnly).flatMap((i) => [...i.names].filter(([, imported]) => imported === "App").map(([local]) => local));
  for (const app of apps) {
    for (const m of code.matchAll(new RegExp(`\\bnew\\s+${app.replace(/\$/g, "\\$")}\\s*\\(`, "g"))) {
      const client = /\bOctokit\s*:\s*([\w$]+)/.exec(argsAt(code, m.index + m[0].length - 1));
      if (!client || !fromTracker.has(client[1])) return true;
    }
  }
  return false;
}

/** The modules under `srcDir` that make their own GitHub API client, each as `src/<path>`, sorted. */
export function ownClients(srcDir: string): string[] {
  const tracker = resolve(srcDir, TRACKER_MODULE);
  const out: string[] = [];
  for (const file of modules(srcDir)) {
    if (resolve(file) === tracker) continue;
    if (makesOwnClient(resolve(file), readFileSync(file, "utf8"), tracker)) out.push(`src/${relative(srcDir, file).split(sep).join("/")}`);
  }
  return out.sort();
}
