// `npm run merge-check` (#1073): the quick check CI runs on the merge of a PR's head into its base's tip, on the branch
// "merge-check/pr-<number>", before the factory merges a PR that is behind its base. A cucumber-js dry run of every
// feature file against the suite's support code and step definitions, which runs no step and starts no database, and
// fails on a step that two step definitions match, naming the step and the files that define it. A tree cucumber-js
// can't load fails too. The work is in src/bdd/ambiguous-steps.ts.
import { loadConfiguration, runCucumber } from "@cucumber/cucumber/api";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Writable } from "node:stream";
import { ambiguousReport, ambiguousSteps, type StepEnvelope } from "../src/bdd/ambiguous-steps.ts";

const cwd = process.cwd();
const imports = ["features/support", "features/steps"].filter((d) => existsSync(join(cwd, d))).map((d) => `${d}/**/*.ts`);
const { runConfiguration } = await loadConfiguration({ file: false, provided: { paths: ["features/**/*.feature"], import: imports, dryRun: true } }, { cwd });
const envelopes: StepEnvelope[] = [];
// cucumber-js's own formatter is silenced: the report below is the check's output.
const quiet = new Writable({ write: (_chunk, _enc, done) => done() });
await runCucumber(runConfiguration, { cwd, stdout: quiet, stderr: process.stderr }, (e) => envelopes.push(e as StepEnvelope));
const steps = ambiguousSteps(envelopes);
(steps.length ? process.stderr : process.stdout).write(ambiguousReport(steps));
process.exitCode = steps.length ? 1 : 0;
