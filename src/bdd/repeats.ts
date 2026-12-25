// The check on repeats (#681): no scenario CI runs, one `npm run bdd -- --tags "not @local"` selects, repeats one of
// the suite's own scenarios more than MAX_REPEATS times.
//
// A repeat is a When step of a scenario CI runs, read with its outline examples filled in, with the And and But steps
// that follow a When counted as When, that names a number of runs and the name of a scenario the suite holds, whatever
// words it uses around them, such as `bdd:repeat -- --times 20 --name "<scenario>"` or
// `runs bdd:repeat 20 times on "<scenario>"`. A Given or a Then that quotes such a step runs nothing, so it isn't one.
// The check reads text only and starts no run.
//
// Each feature is compiled to its pickles with @cucumber/gherkin, as cucumber-js compiles it, so an outline's rows are
// filled in, and a pickle step's type is Action for a When and for the And and But steps that follow one. The number of
// runs is the one a step gives as `--times <n>`, `<n> times`, `<n> runs` or `run count <n>`, where an item number such
// as `#466` before "runs" is not one. The scenario it repeats is a quoted name in the step that names a scenario of
// `suite`.
import { AstBuilder, compile, GherkinClassicTokenMatcher, Parser } from "@cucumber/gherkin";
import { IdGenerator, type Pickle } from "@cucumber/messages";
import parseTags from "@cucumber/tag-expressions";

export const MAX_REPEATS = 3;

/** A feature file's text and where it is. */
export type FeatureText = { uri: string; text: string };

/** A scenario CI runs that repeats one of the suite's scenarios more than MAX_REPEATS times. */
export type Repeat = {
  /** The feature file of the scenario that repeats. */
  uri: string;
  /** The name of the scenario that repeats, as its outline's examples fill it in. */
  scenario: string;
  /** The name of the suite's scenario it repeats. */
  repeats: string;
  /** How many times it runs it. */
  times: number;
};

/**
 * The scenarios of `ci` that CI runs and that repeat a scenario `suite` holds more than MAX_REPEATS times. `suite` is
 * every feature file of the suite, whose scenarios' names are the ones a repeat can name.
 */
export function findRepeats(ci: FeatureText[], suite: FeatureText[]): Repeat[] {
  const names = new Set(suite.flatMap((f) => pickles(f).map((p) => p.name)));
  const runsInCi = parseTags(CI_TAGS);
  const found: Repeat[] = [];
  for (const f of ci) {
    for (const p of pickles(f)) {
      if (!runsInCi.evaluate(p.tags.map((t) => t.name))) continue;
      for (const step of p.steps) {
        if (step.type !== "Action") continue;
        const r = repeatIn(step.text, names);
        if (r && r.times > MAX_REPEATS) found.push({ uri: f.uri, scenario: p.name, ...r });
      }
    }
  }
  return found;
}

/** The tag expression CI runs the suite with, `npm run bdd -- --tags "not @local"`. */
export const CI_TAGS = "not @local";

/** The scenario of `names` a step's text repeats, and how many times, or undefined when it names no number or none. */
export function repeatIn(text: string, names: ReadonlySet<string>): { repeats: string; times: number } | undefined {
  const quoted = [...text.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!.replace(/\\(.)/g, "$1"));
  const repeats = quoted.find((q) => names.has(q));
  if (repeats === undefined) return undefined;
  const rest = text.split(`"${repeats}"`).join(" ");
  const counts = [...rest.matchAll(/--times[=\s]+(\d+)|(?<!#)\b(\d+)\s+(?:times|runs)\b|\brun count\s+(\d+)/g)].map((m) => Number(m[1] ?? m[2] ?? m[3]));
  if (counts.length === 0) return undefined;
  return { repeats, times: Math.max(...counts) };
}

/** A feature file's pickles, as cucumber-js compiles them. */
function pickles(f: FeatureText): readonly Pickle[] {
  const newId = IdGenerator.uuid();
  const doc = new Parser(new AstBuilder(newId), new GherkinClassicTokenMatcher()).parse(f.text);
  return compile(doc, f.uri, newId);
}
