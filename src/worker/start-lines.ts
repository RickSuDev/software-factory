// #1083: the lines the worker prints as it starts, each the live evidence for a rare event, one file per line in
// src/worker/start-lines/. Each `.ts` file there, other than a `*.test.ts` file, exports `line`: the line's text, or a
// function that gives it (or a promise of it) when the line needs a value from the config or the environment. A file
// is named after the issue whose line it gives, such as `1053.ts`. #1487: Open PR takes a log line as Live evidence only
// when the item's own file holds the text itself, as one string or template string, and it ends with the issue's
// number, such as `(#1053)`. Text imported from another module doesn't count. Adding a line means adding a file, so two items that
// each add one don't edit the same lines of src/worker/main.ts. A file that gives no line is logged by name with the
// reason, and the rest are printed.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const START_LINES_DIR = join(import.meta.dirname, "start-lines");

export type StartLine = { file: string; line: string } | { file: string; reason: string };

/** What each startup line file in `dir` gives, in file name order. */
export async function readStartLines(dir: string = START_LINES_DIR): Promise<StartLine[]> {
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith(".d.ts")).sort();
  const out: StartLine[] = [];
  for (const file of files) {
    try {
      const mod = await import(pathToFileURL(join(dir, file)).href) as { line?: unknown };
      if (mod.line === undefined) {
        out.push({ file, reason: "it exports no `line`" });
        continue;
      }
      const line: unknown = typeof mod.line === "function" ? await (mod.line as () => unknown)() : mod.line;
      if (typeof line !== "string") out.push({ file, reason: `its \`line\` gave ${typeof line}, not text` });
      else if (line.trim() === "") out.push({ file, reason: "its `line` gave empty text" });
      else if (line.includes("\n")) out.push({ file, reason: "its `line` gave more than one line" });
      else out.push({ file, line });
    } catch (e) {
      out.push({ file, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

/** Each text that more than one file gives, with the files that give it. */
export function duplicateStartLines(lines: StartLine[]): { line: string; files: string[] }[] {
  const by = new Map<string, string[]>();
  for (const l of lines) if ("line" in l) by.set(l.line, [...by.get(l.line) ?? [], l.file]);
  return [...by].filter(([, files]) => files.length > 1).map(([line, files]) => ({ line, files }));
}

/** Prints each startup line once, and logs each file that gives none by name with the reason. */
export async function printStartLines(
  dir: string = START_LINES_DIR,
  out: { log(line: string): void; error(line: string): void } = { log: (l) => console.log(l), error: (l) => console.error(l) },
): Promise<void> {
  for (const l of await readStartLines(dir)) {
    if ("line" in l) out.log(l.line);
    else out.error(`worker: the startup line file ${l.file} gave no startup line: ${l.reason}`);
  }
}
