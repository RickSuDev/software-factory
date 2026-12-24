// #1031: the command limit the factory's own config gives its cells, which acts only when a command runs past it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { commandTimeoutLine } from "../../config/repo-config.ts";

/** The factory's own .factory/config.yml in the checkout the worker runs from, or null when it has none. */
function ownConfig(): string | null {
  try {
    return readFileSync(join(import.meta.dirname, "..", "..", "..", ".factory", "config.yml"), "utf8");
  } catch {
    return null;
  }
}

export const line = (): string => commandTimeoutLine(ownConfig());
