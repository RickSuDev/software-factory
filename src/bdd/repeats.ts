// The check on repeats (#681): no scenario CI runs, one `npm run bdd -- --tags "not @local"` selects, repeats one of
// the suite's own scenarios more than MAX_REPEATS times.
//
// A repeat is a When step of a scenario CI runs, read with its outline examples filled in, with the And and But steps
// that follow a When counted as When, that names a number of runs and the name of a scenario the suite holds, whatever
// words it uses around them, such as `bdd:repeat -- --times 20 --name "<scenario>"` or
// `runs bdd:repeat 20 times on "<scenario>"`. A Given or a Then that quotes such a step runs nothing, so it isn't one.
// The check reads text only and starts no run.
//
// Not built yet: findRepeats reads nothing.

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
  void ci;
  void suite;
  throw new Error("there is no check on repeats yet (#681)");
}
