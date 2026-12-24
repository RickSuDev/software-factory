import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decidingDodCheck, lastCheckFailures, mergeBlocker, untickedDodLines } from "./merge.ts";

const body = (dod: string, extra = "") =>
  `Builds it.\n\n${extra}## Definition of Done\n\nThe factory checked these lines at c1.\n\n${dod}\n\n## Shadow risk tier\n\n**Low**.\n\n- [ ] not a DoD line\n`;

describe("untickedDodLines", () => {
  test("returns each unticked line of the Definition of Done section, without the note for the person who merges", () => {
    const b = body("- [x] Tests pass\n- [ ] No secret in the diff *(for the person who merges to check)*\n- [X] Names the task *(for the person who merges to check)*");
    assert.deepEqual(untickedDodLines(b), ["No secret in the diff"]);
  });

  test("ignores unticked boxes outside the Definition of Done", () => {
    assert.deepEqual(untickedDodLines(body("- [x] Tests pass", "## Try it\n\n- [ ] Try it on staging\n\n")), []);
  });

  test("reads a body with CRLF line ends and a Definition of Done at its very end", () => {
    assert.deepEqual(untickedDodLines("## Definition of Done\r\n\r\n- [ ] A *(for the person who merges to check)*\r\n"), ["A"]);
  });

  test("a body with no Definition of Done section leaves no line", () => {
    assert.deepEqual(untickedDodLines("Just a PR\n- [ ] something"), []);
  });
});

describe("mergeBlocker", () => {
  const view = { mergeState: "clean" as const, headSha: "h", body: body("- [x] Tests pass"), approvedBy: ["octo"] };

  test("a clean, approved PR with every DoD line ticked has no blocker", () => {
    assert.equal(mergeBlocker(view), null);
  });

  test("a PR GitHub doesn't read clean, with no approval, or with an unticked DoD line is held", () => {
    assert.match(mergeBlocker({ ...view, mergeState: "blocked" })!, /blocked/);
    assert.match(mergeBlocker({ ...view, approvedBy: [] })!, /approv/);
    assert.match(mergeBlocker({ ...view, body: body("- [ ] X *(for the person who merges to check)*") })!, /X/);
  });
});

describe("lastCheckFailures", () => {
  const at = (s: number) => new Date(1_700_000_000_000 + s * 1000);
  const v = (line: number, status: string, s: number, reason = "r") => ({ line, text: `line ${line} text`, status, reason, at: at(s) });

  test("no check at the head fails no line", () => {
    assert.deepEqual(lastCheckFailures([]), []);
  });

  test("returns each line the check failed, in line order, and not the ones it passed", () => {
    assert.deepEqual(lastCheckFailures([v(3, "failed", 1, "no spec"), v(1, "passed", 1)]), [{ line: 3, text: "line 3 text", reason: "no spec" }]);
  });

  test("only the last check at the head counts, so a line that failed and then passed doesn't hold the merge", () => {
    assert.deepEqual(lastCheckFailures([v(1, "failed", 1), v(3, "passed", 1), v(1, "passed", 2), v(3, "passed", 2)]), []);
  });

  test("a line that passed and then failed at the same head holds the merge", () => {
    assert.deepEqual(lastCheckFailures([v(3, "passed", 1), v(3, "failed", 2, "later")]), [{ line: 3, text: "line 3 text", reason: "later" }]);
  });

  test("a line left for the person who merges isn't a failure", () => {
    assert.deepEqual(lastCheckFailures([v(4, "person", 1)]), []);
  });
});

describe("decidingDodCheck", () => {
  const at = (s: number) => new Date(1_700_000_000_000 + s * 1000);
  const v = (sha: string, line: number, status: string, s: number) => ({ sha, line, text: `line ${line} text`, status, reason: "r", at: at(s) });
  const failed3 = [{ line: 3, text: "line 3 text", reason: "r" }];

  test("the last check at the head decides, so a line that failed at an older checked head doesn't hold it", () => {
    assert.deepEqual(decidingDodCheck([v("old", 3, "failed", 1), v("new", 3, "passed", 2)], "new"), { sha: "new", lines: [] });
  });

  test("a head no check ran at keeps the hold of the run's newest check, naming the commit it ran at", () => {
    assert.deepEqual(decidingDodCheck([v("c1", 3, "failed", 1), v("c1", 1, "passed", 1)], "c3"), { sha: "c1", lines: failed3 });
  });

  test("a head no check ran at merges when the run's newest check passed every line", () => {
    assert.deepEqual(decidingDodCheck([v("c1", 3, "failed", 1), v("c2", 3, "passed", 2)], "c3"), { sha: "c2", lines: [] });
  });

  test("no check on the run fails no line", () => {
    assert.deepEqual(decidingDodCheck([], "c1"), { sha: "c1", lines: [] });
  });
});
