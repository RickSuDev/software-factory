// Step definitions for features/pbi-844-pbi-712-feature-names-review-capacity.feature.
//
// The scenarios read #712's feature file, features/pbi-712-start-now-over-wip-limit.feature, as it is on the branch,
// and check its wording. None starts a nested test run: a step "matched against the suite's step definitions in the
// same process" is matched against the step definitions this cucumber-js process loaded, which cucumber-js's support
// code library builder still holds once it has built the suite's library. A step definition "matches" a step when its
// expression matches the step's text, as cucumber-js decides when it runs the step.
//
// The file's parts, as the scenarios read them:
// - Its description is the text under its Feature line, up to its Background, first Rule or first scenario.
// - Its rule names are the text after each "Rule:".
// - A scenario's name and steps have each outline's examples filled in, one scenario per Examples row.
// - A scenario's setup steps are the Background's steps and its own Given steps, an And or But after a Given counted as
//   Given (the feature's description says so).
//
// "Runs on an empty factory" runs #712's own steps here, in this process, in a world of their own, as cucumber-js would
// run them in a #712 scenario: #712's tagged Before hooks first, which empty the factory's tables on the test database,
// then each step, with #712's tagged BeforeStep and AfterStep hooks around it, then #712's tagged After hooks. Hooks
// without tags, which every scenario runs, belong to this scenario's run already and aren't run again.
// - "Each setup step runs by itself": each distinct setup step text runs once, in the first #712 scenario that has
//   it, with the setup steps before it in that scenario run first, since a step such as `item "C" is on Hold` needs
//   its item. The open factory PRs it leaves are how many more there are after it ran than before.
// - "The setup steps of a scenario run": every setup step of the scenario runs, and the count is taken before its first
//   When.
// An open factory PR is #711's, as src/store/items.ts's OPEN_FACTORY_PR has it.
import { Then, When, World, supportCodeLibraryBuilder } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OPEN_FACTORY_PR } from "../../src/store/items.ts";
import { need } from "./pbi-8.steps.ts";

const repo = process.cwd();
const F712 = "features/pbi-712-start-now-over-wip-limit.feature";

// ---- the feature file ----

type Step = { keyword: string; given: boolean; text: string };
type Scenario = { name: string; rule?: string; tags: string[]; steps: Step[] };
type Feature = { tags: string[]; description: string[]; rules: string[]; background: Step[]; scenarios: Scenario[] };

const KEYWORDS = ["Given", "When", "Then", "And", "But", "*"];

/** Parses a feature file into its description, rule names, Background and scenarios, with each outline filled in. */
export function parseFeature(text: string): Feature {
  const f: Feature = { tags: [], description: [], rules: [], background: [], scenarios: [] };
  type Outline = { name: string; rule?: string; tags: string[]; steps: Step[]; outline: boolean; header?: string[]; rows: string[][] };
  const outlines: Outline[] = [];
  let section: "none" | "feature" | "background" | "rule" | "scenario" | "examples" = "none";
  let tags: string[] = [];
  let rule: string | undefined;
  let current: Outline | undefined;
  let steps: Step[] | undefined;
  let last = "Given";
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("#")) continue;
    if (line.startsWith("@")) {
      tags.push(...line.split(/\s+/).filter((t) => t.startsWith("@")));
      continue;
    }
    const head = /^(Feature|Background|Rule|Scenario Outline|Scenario Template|Scenario|Example|Examples|Scenarios):\s*(.*)$/.exec(line);
    if (head) {
      const [, kind, name] = head;
      if (kind === "Feature") {
        f.tags = tags;
        section = "feature";
      } else if (kind === "Background") {
        section = "background";
        steps = f.background;
        last = "Given";
      } else if (kind === "Rule") {
        f.rules.push(name);
        rule = name;
        section = "rule";
        steps = undefined;
      } else if (kind === "Examples" || kind === "Scenarios") {
        section = "examples";
        assert.ok(current, `Examples with no scenario: ${line}`);
        current.header = undefined;
      } else {
        current = { name, rule, tags: [...f.tags, ...tags], steps: [], outline: kind !== "Scenario" && kind !== "Example", rows: [] };
        outlines.push(current);
        section = "scenario";
        steps = current.steps;
        last = "Given";
      }
      tags = [];
      continue;
    }
    if (section === "examples" && line.startsWith("|")) {
      const cells = line.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
      if (!current!.header) current!.header = cells;
      else current!.rows.push(cells);
      continue;
    }
    const kw = KEYWORDS.find((k) => line.startsWith(`${k} `));
    if (kw && steps && (section === "background" || section === "scenario")) {
      const keyword = kw === "And" || kw === "But" || kw === "*" ? last : kw;
      last = keyword;
      steps.push({ keyword: kw, given: keyword === "Given", text: line.slice(kw.length + 1).trim() });
      continue;
    }
    if (section === "feature" && line) f.description.push(line);
  }
  for (const o of outlines) {
    if (!o.outline) {
      f.scenarios.push({ name: o.name, rule: o.rule, tags: o.tags, steps: o.steps });
      continue;
    }
    assert.ok(o.header && o.rows.length, `the outline "${o.name}" has no examples`);
    for (const row of o.rows) {
      const fill = (s: string) => o.header!.reduce((acc, h, i) => acc.replaceAll(`<${h}>`, row[i]), s);
      f.scenarios.push({ name: fill(o.name), rule: o.rule, tags: o.tags, steps: o.steps.map((s) => ({ ...s, text: fill(s.text) })) });
    }
  }
  return f;
}

function feature(path: string): Feature {
  return parseFeature(readFileSync(join(repo, path), "utf8"));
}

/** A scenario's setup steps: the Background's, then its own Given steps. */
function setup(f: Feature, s: Scenario): Step[] {
  return [...f.background, ...s.steps.filter((x) => x.given)];
}

const unique = (xs: string[]) => [...new Set(xs)];

// ---- the suite's step definitions and hooks, in this process ----

type Definition = { pattern: string | RegExp; uri: string; line: number; code: (...args: unknown[]) => unknown; expression: { match(text: string): { getValue(world: unknown): unknown }[] | null }; matchesStepName(text: string): boolean };
type Hook = { code: (...args: unknown[]) => unknown; options: { tags?: string }; appliesToTestCase(pickle: unknown): boolean };
type Builder = {
  stepDefinitionConfigs: unknown[];
  beforeTestCaseHookDefinitionConfigs: unknown[];
  afterTestCaseHookDefinitionConfigs: unknown[];
  beforeTestStepHookDefinitionConfigs: unknown[];
  afterTestStepHookDefinitionConfigs: unknown[];
  buildStepDefinitions(): { stepDefinitions: Definition[] };
  buildTestCaseHookDefinitions(configs: unknown[]): Hook[];
  buildTestStepHookDefinitions(configs: unknown[]): Hook[];
};

let library: { steps: Definition[]; before: Hook[]; after: Hook[]; beforeStep: Hook[]; afterStep: Hook[] } | undefined;

/** The step definitions and hooks this process loaded, as cucumber-js's support code library builder holds them. */
function suite(): NonNullable<typeof library> {
  if (library) return library;
  const b = supportCodeLibraryBuilder as unknown as Builder;
  const steps = b.buildStepDefinitions().stepDefinitions;
  assert.ok(steps.length > 0, "this process holds no step definitions");
  library = {
    steps,
    before: b.buildTestCaseHookDefinitions(b.beforeTestCaseHookDefinitionConfigs),
    after: b.buildTestCaseHookDefinitions(b.afterTestCaseHookDefinitionConfigs),
    beforeStep: b.buildTestStepHookDefinitions(b.beforeTestStepHookDefinitionConfigs),
    afterStep: b.buildTestStepHookDefinitions(b.afterTestStepHookDefinitionConfigs),
  };
  return library;
}

/** The step definitions in this process whose expression matches `text`. */
function matching(text: string): Definition[] {
  return suite().steps.filter((d) => d.matchesStepName(text));
}

const where = (d: Definition) => `${d.uri}:${d.line} (${String(d.pattern)})`;

/** A pickle for #712's hooks: the feature's and the scenario's tags, the scenario's name and steps. */
function pickle(s: Scenario) {
  return {
    id: `pbi-844:${s.name}`, uri: F712, name: s.name, language: "en", astNodeIds: [],
    tags: unique(s.tags).map((name) => ({ name, astNodeId: "" })),
    steps: s.steps.map((x, i) => ({ id: `step-${i}`, text: x.text, astNodeIds: [] })),
  };
}

/** Hooks with tags of their own that apply to the pickle. Hooks every scenario runs are this scenario's already. */
const tagged = (hooks: Hook[], p: unknown) => hooks.filter((h) => h.options.tags && h.appliesToTestCase(p));

async function openFactoryPrs(): Promise<number> {
  return (await need().pool.query<{ n: number }>(`select count(*)::int as n from item i where ${OPEN_FACTORY_PR}`)).rows[0].n;
}

/**
 * Runs `steps` of #712's scenario `s` in a world of their own, with #712's tagged hooks, and gives what `each` returns
 * after each step. The After hooks run however the steps end.
 */
async function runSteps<T>(s: Scenario, steps: Step[], each: (i: number) => Promise<T>): Promise<T[]> {
  const lib = suite();
  const p = pickle(s);
  const world = new World({ attach: (() => undefined) as never, log: () => undefined, link: () => undefined, parameters: {} });
  const out: T[] = [];
  const hookArg = { pickle: p, gherkinDocument: { comments: [] }, testCaseStartedId: p.id };
  try {
    for (const h of tagged(lib.before, p)) await h.code.call(world, hookArg);
    for (const [i, step] of steps.entries()) {
      const found = matching(step.text);
      assert.equal(found.length, 1, `the step "${step.text}" matches ${found.length} step definitions, not one`);
      const stepArg = { ...hookArg, pickleStep: { id: `step-${i}`, text: step.text, astNodeIds: [] } };
      for (const h of tagged(lib.beforeStep, p)) await h.code.call(world, stepArg);
      const args = found[0].expression.match(step.text)!.map((a) => a.getValue(world));
      await found[0].code.apply(world, args);
      for (const h of tagged(lib.afterStep, p)) await h.code.call(world, { ...stepArg, result: { status: "PASSED" } });
      out.push(await each(i));
    }
  } finally {
    for (const h of tagged(lib.after, p).reverse()) {
      await h.code.call(world, { ...hookArg, result: { status: "PASSED" } });
    }
  }
  return out;
}

// ---- this scenario's context ----

type Ran = { step: string; scenario: string; prs?: number; error?: string };

type Ctx = {
  part?: string;
  /** The texts the owner read. */
  read?: string[];
  /** The definitions each step matched. */
  matched?: { step: string; definitions: Definition[] }[];
  /** Each setup step that ran by itself, and the open factory PRs it left. */
  ran?: Ran[];
  /** Each scenario whose setup ran, and the open factory PRs it left before its first When. */
  scenarios?: { name: string; prs?: number; error?: string }[];
};

function ctx(world: object): Ctx {
  const w = world as { pbi844?: Ctx };
  w.pbi844 ??= {};
  return w.pbi844;
}

const PARTS = [
  "description",
  "rule names",
  "scenario names, with each outline's examples filled in",
  "setup steps, with each outline's examples filled in",
];

// ---- reading the file ----

When(new RegExp(`^the owner reads the (${PARTS.join("|")}) of "([^"]+)"$`), function (part: string, path: string) {
  const f = feature(path);
  const c = ctx(this);
  c.part = part;
  if (part === "description") c.read = [f.description.join(" ")];
  else if (part === "rule names") c.read = f.rules;
  else if (part.startsWith("scenario names")) c.read = unique(f.scenarios.map((s) => s.name));
  else c.read = unique(f.scenarios.flatMap((s) => setup(f, s).map((x) => x.text)));
});

function read(world: object): string[] {
  const r = ctx(world).read;
  assert.ok(r, "the owner read nothing");
  return r;
}

Then("none of them says {string} or {string}", function (a: string, b: string) {
  const says = read(this).filter((t) => [a, b].some((w) => t.toLowerCase().includes(w.toLowerCase())));
  assert.deepEqual(says, [], `the ${ctx(this).part} that say "${a}" or "${b}":\n${says.join("\n")}`);
});

/** The description's sentences. */
function sentences(world: object): string[] {
  assert.equal(ctx(world).part, "description", "the owner didn't read the description");
  return read(world).join(" ").split(/(?<=[.!?])\s+/);
}

const REVIEW_CAPACITY = /review[ _]capacity/i;

Then("it says new work is held back while the factory's open PRs are at review capacity", function () {
  const all = sentences(this);
  const says = all.filter((s) => /open (factory )?PRs/.test(s) && REVIEW_CAPACITY.test(s) && /\bheld back\b|\bhold(s|ing)?\b.*\bback\b/i.test(s) && /new work|new items?/i.test(s));
  assert.ok(says.length > 0, `no sentence of the description says new work is held back while the factory's open PRs are at review capacity:\n${all.join("\n")}`);
});

Then("it says review capacity doesn't hold a Start now item back", function () {
  const all = sentences(this);
  const says = all.filter((s) => REVIEW_CAPACITY.test(s) && /Start now/.test(s) && /(doesn't|does not|never|won't|can't) hold\b.*\bback\b|(isn't|is not|never|not) held back/i.test(s));
  assert.ok(says.length > 0, `no sentence of the description says review capacity doesn't hold a Start now item back:\n${all.join("\n")}`);
});

Then("one rule name says {string}", function (words: string) {
  assert.equal(ctx(this).part, "rule names", "the owner didn't read the rule names");
  const says = read(this).filter((r) => r.includes(words));
  assert.equal(says.length, 1, `${says.length} rule names say "${words}", not one:\n${read(this).join("\n")}`);
});

// ---- matching steps against the suite's step definitions ----

When("the step {string} is matched against the suite's step definitions in the same process", function (step: string) {
  ctx(this).matched = [{ step, definitions: matching(step) }];
});

When("each step of {string}, with each outline's examples filled in, is matched against the suite's step definitions in the same process", function (path: string) {
  const f = feature(path);
  const steps = unique([...f.background, ...f.scenarios.flatMap((s) => s.steps)].map((s) => s.text));
  ctx(this).matched = steps.map((step) => ({ step, definitions: matching(step) }));
});

function matched(world: object) {
  const m = ctx(world).matched;
  assert.ok(m?.length, "no step was matched");
  return m;
}

Then("no step definition matches it", function () {
  const [{ step, definitions }] = matched(this);
  assert.deepEqual(definitions.map(where), [], `the step "${step}" matches step definitions`);
});

Then("every step matches exactly one step definition", function () {
  const off = matched(this).filter((m) => m.definitions.length !== 1)
    .map((m) => `"${m.step}" matches ${m.definitions.length}: ${m.definitions.map(where).join("; ")}`);
  assert.deepEqual(off, [], `steps that don't match exactly one step definition:\n${off.join("\n")}`);
});

// ---- running #712's setup steps ----

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

When("each setup step of #712's scenarios runs by itself on an empty factory", { timeout: 60 * 60_000 }, async function () {
  const f = feature(F712);
  const first = new Map<string, { s: Scenario; at: number; steps: Step[] }>();
  for (const s of f.scenarios) {
    const steps = setup(f, s);
    steps.forEach((x, at) => { if (!first.has(x.text)) first.set(x.text, { s, at, steps }); });
  }
  const ran: Ran[] = [];
  for (const [text, { s, at, steps }] of first) {
    try {
      let before = 0;
      const counts = await runSteps(s, steps.slice(0, at + 1), async (i) => {
        const n = await openFactoryPrs();
        if (i === at - 1) before = n;
        return n;
      });
      ran.push({ step: text, scenario: s.name, prs: counts[at] - (at === 0 ? 0 : before) });
    } catch (e) {
      ran.push({ step: text, scenario: s.name, error: message(e) });
    }
  }
  ctx(this).ran = ran;
});

function ran(world: object): Ran[] {
  const r = ctx(world).ran;
  assert.ok(r?.length, "no setup step ran");
  const failed = r.filter((x) => x.error).map((x) => `"${x.step}" (in "${x.scenario}"): ${x.error}`);
  assert.deepEqual(failed, [], `setup steps that didn't run:\n${failed.join("\n")}`);
  return r;
}

Then("every step that leaves open factory PRs says {string}, {string} or {string} in its text", function (a: string, b: string, c: string) {
  const silent = ran(this).filter((x) => x.prs! > 0 && ![a, b, c].some((w) => x.step.includes(w)))
    .map((x) => `"${x.step}" leaves ${x.prs}`);
  assert.deepEqual(silent, [], `setup steps that leave open factory PRs without saying so:\n${silent.join("\n")}`);
});

/** The number of open factory PRs a step's text gives: the number it starts with, or one when it names a single item. */
export function numberGiven(text: string): number | undefined {
  const n = /^(\d+) /.exec(text);
  if (n) return Number(n[1]);
  const items = [...text.matchAll(/\bitems? ((?:"[^"]+"(?:, | and )?)+)/g)].flatMap((m) => [...m[1].matchAll(/"[^"]+"/g)]);
  return items.length === 1 ? 1 : undefined;
}

Then("the number of open factory PRs it leaves is the number its text gives, or one when its text names a single item", function () {
  const off = ran(this).filter((x) => x.prs! > 0 && numberGiven(x.step) !== x.prs)
    .map((x) => `"${x.step}" leaves ${x.prs}, and its text gives ${numberGiven(x.step) ?? "no number"}`);
  assert.deepEqual(off, [], `setup steps whose open factory PRs aren't the number their text gives:\n${off.join("\n")}`);
});

When("the setup steps of each #712 scenario whose name says {string} run on an empty factory", { timeout: 60 * 60_000 }, async function (words: string) {
  const f = feature(F712);
  const out: NonNullable<Ctx["scenarios"]> = [];
  for (const s of f.scenarios.filter((x) => x.name.includes(words))) {
    try {
      const steps = setup(f, s);
      const counts = await runSteps(s, steps, () => openFactoryPrs());
      out.push({ name: s.name, prs: counts.at(-1) ?? 0 });
    } catch (e) {
      out.push({ name: s.name, error: message(e) });
    }
  }
  ctx(this).scenarios = out;
});

Then("each such scenario leaves at least {int} open factory PRs before its first When", function (n: number) {
  const s = ctx(this).scenarios;
  assert.ok(s?.length, "no #712 scenario's name says it");
  const failed = s.filter((x) => x.error).map((x) => `"${x.name}": ${x.error}`);
  assert.deepEqual(failed, [], `scenarios whose setup didn't run:\n${failed.join("\n")}`);
  const short = s.filter((x) => x.prs! < n).map((x) => `"${x.name}" leaves ${x.prs}`);
  assert.deepEqual(short, [], `scenarios that leave fewer than ${n} open factory PRs:\n${short.join("\n")}`);
});
