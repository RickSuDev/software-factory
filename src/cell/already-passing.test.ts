import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Results, ScenarioResult } from "../bdd/messages.ts";
import { itemScenarios, judgeUnchanged, retag, wordsIn, type ItemScenario, type Word } from "./already-passing.ts";

const REG = "@regression";

describe("itemScenarios", () => {
  test("gives each scenario its title, line and pickle names, rules and outlines included", () => {
    const text = ["@pbi-1", "Feature: F", "  Scenario: One", "    Then a", "  Rule: R", "    @regression", "    Scenario Outline: In <c>", "      Then <c>",
      "      Examples:", "        | c |", "        | Norway |", "        | France |", ""].join("\n");
    assert.deepEqual(itemScenarios("features/f.feature", text), [
      { path: "features/f.feature", title: "One", line: 3, outline: false, names: ["One"], tagged: false },
      { path: "features/f.feature", title: "In <c>", line: 7, outline: true, names: ["In Norway", "In France"], tagged: true },
    ]);
  });

  test("names an outline whose title has no placeholder once for each row", () => {
    const text = "Feature: F\n  Scenario Outline: Same\n    Then <c>\n    Examples:\n      | c |\n      | 1 |\n      | 2 |\n";
    assert.deepEqual(itemScenarios("f", text).map((s) => s.names), [["Same", "Same"]]);
  });
});

describe("retag", () => {
  const at = (text: string, title: string) => itemScenarios("f", text).find((s) => s.title === title)!.line;
  const set = (text: string, want: Record<string, boolean>) => retag(text, new Map(Object.entries(want).map(([t, w]) => [at(text, t), w])));

  test("adds the tag after the scenario's last one, and on a line of its own when it has none", () => {
    assert.equal(set("Feature: F\n\n  @ac-1 # why\n  Scenario: A\n    Then a\n", { A: true }), "Feature: F\n\n  @ac-1 @regression # why\n  Scenario: A\n    Then a\n");
    assert.equal(set("Feature: F\n\n  Scenario: A\n    Then a\n", { A: true }), "Feature: F\n\n  @regression\n  Scenario: A\n    Then a\n");
  });

  test("takes the tag off, with its line when nothing else is on it", () => {
    assert.equal(set("Feature: F\n  @ac-1 @regression @slow\n  Scenario: A\n    Then a\n", { A: false }), "Feature: F\n  @ac-1 @slow\n  Scenario: A\n    Then a\n");
    assert.equal(set("Feature: F\n  @ac-1\n  @regression\n  Scenario: A\n    Then a\n", { A: false }), "Feature: F\n  @ac-1\n  Scenario: A\n    Then a\n");
    assert.equal(set("Feature: F\n  @regression-x @regression\n  Scenario: A\n    Then a\n", { A: false }), "Feature: F\n  @regression-x\n  Scenario: A\n    Then a\n");
  });

  test("leaves the text as it is when the tags already say so, and keeps CRLF line ends", () => {
    const text = "Feature: F\r\n  @regression\r\n  Scenario: A\r\n    Then a\r\n\r\n  Scenario: B\r\n    Then b\r\n";
    assert.equal(set(text, { A: true, B: false }), text);
    assert.equal(set(text, { B: true }), text.replace("  Scenario: B", "  @regression\r\n  Scenario: B"));
  });

  test("moves a tag the feature or a rule carries down to the scenarios that keep it", () => {
    const text = "@pbi-1 @regression\nFeature: F\n  @ac-1\n  Scenario: A\n    Then a\n\n  @ac-2\n  Scenario: B\n    Then b\n\n  @ac-3\n  Scenario: C\n    Then c\n";
    const out = set(text, { A: false, B: true });
    assert.equal(out, "@pbi-1\nFeature: F\n  @ac-1\n  Scenario: A\n    Then a\n\n  @ac-2 @regression\n  Scenario: B\n    Then b\n\n  @ac-3 @regression\n  Scenario: C\n    Then c\n");
  });

  test("takes the tag off an outline's examples too", () => {
    const text = "Feature: F\n  Scenario Outline: A\n    Then <c>\n\n    @regression\n    Examples:\n      | c |\n      | 1 |\n";
    assert.equal(set(text, { A: false }), text.replace("    @regression\n", ""));
    assert.equal(set(text, { A: true }), text);
  });
});

describe("wordsIn", () => {
  test("reads each line that names a scenario by its title, a bulleted or quoted-title one too", () => {
    const said = ["Done.", 'FAILS BEFORE: "A": no VAT: "today"', '- PASSES BEFORE: "Says "hi"": it does', 'FAILS BEFORE: "C":', 'FAILS BEFORE: "Unknown": x'].join("\n");
    assert.deepEqual([...wordsIn(said, ["A", 'Says "hi"', "C"])], [["A", { passes: false, why: 'no VAT: "today"' }], ['Says "hi"', { passes: true, why: "it does" }]]);
  });

  test("reads a line whatever list marker, emphasis or quotes stand around its parts", () => {
    for (const line of [
      '1. FAILS BEFORE: "T": why', '2) FAILS BEFORE: "T": why', '• FAILS BEFORE: "T": why', '– FAILS BEFORE: "T": why', '- [x] FAILS BEFORE: "T": why', '### FAILS BEFORE: "T": why',
      '**FAILS BEFORE:** "T": why', '**FAILS BEFORE**: "T": why', '**FAILS BEFORE** "T": why', 'FAILS BEFORE: **"T"**: why', 'FAILS BEFORE: "**T**": why', 'FAILS BEFORE: `T`: why',
      '**FAILS BEFORE: "T"**: why', '**FAILS BEFORE: "T":** why', '**FAILS BEFORE: "T": why**', '- `FAILS BEFORE: "T"`: why', '`FAILS BEFORE: "T": why`', '__FAILS BEFORE__: "T": why',
      'FAILS BEFORE: “T”: why', "FAILS BEFORE: 'T': why", 'FAILS BEFORE: «T»: why', 'FAILS BEFORE: T: why', 'FAILS BEFORE: "T" — why', 'FAILS BEFORE： "T"： why',
    ]) assert.deepEqual([...wordsIn(line, ["T"])], [["T", { passes: false, why: "why" }]], line);
  });

  test("keeps the marks that belong to the title or the reason", () => {
    const read = (line: string, ...titles: string[]) => [...wordsIn(line, titles)].map(([t, w]) => [t, w.why]);
    assert.deepEqual(read('FAILS BEFORE: "T": `total` has no `vat`', "T"), [["T", "`total` has no `vat`"]]);
    assert.deepEqual(read('FAILS BEFORE: "T": **no** VAT', "T"), [["T", "**no** VAT"]]);
    assert.deepEqual(read('FAILS BEFORE: ""Hi" is `said`": why', '"Hi" is `said`'), [['"Hi" is `said`', "why"]]);
    assert.deepEqual(read('FAILS BEFORE: “Says “hi””: why', 'Says "hi"'), [['Says "hi"', "why"]]);
  });

  test("a line goes to the longest title it names, and to none when the file lacks its title or it gives no reason", () => {
    const at = (line: string) => [...wordsIn(line, ["A", "A: b"])].map(([t, w]) => [t, w.why]);
    for (const line of ['FAILS BEFORE: "A: b": why', "FAILS BEFORE: A: b: why"]) assert.deepEqual(at(line), [["A: b", "why"]]);
    assert.deepEqual(at('FAILS BEFORE: "A": b: why'), [["A", "b: why"]]);
    for (const line of ['FAILS BEFORE: "A: c": why', 'FAILS BEFORE: "A b": why', '**FAILS BEFORE: "A":**', 'FAILS BEFORE: "A": -', 'It FAILS BEFORE: "A": why']) assert.deepEqual(at(line), [], line);
  });

  test("the last line on a scenario wins", () => {
    assert.deepEqual(wordsIn('FAILS BEFORE: "A": x\nPASSES BEFORE: "A": y', ["A"]).get("A"), { passes: true, why: "y" });
  });
});

describe("judgeUnchanged", () => {
  const one = (title: string, line: number): ItemScenario => ({ path: "f", title, line, outline: false, names: [title], tagged: false });
  const outline: ItemScenario = { path: "f", title: "In <c>", line: 9, outline: true, names: ["In Norway", "In France"], tagged: false };
  const results = (...rs: [string, ScenarioResult["verdict"], string[]?][]): Results =>
    new Map(rs.map(([name, verdict, tags], i) => [`p${i}`, { name, tags: tags ?? [], verdict, reason: verdict === "crash" ? 'UNDEFINED at "a"' : "" }]));
  const judge = (scenarios: ItemScenario[], ran: Results, words: [string, Word][] = [], selected = ran, why?: string) =>
    judgeUnchanged({ scenarios, selected, ran, words: new Map(words), why });

  test("a pass is tagged and recorded, and a failure on a Then loses the tag", () => {
    const j = judge([one("A", 1), one("B", 2)], results(["A", "green"], ["B", "red", [REG]]));
    assert.deepEqual(j.findings, []);
    assert.deepEqual([...j.want.get("f")!], [[1, true], [2, false]]);
    assert.ok(j.notes.some((n) => n.includes('"A" was observed passing before any change')));
    assert.ok(j.notes.some((n) => n.includes('"B"') && n.includes("tag was removed")));
  });

  test("a scenario bdd.run leaves out needs no word and keeps its tag, and a word given anyway sets its tag and note", () => {
    const ran = results(["A", "red"]);
    const silent = judge([one("A", 1), one("L", 2)], ran);
    assert.deepEqual(silent.findings, []);
    assert.deepEqual([...silent.want.get("f")!], [[1, false]]);
    assert.deepEqual(silent.notes, [`"L" isn't run here or at Red, since bdd.run's tag filter leaves it out.`]);

    const passes = judge([one("A", 1), one("L", 2)], ran, [["L", { passes: true, why: "it holds today" }]]);
    assert.deepEqual(passes.findings, []);
    assert.deepEqual([...passes.want.get("f")!], [[1, false], [2, true]]);
    assert.match(passes.notes[0]!, /^"L" isn't run here.*was tagged @regression because it is expected to pass before the change: it holds today$/);

    const fails = judge([one("A", 1), { ...one("L", 2), tagged: true }], ran, [["L", { passes: false, why: "no VAT" }]]);
    assert.deepEqual(fails.findings, []);
    assert.deepEqual([...fails.want.get("f")!], [[1, false], [2, false]]);
    assert.match(fails.notes[0]!, /^"L" isn't run here.*fails before the change: no VAT$/);
    assert.match(fails.notes[1]!, /"L" is said to fail before the change, so its @regression tag was removed/);
  });

  test("a scenario bdd.run leaves out doesn't save an item whose every other scenario passes, since Red doesn't run it", () => {
    for (const words of [[], [["L", { passes: true, why: "x" }]], [["L", { passes: false, why: "x" }]]] as [string, Word][][]) {
      const j = judge([one("A", 1), one("L", 2)], results(["A", "green"]), words);
      assert.equal(j.findings.length, 1);
      assert.match(j.findings[0]!, /every scenario of the item already passes/);
    }
  });

  test("an outline goes by the rows bdd.run selects, rows that share one name included", () => {
    const same: ItemScenario = { ...outline, title: "Same", names: ["Same", "Same"] };
    for (const [s, ran] of [[outline, "In Norway"], [same, "Same"]] as const) {
      const red = judge([s], results([ran, "red"]));
      assert.deepEqual([red.findings, red.want.get("f")!.get(9)], [[], false]);
      const green = judge([s, one("B", 2)], results([ran, "green"], ["B", "red"]));
      assert.deepEqual([green.findings, green.want.get("f")!.get(9)], [[], true]);
      assert.match(judge([s], results([ran, "crash"])).findings[0]!, /needs a reason/, "a row bdd.run selects still needs a word");
    }
  });

  test("one that can't be run needs the agent's word, which decides its tag", () => {
    const ran = results(["A", "crash"], ["B", "crash"], ["C", "crash", [REG]]);
    const j = judge([one("A", 1), one("B", 2), one("C", 3)], ran, [["A", { passes: false, why: "no VAT" }], ["B", { passes: true, why: "it rounds" }]]);
    assert.deepEqual([...j.want.get("f")!], [[1, false], [2, true]]);
    assert.equal(j.findings.length, 1, "a tag alone isn't the agent's word");
    assert.match(j.findings[0]!, /"C".*UNDEFINED.*reason why it fails before the change/);
    assert.ok(j.notes.some((n) => /"A".*fails before the change: no VAT/.test(n)));
    assert.ok(j.notes.some((n) => /"B" was tagged @regression because it is expected to pass.*it rounds/.test(n)));
  });

  test("what the run showed comes before the agent's word", () => {
    const j = judge([one("A", 1), one("B", 2)], results(["A", "green"], ["B", "red"]), [["A", { passes: false, why: "x" }], ["B", { passes: true, why: "y" }]]);
    assert.deepEqual([...j.want.get("f")!], [[1, true], [2, false]]);
  });

  test("a selected scenario the run gave no result for can't be run, for the reason the run gives", () => {
    const j = judge([one("A", 1)], new Map(), [], results(["A", "crash"]), "the run wrote no report");
    assert.match(j.findings[0]!, /the run wrote no report/);
  });

  test("an outline whose rows differ goes back to be split, unless its examples' tags already fit each row", () => {
    const j = judge([outline], results(["In Norway", "green"], ["In France", "red"]));
    assert.match(j.findings[0]!, /"In <c>".*some of its rows already pass/);
    const fits = judge([outline], results(["In Norway", "green", [REG]], ["In France", "red"]));
    assert.deepEqual(fits.findings, []);
    assert.equal(fits.want.size, 0);
    assert.ok(fits.notes.some((n) => n.includes('"In Norway" was observed passing before any change')));
  });

  test("an outline expected to pass with a row that fails goes back to be split", () => {
    const j = judge([outline], results(["In Norway", "crash"], ["In France", "red"]), [["In <c>", { passes: true, why: "x" }]]);
    assert.match(j.findings[0]!, /"In <c>".*split/i);
  });

  test("an outline whose rows pass or can't be run is tagged when the agent expects it to pass, and asks for a word without one", () => {
    const ran = results(["In Norway", "green"], ["In France", "crash"], ["B", "red"]);
    const j = judge([outline, one("B", 2)], ran, [["In <c>", { passes: true, why: "x" }]]);
    assert.deepEqual(j.findings, []);
    assert.equal(j.want.get("f")!.get(9), true);
    assert.deepEqual(j.notes, [
      '"In Norway" was observed passing before any change.',
      `In "In <c>", "In France" can't be run yet. "In <c>" was tagged @regression because what ran of it passed, and the rest is expected to pass before the change: x`,
    ]);
    assert.match(judge([outline, one("B", 2)], ran).findings[0]!, /needs a reason/);
  });

  test("only the rows that didn't run are noted as such, each with its own cause", () => {
    const word = (passes: boolean): [string, Word][] => [["In <c>", { passes, why: "x" }]];
    const leftOut = judge([outline, one("B", 2)], results(["In Norway", "green"], ["B", "red"]));
    assert.equal(leftOut.notes[0], `In "In <c>", "In France" isn't run here or at Red, since bdd.run's tag filter leaves it out.`);

    const red = judge([outline], results(["In Norway", "red"], ["In France", "crash"]), word(false));
    assert.deepEqual(red.notes, [`In "In <c>", "In France" can't be run yet, and fails before the change: x`]);

    const mixed = judge([outline], results(["In Norway", "crash"]), word(false));
    assert.deepEqual(mixed.notes, [
      `In "In <c>", "In France" isn't run here or at Red, since bdd.run's tag filter leaves it out.`,
      `"In <c>" can't be run yet, and fails before the change: x`,
    ]);

    const same: ItemScenario = { ...outline, title: "Same", names: ["Same", "Same"] };
    const shared = judge([same, one("B", 2)], results(["Same", "green"], ["Same", "crash"], ["B", "red"]), [["Same", { passes: true, why: "x" }]]);
    assert.equal(shared.notes[0], 'one of the 2 named "Same" was observed passing before any change.');
    assert.ok(shared.notes[1]!.startsWith(`In "Same", one of the 2 named "Same" can't be run yet. `));
  });

  test("an item whose every scenario passes, or is expected to, proves nothing at Red", () => {
    const j = judge([one("A", 1), one("B", 2)], results(["A", "green"], ["B", "crash"]), [["B", { passes: true, why: "x" }]]);
    assert.equal(j.findings.length, 1);
    assert.match(j.findings[0]!, /every scenario of the item already passes/);
  });
});
