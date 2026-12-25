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
    "    Given item 701's stage began waiting on CI 5 minutes ago",
    "    Then the step's time limit is 60 seconds",
    '    Given the step "Then it finishes in under 1.5 seconds"',
    "  A description that says it loads in under 1.5 seconds",
    "    | Then it finishes in under 1.5 seconds |",
  ].join("\n");
  assert.deepEqual(featureChecks(text), [3, 4, 5]);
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
  const root = repoWith({ "features/pbi-900-slow.feature": slow, [ALLOWLIST_FILE]: JSON.stringify({ "features/pbi-900-slow.feature": 2 }) });
  try {
    assert.deepEqual(readAllowlist(root), new Map([["features/pbi-900-slow.feature", 2]]));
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
