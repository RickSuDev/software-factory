// #1753: the scenarios whose only subject is the test suite itself, which CI leaves out on a branch that doesn't change
// the test tooling (src/bdd/suite-checks.ts).
//
// It maps a feature file's path to the names of its listed scenarios, each as the feature file writes it, so an
// outline's name keeps its <placeholders> and stands for all its rows. This file holds the list and nothing else:
// #1753's scenarios write a practice list in its place.

/** The listed scenarios: feature file, then the names of its scenarios and outlines. */
export const SUITE_CHECKS: Readonly<Record<string, readonly string[]>> = {};
