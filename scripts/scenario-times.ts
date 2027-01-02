// Writes the times file CI shares the scenarios out by (#1379, src/bdd/shares.ts), from the scenario reports of every
// machine of one CI run. CI keeps each as the artifact bdd-report-<machine> for 14 days:
//   gh run download <run id> --pattern "bdd-report-*" --dir <an empty directory>
//   node scripts/scenario-times.ts --unit-tests <seconds> --run <url> <that directory>/*/bdd.ndjson
// <seconds> is how long the run's step `npm test` took on machine 1, so that machine gets that much less of the suite.
// <url> is the run's own, https://github.com/RickSuDev/software-factory/actions/runs/<run id>, which the file names beside
// the times (#1636). Without it, or when a scenario failed in the run, the file is left as it was.
// Take a run on main whose machines all passed, or a branch's whose machines all passed and each said "the list left out
// no scenario". Any other branch's run lacks the suite's own checks (#1753, src/bdd/suite-checks.ts), and this script
// writes the whole file anew, so their times would be lost. Then commit features/scenario-times.json. It needn't be
// written again for each new scenario: one with no time is shared out as an average one.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CI_RUN, failedIn, isCiRun, TIMES_FILE, timesFrom, UNIT_TESTS, unitTestsFrom } from "../src/bdd/shares.ts";

const [flag, seconds, ...rest] = process.argv.slice(2);
const [run, reports] = rest[0] === "--run" ? [rest[1], rest.slice(2)] : [undefined, rest];
if (flag !== "--unit-tests" || !(Number(seconds) > 0) || reports.length === 0) {
  process.stderr.write("usage: node scripts/scenario-times.ts --unit-tests <seconds> --run <url> <report.ndjson>...\n");
  process.exit(2);
}
if (!isCiRun(run)) {
  process.stderr.write(
    `the CI run's URL is missing, so ${TIMES_FILE} is left as it was. Give the run the reports came from as --run https://github.com/RickSuDev/software-factory/actions/runs/<run id>\n`,
  );
  process.exit(2);
}
const texts = reports.map((f) => readFileSync(f, "utf8"));
const failed = failedIn(texts);
if (failed.length) {
  process.stderr.write(`these scenarios failed in the run, so ${TIMES_FILE} is left as it was:\n${failed.map((name) => `  ${name}\n`).join("")}`);
  process.exit(1);
}
const times = timesFrom(texts);
const count = Object.values(times).flatMap((names) => Object.values(names)).flat().length;
if (count === 0) {
  process.stderr.write(`no scenario ran in ${reports.join(", ")}, so ${TIMES_FILE} is left as it was\n`);
  process.exit(1);
}
writeFileSync(join(import.meta.dirname, "..", TIMES_FILE), `${JSON.stringify({ [CI_RUN]: run, [UNIT_TESTS]: unitTestsFrom(texts, Number(seconds)), ...times }, null, 1)}\n`);
process.stdout.write(`${TIMES_FILE} holds the times of ${count} scenarios\n`);
