// #1379: the faster matching. cucumber-js finds a step's definitions by asking every definition's expression for its
// arguments, whether it matches or not: about 2.7 ms a step on 2026-12-31, with 10,898 definitions, so over two minutes
// for the suite's 56,026 steps. fasterMatching finds the same ones, with the same arguments, and turns most definitions
// down by comparing the text's start.
//
// A definition is found when its expression matches the text, whichever kind of expression it is, and every one that
// matches is found: a step may have none, one or several. A definition's arguments are what its expression's own
// `match` gives for the text.
//
// Both kinds of expression, a Cucumber expression and a regular expression, hold a regular expression that says whether
// they match. Where that starts with plain text, a step that doesn't start with it is turned down without running it.
// features/support/step-matching.ts puts this in cucumber-js's place in every run of the suite.
import type { Argument, Expression } from "@cucumber/cucumber-expressions";

/** A step definition as cucumber-js holds it, as far as matching reads it. */
export type Matchable = { expression: Expression };

/** A definition a step's text matches, with the arguments it takes from that text. */
export type StepMatch<D extends Matchable> = { definition: D; args: readonly Argument[] };

/** The plain text every text `re` matches starts with; empty when there's none, or when it can't be told. */
export function literalStart(re: RegExp): string {
  const { source } = re;
  // A flag may let a match start elsewhere or in another case.
  if (re.flags !== "" || source[0] !== "^") return "";
  let start = "";
  let i = 1;
  for (; i < source.length; i++) {
    let c = source[i]!;
    if (c === "\\") {
      // An escaped letter or digit has a meaning of its own, as in \d.
      if (/[A-Za-z0-9]/.test(source[i + 1]!)) break;
      c = source[++i]!;
    } else if (/[\^$.*+?()[\]{}|]/.test(c)) break;
    start += c;
  }
  // A quantifier belongs to the last character, which may then be missing.
  if (/[*+?{]/.test(source[i] ?? "")) start = start.slice(0, -1);
  return alternatives(source, i) ? "" : start;
}

/** Whether `source` holds, from `i` on, a `|` outside every group, so that a match may be of its other side. */
function alternatives(source: string, i: number): boolean {
  let depth = 0;
  let inClass = false;
  for (; i < source.length; i++) {
    const c = source[i];
    if (c === "\\") i++;
    else if (inClass) inClass = c !== "]";
    else if (c === "[") inClass = true;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "|" && depth === 0) return true;
  }
  return false;
}

/** Gives the function that answers as `expression`'s `match` does, without asking it about most texts it doesn't match. */
function matcherOf(expression: Expression): (text: string) => readonly Argument[] | null {
  const { regexp } = expression as { regexp?: unknown };
  // Running a regular expression with the flag g or y moves its lastIndex, so only `match` runs it.
  if (!(regexp instanceof RegExp) || regexp.global || regexp.sticky) return (text) => expression.match(text);
  const start = literalStart(regexp);
  return (text) => (text.startsWith(start) && regexp.test(text) ? expression.match(text) : null);
}

/** Gives the function that finds, among `definitions`, those a step's text matches, in the order `definitions` has them. */
export function fasterMatching<D extends Matchable>(definitions: readonly D[]): (text: string) => StepMatch<D>[] {
  const all = definitions.map((definition) => ({ definition, match: matcherOf(definition.expression) }));
  return (text) => all.flatMap(({ definition, match }) => {
    const args = match(text);
    return args ? [{ definition, args }] : [];
  });
}

/** cucumber-js's StepDefinition class, as far as matching reads it. */
type DefinitionClass = { prototype: Matchable & { matchesStepName(text: string): boolean } };

/** Makes every definition of `definitionClass` answer matchesStepName with the faster matching. */
export function useFasterMatching(definitionClass: DefinitionClass): void {
  definitionClass.prototype.matchesStepName = function (text) {
    // Each definition keeps its own matcher from its first step on.
    const match = matcherOf(this.expression);
    const matches = (t: string) => match(t) !== null;
    Object.defineProperty(this, "matchesStepName", { value: matches });
    return matches(text);
  };
}
