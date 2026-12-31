// Writes the times file CI shares the scenarios out by (#1379, src/bdd/shares.ts), from the scenario reports of every
// machine of one CI run. CI keeps each as the artifact bdd-report-<machine> for 14 days:
//   gh run download <run id> --pattern "bdd-report-*" --dir <an empty directory>
//   node scripts/scenario-times.ts <that directory>/*/bdd.ndjson
// Take a run whose machines all passed, then commit features/scenario-times.json. It needn't be written again for each
// new scenario: one with no time is shared out as an average one.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TIMES_FILE, timesFrom } from "../src/bdd/shares.ts";

const reports = process.argv.slice(2);
if (reports.length === 0) {
  process.stderr.write("usage: node scripts/scenario-times.ts <report.ndjson>...\n");
  process.exit(2);
}
const times = timesFrom(reports.map((f) => readFileSync(f, "utf8")));
const count = Object.values(times).flatMap((names) => Object.values(names)).flat().length;
if (count === 0) {
  process.stderr.write(`no scenario ran in ${reports.join(", ")}, so ${TIMES_FILE} is left as it was\n`);
  process.exit(1);
}
writeFileSync(join(import.meta.dirname, "..", TIMES_FILE), `${JSON.stringify(times, null, 1)}\n`);
process.stdout.write(`${TIMES_FILE} holds the times of ${count} scenarios\n`);
