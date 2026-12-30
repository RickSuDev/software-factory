// #1078: every step of every @local scenario matches exactly one step definition. CI runs no @local scenario, since they
// need the owner's machine, so this test is what fails there when a step of theirs loses its definition or gains a
// second one. It's a cucumber-js dry run of them all in the working directory, which runs no step and no hook, against
// the suite's support code and every step file, and it names each step at fault as the merge check does
// (src/bdd/ambiguous-steps.ts), with the scenarios that use it.
import { loadConfiguration, runCucumber } from "@cucumber/cucumber/api";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Writable } from "node:stream";
import { ambiguousReport, ambiguousSteps, scenarioOf, undefinedSteps, type StepEnvelope } from "./ambiguous-steps.ts";

test("every step of every @local scenario matches exactly one step definition (#1078)", async () => {
  const cwd = process.cwd();
  const { runConfiguration } = await loadConfiguration({
    file: false,
    provided: { paths: ["features/**/*.feature"], import: ["features/support/**/*.ts", "features/steps/**/*.ts"], tags: "@local", dryRun: true },
  }, { cwd });
  const envelopes: StepEnvelope[] = [];
  // Only cucumber-js's own formatter is silenced. Its errors, such as a feature file that doesn't parse, reach stderr.
  const quiet = new Writable({ write: (_chunk, _enc, done) => done() });
  const { success } = await runCucumber(runConfiguration, { cwd, stdout: quiet, stderr: process.stderr }, (e) => envelopes.push(e as StepEnvelope));
  const ambiguous = ambiguousSteps(envelopes, scenarioOf);
  const undefinedOnes = undefinedSteps(envelopes, scenarioOf);
  if (ambiguous.length || undefinedOnes.length) assert.fail(ambiguousReport(ambiguous, undefinedOnes, "@local steps"));
  assert.ok(success, "cucumber-js couldn't load or dry-run the feature files; its errors are on stderr");
  assert.ok(envelopes.some((e) => e.testCase), "the dry run found no @local scenario, so it checked nothing");
});
