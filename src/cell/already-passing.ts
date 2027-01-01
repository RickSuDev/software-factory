// #541: Specify's check, before sign-off, of each new scenario of its item against the unchanged code: the default
// branch's code the item's branch holds, with the item's feature files added and none of its own change. Red needs a
// scenario to fail on a Then, or to pass when it's tagged @regression, so the check makes each tag say what the run
// showed. A scenario that can't be run, as one whose steps aren't defined yet, goes by a line of the agent's message.
import { AstBuilder, compile, GherkinClassicTokenMatcher, Parser } from "@cucumber/gherkin";
import { IdGenerator, type Examples, type FeatureChild, type GherkinDocument, type Scenario, type Tag } from "@cucumber/messages";
import { REGRESSION_TAG, type Results, type ScenarioResult } from "../bdd/messages.ts";

/** A scenario, or an outline with all its rows, as its feature file writes it. */
export type ItemScenario = {
  path: string;
  /** Its title in the file: an outline's holds its placeholders. */
  title: string;
  /** The line of its `Scenario:` keyword, from 1. */
  line: number;
  outline: boolean;
  /** The name the runner reports each run of it under: one, or one for each row of an outline, repeats included. */
  names: string[];
  /** Whether it, or any row of it, carries @regression. */
  tagged: boolean;
};

/** What Specify's agent said of a scenario that can't be run: whether it passes before the change, and why. */
export type Word = { passes: boolean; why: string };

const parse = (text: string, newId = IdGenerator.incrementing()): GherkinDocument =>
  new Parser(new AstBuilder(newId), new GherkinClassicTokenMatcher()).parse(text);

/** Each scenario of a feature with whether a rule or the feature above it carries @regression. */
function scenariosOf(doc: GherkinDocument): { scenario: Scenario; inherited: boolean }[] {
  const walk = (children: readonly FeatureChild[], inherited: boolean): { scenario: Scenario; inherited: boolean }[] => children.flatMap((c) =>
    c.scenario ? [{ scenario: c.scenario, inherited }] : c.rule ? walk(c.rule.children, inherited || holds(c.rule.tags)) : []);
  return doc.feature ? walk(doc.feature.children, holds(doc.feature.tags)) : [];
}

const holds = (tags: readonly Tag[]) => tags.some((t) => t.name === REGRESSION_TAG);

/** The scenarios of one feature file. It throws when the text doesn't parse. */
export function itemScenarios(path: string, text: string): ItemScenario[] {
  const newId = IdGenerator.incrementing();
  const doc = parse(text, newId);
  const pickles = compile(doc, path, newId);
  return scenariosOf(doc).map(({ scenario: s }) => {
    const own = pickles.filter((p) => p.astNodeIds[0] === s.id);
    return { path, title: s.name, line: s.location.line, outline: s.examples.length > 0,
      names: own.map((p) => p.name), tagged: own.some((p) => p.tags.some((t) => t.name === REGRESSION_TAG)) };
  });
}

/**
 * The feature file with @regression on, or off, each scenario whose keyword line `want` names. When the feature or a
 * rule carries the tag and a scenario under it must not, the tag moves down to the scenarios that keep it. Nothing else
 * in the text changes.
 */
export function retag(text: string, want: ReadonlyMap<number, boolean>): string {
  const doc = parse(text);
  const all = scenariosOf(doc);
  const lines: (string | null)[] = text.split("\n");
  const remove = (tags: readonly Tag[]) => {
    for (const t of tags) {
      if (t.name !== REGRESSION_TAG) continue;
      const i = t.location.line - 1;
      const left = lines[i]!.replace(/@regression(?=[\s@]|$)[ \t]*/, "").replace(/[ \t]+(?=\r?$)/, "");
      lines[i] = left.trim() ? left : null;
    }
  };
  const moveDown = all.some(({ scenario, inherited }) => inherited && want.get(scenario.location.line) === false);
  if (moveDown) {
    remove(doc.feature!.tags);
    for (const c of doc.feature!.children) if (c.rule) remove(c.rule.tags);
  }
  for (const { scenario: s, inherited } of all) {
    const wanted = want.get(s.location.line) ?? (moveDown && inherited ? true : undefined);
    if (wanted === false) {
      remove(s.tags);
      s.examples.forEach((e: Examples) => remove(e.tags));
    }
    const has = holds(s.tags) || (inherited && !moveDown) || (s.examples.length > 0 && s.examples.every((e) => holds(e.tags)));
    if (wanted !== true || has) continue;
    const last = s.tags.at(-1);
    if (last) {
      const i = last.location.line - 1;
      lines[i] = lines[i]!.replace(/^\s*@\S+(?:[ \t]+@\S+)*/, (tags) => `${tags} ${REGRESSION_TAG}`);
    } else {
      const i = s.location.line - 1;
      const [, indent, end] = /^(\s*).*?(\r?)$/.exec(lines[i]!)!;
      lines[i] = `${indent}${REGRESSION_TAG}${end}\n${lines[i]}`;
    }
  }
  return lines.filter((l) => l !== null).join("\n");
}

/**
 * The agent's word on each scenario of `titles` in its message, one line each, the last one on a scenario counting:
 * `FAILS BEFORE: "<title>": <why>` or `PASSES BEFORE: "<title>": <why>`. A line with no reason says nothing.
 */
export function wordsIn(message: string, titles: Iterable<string>): Map<string, Word> {
  const words = new Map<string, Word>();
  const known = [...titles];
  for (const line of message.split(/\r?\n/)) {
    const m = /^[\s>*_`-]*(FAILS|PASSES) BEFORE:[\s*_`]*(.*)$/.exec(line);
    if (!m) continue;
    for (const title of known) {
      if (!m[2]!.startsWith(`"${title}":`)) continue;
      const why = m[2]!.slice(title.length + 3).replace(/`\s*$/, "").trim();
      if (why) words.set(title, { passes: m[1] === "PASSES", why });
    }
  }
  return words;
}

const LEFT_OUT = "bdd.run's tag filter leaves it out";

/**
 * Judges the item's scenarios by `ran`, the run's results on the unchanged code. One that `selected`, bdd.run's dry run,
 * doesn't hold can't be run, so it goes by the agent's word too. Red doesn't run it either, so it doesn't count towards
 * an item whose every scenario passes. `why` says why the run gave no result for a scenario it selected.
 * Returns the findings that fail the attempt, the tag each scenario must have by its file and line, and the output's
 * lines. A name two scenarios share gives each of them both results, since a report tells them apart no other way.
 */
export function judgeUnchanged(o: { scenarios: ItemScenario[]; selected: Results; ran: Results; words: ReadonlyMap<string, Word>; why?: string }): {
  findings: string[]; want: Map<string, Map<number, boolean>>; notes: string[];
} {
  const findings: string[] = [];
  const notes: string[] = [];
  const want = new Map<string, Map<number, boolean>>();
  const byName = (results: Results) => Map.groupBy(results.values(), (r) => r.name);
  const selected = byName(o.selected);
  const ran = byName(o.ran);
  const tagged = (r: ScenarioResult) => r.tags.includes(REGRESSION_TAG);
  const written = Map.groupBy(o.scenarios.flatMap((s) => s.names), (name) => name);
  let judged = 0;
  let passing = 0;
  for (const s of o.scenarios) {
    const names = [...new Set(s.names)];
    const rows = names.flatMap((name): ScenarioResult[] => {
      const got = ran.get(name) ?? [];
      const missing = (selected.get(name) ?? []).slice(got.length);
      const leftOut = written.get(name)!.slice(got.length + missing.length);
      return [...got, ...missing.map((r) => ({ ...r, verdict: "crash" as const, reason: o.why ?? "the run gave no result for it" })),
        ...leftOut.map(() => ({ name, tags: s.tagged ? [REGRESSION_TAG] : [], verdict: "crash" as const, reason: LEFT_OUT }))];
    });
    const counts = names.some((name) => ran.has(name) || selected.has(name));
    if (counts) judged++;
    const named = `"${s.title}"`;
    const set = (on: boolean) => {
      if (!want.has(s.path)) want.set(s.path, new Map());
      want.get(s.path)!.set(s.line, on);
    };
    const any = (v: ScenarioResult["verdict"]) => rows.some((r) => r.verdict === v);
    const stuck = rows.find((r) => r.verdict === "crash");
    const word = stuck && o.words.get(s.title);
    const label = (r: ScenarioResult) => {
      const same = rows.filter((x) => x.name === r.name).length;
      return same > 1 ? `one of the ${same} named "${r.name}"` : `"${r.name}"`;
    };
    const cant = (r: ScenarioResult) => r.reason === LEFT_OUT ? `can't be run, since ${LEFT_OUT}` : "can't be run yet";
    // The whole scenario when no row ran and all for one cause, else only the rows that didn't run, each with its own.
    const ranSome = rows.some((r) => r.verdict !== "crash");
    const cantRun = () => !ranSome && rows.every((r) => cant(r) === cant(stuck!))
      ? `${named} ${cant(stuck!)}`
      : `In ${named}, ${rows.filter((r) => r.verdict === "crash").map((r) => `${label(r)} ${cant(r)}`).join("; ")}`;
    const notePassed = (why: string) => {
      for (const r of rows) if (r.verdict === "green") notes.push(`${label(r)} was observed passing before any change${why}.`);
    };
    const split = (what: string) => findings.push(s.outline
      ? `${named}: some of its rows ${what} before any change and others don't, so one ${REGRESSION_TAG} tag can't fit them all: split it into one outline for the rows that pass and one for the rows that fail`
      : `more than one scenario is named ${named}, and only some of them ${what} before any change: give each a name of its own`);

    if (stuck && !word) {
      findings.push(`${named} can't be run against the unchanged code (${stuck.reason}), so it needs a reason why it fails before the change: give it in your last message as the line FAILS BEFORE: ${named}: <why it fails before the change>, or, when it's expected to pass, PASSES BEFORE: ${named}: <why it is expected to pass>`);
    } else if (stuck && word!.passes && !any("red")) {
      if (counts) passing++;
      set(true);
      notePassed("");
      const because = ranSome ? "what ran of it passed, and the rest is" : "it is";
      notes.push(`${cantRun()}. ${named} was tagged ${REGRESSION_TAG} because ${because} expected to pass before the change: ${word!.why}`);
    } else if (any("green") && (any("red") || stuck)) {
      if (stuck || !rows.every((r) => tagged(r) === (r.verdict === "green"))) split("already pass");
      // Each of an outline's Examples already carries the tag its rows need.
      else notePassed(`, and is tagged ${REGRESSION_TAG}`);
    } else if (stuck && word!.passes) {
      split("are expected to pass");
    } else if (any("green")) {
      passing++;
      set(true);
      notes.push(`${named} was observed passing before any change, so it is tagged ${REGRESSION_TAG}.`);
    } else {
      set(false);
      if (stuck) notes.push(`${cantRun()}, and fails before the change: ${word!.why}`);
      if (rows.some(tagged)) notes.push(`${named} ${stuck ? "is said to fail" : "fails on a Then"} before the change, so its ${REGRESSION_TAG} tag was removed.`);
    }
  }
  if (judged > 0 && passing === judged) {
    findings.push("every scenario of the item already passes before any change, or is expected to, so Red could prove nothing: write at least one scenario that fails on a Then until the item's change is made");
  }
  return { findings, want, notes };
}
