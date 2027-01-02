// #1753: the list of suite checks names scenarios the suite has, and its files are named so that a change to a listed
// scenario's step file is seen (src/bdd/suite-checks.ts).
import { AstBuilder, GherkinClassicTokenMatcher, Parser } from "@cucumber/gherkin";
import { IdGenerator } from "@cucumber/messages";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SUITE_CHECKS } from "./suite-checks-list.ts";
import { isStepFileOf, writtenNames } from "./suite-checks.ts";

const repo = join(import.meta.dirname, "..", "..");

test("each name on the list matches a scenario of the suite", () => {
  const unknown = Object.entries(SUITE_CHECKS).flatMap(([file, names]) => {
    const path = join(repo, file);
    const held = existsSync(path)
      ? new Set(writtenNames(new Parser(new AstBuilder(IdGenerator.incrementing()), new GherkinClassicTokenMatcher()).parse(readFileSync(path, "utf8"))).values())
      : new Set<string>();
    return names.filter((n) => !held.has(n)).map((n) => `${file} holds no scenario named "${n}"`);
  });
  assert.equal(unknown.length, 0, unknown.join("\n"));
  assert.ok(Object.values(SUITE_CHECKS).flat().length > 0, "the list names no scenario");
});

test("the list names each scenario once", () => {
  for (const [file, names] of Object.entries(SUITE_CHECKS)) assert.equal(new Set(names).size, names.length, file);
});

test("each feature file on the list has a step file of its own", () => {
  const steps = readdirSync(join(repo, "features", "steps")).map((f) => `features/steps/${f}`);
  for (const file of Object.keys(SUITE_CHECKS)) assert.ok(steps.some((s) => isStepFileOf(s, file)), `no step file is named after ${file}`);
});
