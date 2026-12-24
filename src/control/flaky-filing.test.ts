// #1065: a CI re-run that passes files each test its first run failed as flaky, or comments on the open flaky issue.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fileFlaky, flakyMarker, FLAKY_LABEL, namesTest, type FlakyIssue, type FlakyRerun, type FlakyTracker } from "./flaky-filing.ts";

type Issue = FlakyIssue & { comments: string[] };

function host(seed: Issue[] = [], refuse?: Error) {
  const issues = [...seed];
  const tracker: FlakyTracker = {
    async issuesWithLabel(repo, label) {
      return issues.filter((i) => i.repo === repo && i.labels.includes(label)).map(({ comments: _c, ...i }) => ({ ...i }));
    },
    async comments(repo, n) {
      return issues.find((i) => i.repo === repo && i.number === n)!.comments;
    },
    async fileIssue(repo, p) {
      if (refuse) throw refuse;
      const number = 1001 + issues.length;
      issues.push({ repo, number, title: p.title, body: p.body, open: true, labels: p.labels, comments: [] });
      return number;
    },
    async comment(repo, n, body) {
      issues.find((i) => i.repo === repo && i.number === n)!.comments.push(body);
    },
  };
  return { tracker, issues };
}

const rerun: FlakyRerun = {
  check: "ci", sha: "c0ffee1234567", firstRunUrl: "https://github.com/acme/widgets/actions/runs/7201",
  rerunUrl: "https://github.com/acme/widgets/actions/runs/7211", tests: ["totals include VAT"],
};
const seeded = (number: number, test: string, o: Partial<Issue> = {}): Issue =>
  ({ repo: "acme/widgets", number, title: `Flaky test: ${test}`, body: `"${test}" is flaky`, open: true, labels: [FLAKY_LABEL], comments: [], ...o });

describe("fileFlaky", () => {
  test("files one issue labelled flaky naming the test, the check, the commit, both runs and the item", async () => {
    const h = host();
    const out = await fileFlaky(h.tracker, "acme/widgets", "#482", rerun);
    assert.deepEqual(out, [{ test: "totals include VAT", issue: 1001, action: "filed" }]);
    const [i] = h.issues;
    assert.deepEqual(i.labels, [FLAKY_LABEL]);
    for (const s of ["totals include VAT", '"ci"', "c0ffee1", rerun.firstRunUrl, rerun.rerunUrl, "#482"]) assert.ok(`${i.title}\n${i.body}`.includes(s), s);
  });

  test("comments on the open flaky issue naming the test, and files nothing", async () => {
    const h = host([seeded(900, "totals include VAT")]);
    const out = await fileFlaky(h.tracker, "acme/widgets", "#482", rerun);
    assert.deepEqual(out, [{ test: "totals include VAT", issue: 900, action: "commented" }]);
    assert.equal(h.issues.length, 1);
    assert.equal(h.issues[0].comments.length, 1);
    for (const s of ['"ci"', "c0ffee1", rerun.firstRunUrl, rerun.rerunUrl, "#482"]) assert.ok(h.issues[0].comments[0].includes(s), s);
  });

  test("a closed issue, one without the label, or one for another test doesn't count", async () => {
    const h = host([
      seeded(890, "totals include VAT", { open: false }),
      seeded(895, "totals include VAT", { labels: ["bug"] }),
      seeded(900, "parses the config"),
      seeded(901, "totals include VATs"),
    ]);
    const out = await fileFlaky(h.tracker, "acme/widgets", "#482", rerun);
    assert.deepEqual(out, [{ test: "totals include VAT", issue: 1005, action: "filed" }]);
    assert.ok(h.issues.every((i) => i.comments.length === 0));
  });

  test("the same check run handled again files and comments nothing, even after its issue was closed", async () => {
    const h = host();
    await fileFlaky(h.tracker, "acme/widgets", "#482", rerun);
    h.issues[0].open = false;
    assert.deepEqual(await fileFlaky(h.tracker, "acme/widgets", "#482", rerun), [{ test: "totals include VAT", issue: 1001, action: "already" }]);
    assert.equal(h.issues.length, 1);

    const c = host([seeded(900, "totals include VAT")]);
    await fileFlaky(c.tracker, "acme/widgets", "#482", rerun);
    assert.deepEqual(await fileFlaky(c.tracker, "acme/widgets", "#482", rerun), [{ test: "totals include VAT", issue: 900, action: "already" }]);
    assert.equal(c.issues[0].comments.length, 1);
  });

  test("two tests: one comments on its open issue, the other is filed, and a later test sees an issue filed for an earlier one", async () => {
    const h = host([seeded(900, "totals include VAT")]);
    const out = await fileFlaky(h.tracker, "acme/widgets", "#482", { ...rerun, tests: ["totals include VAT", "rounds to cents", "rounds to cents"] });
    assert.deepEqual(out.map((o) => ("action" in o ? o.action : o.error)), ["commented", "filed"]);
  });

  test("a refused filing answers why, and no test names nothing", async () => {
    const h = host([], Object.assign(new Error("Resource not accessible by integration"), { status: 403 }));
    assert.deepEqual(await fileFlaky(h.tracker, "acme/widgets", "#482", rerun), [{ test: "totals include VAT", error: "403: Resource not accessible by integration" }]);
    assert.deepEqual(await fileFlaky(h.tracker, "acme/widgets", "#482", { ...rerun, tests: [] }), []);
  });

  test("a test whose name starts another's is filed on its own, and later flakes of each go to its own issue", async () => {
    const h = host();
    const two = { ...rerun, tests: ["totals include VAT", "totals"] };
    assert.deepEqual(await fileFlaky(h.tracker, "acme/widgets", "#482", two), [
      { test: "totals include VAT", issue: 1001, action: "filed" },
      { test: "totals", issue: 1002, action: "filed" },
    ]);
    const again = { ...rerun, firstRunUrl: "https://github.com/acme/widgets/actions/runs/7300", tests: ["totals"] };
    assert.deepEqual(await fileFlaky(h.tracker, "acme/widgets", "#482", again), [{ test: "totals", issue: 1002, action: "commented" }]);
    assert.equal(h.issues[0].comments.length, 0);
  });

  test("names a test only by its exact name, and marks a run's test by the run's URL or else its check on the commit", () => {
    assert.ok(namesTest('Flaky test: "signs in"', "signs in"));
    assert.ok(namesTest("Flaky test: signs in", "signs in"));
    assert.ok(namesTest("The test `signs in` fails", "signs in"));
    assert.ok(!namesTest("Flaky test: signs in-app", "signs in"));
    assert.ok(!namesTest("Flaky test: resigns in", "signs in"));
    assert.ok(!namesTest('Flaky test: totals include VAT\nThe test "totals include VAT" failed', "totals"));
    assert.ok(flakyMarker(rerun, "totals").includes(rerun.firstRunUrl));
    assert.ok(flakyMarker({ ...rerun, firstRunUrl: "" }, "totals").includes("ci@c0ffee1234567"));
    assert.notEqual(flakyMarker(rerun, "totals"), flakyMarker(rerun, "totals include VAT"));
    assert.ok(!flakyMarker(rerun, "a --> b").slice(4, -3).includes("-->"));
  });
});
