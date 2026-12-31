// `npm run merge-check` (#1073): the quick check CI runs on the merge of a PR's head into its base's tip, on the branch
// "merge-check/pr-<number>", before the factory merges a PR that is behind its base. Three parts, each run whatever the
// others found, and the check fails when any does:
// - A cucumber-js dry run of every scenario CI runs, all but the @local ones, against the suite's support code and
//   step definitions, which runs no step and starts no database. It fails on a step that two step definitions match,
//   naming the step and the files that define it, on a step no definition matches, naming the feature files that use
//   it, and on a tree cucumber-js can't load, such as a feature file that doesn't parse. The work is in src/bdd/ambiguous-steps.ts.
// - The type check, `npm run typecheck`, so a rename on one branch and a call to the old name on another fail here.
// - The unit tests, `npm test`.
// A tree with no tsconfig.json, such as the scratch trees the merge check's own scenarios build, has no type check or
// unit tests to run, so it gets the dry run alone.
import { loadConfiguration, runCucumber } from "@cucumber/cucumber/api";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Writable } from "node:stream";
import { ambiguousReport, ambiguousSteps, undefinedSteps, type StepEnvelope } from "../src/bdd/ambiguous-steps.ts";

const cwd = process.cwd();
const failed: string[] = [];

const imports = ["features/support", "features/steps"].filter((d) => existsSync(join(cwd, d))).map((d) => `${d}/**/*.ts`);
// The scenarios CI runs: ci.yml leaves out the @local ones, which need the owner's machine. The unit tests below check
// their steps (#1078, src/bdd/local-steps.test.ts).
const { runConfiguration } = await loadConfiguration({ file: false, provided: { paths: ["features/**/*.feature"], import: imports, tags: "not @local", dryRun: true } }, { cwd });
const envelopes: StepEnvelope[] = [];
// cucumber-js's own formatter is silenced: the report below is the check's output. Its errors, such as a parse error,
// still reach stderr.
const quiet = new Writable({ write: (_chunk, _enc, done) => done() });
const { success } = await runCucumber(runConfiguration, { cwd, stdout: quiet, stderr: process.stderr }, (e) => envelopes.push(e as StepEnvelope));
const ambiguous = ambiguousSteps(envelopes);
const undefinedOnes = undefinedSteps(envelopes);
if (ambiguous.length || undefinedOnes.length) {
  process.stderr.write(ambiguousReport(ambiguous, undefinedOnes));
  failed.push("the cucumber dry run");
} else if (!success) {
  process.stderr.write("merge-check: cucumber-js couldn't load or dry-run the feature files; its errors are above.\n");
  failed.push("the cucumber dry run");
} else {
  process.stdout.write(ambiguousReport([], []));
}

if (existsSync(join(cwd, "tsconfig.json"))) {
  for (const script of ["typecheck", "test"]) {
    process.stdout.write(`merge-check: npm run ${script}\n`);
    const r = spawnSync("npm", ["run", script], { cwd, stdio: "inherit", shell: process.platform === "win32" });
    if (r.status !== 0) failed.push(`npm run ${script}`);
  }
}

if (failed.length) process.stderr.write(`merge-check: failed: ${failed.join(", ")}.\n`);
process.exitCode = failed.length ? 1 : 0;
