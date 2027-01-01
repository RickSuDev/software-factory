import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { dryRunFacts, redBrief, scenariosTagged, stepFilesByText, testRunsIn } from "./red-brief.ts";

const TAG = "@pbi-482";

/** A dry run's report: each scenario with its tags and steps, the ones that run, and the files that define a step. */
function report(scenarios: { uri: string; name: string; tags: string[]; runs?: boolean; steps: Record<string, boolean> }[], files: string[] = [], finished = true): string {
  const out: unknown[] = files.map((uri, i) => ({ stepDefinition: { id: `d${i}`, pattern: { source: "x" }, sourceReference: { uri } } }));
  scenarios.forEach((s, i) => {
    const steps = Object.entries(s.steps);
    out.push({ pickle: { id: `p${i}`, uri: s.uri, name: s.name, tags: s.tags.map((name) => ({ name })), steps: steps.map(([text], j) => ({ id: `p${i}s${j}`, text })) } });
    if (s.runs === false) return;
    out.push({ testCase: { id: `c${i}`, pickleId: `p${i}`, testSteps: [{ id: `c${i}hook` }, ...steps.map(([, defined], j) => ({ id: `c${i}t${j}`, pickleStepId: `p${i}s${j}`, stepDefinitionIds: defined ? ["d0"] : [] }))] } });
  });
  if (finished) out.push({ testRunFinished: { success: true } });
  return out.map((x) => JSON.stringify(x)).join("\n");
}

test("the item's scenarios are those with its exact tag, an outline's rows by their own names and each name once", () => {
  const files = new Map([
    ["features/b.feature", `${TAG}\nFeature: B\n  Scenario: One\n    Given x\n\n  Scenario Outline: Row <n>\n    Given <n>\n    Examples:\n      | n |\n      | 1 |\n      | 2 |\n\n  Scenario Outline: Same\n    Given <n>\n    Examples:\n      | n |\n      | 1 |\n      | 2 |\n`],
    ["features/a.feature", `Feature: A\n  @pbi-4821\n  Scenario: Another's\n    Given x\n\n  ${TAG} @local\n  Scenario: Local\n    Given x\n`],
  ]);
  assert.deepEqual(scenariosTagged(files, TAG), [
    { path: "features/a.feature", name: "Local" },
    { path: "features/b.feature", name: "One" },
    { path: "features/b.feature", name: "Row 1" },
    { path: "features/b.feature", name: "Row 2" },
    { path: "features/b.feature", name: "Same" },
  ]);
});

test("a feature file that doesn't parse hides no other file's scenarios", () => {
  const files = new Map([["features/a.feature", `${TAG}\nnot gherkin`], ["features/b.feature", `${TAG}\nFeature: B\n  Scenario: One\n    Given x\n`]]);
  assert.deepEqual(scenariosTagged(files, TAG), [{ path: "features/b.feature", name: "One" }]);
});

test("a dry run's report gives the item's undefined steps once each, the scenarios it read and the repo's own step files", () => {
  const facts = dryRunFacts(report([
    { uri: "features/a.feature", name: "One", tags: [TAG], steps: { "a step": true, "no step": false } },
    { uri: "features/a.feature", name: "Two", tags: [TAG], steps: { "no step": false } },
    { uri: "features/a.feature", name: "Local", tags: [TAG, "@local"], runs: false, steps: { "a local step": false } },
    { uri: "features/c.feature", name: "Other", tags: ["@pbi-470"], steps: { "another item's step": false } },
  ], ["features/steps/b.ts", "features/steps/a.ts", "features/steps/b.ts", "/repo/features/steps/c.ts", "node_modules/lib/steps.js", "../outside.ts"]), TAG, "/repo");
  assert.deepEqual(facts, {
    undefinedSteps: ["no step"],
    read: [{ path: "features/a.feature", name: "One" }, { path: "features/a.feature", name: "Two" }],
    stepFiles: ["features/steps/a.ts", "features/steps/b.ts", "features/steps/c.ts"],
  });
});

test("a report with no end of run, as one of a run that couldn't load its step files, gives no facts", () => {
  assert.equal(dryRunFacts(report([{ uri: "a.feature", name: "One", tags: [TAG], steps: {} }], [], false), TAG, "/repo"), null);
  assert.equal(dryRunFacts("", TAG, "/repo"), null);
});

const base = { scenarios: [{ path: "features/a.feature", name: "One" }], command: `npm run bdd -- --tags "${TAG}"` };

test("the brief names each scenario bdd.run leaves out, so an undefined step of it isn't taken for a defined one", () => {
  const scenarios = [...base.scenarios, { path: "features/a.feature", name: "Local" }];
  const some = redBrief({ ...base, scenarios, dry: { undefinedSteps: [], read: base.scenarios, stepFiles: [] } });
  assert.match(some, /leaves out `features\/a\.feature`: Local\b/);
  assert.match(some, /Every step/);
  const none = redBrief({ ...base, scenarios, dry: { undefinedSteps: [], read: [], stepFiles: [] } });
  assert.doesNotMatch(none, /Every step/, "a dry run that read no scenario says nothing of any step");
  assert.doesNotMatch(redBrief({ ...base, dry: { undefinedSteps: [], read: base.scenarios, stepFiles: [] } }), /leaves out/);
});

test("a failed dry run's brief fences the error and still gives the step files and the command", () => {
  const b = redBrief({ ...base, dry: { error: "SyntaxError: ```\n## Not a heading", stepFiles: ["features/steps/a.ts"] } });
  assert.match(b, /couldn't be listed/);
  assert.match(b, /````\nSyntaxError: ```\n## Not a heading\n````/);
  assert.match(b, /^- `features\/steps\/a\.ts`$/m);
  assert.ok(b.includes(base.command));
});

test("step files are found by their text when no dry run names them: tracked or new, never a helper or an ignored file", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "red-brief-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (path: string, text: string) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
  const steps = 'import { Given } from "@cucumber/cucumber";\nGiven("x", () => {});\n';
  put(".gitignore", "node_modules\n");
  put("features/steps/a.ts", steps);
  put("features/support/hooks.ts", 'import { After } from "@cucumber/cucumber";\nAfter(() => {});\n');
  put("src/given.ts", "Given(1);\n");
  put("node_modules/lib/a.js", steps);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["add", "-A"], { cwd: dir });
  put("e2e/new.mjs", steps);
  assert.deepEqual(await stepFilesByText(dir), ["e2e/new.mjs", "features/steps/a.ts"]);
});

const call = (id: string, input: unknown, name = "Bash") => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });

test("a transcript's test runs are its Bash calls that execute tests, each call once", () => {
  const transcript = [
    call("1", { command: "npm test && npm run bdd" }),
    call("1", { command: "npm test && npm run bdd" }),
    call("2", { command: "npm run bdd", run_in_background: true }),
    call("3", { command: "npm run bdd &" }), // refused, so it ran nowhere
    call("4", { command: "npm run bdd -- --dry-run" }),
    call("5", { file_path: "a", content: "npm test" }, "Write"),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "1", content: "npm test" }] } }),
    "cut sho",
  ].join("\n");
  assert.equal(testRunsIn(transcript), 2);
  assert.equal(testRunsIn(""), 0);
  const own = { bdd: "npm run bdd", test: "./ci/unit.sh && npm run lint" };
  assert.equal(testRunsIn(call("1", { command: "npm run lint" }), own), 0);
  assert.equal(testRunsIn(call("1", { command: "./ci/unit.sh" }), own), 1);
  assert.equal(testRunsIn(call("1", { command: 'npm run bdd -- --tags "@pbi-524" -d' }), own), 0);
  const maven = { bdd: "npm run bdd", test: "mvn clean test && npm run lint" };
  assert.equal(testRunsIn(call("1", { command: "mvn clean test" }), maven), 1);
  assert.equal(testRunsIn(call("1", { command: "npm run lint" }), maven), 0);
});
