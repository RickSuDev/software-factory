// PBI 1091: Specify's agent reports a criterion only the item's own branch, diff, PR or merge base can show, and the
// engine asks the Product Owner to change it instead of locking a scenario for it.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { criterionChangeQuestion } from "./engine.ts";

const CRITERIA = ["A refund over 500 EUR needs a second approval", "No file under `.github/workflows` changes in this item", "The PR's title starts with the item's number"];

describe("criterionChangeQuestion", () => {
  test("is null when the reply reports no criterion", () => {
    assert.equal(criterionChangeQuestion("done", CRITERIA), null);
  });

  test("names each reported criterion on its own line, quoting its text and the agent's reason", () => {
    const q = criterionChangeQuestion("CRITERION CHANGE: @ac-2: only the item's own diff can show it\nCRITERION CHANGE: @ac-3: only its PR can\ndone", CRITERIA)!;
    const lines = q.split("\n");
    const ac2 = lines.find((l) => l.includes("@ac-2"))!;
    assert.match(ac2, /change/i);
    assert.ok(ac2.includes("No file under `.github/workflows` changes in this item"));
    assert.ok(ac2.includes("only the item's own diff can show it"));
    assert.ok(lines.some((l) => l.includes("@ac-3") && l.includes("The PR's title starts with the item's number")));
    assert.ok(!q.includes("@ac-1"));
    assert.match(q, /default branch/);
  });

  test("ignores a tag the item has no criterion for, and a repeated tag", () => {
    assert.equal(criterionChangeQuestion("CRITERION CHANGE: @ac-9: nope", CRITERIA), null);
    const q = criterionChangeQuestion("CRITERION CHANGE: @ac-2: a\n  CRITERION CHANGE: @ac-2: b", CRITERIA)!;
    assert.equal(q.split("\n").filter((l) => l.includes("@ac-2")).length, 1);
  });

  test("a line with no reason doesn't swallow the next criterion's line", () => {
    const q = criterionChangeQuestion("CRITERION CHANGE: @ac-2:\nCRITERION CHANGE: @ac-3: only its PR can\ndone", CRITERIA)!;
    const lines = q.split("\n");
    assert.ok(lines.some((l) => l === '- Change @ac-2, "No file under `.github/workflows` changes in this item"'), q);
    assert.ok(lines.some((l) => l.includes("@ac-3") && l.includes("only its PR can")), q);
  });

  test("asks for the criteria to be edited on the item, since an answer changes none", () => {
    const q = criterionChangeQuestion("CRITERION CHANGE: @ac-2: only its diff can", CRITERIA)!;
    assert.match(q, /edit each one in the item's acceptance criteria/);
    assert.doesNotMatch(q, /then answer here/);
  });
});
