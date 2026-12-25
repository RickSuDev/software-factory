import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { ALLOWLIST_FILE, clockChecks, elapsedGuard, featureChecks, readAllowlist } from "./elapsed-guard.ts";

function repoWith(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "elapsed-guard-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

test("a step that bounds how long something takes is a check of elapsed time", () => {
  const text = [
    "Feature: x",
    "  Scenario: y",
    "    Then it finishes in under 1.5 seconds",
    "    Then the Floor's data arrives in under 500 ms",
    "    And the tick finishes in less than 2 seconds",
    "    Then the Floor's data arrives within 500 ms",
    "    Then the command ends within 30 seconds",
    "    Then it takes less than 2 seconds",
    "    And the cell waited at most 1 minute",
    "    And it answered no more than 35 seconds after it asked",
    "    Given item 701's stage began waiting on CI 5 minutes ago",
    "    Then the step's time limit is 60 seconds",
    '    Given the step "Then it finishes in under 1.5 seconds"',
    "  A description that says it loads in under 1.5 seconds",
    "    | Then it finishes in under 1.5 seconds |",
  ].join("\n");
  assert.deepEqual(featureChecks(text), [3, 4, 5, 6, 7, 8, 9, 10]);
});

test("a time on a fake clock, or inside a quote with escaped quotes, bounds no elapsed time", () => {
  const text = [
    "Feature: x",
    "  Scenario: y",
    "    And the second worker's fake clock moves at most 30 seconds on",
    "    And each tick came at most 1 second after the one before, on its clock",
    '    And the step "When it runs on \\"takes over within 30 seconds\\"" holds',
  ].join("\n");
  assert.deepEqual(featureChecks(text), []);
});

test("a Scenario Outline step whose time limit comes from its Examples table is a check", () => {
  const text = [
    "Feature: x",
    "  Scenario Outline: y",
    "    Then it finishes in under <limit>",
    "    And the data arrives within <ms> ms",
    "    And it shows <state>",
    "",
    "    Examples:",
    "      | limit       | ms   | state |",
    "      | 1.5 seconds | 1500 | green |",
    "",
    "  Scenario Outline: z",
    "    Then it shows <state> in under <what>",
    "    Examples:",
    "      | state | what       |",
    "      | green | two items  |",
    "  Scenario: w",
    "    Then it shows <limit>",
    "    Examples:",
    "      | limit       |",
    "      | in under 1 second |",
  ].join("\n");
  assert.deepEqual(featureChecks(text), [3, 4]);
});

test("a step definition comparing a clock difference to a limit, inline or kept in a name, is a check", () => {
  const code = [
    "assert.ok(performance.now() - from < 1500);",
    'assert.ok(Date.now() - started <= 2_000, "too slow");',
    "if (Date.now() - t0 > LIMIT_MS) throw new Error();",
    "const ms = performance.now() - from;",
    'assert.ok(ms < 1500, "took too long");',
    "const since = new Date(Date.now() - 5 * 60_000);",
    "const took = performance.now() - from;",
    "console.log(`the read took ${took} ms`);",
    "while (Date.now() - start < limit) await sleep(10);",
    "const f = (x: number) => x;",
  ].join("\n");
  assert.deepEqual(clockChecks(code), [1, 2, 3, 5]);
});

test("a check written over several lines, kept in a property, rounded, or from a stored end reading is a check", () => {
  assert.deepEqual(clockChecks("assert.ok(\n  Date.now() - from < 1500,\n  'slow');"), [2]);
  assert.deepEqual(clockChecks("const end = performance.now();\nassert.ok(end - from < 1500);"), [2]);
  assert.deepEqual(clockChecks("c.ran = { ms: Date.now() - from };\nassert.ok(c.ran.ms < 1500);"), [2]);
  assert.deepEqual(clockChecks("c.ms = Date.now() - from;\nassert.ok(c.ms <= 1500);"), [2]);
  assert.deepEqual(clockChecks("const took = Math.round(performance.now() - from);\nassert.ok(took < 1500);"), [2]);
  assert.deepEqual(clockChecks("const s = (Date.now() - from) / 1000;\nif (s > 5) {\n  throw new Error('slow');\n}"), [2]);
});

test("a difference less a method's reading of the earlier time is a check", () => {
  assert.deepEqual(clockChecks("assert.ok(Date.now() - since.getTime() < 2000);"), [1]);
  assert.deepEqual(clockChecks("assert.ok(Date.now() - start.valueOf() < 2000);"), [1]);
  assert.deepEqual(clockChecks("const el = Date.now() - c.since.getTime();\nassert.ok(el < 2000);"), [2]);
});

test("an if whose block throws after other statements is a check, and one whose block only logs is not", () => {
  const code = 'const el = performance.now() - t0;\nif (el > 1500) {\n  console.log(el);\n  throw new Error("slow");\n}';
  assert.deepEqual(clockChecks(code), [2]);
  assert.deepEqual(clockChecks("const el = performance.now() - t0;\nif (el > 1500) {\n  console.log(el);\n}\nthrow x;"), []);
});

test("a check in a string, a comment or a polling loop is no check", () => {
  const code = [
    "// assert.ok(Date.now() - from < 1500);",
    "/* assert.ok(Date.now() - from < 1500); */",
    "write(`assert.ok(Date.now() - from < 1500);",
    "assert.ok(Date.now() - from < 1500);`);",
    "while (Date.now() - start < limit) {",
    "  await sleep(10);",
    "}",
    "const end = Date.now() + 5000;",
    "assert.ok(end > 0);",
  ].join("\n");
  assert.deepEqual(clockChecks(code), []);
});

test("a regex literal holding a quote, a backtick or a `/*` hides no check after it", () => {
  const check = "assert.ok(Date.now() - from < 1500);";
  assert.deepEqual(clockChecks(`const plain = (s) => s.replace(/\`/g, "");\n${check}`), [2]);
  assert.deepEqual(clockChecks(`const bare = /done/i;\n${check}`), [2]);
  assert.deepEqual(clockChecks(`const ok = !/^a:\\/\\/[^/*]+\\//i.test(u);\n${check}`), [2]);
  assert.deepEqual(clockChecks(`const q = /it's/;\nif (x) return /"/.test(y);\n${check}`), [3]);
  assert.deepEqual(clockChecks(`const half = a / 2 / 3;\n${check}`), [2]);
});

test("a template nested in another's `${...}` hides no check after it, and its text is still no check", () => {
  const check = "assert.ok(Date.now() - from < 1500);";
  const quote = "const q = (s) => `'${s.replace(/'/g, `'\\\\''`)}'`;";
  assert.deepEqual(clockChecks(`${quote}\n${check}`), [2]);
  assert.deepEqual(clockChecks("write(`a ${`b ${'it\\'s'} assert.ok(Date.now() - from < 1500);`} c`);"), []);
  assert.deepEqual(clockChecks("write(`${ {a: 1}.a } x`);\n" + check), [2]);
});

test("the guard names each check with its file, its line and the alternative", () => {
  const root = repoWith({
    "features/pbi-900-quick.feature": "Feature: x\n  Scenario: y\n    Then it finishes in under 1.5 seconds\n",
    "features/steps/pbi-900.steps.ts": "// a\nassert.ok(performance.now() - from < 1500);\n",
    "features/steps/pbi-901.steps.ts": "// nothing\n",
  });
  try {
    const g = elapsedGuard(root);
    assert.equal(g.ok, false);
    assert.deepEqual(g.findings.map((f) => `${f.file}:${f.line}`), ["features/pbi-900-quick.feature:3", "features/steps/pbi-900.steps.ts:2"]);
    for (const f of g.findings) assert.match(f.message, /fake timers.*in flight/);
    assert.match(g.report, /features\/pbi-900-quick\.feature:3/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a file on the allowlist may hold as many checks as it lets, and no more", () => {
  const slow = "Feature: x\n  Scenario: y\n    Then a finishes in under 1 second\n    Then b finishes in under 2 seconds\n";
  const root = repoWith({ "features/pbi-900-slow.feature": slow, [ALLOWLIST_FILE]: JSON.stringify({ "features/pbi-900-slow.feature": { checks: 2, reason: "real processes" } }) });
  try {
    assert.deepEqual(readAllowlist(root), new Map([["features/pbi-900-slow.feature", { checks: 2, reason: "real processes" }]]));
    assert.equal(elapsedGuard(root).ok, true);
    writeFileSync(join(root, "features/pbi-900-slow.feature"), `${slow}    Then c finishes in under 3 seconds\n`);
    const g = elapsedGuard(root);
    assert.equal(g.ok, false);
    assert.equal(g.findings.length, 1);
    assert.equal(g.findings[0].file, "features/pbi-900-slow.feature");
    assert.match(g.findings[0].message, /holds 3 .* allowlist lets it hold 2/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an allowlist entry without a written reason, or a bare count, is an error", () => {
  for (const entry of [2, { checks: 2 }, { checks: 2, reason: "  " }]) {
    const root = repoWith({ [ALLOWLIST_FILE]: JSON.stringify({ "features/a.feature": entry }) });
    try {
      assert.throws(() => readAllowlist(root), /features\/a\.feature/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("a repo without an allowlist has an empty one", () => {
  const root = repoWith({ "features/a.feature": "Feature: a\n" });
  try {
    assert.equal(readAllowlist(root), null);
    assert.equal(elapsedGuard(root).ok, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// #783: the guard itself, over this repo. A new scenario or step definition that asserts elapsed time fails here.
test("this repo's scenarios and step definitions assert no elapsed time beyond the allowlist", () => {
  const g = elapsedGuard(process.cwd());
  assert.equal(g.ok, true, g.report);
});

test("the allowlist names no file of #728's", () => {
  const a = readAllowlist(process.cwd()) ?? new Map();
  assert.ok(!a.has("features/pbi-728-floor-reads-ci-at-once.feature"));
  assert.ok(!a.has("features/steps/pbi-728.steps.ts"));
});
