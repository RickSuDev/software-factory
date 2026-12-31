// #1379: the faster matching. cucumber-js finds a step's definitions by running every definition's expression against
// the step's text. fasterMatching finds the same ones, with the same arguments, without trying them all.
//
// A definition is found when its expression matches the text, whichever kind of expression it is, and every one that
// matches is found: a step may have none, one or several. A definition's arguments are what its expression's own
// `match` gives for the text.
import type { Argument, Expression } from "@cucumber/cucumber-expressions";

/** A step definition as cucumber-js holds it, as far as matching reads it. */
export type Matchable = { expression: Expression };

/** A definition a step's text matches, with the arguments it takes from that text. */
export type StepMatch<D extends Matchable> = { definition: D; args: readonly Argument[] };

/** Gives the function that finds, among `definitions`, those a step's text matches, in the order `definitions` has them. */
export function fasterMatching<D extends Matchable>(_definitions: readonly D[]): (text: string) => StepMatch<D>[] {
  // Stub: finds nothing until #1379's Green.
  return () => [];
}
