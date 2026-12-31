// #1324: loaded with `--import` through NODE_OPTIONS, so every Node process under a run of the restart script check
// loads it. A process whose program is a watch-floor.mjs adds one JSON line, its command line's program and arguments,
// to the file PBI1324_STARTS names.
import { appendFileSync } from "node:fs";
import { basename } from "node:path";

const [, program, ...args] = process.argv;
if (program && basename(program) === "watch-floor.mjs" && process.env.PBI1324_STARTS) {
  appendFileSync(process.env.PBI1324_STARTS, `${JSON.stringify({ program, args })}\n`);
}
