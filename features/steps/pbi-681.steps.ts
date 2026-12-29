// Step definitions for features/pbi-681-nested-runs-load-only-what-they-run.feature.
//
// The shared helper is src/bdd/nested-run.ts: nestedRun starts a nested run, and WITHOUT_HELPER lists by name the
// places that start one without it, each with its reason. The check on repeats is src/bdd/repeats.ts's findRepeats.
//
// @ac-1 and @ac-2 work in a scratch copy of the repo (PBI 390's scratchRepo), so the suite's own step files and support
// code are there beside the practice files. The practice feature is features/pbi-9681-practice-kettle.feature, and its
// practice step files are features/steps/pbi-9682.steps.ts and pbi-9683.steps.ts, named for other items than the
// feature, so a helper can't find them by the feature's name. Its steps all speak of "the practice kettle of #681", so
// no step of the suite's matches them.
//
// What a nested run loaded: before the run, every .ts file under the scratch copy's features/support and features/steps
// gets one line put at its top that, when the module loads in a run whose environment names a file in PBI681_LOADED,
// appends the module's URL to that file. So the test reads what the run loaded whichever way the helper starts it, in
// one process or in workers, so long as it hands on the environment it's given. Only the helper's run is given it.
//
// "A run that loads them all" is `npm run bdd -- <the practice feature>` in the same scratch copy, which loads every
// file under features/support and features/steps. So this file starts a nested run without the helper, to check the
// helper against `npm run bdd` itself, and belongs on the helper's list. It takes one of the suite's nested-run slots
// (features/support/nested-runs.ts); the helper's run takes none here, as the helper may take one itself.
//
// @ac-3 reads the suite's step files as text, with their comments taken out. A file is a place that starts a nested run
// when its code starts cucumber-js through its bin, `npx cucumber-js`, `npm run bdd` or `npm run bdd:repeat`
// (NAMED_WAYS), or some other way: cucumber-js's own API, the scripts behind npm run bdd, or the main of
// src/bdd/run.ts or src/bdd/repeat.ts (OTHER_WAYS). Step texts that quote `npm run bdd` start nothing, so a string
// counts only as a command or its arguments.
// A file is a place too when it calls a function another step file exports that starts one, however many calls down,
// such as PBI 390's runInScratch or PBI 376's repeat: placesIn follows each file's top-level functions and its imports
// from other step files until no more are found.
//
// @ac-4's practice features are text only: the check reads text and starts no run. The suite it checks them against is
// every feature file under features/, the repo's own.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { nestedRun, WITHOUT_HELPER, type NestedRun, type WithoutHelper } from "../../src/bdd/nested-run.ts";
import { AstBuilder, GherkinClassicTokenMatcher, Parser } from "@cucumber/gherkin";
import { IdGenerator } from "@cucumber/messages";
import { findRepeats, type FeatureText, type Repeat } from "../../src/bdd/repeats.ts";
import { inNestedSlot } from "../support/nested-runs.ts";
import { cleanEnv, run, scratchRepo } from "./pbi-390.steps.ts";

const repo = process.cwd();
const RUN_LIMIT_MS = 10 * 60_000;
const nested = { timeout: RUN_LIMIT_MS + 60_000 };
const copying = { timeout: 120_000 };

const PRACTICE_FEATURE = "features/pbi-9681-practice-kettle.feature";
const STEPS_A = "features/steps/pbi-9682.steps.ts";
const STEPS_B = "features/steps/pbi-9683.steps.ts";
const LOADED = "PBI681_LOADED";
const MARK = "/* pbi-681 load record */";

type Kind = "three" | "values" | "undefined";
type Outcome = { run?: NestedRun; error?: string; loaded: string[] };
type Full = { status: number | null; out: string; report: string };

type Practice = { kind: "scenario" | "outline"; name: string; tags: string[]; steps: string[]; times?: number; extra?: string };
type Checked = { repeats?: Repeat[]; error?: string };

type Ctx = {
  dir?: string;
  kind?: Kind;
  /** The practice step files the scenario wrote, relative to the scratch copy. */
  stepFiles: string[];
  helper?: Outcome;
  full?: Full;
  places?: Place[];
  listed?: { list?: WithoutHelper[]; error?: string };
  suite?: FeatureText[];
  practice?: Practice;
  checked?: Checked;
};

function ctx(world: object): Ctx {
  const w = world as { pbi681?: Ctx };
  w.pbi681 ??= { stepFiles: [] };
  return w.pbi681;
}

const tail = (out: string, n = 30) => out.split("\n").slice(-n).join("\n");
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---- reading a Cucumber Messages report ----

const RANK = ["UNKNOWN", "PASSED", "SKIPPED", "PENDING", "UNDEFINED", "AMBIGUOUS", "FAILED"];

/** Each scenario's result in an ndjson report, by name: its worst step status in its last attempt. */
export function scenarioResults(ndjson: string): Map<string, string> {
  const pickles = new Map<string, string>();
  const cases = new Map<string, string>();
  const started = new Map<string, { testCaseId: string; attempt: number }>();
  const worst = new Map<string, string>();
  for (const line of ndjson.split("\n")) {
    if (!line.trim()) continue;
    const e = JSON.parse(line);
    if (e.pickle) pickles.set(e.pickle.id, e.pickle.name);
    if (e.testCase) cases.set(e.testCase.id, e.testCase.pickleId);
    if (e.testCaseStarted) started.set(e.testCaseStarted.id, { testCaseId: e.testCaseStarted.testCaseId, attempt: e.testCaseStarted.attempt ?? 0 });
    if (e.testStepFinished) {
      const id = e.testStepFinished.testCaseStartedId;
      const status = e.testStepFinished.testStepResult.status as string;
      const was = worst.get(id) ?? "UNKNOWN";
      if (RANK.indexOf(status) > RANK.indexOf(was)) worst.set(id, status);
    }
  }
  const last = new Map<string, { attempt: number; status: string }>();
  for (const [id, s] of started) {
    const name = pickles.get(cases.get(s.testCaseId) ?? "") ?? `(unknown pickle of ${s.testCaseId})`;
    const prev = last.get(name);
    if (!prev || s.attempt >= prev.attempt) last.set(name, { attempt: s.attempt, status: worst.get(id) ?? "PASSED" });
  }
  return new Map([...last].map(([name, v]) => [name, v.status]));
}

// ---- practice files in a scratch copy ----

const KETTLE_A = `import { Given, When } from "@cucumber/cucumber";

Given("the practice kettle of #681 is filled", function () {
  this.pbi681Kettle = { filled: true, on: false };
});

When("the practice kettle of #681 is switched on", function () {
  this.pbi681Kettle.on = true;
});

When("the practice kettle of #681 is switched off", function () {
  this.pbi681Kettle.on = false;
});
`;

const KETTLE_B = `import { Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";

Then("the practice kettle of #681 boils", function () {
  assert.ok(this.pbi681Kettle?.on, "the practice kettle isn't on");
});

Then("the practice kettle of #681 sings", function () {
  assert.fail("the practice kettle of #681 never sings");
});

Then("the practice kettle of #681 stays cold", function () {
  assert.equal(this.pbi681Kettle?.on, false, "the practice kettle is on");
});
`;

const THREE = `Feature: The practice kettle of #681

  Scenario: The practice kettle boils
    Given the practice kettle of #681 is filled
    When the practice kettle of #681 is switched on
    Then the practice kettle of #681 boils

  Scenario: The practice kettle sings
    Given the practice kettle of #681 is filled
    When the practice kettle of #681 is switched on
    Then the practice kettle of #681 sings

  Scenario: The practice kettle stays cold
    Given the practice kettle of #681 is filled
    When the practice kettle of #681 is switched off
    Then the practice kettle of #681 stays cold
`;

const VALUES = `Feature: The practice kettle of #681 with values

  Scenario: The practice kettle pours the cups it holds
    Given the practice kettle of #681 holds 3 cups
    When the practice kettle of #681 named "Brew" is switched on
    Then the practice kettle of #681 named "Brew" pours 3 cups

  Scenario: The practice kettle pours one cup
    Given the practice kettle of #681 holds 1 cups
    When the practice kettle of #681 named "Small brew" is switched on
    Then the practice kettle of #681 named "Small brew" pours 1 cups
`;

const VALUES_A = `import { Given, When } from "@cucumber/cucumber";

Given("the practice kettle of #681 holds {int} cups", function (cups) {
  this.pbi681Kettle = { cups };
});

When("the practice kettle of #681 named {string} is switched on", function (name) {
  this.pbi681Kettle.name = name;
});
`;

const VALUES_B = `import { Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";

Then("the practice kettle of #681 named {string} pours {int} cups", function (name, cups) {
  assert.equal(this.pbi681Kettle?.name, name);
  assert.equal(this.pbi681Kettle?.cups, cups);
});
`;

const UNDEFINED_A = `import { Given, Then } from "@cucumber/cucumber";

Given("the practice kettle of #681 is filled", function () {
  this.pbi681Kettle = { filled: true };
});

Then("the practice kettle of #681 boils", function () {});
`;

function scratch(world: object): string {
  const c = ctx(world);
  c.dir ??= scratchRepo(world);
  return c.dir;
}

function needScratch(world: object): string {
  const dir = ctx(world).dir;
  assert.ok(dir, "no scratch copy of the repo was made");
  return dir;
}

function write(dir: string, path: string, text: string): void {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), text);
  assert.equal(readFileSync(join(dir, path), "utf8"), text, `${path} in the scratch copy doesn't hold what was written`);
}

const filesUnder = (root: string): string[] =>
  existsSync(root) ? readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => statSync(join(root, f)).isFile()).map((f) => join(root, f)) : [];

/** Puts the load record line at the top of every .ts file under the scratch copy's features/support and features/steps. */
function instrument(dir: string): void {
  for (const sub of ["features/support", "features/steps"]) {
    for (const file of filesUnder(join(dir, sub)).filter((f) => f.endsWith(".ts"))) {
      const text = readFileSync(file, "utf8");
      if (text.startsWith(MARK)) continue;
      const line = `${MARK} import { appendFileSync as pbi681Record } from "node:fs"; if (process.env.${LOADED}) pbi681Record(process.env.${LOADED}, import.meta.url + "\\n");\n`;
      writeFileSync(file, line + text);
    }
  }
}

function helper(world: object): Outcome {
  const h = ctx(world).helper;
  assert.ok(h, "no step started a nested run through the shared helper");
  assert.ok(h.run, `the shared helper started no nested run: ${h.error}`);
  return h;
}

/** The files the helper's run loaded under `sub`, relative to the scratch copy. */
function loadedUnder(world: object, sub: string): string[] {
  return helper(world).loaded.filter((f) => f === sub || f.startsWith(sub + "/"));
}

// ---- @ac-1 and @ac-2 Givens ----

Given("a practice feature with three scenarios, one that passes, one that fails on its last step and one that passes", copying, function () {
  write(scratch(this), PRACTICE_FEATURE, THREE);
  ctx(this).kind = "three";
  assert.ok(existsSync(join(needScratch(this), PRACTICE_FEATURE)), `the scratch copy has no ${PRACTICE_FEATURE}`);
});

Given("a practice feature whose steps carry a number and a quoted name", copying, function () {
  write(scratch(this), PRACTICE_FEATURE, VALUES);
  ctx(this).kind = "values";
  assert.ok(existsSync(join(needScratch(this), PRACTICE_FEATURE)), `the scratch copy has no ${PRACTICE_FEATURE}`);
});

Given("its steps are defined across two practice step files, named for other items than the feature", function () {
  const c = ctx(this);
  const dir = needScratch(this);
  assert.ok(c.kind === "three" || c.kind === "values", "no practice feature with two practice step files was written");
  write(dir, STEPS_A, c.kind === "three" ? KETTLE_A : VALUES_A);
  write(dir, STEPS_B, c.kind === "three" ? KETTLE_B : VALUES_B);
  c.stepFiles = [STEPS_A, STEPS_B];
});

Given("the suite's own step files are there beside them", function () {
  const dir = needScratch(this);
  const own = readdirSync(join(repo, "features", "steps")).filter((f) => f.endsWith(".ts"));
  const missing = own.filter((f) => !existsSync(join(dir, "features", "steps", f)));
  assert.ok(own.length > 100, `the repo has only ${own.length} step files`);
  assert.deepEqual(missing, [], "the scratch copy lacks some of the suite's step files");
});

Given(
  "a practice feature with one scenario whose steps a practice step file defines, apart from the step {string}",
  copying,
  function (step: string) {
    const dir = scratch(this);
    const c = ctx(this);
    const feature = [
      "Feature: The practice kettle of #681 meets a song",
      "",
      "  Scenario: The practice kettle meets a song nobody wrote",
      "    Given the practice kettle of #681 is filled",
      `    ${step}`,
      "    Then the practice kettle of #681 boils",
      "",
    ].join("\n");
    write(dir, PRACTICE_FEATURE, feature);
    write(dir, STEPS_A, UNDEFINED_A);
    c.kind = "undefined";
    c.stepFiles = [STEPS_A];
  },
);

Given("no step file defines {string}", function (step: string) {
  const dir = needScratch(this);
  const text = step.replace(/^(Given|When|Then|And|But)\s+/, "");
  const defining = filesUnder(join(dir, "features", "steps")).filter((f) => readFileSync(f, "utf8").includes(text));
  assert.deepEqual(defining.map((f) => relative(dir, f)), [], `a step file names "${text}"`);
});

// ---- @ac-1 and @ac-2 Whens ----

When("a step starts a nested run of the practice feature through the shared helper", nested, async function () {
  const c = ctx(this);
  const dir = needScratch(this);
  instrument(dir);
  const record = join(dir, "pbi681-loaded.txt");
  rmSync(record, { force: true });
  rmSync(join(dir, "reports", "bdd.ndjson"), { force: true });
  const env = { ...cleanEnv("1"), [LOADED]: record };
  const outcome: Outcome = { loaded: [] };
  try {
    outcome.run = await nestedRun({ cwd: dir, paths: [PRACTICE_FEATURE], env, timeoutMs: RUN_LIMIT_MS });
  } catch (e) {
    outcome.error = message(e);
  }
  const root = realpathSync(dir);
  const urls = existsSync(record) ? readFileSync(record, "utf8").split("\n").filter(Boolean) : [];
  outcome.loaded = [...new Set(urls.map((u) => relative(root, realpathSync(fileURLToPath(u))).split(sep).join("/")))].sort();
  c.helper = outcome;
});

When("the practice feature is also run with every file under features\\/steps loaded", nested, async function () {
  const dir = needScratch(this);
  const reportFile = join(dir, "reports", "bdd.ndjson");
  rmSync(reportFile, { force: true });
  const out = await inNestedSlot(() => run("npm", ["run", "bdd", "--", PRACTICE_FEATURE], dir, cleanEnv("1"), RUN_LIMIT_MS));
  const report = existsSync(reportFile) ? readFileSync(reportFile, "utf8") : "";
  assert.ok(report, `the run with every step file loaded wrote no report:\n${tail(out.out)}`);
  ctx(this).full = { status: out.status, out: out.out, report };
});

// ---- @ac-1 and @ac-2 Thens ----

Then("the nested run loaded every file under features\\/support", function () {
  const dir = needScratch(this);
  const support = filesUnder(join(dir, "features", "support"))
    .filter((f) => f.endsWith(".ts"))
    .map((f) => relative(dir, f).split(sep).join("/"))
    .sort();
  const loaded = new Set(loadedUnder(this, "features/support"));
  assert.deepEqual(support.filter((f) => !loaded.has(f)), [], "the nested run didn't load these files under features/support");
});

function loadedPractice(world: object): void {
  const loaded = new Set(loadedUnder(world, "features/steps"));
  const files = ctx(world).stepFiles;
  assert.equal(files.length, 2, "the scenario wrote no two practice step files");
  assert.deepEqual(files.filter((f) => !loaded.has(f)), [], "the nested run didn't load these practice step files");
}

function loadedNoOther(world: object): void {
  const files = new Set(ctx(world).stepFiles);
  const others = loadedUnder(world, "features/steps").filter((f) => !files.has(f));
  assert.deepEqual(others, [], `the nested run loaded ${others.length} other files under features/steps`);
}

Then("it loaded those two practice step files", function () {
  loadedPractice(this);
});

Then("it loaded no other file under features\\/steps", function () {
  loadedNoOther(this);
});

Then("the nested run loaded those two practice step files and no other file under features\\/steps", function () {
  loadedPractice(this);
  loadedNoOther(this);
});

function bothResults(world: object): { mine: Map<string, string>; full: Map<string, string> } {
  const h = helper(world);
  const full = ctx(world).full;
  assert.ok(full, "the practice feature never ran with every step file loaded");
  return { mine: scenarioResults(h.run!.report), full: scenarioResults(full.report) };
}

Then("both runs report the same three scenarios", function () {
  const { mine, full } = bothResults(this);
  assert.equal(full.size, 3, `the run with every step file loaded reports ${full.size} scenarios: ${[...full.keys()].join(", ")}`);
  assert.deepEqual([...mine.keys()].sort(), [...full.keys()].sort(), "the helper's run reports other scenarios than the run with every step file loaded");
});

Then("each scenario has the same result in both runs", function () {
  const { mine, full } = bothResults(this);
  assert.deepEqual(Object.fromEntries(mine), Object.fromEntries(full), "the helper's run and the run with every step file loaded report different results");
  const statuses = [...full.values()].sort();
  assert.deepEqual(statuses, ["FAILED", "PASSED", "PASSED"], "the practice feature's scenarios didn't end one failed and two passed");
});

Then("both runs end with the same exit code", function () {
  const h = helper(this);
  const full = ctx(this).full!;
  assert.equal(h.run!.status, full.status, `the helper's run exited ${h.run!.status} and the run with every step file loaded ${full.status}`);
});

Then("every scenario of the practice feature passed", function () {
  const r = helper(this).run!;
  const results = scenarioResults(r.report);
  assert.equal(results.size, 2, `the nested run reports ${results.size} scenarios:\n${tail(r.out)}`);
  const notPassed = [...results].filter(([, s]) => s !== "PASSED");
  assert.deepEqual(notPassed, [], `these practice scenarios didn't pass:\n${tail(r.out)}`);
  assert.equal(r.status, 0, `the nested run exited ${r.status}`);
});

Then("the nested run fails", function () {
  const r = helper(this).run!;
  assert.ok(!r.stopped, "the nested run was killed at its time limit");
  assert.notEqual(r.status, 0, `the nested run exited 0:\n${tail(r.out)}`);
});

Then("it reports the scenario as undefined, not passed", function () {
  const r = helper(this).run!;
  const results = scenarioResults(r.report);
  assert.deepEqual(Object.fromEntries(results), { "The practice kettle meets a song nobody wrote": "UNDEFINED" }, `the nested run's report:\n${tail(r.out)}`);
});

Then("its output names the step {string} as undefined", function (step: string) {
  const r = helper(this).run!;
  const text = step.replace(/^(Given|When|Then|And|But)\s+/, "");
  assert.ok(r.out.includes(text), `the nested run's output doesn't name the step "${text}":\n${tail(r.out)}`);
  assert.match(r.out, /undefined/i, `the nested run's output doesn't say a step is undefined:\n${tail(r.out)}`);
});

// ---- @ac-3: the places that start a nested run ----

/** The ways the feature names: cucumber-js's bin, `npx cucumber-js`, `npm run bdd` and `npm run bdd:repeat`. */
const NAMED_WAYS: { way: string; re: RegExp }[] = [
  // A string that is the command itself: `npx cucumber-js` or a path to the bin. A bare "cucumber-js" counts only as the
  // program a call starts or the argument npx gets, since elsewhere it's a value compared against, which starts nothing.
  { way: "cucumber-js's bin", re: /(["'`])(?:npx\s+(?:[\w.@/-]*\/)?|[\w.@/-]*\/)cucumber-js(?:\.js)?\1/ },
  { way: "cucumber-js's bin", re: /(?:\b(?:run|exec|execSync|spawn|spawnSync|execFile|execFileSync)\s*\(\s*|["'`]npx["'`]\s*,\s*\[?\s*)(["'`])cucumber-js\1/ },
  { way: "cucumber-js's bin", re: /["'`]npx\s+cucumber-js\s/ },
  { way: "cucumber-js's bin", re: /node_modules\/\.bin\/cucumber-js|@cucumber\/cucumber\/bin/ },
  { way: "cucumber-js's bin", re: /["'`]@cucumber["'`]\s*,\s*["'`]cucumber["'`]\s*,\s*["'`]bin["'`]/ },
  { way: "npm run bdd", re: /["'`]run["'`]\s*,\s*(?:["'`]-[\w-]+["'`]\s*,\s*)*["'`]bdd(?::repeat)?["'`]/ },
  { way: "npm run bdd", re: /\b(?:run|exec|execSync|spawn|spawnSync|execFile|execFileSync)\s*\(\s*["'`](?:npx\s+cucumber-js|npm\s+run\s+bdd)/ },
  // Inside a shell string: at the start of a string a call takes, at a line's start in a script, or after `;`, `&&`,
  // `||`, `|` or `$(`, and followed by its arguments, a redirect or the string's end. Config strings such as
  // `run: npm run bdd` or a setting's value, step texts that quote the command mid-sentence, and messages that name it
  // start nothing, so they don't match.
  { way: "npm run bdd", re: /(?:[(,]\s*["'`]|^[ \t]*|[;&|]\s*|\$\(\s*)npm\s+run\s+(?:-[\w-]+\s+)*bdd(?::repeat)?(?=\s*(?:--|[;&|>"'`]|$))/m },
];

/** Other ways to start cucumber-js: its API, the scripts behind npm run bdd, or the run behind them. */
const OTHER_WAYS: { way: string; re: RegExp }[] = [
  { way: "cucumber-js's API", re: /["']@cucumber\/cucumber\/api["']/ },
  // The scripts' path only where something runs it: the first argument of a call that starts a process, an argument after
  // `node`, `tsx` or `process.execPath` and their flags, or a shell string that runs it. A list of paths whose history is read starts nothing.
  { way: "the scripts behind npm run bdd", re: /\b(?:run|exec|execSync|spawn|spawnSync|execFile|execFileSync)\s*\(\s*["'`](?:\.\/)?scripts\/bdd(?:-repeat)?\.ts["'`\s]/ },
  { way: "the scripts behind npm run bdd", re: /(?:["'`](?:node|tsx|npx\s+tsx)["'`]|process\.execPath)\s*,\s*\[?\s*(?:["'`]-[^"'`]*["'`]\s*,\s*)*["'`](?:\.\/)?scripts\/bdd(?:-repeat)?\.ts["'`]/ },
  { way: "the scripts behind npm run bdd", re: /\b(?:node|tsx)\s+(?:-\S+\s+)*(?:\.\/)?scripts\/bdd(?:-repeat)?\.ts(?=[\s"'`;&|]|$)/m },
  // `npm run coverage` starts scripts/bdd.ts under coverage (src/coverage/run.ts).
  { way: "npm run coverage", re: /["'`]run["'`]\s*,\s*(?:["'`]-[\w-]+["'`]\s*,\s*)*["'`]coverage["'`]/ },
  { way: "src/bdd/run.ts's main", re: /import\s*\{[^}]*\bmain\b[^}]*\}\s*from\s*["'][^"']*src\/bdd\/run\.ts["']/ },
  // The functions of src/bdd/repeat.ts that start cucumber-js. Its exactName, NOTE and notes start nothing.
  { way: "src/bdd/repeat.ts's main", re: /import\s*\{[^}]*\b(?:main|runScenario|countScenarios)\b[^}]*\}\s*from\s*["'][^"']*src\/bdd\/repeat\.ts["']/ },
];

/** `src` with its // and block comments taken out, and its strings and template literals kept. */
export function withoutComments(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    const next = src[i + 1];
    if (ch === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") i++;
    } else if (ch === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? src.length : end + 2;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < src.length && src[j] !== ch) j += src[j] === "\\" ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

type Place = { file: string; named: string[]; other: string[]; through: string[] };

/** `code` with the text inside its strings blanked, so a name a string holds isn't read as a call. */
function withoutStrings(code: string): string {
  return code.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, (s) => s[0] + " ".repeat(s.length - 2) + s[0]);
}

/** A step file read for its top-level functions and what it imports from other step files. */
type Unit = {
  file: string;
  code: string;
  /** Each top-level function or const, by name: its text, and whether the file exports it. */
  decls: Map<string, { text: string; exported: boolean }>;
  /** Each name the file imports from another step file: the file, relative to the repo, and the name it exports. */
  imports: Map<string, { file: string; name: string }>;
};

const DECL = /^(export\s+)?(?:async\s+)?(?:function\s*\*?\s*([\w$]+)|(?:const|let)\s+([\w$]+)\s*[=:])/;

function unitOf(root: string, f: string): Unit {
  const file = relative(root, f).split(sep).join("/");
  const code = withoutComments(readFileSync(f, "utf8"));
  const decls: Unit["decls"] = new Map();
  // A declaration runs from its line at column 0 to the next line at column 0 that starts anything but its own close.
  const lines = code.split("\n");
  let open: { name: string; exported: boolean; from: number } | null = null;
  const close = (to: number) => {
    if (open) decls.set(open.name, { text: lines.slice(open.from, to).join("\n"), exported: open.exported });
    open = null;
  };
  lines.forEach((line, i) => {
    if (!/^[^\s})\]]/.test(line)) return;
    close(i);
    const m = DECL.exec(line);
    if (m) open = { name: (m[2] ?? m[3])!, exported: !!m[1], from: i };
  });
  close(lines.length);
  const imports: Unit["imports"] = new Map();
  for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*["'](\.\.?\/[^"']+\.ts)["']/g)) {
    const target = relative(root, join(dirname(f), m[2]!)).split(sep).join("/");
    for (const part of m[1]!.split(",")) {
      const p = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
      if (p && !/^\s*type\s/.test(part)) imports.set(p[2] ?? p[1]!, { file: target, name: p[1]! });
    }
  }
  return { file, code, decls, imports };
}

const uses = (text: string, name: string) => new RegExp(`(?<![\\w$.])${name.replace(/\$/g, "\\$")}\\b(?!\\s*:)`).test(withoutStrings(text));
const startsDirectly = (text: string) => NAMED_WAYS.some((w) => w.re.test(text)) || OTHER_WAYS.some((w) => w.re.test(text));

/**
 * Each step file under `root`/features/steps whose code starts cucumber-js, and how: in its own code, or through a
 * function another step file exports that starts it, however many calls down (pbi-376's repeat, pbi-390's runInScratch).
 */
export function placesIn(root: string): Place[] {
  const steps = join(root, "features", "steps");
  const units = new Map<string, Unit>();
  for (const f of filesUnder(steps).filter((x) => x.endsWith(".ts")).sort()) {
    const u = unitOf(root, f);
    units.set(u.file, u);
  }
  // The functions that start a run, as "file#name": those whose own text starts one, then, until nothing changes, those
  // that call one, in their own file or through an import.
  const starting = new Set<string>();
  for (const u of units.values()) for (const [name, d] of u.decls) if (startsDirectly(d.text)) starting.add(`${u.file}#${name}`);
  const startsVia = (u: Unit, text: string, self?: string): string[] => {
    const via: string[] = [];
    for (const name of u.decls.keys()) if (name !== self && starting.has(`${u.file}#${name}`) && uses(text, name)) via.push(name);
    for (const [local, from] of u.imports) if (starting.has(`${from.file}#${from.name}`) && uses(text, local)) via.push(`${from.file}'s ${from.name}`);
    return via;
  };
  for (let grew = true; grew; ) {
    grew = false;
    for (const u of units.values()) {
      for (const [name, d] of u.decls) {
        const key = `${u.file}#${name}`;
        if (!starting.has(key) && startsVia(u, d.text, name).length) {
          starting.add(key);
          grew = true;
        }
      }
    }
  }
  const places: Place[] = [];
  for (const u of units.values()) {
    const named = [...new Set(NAMED_WAYS.filter((w) => w.re.test(u.code)).map((w) => w.way))];
    const other = [...new Set(OTHER_WAYS.filter((w) => w.re.test(u.code)).map((w) => w.way))];
    const code = u.code.replace(/import\s*(?:type\s*)?\{[^}]*\}\s*from\s*["'][^"']+["'];?/g, "");
    const through = [...u.imports]
      .filter(([local, from]) => starting.has(`${from.file}#${from.name}`) && uses(code, local))
      .map(([, from]) => `${from.file}'s ${from.name}`);
    if (named.length || other.length || through.length) places.push({ file: u.file, named, other, through });
  }
  return places;
}

const listedFiles = () => new Set(WITHOUT_HELPER.map((w) => w.file));

Given("the suite's step files", function () {
  assert.ok(readdirSync(join(repo, "features", "steps")).some((f) => f.endsWith(".steps.ts")), "the repo has no step files");
});

When("each place that starts a nested run is read", function () {
  const read = filesUnder(join(repo, "features", "steps")).filter((f) => f.endsWith(".ts"));
  assert.ok(read.length > 0, "there is no step file under features/steps to read");
  // An empty list is recorded, not thrown: the Thens say that no place was found.
  ctx(this).places = placesIn(repo);
});

function places(world: object): Place[] {
  const p = ctx(world).places;
  assert.ok(p, "the places that start a nested run were never read");
  assert.ok(p.length > 0, "no step file starts a nested run, so the check finds nothing at all");
  return p;
}

Then("each one starts it through the shared helper, unless the helper's own file lists it by name", function () {
  const listed = listedFiles();
  const unlisted = places(this).filter((p) => (p.named.length || p.through.length) && !listed.has(p.file));
  assert.deepEqual(
    unlisted.map((p) => `${p.file} (${[...p.named, ...p.through.map((t) => `through ${t}`)].join(", ")})`),
    [],
    `${unlisted.length} step files start a nested run without the shared helper and aren't on src/bdd/nested-run.ts's list`,
  );
});

Then("no place is left that starts cucumber-js some other way without being on that list", function () {
  const listed = listedFiles();
  const unlisted = places(this).filter((p) => p.other.length && !listed.has(p.file));
  assert.deepEqual(
    unlisted.map((p) => `${p.file} (${p.other.join(", ")})`),
    [],
    `${unlisted.length} step files start cucumber-js some other way and aren't on src/bdd/nested-run.ts's list`,
  );
});

Given("the shared helper's own file", function () {
  assert.ok(existsSync(join(repo, "src", "bdd", "nested-run.ts")), "there is no src/bdd/nested-run.ts");
});

When("its list of places that start a nested run without the helper is read", function () {
  const c = ctx(this);
  assert.ok(Array.isArray(WITHOUT_HELPER), "src/bdd/nested-run.ts's WITHOUT_HELPER isn't a list");
  assert.match(readFileSync(join(repo, "src", "bdd", "nested-run.ts"), "utf8"), /export const WITHOUT_HELPER\b/, "src/bdd/nested-run.ts doesn't export WITHOUT_HELPER");
  // An empty list is recorded, not thrown: the Thens say the list is missing.
  c.listed = WITHOUT_HELPER.length ? { list: WITHOUT_HELPER } : { error: "src/bdd/nested-run.ts lists no place that starts a nested run without the helper" };
});

function listed(world: object): WithoutHelper[] {
  const l = ctx(world).listed;
  assert.ok(l, "the helper's list was never read");
  assert.ok(l.list, l.error ?? "the helper's list was never read");
  return l.list;
}

Then("each place on it is a step file in features\\/steps that starts a nested run", function () {
  const list = listed(this);
  const starting = new Set(placesIn(repo).map((p) => p.file));
  const wrong = list.filter((w) => !w.file.startsWith("features/steps/") || !existsSync(join(repo, w.file)) || !starting.has(w.file));
  assert.deepEqual(wrong.map((w) => w.file), [], "these places on the helper's list aren't step files in features/steps that start a nested run");
});

Then("each place on it gives a reason, such as a step that checks `npm run bdd` itself", function () {
  const list = listed(this);
  const bare = list.filter((w) => typeof w.reason !== "string" || w.reason.trim().split(/\s+/).length < 3);
  assert.deepEqual(bare.map((w) => w.file), [], "these places on the helper's list give no reason");
});

// ---- @ac-4: the check on repeats ----

/** The suite's feature files, every .feature directly under features/. */
function suiteFeatures(): FeatureText[] {
  return readdirSync(join(repo, "features"))
    .filter((f) => f.endsWith(".feature"))
    .sort()
    .map((f) => ({ uri: `features/${f}`, text: readFileSync(join(repo, "features", f), "utf8") }));
}

const PRACTICE_REPEATS = "features/pbi-9681-practice-repeats.feature";

function practiceText(p: Practice, partial = false): string {
  const lines = ["Feature: Practice repeats for #681", ""];
  if (p.tags.length) lines.push(`  ${p.tags.join(" ")}`);
  lines.push(`  ${p.kind === "outline" ? "Scenario Outline" : "Scenario"}: ${p.name}`);
  for (const s of p.steps) lines.push(`    ${s}`);
  if (p.kind === "outline" && !(partial && p.times === undefined)) {
    assert.ok(p.times !== undefined, "the practice outline has no example row");
    lines.push("", "    Examples:", "      | times |", `      | ${p.times} |`);
  }
  if (p.extra) lines.push("", `  Scenario: ${p.extra}`, "    Given the practice kettle of #681 is filled", "    Then the practice kettle of #681 boils");
  return lines.join("\n") + "\n";
}

/** Sets `p` as the scenario's practice feature, once its text parses to one scenario of the given kind, name and tags. */
function setPractice(world: object, p: Practice): void {
  const text = practiceText(p, true);
  const doc = new Parser(new AstBuilder(IdGenerator.uuid()), new GherkinClassicTokenMatcher()).parse(text);
  const scenarios = (doc.feature?.children ?? []).flatMap((c) => (c.scenario ? [c.scenario] : []));
  assert.equal(scenarios.length, 1, `the practice feature holds ${scenarios.length} scenarios, not 1:\n${text}`);
  const [s] = scenarios;
  assert.equal(s.name, p.name, `the practice scenario is named "${s.name}"`);
  assert.equal(s.keyword, p.kind === "outline" ? "Scenario Outline" : "Scenario", `the practice scenario's keyword is "${s.keyword}"`);
  assert.deepEqual(s.tags.map((t) => t.name), p.tags, "the practice scenario's tags");
  ctx(world).practice = p;
}

function needPractice(world: object): Practice {
  const p = ctx(world).practice;
  assert.ok(p, "no practice feature was written");
  return p;
}

Given("the suite's feature files", function () {
  const suite = suiteFeatures();
  assert.ok(suite.length > 100, `the repo has only ${suite.length} feature files`);
  ctx(this).suite = suite;
});

When("the scenarios CI runs are read", function () {
  const c = ctx(this);
  const suite = c.suite ?? suiteFeatures();
  assert.ok(suite.length > 0, "no feature file under features/ was read");
  try {
    c.checked = { repeats: findRepeats(suite, suite) };
  } catch (e) {
    c.checked = { error: message(e) };
  }
});

function checked(world: object): Repeat[] {
  const r = ctx(world).checked;
  assert.ok(r, "the check on repeats never read anything");
  assert.ok(r.repeats, `the check on repeats read nothing: ${r.error}`);
  return r.repeats;
}

const showRepeats = (rs: Repeat[]) => rs.map((r) => `${r.uri}: "${r.scenario}" runs "${r.repeats}" ${r.times} times`).join("\n");

Then("none of them runs one of the suite's own scenarios more than 3 times, back to back or otherwise", function () {
  const rs = checked(this);
  assert.deepEqual(rs.length, 0, `these scenarios CI runs repeat a scenario of the suite more than 3 times:\n${showRepeats(rs)}`);
});

Given("a practice feature CI would run, with the scenario {string}", function (name: string) {
  setPractice(this, { kind: "scenario", name, tags: [], steps: [] });
});

Given("a practice feature CI would run, with the scenario outline {string}", function (name: string) {
  setPractice(this, { kind: "outline", name, tags: [], steps: [] });
});

Given("a practice feature with the scenario {string}, tagged @local", function (name: string) {
  setPractice(this, { kind: "scenario", name, tags: ["@local"], steps: [] });
});

Given("that scenario has the step {string}", function (step: string) {
  needPractice(this).steps.push(step);
});

Given("that outline has the step {string}", function (step: string) {
  const p = needPractice(this);
  assert.equal(p.kind, "outline", "the practice feature has no scenario outline");
  p.steps.push(step);
});

Given("its only example row gives times as {int}", function (times: number) {
  needPractice(this).times = times;
});

Given("that scenario has a Given step that quotes the step {string}", function (step: string) {
  needPractice(this).steps.push(`Given the owner's notes quote the step "${step.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`);
});

Given("{string} is a scenario of the practice feature only, not one the suite holds", function (name: string) {
  const held = suiteFeatures().filter((f) => f.text.split("\n").some((l) => l.trim().replace(/^Scenario(?: Outline| Template)?:\s*/, "") === name && /^\s*Scenario/.test(l)));
  assert.deepEqual(held.map((f) => f.uri), [], `the suite holds a scenario named "${name}"`);
  needPractice(this).extra = name;
});

When("the check on repeats reads it", function () {
  const c = ctx(this);
  const text = practiceText(needPractice(this));
  try {
    c.checked = { repeats: findRepeats([{ uri: PRACTICE_REPEATS, text }], suiteFeatures()) };
  } catch (e) {
    c.checked = { error: message(e) };
  }
});

function namedPractice(world: object): Repeat {
  const p = needPractice(world);
  const rs = checked(world);
  const r = rs.find((x) => x.scenario === p.name);
  assert.ok(r, `the check doesn't name the practice scenario "${p.name}":\n${showRepeats(rs)}`);
  return r;
}

Then("the check names the practice scenario {string}", function (name: string) {
  assert.equal(needPractice(this).name, name, `the practice scenario is "${needPractice(this).name}"`);
  namedPractice(this);
});

Then("it names the scenario it repeats, {string}", function (name: string) {
  const r = namedPractice(this);
  assert.equal(r.repeats, name, `the check names "${r.repeats}" as the scenario it repeats`);
});

Then("it names the number {int}", function (n: number) {
  const r = namedPractice(this);
  assert.equal(r.times, n, `the check names the number ${r.times}`);
});

Then("it names no scenario", function () {
  const rs = checked(this);
  assert.equal(rs.length, 0, `the check names these:\n${showRepeats(rs)}`);
});

/** Whether the scenario ran the check on repeats, so "the check passes" reads it (features/steps/pbi-829.steps.ts). */
export function madeRepeatCheck(world: object): boolean {
  return ctx(world).checked !== undefined;
}

/** "The check passes" for the check on repeats: it read the practice feature and names nothing. */
export function repeatCheckPassed(world: object): void {
  const rs = checked(world);
  assert.equal(rs.length, 0, `the check on repeats names these:\n${showRepeats(rs)}`);
}
