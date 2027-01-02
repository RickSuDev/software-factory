// Writes the times file CI shares the scenarios out by (#1379, src/bdd/shares.ts), from the scenario reports of every
// machine of one CI run. CI keeps each as the artifact bdd-report-<machine> for 14 days:
//   gh run download <run id> --pattern "bdd-report-*" --dir <an empty directory>
//   node scripts/scenario-times.ts --unit-tests <seconds> --run <url> <that directory>/*/bdd.ndjson
// <seconds> is how long the run's step `npm test` took on machine 1, so that machine gets that much less of the suite.
// <url> is the run's own, https://github.com/RickSuDev/software-factory/actions/runs/<run id>, which the file names beside
// the times (#1636). Without it, or when a scenario failed in the run, the file is left as it was.
// So it is when a scenario CI runs, one not tagged @local, ran in none of the reports: this script writes the whole file
// anew, so its time would be lost. Most branches' runs leave out the suite's own checks (#1753, src/bdd/suite-checks.ts),
// so take a run on main whose machines all passed, or a branch's whose machines each said "the list left out no
// scenario", and give every machine's report. Then commit features/scenario-times.json. It needn't be written again for
// each new scenario: one with no time is shared out as an average one.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CI_RUN, failedIn, isCiRun, notRunIn, TIMES_FILE, timesFrom, UNIT_TESTS, unitTestsFrom } from "../src/bdd/shares.ts";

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
const notRun = notRunIn(texts);
if (notRun.length) {
  const shown = notRun.slice(0, 5).map(({ uri, name }) => `  ${uri}: ${name}\n`).join("");
  process.stderr.write(
    `${notRun.length} of the scenarios CI runs ran in none of these reports, so ${TIMES_FILE} is left as it was. Give the reports of every machine of a run on main, or of a branch's run that left no scenario out. ${notRun.length > 5 ? "The first 5 are" : "They are"}:\n${shown}`,
  );
  process.exit(1);
}
writeFileSync(join(import.meta.dirname, "..", TIMES_FILE), `${JSON.stringify({ [CI_RUN]: run, [UNIT_TESTS]: unitTestsFrom(texts, Number(seconds)), ...times }, null, 1)}\n`);
process.stdout.write(`${TIMES_FILE} holds the times of ${count} scenarios\n`);
