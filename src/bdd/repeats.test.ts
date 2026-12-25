import assert from "node:assert/strict";
import { test } from "node:test";
import { findRepeats, repeatIn } from "./repeats.ts";

const TAKEOVER = "The standby takes over";
const SUITE = [{ uri: "features/takeover.feature", text: `Feature: Takeover\n  Scenario: ${TAKEOVER}\n    Then it takes over\n` }];

const ci = (body: string, tags = "") => [{ uri: "features/repeats.feature", text: `Feature: Repeats\n  ${tags}\n${body}` }];

test("a step's number of runs and the suite's scenario it names are read whichever words it uses", () => {
  const names = new Set([TAKEOVER]);
  assert.deepEqual(repeatIn(`the owner runs \`npm run bdd:repeat -- --times 20 --name "${TAKEOVER}"\``, names), { repeats: TAKEOVER, times: 20 });
  assert.deepEqual(repeatIn(`the owner runs bdd:repeat 4 times on "${TAKEOVER}"`, names), { repeats: TAKEOVER, times: 4 });
  assert.deepEqual(repeatIn(`the owner runs bdd:repeat for "${TAKEOVER}" with the run count 7`, names), { repeats: TAKEOVER, times: 7 });
  assert.equal(repeatIn(`the owner runs bdd:repeat 4 times on "Another scenario"`, names), undefined);
  assert.equal(repeatIn(`the owner runs "${TAKEOVER}"`, names), undefined);
});

test("an item number such as #466 before \"runs\" isn't a number of runs", () => {
  const names = new Set([TAKEOVER]);
  assert.equal(repeatIn(`the scenario "${TAKEOVER}" of #466 runs`, names), undefined);
  assert.deepEqual(repeatIn(`the scenario "${TAKEOVER}" of #466 runs 4 times`, names), { repeats: TAKEOVER, times: 4 });
});

test("a When that repeats a scenario of the suite more than 3 times is named, with the scenario and the number", () => {
  const found = findRepeats(ci(`  Scenario: Repeats it\n    When the owner runs bdd:repeat 4 times on "${TAKEOVER}"\n    Then it passes\n`), SUITE);
  assert.deepEqual(found, [{ uri: "features/repeats.feature", scenario: "Repeats it", repeats: TAKEOVER, times: 4 }]);
});

test("an And after a When counts as a When, and an outline's row fills in the number", () => {
  const body = `  Scenario Outline: Repeats it by row\n    Given nothing\n    When the owner waits\n    And the owner runs bdd:repeat <times> times on "${TAKEOVER}"\n\n    Examples:\n      | times |\n      | 5     |\n`;
  assert.deepEqual(findRepeats(ci(body), SUITE).map((r) => [r.scenario, r.times]), [["Repeats it by row", 5]]);
});

test("3 runs, a @local scenario, a Given or a Then that quotes a repeat, and a scenario the suite doesn't hold all pass", () => {
  const repeat = `the owner runs bdd:repeat 20 times on "${TAKEOVER}"`;
  assert.deepEqual(findRepeats(ci(`  Scenario: S\n    When the owner runs bdd:repeat 3 times on "${TAKEOVER}"\n`), SUITE), []);
  assert.deepEqual(findRepeats(ci(`  Scenario: S\n    When ${repeat}\n`, "@local"), SUITE), []);
  assert.deepEqual(findRepeats(ci(`  @local\n  Scenario: S\n    When ${repeat}\n`), SUITE), []);
  assert.deepEqual(findRepeats(ci(`  Scenario: S\n    Given ${repeat}\n    Then ${repeat}\n`), SUITE), []);
  assert.deepEqual(findRepeats(ci(`  Scenario: S\n    When the owner runs bdd:repeat 20 times on "Not in the suite"\n`), SUITE), []);
});
