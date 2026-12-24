// PBI 960: keeps every line this process writes to stdout or stderr, from the moment this module loads, for the live
// evidence check. The worker imports it before anything else (src/worker/main.ts), and ES modules run their imports in
// order, so a line another module prints as its code loads, or main() prints as it starts, is kept too. A change that
// acts only on a rare event names such a line as its evidence.
import { performance } from "node:perf_hooks";
import type { OutputLine } from "../scheduler/live-evidence.ts";
import { teeLines } from "./tee-lines.ts";

/** When this process started, which is when its kept output begins. */
export const processStartedAt = new Date(performance.timeOrigin);

const lines: OutputLine[] = [];
teeLines(process.stdout, lines, () => new Date());
teeLines(process.stderr, lines, () => new Date());

/** The lines this process wrote to stdout or stderr since this module loaded, oldest first. */
export function processOutput(): OutputLine[] {
  return [...lines];
}
