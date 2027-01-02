// #540: the scenarios of the PBIs a repo already shipped, as the readiness judge reads them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asksOfShipped, earlierThan, shippedParts, shippedScenarios, type ShippedFile } from "./shipped-scenarios.ts";

const feature = (tag: string, body: string) => `${tag}\nFeature: Exports\n  A person exports a month.\n\n${body}`;
const simple = (name: string) => `  @ac-1\n  Scenario: ${name}\n    # a note\n    Given a month\n    Then it ends\n`;
const parsed = (f: ShippedFile) => [f.head, ...f.lines].map((l) => JSON.parse(l));

test("only a line that asks about an earlier PBI's scenarios needs them", () => {
  assert.ok(asksOfShipped("No acceptance criterion contradicts behaviour that a scenario of an earlier shipped PBI checks, unless the item says it replaces that behaviour and names that PBI."));
  assert.ok(!asksOfShipped("Every acceptance criterion can become a Given/When/Then scenario that a test can check, and that still holds on `main` and on later branches after the item merges."));
  assert.ok(!asksOfShipped("The item fits one Sprint."));
});

test("each scenario is one JSON line with its PBI, its steps and their tables and texts, with no tag, comment or description", () => {
  const body = [
    "  Background:", "    Given a shop", "",
    "  Rule: Empty months", "    Background:", "      Given no records", "",
    "    Scenario Outline: A <kind> month", "      When a person exports:", "        | month | <kind> |", '      Then it says:', '        """', "        # refused", '        """', "",
    "      Examples:", "        | kind  |", "        | empty |", "",
  ].join("\n");
  const [f] = shippedScenarios([{ path: "features/a.feature", text: feature("@db @pbi-41", body) }]);
  assert.equal(f.pbi, 41);
  assert.deepEqual(parsed(f), [
    { pbi: 41, feature: "Exports", background: ["Given a shop"] },
    { pbi: 41, rule: "Empty months", background: ["Given no records"] },
    { pbi: 41, scenario: "A <kind> month", steps: ["When a person exports:\n| month | <kind> |", 'Then it says:\n"""\n# refused\n"""'], examples: ["| kind |\n| empty |"] },
  ]);
});

test("a file with no PBI tag belongs to no PBI, and one that doesn't parse is given whole", () => {
  const broken = "@pbi-7\nFeature: X\n  Scenario: S\n    Given a\n    nonsense\n";
  const out = shippedScenarios([
    { path: "features/none.feature", text: feature("@db", simple("Loose")) },
    { path: "features/broken.feature", text: broken },
    { path: "features/empty.feature", text: "" },
  ]);
  assert.deepEqual(out.map(parsed), [[{ pbi: 7, feature: "features/broken.feature" }, { pbi: 7, text: broken }]]);
});

test("an item's own scenarios aren't an earlier PBI's", () => {
  const files = shippedScenarios([41, 410].map((n) => ({ path: `features/${n}.feature`, text: feature(`@pbi-${n}`, simple(`S${n}`)) })));
  assert.deepEqual(earlierThan(files, "41").map((f) => f.pbi), [410]);
  assert.deepEqual(earlierThan(files, "9").map((f) => f.pbi), [41, 410]);
});

test("the parts hold every scenario once within the limit, and a file over it is split with its first line on each part", () => {
  const file = (pbi: number, n: number): ShippedFile => ({ pbi, head: `head-${pbi}`, lines: Array.from({ length: n }, (_, i) => `line-${pbi}-${i}`) });
  const files = [file(1, 2), file(2, 12), file(3, 1)];
  const parts = shippedParts(files, 50);
  for (const p of parts) assert.ok(p.length <= 50, p);
  const lines = parts.flatMap((p) => p.split("\n"));
  assert.deepEqual(lines.filter((l) => l.startsWith("line")), files.flatMap((f) => f.lines));
  for (const p of parts) for (const l of p.split("\n")) if (l.startsWith("line")) assert.ok(p.includes(`head-${l.split("-")[1]}`), p);
  assert.deepEqual(shippedParts([file(1, 1), file(2, 1)], 1000), ["head-1\nline-1-0\nhead-2\nline-2-0"]);
  assert.deepEqual(shippedParts([], 50), []);
});
