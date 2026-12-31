// Step definitions for features/pbi-1078-local-scenarios-steps-checked-in-ci.feature: every step of every @local
// scenario matches one definition, and the suite CI runs fails when one doesn't.
//
// The contract these steps set up, which the code reads:
// - The @local step check is the unit test LOCAL_STEP_CHECK. It belongs to the suite CI runs when a step of a job in
//   .github/workflows/ci.yml runs `npm test`, and one of the patterns package.json's `test` script gives `node --test`
//   matches the file. Without that, each scenario fails on its first Then, which says what is missing.
// - It checks the tree it runs in: the features/ of its working directory, which is the scratch
//   copy here. It runs none of the @local scenarios' steps.
// - It takes every scenario that is @local through its own tag or its feature's.
// - When it fails, its output names each ambiguous step on a line that says "ambiguous", with the files that define it
//   on that line or on the lines after it, before the next blank line. It names each undefined step on a line that says
//   "undefined", with every scenario that uses it on that line or in the same block of lines with no blank one.
//
// "A scratch copy of the code" is PBI 390's scratchRepo: the checkout without .git, with its node_modules linked. The
// check runs there alone, with `node --test` and the spec reporter, as a nested run of this scenario in one of the
// suite's nested-run slots, since it loads every step file.
//
// "A dry run covers every scenario tagged @local in this checkout" is cucumber-js itself, through the shared helper, and
// not the @local step check, so it says what the checkout holds whatever the check does. It loads every step file, not
// only those the helper would choose. It runs no step and no hook, so it changes nothing in the checkout.
import { Given, Then, When } from "@cucumber/cucumber";
import type { Envelope } from "@cucumber/messages";
import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { parse } from "yaml";
import { ambiguousSteps, undefinedSteps, type StepEnvelope } from "../../src/bdd/ambiguous-steps.ts";
import { nestedRunToEnd } from "../../src/bdd/nested-run.ts";
import { startNestedRun } from "../../src/bdd/nested-runs.ts";
import { GROUPS } from "../../src/core/process-group.ts";
import { inNestedSlot } from "../support/nested-runs.ts";
import { cleanEnv, scratchRepo } from "./pbi-390.steps.ts";

const repo = process.cwd();
/** The unit test that checks the steps of the @local scenarios. */
const LOCAL_STEP_CHECK = "src/bdd/local-steps.test.ts";
const SCRATCH_FEATURE = "features/scratch-local.feature";
const RUN_LIMIT_MS = 10 * 60_000;
/** Room for a run and for its wait for a nested-run slot. */
const nested = { timeout: 60 * 60_000 };
const copying = { timeout: 5 * 60_000 };

type Ctx = {
  dir?: string;
  /** The dry run's messages, and what it printed. */
  dry?: { envelopes: Envelope[]; out: string };
  /** The step the failure named as ambiguous, which "that step" means. */
  ambiguous?: string;
  /** Why the check isn't part of the suite CI runs, or how it ended there. */
  check?: { missing: string } | { status: number | null; out: string };
};

function ctx(world: object): Ctx {
  const w = world as { pbi1078?: Ctx };
  return (w.pbi1078 ??= {});
}

function scratch(world: object): string {
  const { dir } = ctx(world);
  assert.ok(dir, "no scratch copy of the code was made");
  return dir;
}

const tail = (out: string) => out.split("\n").slice(-60).join("\n");
const featureFiles = (root: string) => globSync("features/**/*.feature", { cwd: root }).map((f) => f.split(sep).join("/")).sort();

// ---- the dry run of this checkout ----

When("a dry run covers every scenario tagged @local in this checkout", nested, async function () {
  const r = await nestedRunToEnd({
    cwd: repo,
    paths: ["features/**/*.feature"],
    args: ["--dry-run", "--tags", "@local", "--parallel", "0"],
    imports: ["features/steps/**/*.ts"],
    env: cleanEnv(null),
    timeoutMs: RUN_LIMIT_MS,
  });
  ctx(this).dry = { envelopes: r.report.split("\n").filter(Boolean).map((l) => JSON.parse(l) as Envelope), out: r.out };
});

function dryRun(world: object) {
  const { dry } = ctx(world);
  assert.ok(dry, "no dry run was made");
  assert.ok(dry.envelopes.some((e) => e.testRunFinished), `the dry run never finished:\n${tail(dry.out)}`);
  return dry;
}

Then("the dry run lists at least one scenario, and leaves out none that is tagged @local", function () {
  const { envelopes, out } = dryRun(this);
  const read = new Set(envelopes.flatMap((e) => (e.gherkinDocument?.uri ? [e.gherkinDocument.uri.split(sep).join("/")] : [])));
  assert.deepEqual(featureFiles(repo).filter((f) => !read.has(f)), [], "the dry run didn't read these feature files");
  const covered = new Set(envelopes.flatMap((e) => (e.testCase ? [e.testCase.pickleId] : [])));
  assert.ok(covered.size > 0, `the dry run lists no scenario:\n${tail(out)}`);
  // A pickle's tags hold its feature's and its rule's too.
  const left = envelopes.flatMap((e) => (e.pickle && e.pickle.tags.some((t) => t.name === "@local") && !covered.has(e.pickle.id) ? [`${e.pickle.uri}: ${e.pickle.name}`] : []));
  assert.deepEqual(left, [], "the dry run left out these @local scenarios");
});

Then("the dry run reports no undefined step", function () {
  const found = undefinedSteps(dryRun(this).envelopes as StepEnvelope[]);
  assert.deepEqual(found.map((s) => `"${s.text}", used in ${s.usedIn.join(", ")}`), [], "the dry run reports undefined steps");
});

Then("the dry run reports no ambiguous step", function () {
  const found = ambiguousSteps(dryRun(this).envelopes as StepEnvelope[]);
  assert.deepEqual(found.map((s) => `"${s.text}", defined at ${s.definitions.map((d) => d.at).join(" and ")}`), [], "the dry run reports ambiguous steps");
});

// ---- the scratch copy ----

function copy(world: object): string {
  const c = ctx(world);
  assert.ok(!c.dir, "the scratch copy was made twice");
  c.dir = scratchRepo(world);
  return c.dir;
}

/** Makes a scratch copy with one more feature file, holding the scenarios `names`, each with the one step `step`. */
function copyWith(world: object, names: string[], step: string, tagged: "scenario" | "feature" = "scenario"): void {
  const dir = copy(world);
  const uses = featureFiles(dir).filter((f) =>
    readFileSync(join(dir, f), "utf8").split("\n").some((l) => /^\s*(?:Given|When|Then|And|But|\*)\s+(.*?)\s*$/.exec(l)?.[1] === step));
  assert.deepEqual(uses, [], `these feature files use the step "${step}" already`);
  assert.ok(!existsSync(join(dir, SCRATCH_FEATURE)), `the checkout has a ${SCRATCH_FEATURE} of its own`);
  const lines = [
    ...(tagged === "feature" ? ["@local"] : []),
    "Feature: The scratch copy's office plant",
    ...names.flatMap((name) => ["", ...(tagged === "scenario" ? ["  @local"] : []), `  Scenario: ${name}`, `    Given ${step}`]),
    "",
  ];
  writeFileSync(join(dir, SCRATCH_FEATURE), lines.join("\n"));
}

/** Writes the step file `file` in the scratch copy, whose one definition is `expression`. */
function define(world: object, file: string, expression: string): void {
  const path = join(scratch(world), file);
  assert.ok(!existsSync(path), `the scratch copy has a ${file} already`);
  writeFileSync(path, `import { Given } from "@cucumber/cucumber";\n\nGiven(${JSON.stringify(expression)}, function () {});\n`);
}

Given("a scratch copy of the code whose @local scenarios are left as they are", copying, function () {
  copy(this);
});

Given("a scratch copy of the code with one more @local scenario, whose step {string} no other scenario uses", copying, function (step: string) {
  copyWith(this, ["The office plant is watered"], step);
});

Given("a scratch copy of the code with one more @local scenario, {string}, whose step {string} has no definition", copying, function (name: string, step: string) {
  copyWith(this, [name], step);
});

Given("a scratch copy of the code with one more feature tagged @local, whose untagged scenario {string} has the step {string} with no definition", copying, function (name: string, step: string) {
  copyWith(this, [name], step, "feature");
});

Given("a scratch copy of the code with two more @local scenarios, {string} and {string}, which both use the step {string} with no definition", copying, function (a: string, b: string, step: string) {
  copyWith(this, [a, b], step);
});

Given("in the scratch copy the step files {string} and {string} each define {string}", function (a: string, b: string, step: string) {
  define(this, a, step);
  define(this, b, step);
});

Given("in the scratch copy the step file {string} defines {string}", function (file: string, step: string) {
  define(this, file, step);
});

// ---- the @local step check ----

/** Why LOCAL_STEP_CHECK isn't part of the suite CI runs in the tree `dir`, or undefined when it is. */
function missingFromCi(dir: string): string | undefined {
  if (!existsSync(join(dir, LOCAL_STEP_CHECK))) return `there is no ${LOCAL_STEP_CHECK}`;
  const ci = parse(readFileSync(join(dir, ".github/workflows/ci.yml"), "utf8")) as { jobs?: Record<string, { steps?: { run?: string }[] }> };
  const runs = Object.values(ci.jobs ?? {}).flatMap((j) => j.steps ?? []).map((s) => s.run?.trim());
  if (!runs.includes("npm test")) return "no step of ci.yml runs `npm test`";
  const { scripts } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { scripts?: Record<string, string> };
  const args = /\bnode --test\s+([^&|;]*)/.exec(scripts?.test ?? "")?.[1] ?? "";
  const patterns = args.split(/\s+/).map((a) => a.replace(/^["']|["']$/g, "")).filter((a) => a && !a.startsWith("-"));
  const files = patterns.flatMap((p) => globSync(p, { cwd: dir })).map((f) => f.split(sep).join("/"));
  return files.includes(LOCAL_STEP_CHECK) ? undefined : `\`npm test\` doesn't run ${LOCAL_STEP_CHECK}`;
}

When("the @local step check runs in the scratch copy as part of the suite CI runs", nested, async function () {
  const c = ctx(this);
  const dir = scratch(this);
  const missing = missingFromCi(dir);
  // Recorded, not thrown: the Thens say that CI runs no such check.
  if (missing) {
    c.check = { missing };
    return;
  }
  const env: NodeJS.ProcessEnv = { ...cleanEnv(null), FORCE_COLOR: "0", NO_COLOR: "1" };
  delete env.NODE_TEST_CONTEXT;
  c.check = await inNestedSlot(async () => {
    const run = startNestedRun({
      command: process.execPath,
      args: ["--test", "--test-reporter=spec", LOCAL_STEP_CHECK],
      cwd: dir,
      env,
      detached: GROUPS,
    });
    let stopped = false;
    const timer = setTimeout(() => {
      stopped = true;
      run.kill("SIGKILL", { group: true });
    }, RUN_LIMIT_MS);
    try {
      const { code, out } = await run.ended;
      if (stopped) throw new Error(`the @local step check was still running after ${RUN_LIMIT_MS / 60_000} minutes, so it was killed:\n${tail(out)}`);
      return { status: code, out };
    } finally {
      clearTimeout(timer);
    }
  });
});

/** How the @local step check ended, once it's known to be part of the suite CI runs. */
function checked(world: object): { status: number | null; out: string } {
  const { check } = ctx(world);
  assert.ok(check, "the @local step check was never run");
  if ("missing" in check) assert.fail(`the suite CI runs includes no @local step check: ${check.missing}`);
  return check;
}

/** A count of the spec reporter's summary, such as "ℹ pass 1". */
const count = (out: string, what: "pass" | "fail" | "skipped" | "todo") => Number(new RegExp(`^\\S+ ${what} (\\d+)$`, "m").exec(out)?.[1] ?? NaN);

Then("the suite CI runs includes an @local step check", function () {
  checked(this);
});

Then("the @local step check passes", function () {
  const { status, out } = checked(this);
  assert.equal(status, 0, `the @local step check failed:\n${tail(out)}`);
  assert.ok(count(out, "pass") > 0, `no test of the @local step check passed:\n${tail(out)}`);
  assert.deepEqual([count(out, "skipped"), count(out, "todo")], [0, 0], `the @local step check left tests out:\n${tail(out)}`);
});

Then("the @local step check fails", function () {
  const { status, out } = checked(this);
  assert.notEqual(status, 0, `the @local step check passed:\n${tail(out)}`);
  assert.ok(count(out, "fail") > 0, `no test of the @local step check failed:\n${tail(out)}`);
});

/** The blocks of the output, lines with no blank line between them, with a line that names `step` as `kind`. */
function blocks(out: string, kind: "ambiguous" | "undefined", step: string): string[] {
  const names = (line: string) => line.toLowerCase().includes(kind) && line.includes(step);
  return out.split(/\n\s*\n/).filter((b) => b.split("\n").some(names));
}

Then("the failure names the step {string} as ambiguous", function (step: string) {
  const { out } = checked(this);
  ctx(this).ambiguous = step;
  assert.ok(blocks(out, "ambiguous", step).length > 0, `the failure doesn't name "${step}" as ambiguous:\n${tail(out)}`);
});

Then("the failure names both {string} and {string} for that step", function (a: string, b: string) {
  const { out } = checked(this);
  const step = ctx(this).ambiguous;
  assert.ok(step, "no step was named as ambiguous before this one");
  assert.ok(blocks(out, "ambiguous", step).some((x) => x.includes(a) && x.includes(b)), `the failure doesn't name both "${a}" and "${b}" for "${step}":\n${tail(out)}`);
});

Then("the failure names the scenario {string} with the undefined step {string}", function (name: string, step: string) {
  const { out } = checked(this);
  assert.ok(blocks(out, "undefined", step).some((x) => x.includes(name)), `the failure doesn't name the scenario "${name}" with the undefined step "${step}":\n${tail(out)}`);
});
