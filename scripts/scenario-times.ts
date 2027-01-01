// Writes the times file CI shares the scenarios out by (#1379, src/bdd/shares.ts), from the scenario reports of every
// machine of one CI run. CI keeps each as the artifact bdd-report-<machine> for 14 days:
//   gh run download <run id> --pattern "bdd-report-*" --dir <an empty directory>
//   node scripts/scenario-times.ts --unit-tests <seconds> <that directory>/*/bdd.ndjson
// <seconds> is how long the run's step `npm test` took on machine 1, so that machine gets that much less of the suite.
// Take a run whose machines all passed, then commit features/scenario-times.json. It needn't be written again for each
// new scenario: one with no time is shared out as an average one.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TIMES_FILE, timesFrom, UNIT_TESTS, unitTestsFrom } from "../src/bdd/shares.ts";

const [flag, seconds, ...rest] = process.argv.slice(2);
// #1636's stub: the CI run's URL, `--run <url>` before the reports, is taken and not looked at yet.
const reports = rest[0] === "--run" ? rest.slice(2) : rest;
if (flag !== "--unit-tests" || !(Number(seconds) > 0) || reports.length === 0) {
  process.stderr.write("usage: node scripts/scenario-times.ts --unit-tests <seconds> <report.ndjson>...\n");
  process.exit(2);
}
const texts = reports.map((f) => readFileSync(f, "utf8"));
const times = timesFrom(texts);
const count = Object.values(times).flatMap((names) => Object.values(names)).flat().length;
if (count === 0) {
  process.stderr.write(`no scenario ran in ${reports.join(", ")}, so ${TIMES_FILE} is left as it was\n`);
  process.exit(1);
}
writeFileSync(join(import.meta.dirname, "..", TIMES_FILE), `${JSON.stringify({ [UNIT_TESTS]: unitTestsFrom(texts, Number(seconds)), ...times }, null, 1)}\n`);
process.stdout.write(`${TIMES_FILE} holds the times of ${count} scenarios\n`);
