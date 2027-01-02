// #278's rule that the SPA's code names no full web address, as a project-wide check (#534).
// Usage: node scripts/spa-address-lint.ts <file>...
// Each file is a path from the repo root, and one outside the SPA's code is skipped. It prints each address as
// `<file>:<line>: <message>` and exits 1 when it found any. #278's own scenario reads the same rule from here.
import { existsSync, readFileSync } from "node:fs";

const ALLOWED = /^https?:\/\/(ui\.shadcn\.com|www\.w3\.org|json\.schemastore\.org)\b/;

/** Whether the rule covers `path`, given from the repo root: the SPA's page and the code under web/, its tests included. */
export const isSpaCode = (path: string): boolean => path === "web/index.html" || /^web\/.*\.(tsx?|jsx?|mts|cts)$/.test(path);

/** Each address in `text` with a scheme and host of its own, with its line, counted from 1. */
export function fullAddresses(text: string): { line: number; address: string }[] {
  return text.split("\n").flatMap((l, i) =>
    [...l.matchAll(/\b(?:https?|wss?):\/\/[^\s"'`)<>]+/g)].filter((m) => !ALLOWED.test(m[0])).map((m) => ({ line: i + 1, address: m[0] })));
}

if (import.meta.main) {
  for (const file of process.argv.slice(2)) {
    const path = file.replaceAll("\\", "/").replace(/^\.\//, "");
    if (!isSpaCode(path) || !existsSync(file)) continue;
    for (const { line, address } of fullAddresses(readFileSync(file, "utf8"))) {
      console.error(`${path}:${line}: names the full web address ${address}`);
      process.exitCode = 1;
    }
  }
}
