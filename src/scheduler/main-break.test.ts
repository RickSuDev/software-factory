import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { bugItem, causeStandsComment, compareWithParent } from "./main-break.ts";

describe("compareWithParent (PBI 255)", () => {
  const run = (name: string, status: "success" | "failure" | "pending" | "cancelled") => ({ name, status, url: `u/${name}` });

  test("a merge that fails a check its first parent passed broke main, and every failed check is listed", () => {
    const got = compareWithParent([run("test", "failure"), run("lint", "failure"), run("bdd", "success")], [run("test", "success"), run("lint", "failure")]);
    assert.equal(got.verdict, "broke");
    assert.deepEqual(got.failed.map((r) => r.name), ["test", "lint"]);
  });

  test("a merge that fails only checks its first parent failed found main already red", () => {
    assert.equal(compareWithParent([run("test", "failure")], [run("test", "failure"), run("bdd", "success")]).verdict, "already red");
  });

  test("a check its first parent never ran counts as passed there, so the merge broke main", () => {
    assert.equal(compareWithParent([run("test", "failure")], []).verdict, "broke");
  });

  test("a check still running on the first parent leaves it undecided", () => {
    assert.equal(compareWithParent([run("test", "failure")], [run("test", "pending")]).verdict, "undecided");
  });

  test("a check cancelled on the first parent counts as never run there, so the merge broke main", () => {
    assert.equal(compareWithParent([run("test", "failure")], [run("test", "cancelled")]).verdict, "broke");
  });

  test("a merge whose only unpassed runs were cancelled failed nothing, so it reads as cancelled", () => {
    assert.equal(compareWithParent([run("test", "cancelled"), run("lint", "success")], [run("test", "failure")]).verdict, "cancelled");
  });

  test("a matrix's jobs count as one check, since a test can move between them", () => {
    assert.equal(compareWithParent([run("tests (4)", "failure"), run("ci", "failure")], [run("tests (3)", "failure"), run("tests (4)", "success"), run("ci", "failure")]).verdict, "already red");
    assert.equal(compareWithParent([run("tests (4)", "failure")], [run("tests (3)", "success"), run("tests (4)", "success")]).verdict, "broke");
    assert.equal(compareWithParent([run("tests (4)", "failure")], [run("tests (3)", "pending"), run("tests (4)", "success")]).verdict, "undecided");
  });

  test("with no failed check run, nothing can be compared", () => {
    assert.equal(compareWithParent([run("test", "success")], []).verdict, "no checks");
  });
});

describe("bugItem (PBI 255)", () => {
  const base = { sha: "m3rg0010123456789", branch: "main", prNumber: 57, prUrl: "https://github.com/acme/widgets/pull/57", itemExternalId: "482" };

  test("names the merge commit, its PR and item, and each failed check with its URL on one line", () => {
    const { title, body } = bugItem({ ...base, checks: [{ name: "test", url: "https://x/runs/901", tests: ["parses the config"] }, { name: "bdd", url: "https://x/runs/902", tests: [] }] });
    assert.match(title, /m3rg001/);
    assert.match(body, /m3rg0010123456789/);
    assert.match(body, /PR #57/);
    assert.match(body, /item #482/);
    assert.ok(body.split("\n").includes("- test: https://x/runs/901"));
    assert.ok(body.split("\n").includes("- bdd: https://x/runs/902"));
    assert.match(body, /Failing tests[^\n]*\n- parses the config$/m);
    assert.match(body, /^## Acceptance criteria\n\n- /m);
  });

  test("says no log names a failing test, and lists none, when none does", () => {
    const { body } = bugItem({ ...base, checks: [{ name: "build", url: "u", tests: [] }] });
    assert.doesNotMatch(body, /^Failing tests/m);
    assert.match(body, /No check's log names a failing test\./);
  });

  test("says on one line of its own that it implements the design spec's §10 \"Red main\" rule (PBI 354)", () => {
    const { body } = bugItem({ ...base, checks: [{ name: "test", url: "https://x/runs/901", tests: ["parses the config"] }, { name: "bdd", url: "https://x/runs/902", tests: [] }] });
    const lines = body.split("\n").filter((l) => /§\s*10\b/.test(l));
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^Implements: .*§10 .*Red main/);
    assert.equal((body.match(/§/g) ?? []).length, 1);
  });
  const criteria = (body: string) => {
    const lines = body.split("\n");
    const at = lines.indexOf("## Acceptance criteria");
    const rest = lines.slice(at + 1);
    const end = rest.findIndex((l) => l.startsWith("#"));
    return (end < 0 ? rest : rest.slice(0, end)).filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
  };

  test("#1058: asks for each failed check and each failing test to pass on every run, so the same cause can't break main again", () => {
    const { body } = bugItem({ ...base, checks: [{ name: "test", url: "u1", tests: ["parses the config", "reads the board"] }, { name: "build", url: "u2", tests: [] }] });
    const got = criteria(body);
    for (const what of ["`test`", "`build`", '"parses the config"', '"reads the board"']) {
      assert.ok(got.some((c) => c.includes(what) && /every run/.test(c)), `${what}: ${JSON.stringify(got)}`);
    }
    assert.ok(got.some((c) => /can't break `main` again/.test(c)), JSON.stringify(got));
  });

  test("#1058: says a CI run that passes on a re-run doesn't meet the criteria, and no criterion asks only for CI to pass on main", () => {
    const { body } = bugItem({ ...base, checks: [{ name: "test", url: "u1", tests: ["parses the config"] }] });
    const got = criteria(body);
    const section = body.slice(body.indexOf("## Acceptance criteria"), body.indexOf("## Failed checks")).split("\n");
    assert.ok(section.some((l) => /re-run/.test(l) && /doesn't meet/.test(l) && !l.startsWith("- ")), section.join("\n"));
    assert.ok(!got.some((c) => /re-run/.test(c)), JSON.stringify(got));
    assert.deepEqual(got.filter((c) => /pass/.test(c) && /\bmain\b/.test(c) && !/every run/.test(c)), []);
  });

  test("#1058: a check with more failing tests than are listed asks for the rest to pass on every run too", () => {
    const tests = Array.from({ length: 23 }, (_, i) => `t${i}`);
    const got = criteria(bugItem({ ...base, checks: [{ name: "test", url: "u1", tests }] }).body);
    assert.ok(got.some((c) => c.includes('"t19"')));
    assert.ok(!got.some((c) => c.includes('"t20"')));
    assert.ok(got.some((c) => /and 3 more/.test(c) && /every run/.test(c)), JSON.stringify(got));
  });

  test("#1058: each failed check gets at most two criteria, however many tests fail", () => {
    const tests = Array.from({ length: 22 }, (_, i) => `t${i}`);
    const checks = [1, 2, 3, 4].map((n) => ({ name: `tests (${n})`, url: `u${n}`, tests })).concat([{ name: "ci", url: "u5", tests: [] }]);
    assert.equal(criteria(bugItem({ ...base, checks }).body).length, 9);
  });
});

describe("causeStandsComment (#1058)", () => {
  test("names the commit main is green at, the merge that broke it, and says the cause still stands", () => {
    const body = causeStandsComment({ branch: "main", greenSha: "l4ter01abc", mergeSha: "m3rg001def" });
    assert.match(body, /green at commit `l4ter01abc`/);
    assert.match(body, /m3rg001def/);
    assert.match(body, /cause that broke `main` still stands/);
    assert.equal(body.match(/green at/g)?.length, 1);
  });
});
