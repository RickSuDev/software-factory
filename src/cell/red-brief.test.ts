import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { checkoutFiles, dryRunFacts, redBrief, scenariosTagged, stepFilesByText, testRunsIn, type Checkout } from "./red-brief.ts";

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

/** A checkout at /repo holding `files`, whose feature files have the texts of `features`. */
const checkout = (files: string[] = [], features: Record<string, string> = {}, at = "reports/bdd.ndjson"): Checkout =>
  ({ dir: "/repo", features: new Map(Object.entries(features)), files: [...Object.keys(features), ...files], report: at });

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
  ], ["features/steps/b.ts", "features/steps/a.ts", "features/steps/b.ts", "/repo/features/steps/c.ts", "node_modules/lib/steps.js", "../outside.ts"]), TAG, checkout());
  assert.deepEqual(facts, {
    undefinedSteps: ["no step"],
    read: [{ path: "features/a.feature", name: "One" }, { path: "features/a.feature", name: "Two" }],
    stepFiles: ["features/steps/a.ts", "features/steps/b.ts", "features/steps/c.ts"],
  });
});

test("a report with no end of run, as one of a run that couldn't load its step files, gives no facts", () => {
  assert.equal(dryRunFacts(report([{ uri: "a.feature", name: "One", tags: [TAG], steps: {} }], [], false), TAG, checkout()), null);
  assert.equal(dryRunFacts("", TAG, checkout()), null);
});

const FEATURE = `${TAG}\nFeature: A\n  Scenario: One\n    Given x\n`;
const source = (uri: string, data: string) => JSON.stringify({ source: { uri, data, mediaType: "text/x.cucumber.gherkin+plain" } });
/** What the brief holds of a dry run whose report names `uri` and `steps`, with the feature's text when it has one. */
const from = (c: Checkout, uri: string, steps: string[], text?: string) => {
  const facts = dryRunFacts(`${text === undefined ? "" : `${source(uri, text)}\n`}${report([{ uri, name: "One", tags: [TAG], steps: { y: false } }], steps)}`, TAG, c)!;
  return { scenario: facts.read[0]!.path, steps: facts.stepFiles };
};

test("a report written from a subfolder gives paths from the checkout's root, at any depth and for files outside that folder", () => {
  const web = { "web/features/a.feature": FEATURE };
  const got = { scenario: "web/features/a.feature", steps: ["web/features/steps/a.ts"] };
  assert.deepEqual(from(checkout(got.steps, web), "features/a.feature", ["features/steps/a.ts"], FEATURE), got);
  assert.deepEqual(from(checkout(got.steps, web), "features/a.feature", ["features/steps/a.ts"]), got, "a report with no feature text");
  assert.deepEqual(from(checkout(got.steps, web), "features\\a.feature", ["features\\steps\\a.ts"], FEATURE), got, "a report from Windows");
  assert.deepEqual(from(checkout(got.steps, web), "/repo/web/features/a.feature", ["/repo/web/features/steps/a.ts"], FEATURE), got, "absolute paths");
  assert.deepEqual(from(checkout(["apps/web/steps/a.ts"], { "apps/web/a.feature": FEATURE }), "a.feature", ["steps/a.ts"], FEATURE),
    { scenario: "apps/web/a.feature", steps: ["apps/web/steps/a.ts"] });
  // The features sit beside the folder cucumber runs in, and a shared step file does too.
  assert.deepEqual(from(checkout(["api/x.ts", "e2e/steps/a.ts", "shared/b.ts"], { "features/a.feature": FEATURE }), "../features/a.feature", ["steps/a.ts", "../shared/b.ts", "../../outside.ts"], FEATURE),
    { scenario: "features/a.feature", steps: ["e2e/steps/a.ts", "shared/b.ts"] });
});

test("where two folders hold the report's paths, the feature's text, then its step files, then the report's place tell which one cucumber ran in", () => {
  const other = FEATURE.replace("One", "Another");
  const both = ["api/features/steps/a.ts", "web/features/steps/a.ts"];
  const web = { scenario: "web/features/a.feature", steps: ["web/features/steps/a.ts"] };
  const steps = ["features/steps/a.ts"];
  assert.deepEqual(from(checkout([...both, ...steps], { "features/a.feature": other, "web/features/a.feature": FEATURE }), "features/a.feature", steps, FEATURE), web);
  assert.deepEqual(from(checkout(web.steps, { "api/features/a.feature": FEATURE, "web/features/a.feature": FEATURE }), "features/a.feature", steps, FEATURE), web);
  assert.deepEqual(from(checkout(both, { "api/features/a.feature": FEATURE, "web/features/a.feature": FEATURE }, "web/reports/bdd.ndjson"), "features/a.feature", steps, FEATURE), web);
  // A run at the root stays there, though a subfolder holds files of the same paths.
  assert.deepEqual(from(checkout([...steps, ...both], { "features/a.feature": FEATURE, "web/features/a.feature": other }), "features/a.feature", steps, FEATURE),
    { scenario: "features/a.feature", steps });
});

test("a real cucumber-js dry run in a subfolder gives a brief that names the step file by its path and leaves no scenario out", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "red-brief-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const modules = join(import.meta.dirname, "../../node_modules");
  mkdirSync(join(dir, "web/features/steps"), { recursive: true });
  symlinkSync(modules, join(dir, "web/node_modules"));
  writeFileSync(join(dir, ".gitignore"), "node_modules\nreports\n");
  writeFileSync(join(dir, "web/features/a.feature"), FEATURE.replace("Given x", "Given x\n    And y"));
  writeFileSync(join(dir, "web/features/steps/a.cjs"), 'require("@cucumber/cucumber").Given("x", () => {});\n');
  mkdirSync(join(dir, "web/reports"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync(process.execPath, [join(modules, "@cucumber/cucumber/bin/cucumber.js"), "--dry-run", "--tags", TAG, "--require", "features/steps/*.cjs", "--format", "message:reports/bdd.ndjson"], { cwd: join(dir, "web"), stdio: "pipe" });
  const features = new Map([["web/features/a.feature", readFileSync(join(dir, "web/features/a.feature"), "utf8")]]);
  const facts = dryRunFacts(readFileSync(join(dir, "web/reports/bdd.ndjson"), "utf8"), TAG, { dir, features, files: await checkoutFiles(dir), report: "web/reports/bdd.ndjson" })!;
  const b = redBrief({ scenarios: scenariosTagged(features, TAG), dry: facts, command: "npm --prefix web run bdd" });
  assert.match(b, /^- `web\/features\/steps\/a\.cjs`$/m);
  assert.match(b, /^- `y`$/m);
  assert.doesNotMatch(b, /leaves out/);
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
