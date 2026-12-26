import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readStepFile, scan, selectedPickles, stepFilesFor } from "./step-files.ts";

/** A practice repo under a temp directory, with the given files, removed once `use` has run. */
function practice(files: Record<string, string>, use: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "step-files-test-"));
  try {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const KETTLE = `Feature: Kettle

  @kettle
  Scenario: It boils
    Given the kettle holds 3 cups
    When the kettle named "Brew" is switched on
    Then the kettle boils

  Scenario: It pours
    Given the kettle holds 1 cups
    Then the kettle pours
`;

test("a step file's definitions are read from strings, regular expressions and templates without holes", () => {
  const r = readStepFile(`
Given("the kettle holds {int} cups", function () {});
When(/^the kettle named "([^"]*)" is switched on$/, function () {});
Then(\`the kettle boils\`, function () {});
`);
  assert.deepEqual(r.definitions, [
    { kind: "expression", text: "the kettle holds {int} cups" },
    { kind: "regexp", source: '^the kettle named "([^"]*)" is switched on$', flags: "" },
    { kind: "expression", text: "the kettle boils" },
  ]);
  assert.equal(r.opaque, false);
});

test("a definition named by a const, or by a loop over strings, is read from its literals", () => {
  const r = readStepFile(`
const ONE = /^one (\\d+)$/;
Given(ONE, function () {});
for (const step of ["it rains", "it pours"]) Then(step, function () {});
`);
  assert.deepEqual(r.definitions, [
    { kind: "regexp", source: "^one (\\d+)$", flags: "" },
    { kind: "expression", text: "it rains" },
    { kind: "expression", text: "it pours" },
  ]);
});

test("code in a template literal, such as a practice step file a step writes, isn't read as the file's own", () => {
  const r = readStepFile(`
const PRACTICE = \`import { Given } from "@cucumber/cucumber";
Given("a practice step \${"x"}", function () {});
\`;
// Given("a step in a comment", function () {});
Then("the real step", function () {});
`);
  assert.deepEqual(r.definitions, [{ kind: "expression", text: "the real step" }]);
});

test("a regular expression holding a quote doesn't start a string", () => {
  const { literals } = scan(`const re = /["'\`]/; Given("after it", () => {});`);
  assert.deepEqual(literals.map((l) => [l.kind, l.value]), [["regexp", "[\"'`]"], ["string", "after it"]]);
});

test("a template's ${} part is read as code, so a regular expression holding a quote in it ends where it should", () => {
  const r = readStepFile(`
const q = (s: string) => \`'\${s.replace(/'/g, \`'\\\\''\`)}'\`;
Given("after the template", () => {});
`);
  assert.deepEqual(r.definitions, [{ kind: "expression", text: "after the template" }]);
});

test("a definition built at run time from one literal is matched as a regular expression, and from several by its words", () => {
  const r = readStepFile(`
Given(re(\`item ([0-9]+) is Queued\`), function () {});
Then(\`the page names \${WHO} as the owner\`, function () {});
When(SOMEWHERE, function () {});
`);
  assert.deepEqual(r.definitions, [
    { kind: "pattern", sources: ["item ([0-9]+) is Queued"] },
    { kind: "words", words: ["the page names", "as the owner"] },
  ]);
  assert.equal(r.opaque, true);
});

test("a hook's tags and a parameter type's name and pattern are read", () => {
  const r = readStepFile(`
Before({ tags: "@kettle and not @db", timeout: 5 }, function () {});
After("@kettle", function () {});
After(function () {});
defineParameterType({ name: "stage", regexp: /[a-z]+/ });
`);
  assert.deepEqual(r.hookTags, ["@kettle and not @db", "@kettle"]);
  assert.deepEqual(r.parameterTypes.map((p) => [p.name, p.regexps.map(String)]), [["stage", ["/[a-z]+/"]]]);
});

test("a run's scenarios are kept to those its --tags and --name select", () => {
  practice({ "features/kettle.feature": KETTLE }, (dir) => {
    assert.deepEqual(selectedPickles({ cwd: dir, paths: ["features/kettle.feature"] }).map((p) => p.name), ["It boils", "It pours"]);
    assert.deepEqual(selectedPickles({ cwd: dir, paths: [], args: ["--tags", "@kettle"] }).map((p) => p.name), ["It boils"]);
    assert.deepEqual(selectedPickles({ cwd: dir, paths: ["features/kettle.feature:9"], args: ["--name=^It pours$"] }).map((p) => p.name), ["It pours"]);
  });
});

test("a run loads the step files that define its steps, and none of the others", () => {
  practice(
    {
      "features/kettle.feature": KETTLE,
      "features/steps/a.steps.ts": `Given("the kettle holds {int} cups", () => {});\nWhen("the kettle named {string} is switched on", () => {});\n`,
      "features/steps/b.steps.ts": `Then("the kettle boils", () => {});\nThen("the kettle pours", () => {});\n`,
      "features/steps/other.steps.ts": `Given("a teapot", () => {});\n`,
    },
    (dir) => {
      assert.deepEqual(stepFilesFor({ cwd: dir, paths: ["features/kettle.feature"] }), ["features/steps/a.steps.ts", "features/steps/b.steps.ts"]);
      assert.deepEqual(stepFilesFor({ cwd: dir, paths: ["features/kettle.feature"], args: ["--name", "^It pours$"] }), [
        "features/steps/a.steps.ts",
        "features/steps/b.steps.ts",
      ]);
    },
  );
});

test("a file with a hook a scenario's tags select, and the file that defines a parameter type a chosen file uses, are loaded too", () => {
  practice(
    {
      "features/kettle.feature": KETTLE,
      "features/steps/a.steps.ts": `Given("the kettle holds {int} cups", () => {});\nWhen("the kettle named {name} is switched on", () => {});\nThen("the kettle {word}", () => {});\n`,
      "features/steps/types.steps.ts": `defineParameterType({ name: "name", regexp: /"[^"]*"/ });\n`,
      "features/steps/hooks.steps.ts": `Before({ tags: "@kettle" }, () => {});\n`,
      "features/steps/elsewhere.steps.ts": `Before({ tags: "@teapot" }, () => {});\n`,
    },
    (dir) => {
      assert.deepEqual(stepFilesFor({ cwd: dir, paths: ["features/kettle.feature"] }), [
        "features/steps/a.steps.ts",
        "features/steps/hooks.steps.ts",
        "features/steps/types.steps.ts",
      ]);
    },
  );
});

test("a step no readable definition matches brings in every file whose definitions can't be read, so it's still found", () => {
  practice(
    {
      "features/kettle.feature": "Feature: K\n  Scenario: S\n    Given the kettle holds 3 cups\n    Then a song nobody wrote\n",
      "features/steps/a.steps.ts": `Given("the kettle holds {int} cups", () => {});\n`,
      "features/steps/opaque.steps.ts": `Then(makeStep(), () => {});\n`,
      "features/steps/other.steps.ts": `Then("a teapot", () => {});\n`,
    },
    (dir) => {
      assert.deepEqual(stepFilesFor({ cwd: dir, paths: ["features/kettle.feature"] }), ["features/steps/a.steps.ts", "features/steps/opaque.steps.ts"]);
    },
  );
});

test("a step only a run-time definition's words match still brings in the opaque files, since one may be what defines it", () => {
  practice(
    {
      "features/kettle.feature": 'Feature: K\n  Scenario: S\n    Then the kettle names "Brew"\n',
      "features/steps/words.steps.ts": `const q = '"';\nThen(\`names \${q}\`, () => {});\n`,
      "features/steps/opaque.steps.ts": `Then(makeStep(), () => {});\n`,
      "features/steps/other.steps.ts": `Then("a teapot", () => {});\n`,
    },
    (dir) => {
      assert.deepEqual(stepFilesFor({ cwd: dir, paths: ["features/kettle.feature"] }), ["features/steps/opaque.steps.ts", "features/steps/words.steps.ts"]);
    },
  );
});

test("a step an exact definition matches leaves the opaque files out", () => {
  practice(
    {
      "features/kettle.feature": "Feature: K\n  Scenario: S\n    Given the kettle holds 3 cups\n",
      "features/steps/a.steps.ts": `Given("the kettle holds {int} cups", () => {});\n`,
      "features/steps/opaque.steps.ts": `Then(makeStep(), () => {});\n`,
    },
    (dir) => {
      assert.deepEqual(stepFilesFor({ cwd: dir, paths: ["features/kettle.feature"] }), ["features/steps/a.steps.ts"]);
    },
  );
});

test("two files that define one step are both loaded, so the run reports it ambiguous as a full run does", () => {
  practice(
    {
      "features/kettle.feature": "Feature: K\n  Scenario: S\n    Given the kettle holds 3 cups\n",
      "features/steps/a.steps.ts": `Given("the kettle holds {int} cups", () => {});\n`,
      "features/steps/b.steps.ts": `Given(/^the kettle holds (\\d+) cups$/, () => {});\n`,
    },
    (dir) => {
      assert.deepEqual(stepFilesFor({ cwd: dir, paths: ["features"] }), ["features/steps/a.steps.ts", "features/steps/b.steps.ts"]);
    },
  );
});
