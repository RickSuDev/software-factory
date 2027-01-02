import assert from "node:assert/strict";
import { test } from "node:test";
import { waitLine } from "./data-wait.ts";
import { amountOf, readAmount } from "./enough-data.ts";

const body = (section: string) => `Why it matters.\n\n## Enough data\n\n${section}\n\n## Scope\n\n- 7 days\n`;

test("amountOf reads the three forms", () => {
  assert.deepEqual(amountOf("20 red attempts"), { need: 20, what: "red attempts", stage: "red" });
  assert.deepEqual(amountOf("1 self-review attempts"), { need: 1, what: "self-review attempts", stage: "self-review" });
  assert.deepEqual(amountOf(" 10 finished items "), { need: 10, what: "finished items" });
  assert.deepEqual(amountOf("7 days"), { need: 7, what: "days" });
});

test("amountOf reads nothing else as an amount", () => {
  // No attempt is ever recorded at sign-off, so an item waiting for some would wait for good.
  for (const line of ["", "0 days", "-5 red attempts", "2.5 days", "twenty days", "20 attempts", "20 purple attempts", "3 weeks", "20 red attempts and 7 days", "- 7 days",
    "5 sign-off attempts", "99999999999999999999 days"]) {
    assert.equal(amountOf(line), null, line);
  }
});

test("readAmount reads the one line under the heading", () => {
  assert.equal(readAmount(body("20 red attempts"))?.need, 20);
  assert.equal(readAmount(body("20 red attempts").replaceAll("\n", "\r\n"))?.need, 20);
  assert.equal(readAmount("## Enough data\n7 days")?.need, 7);
  // The factory's hidden markers, which it puts at the end of a body, aren't a second line.
  assert.equal(readAmount("## Enough data\n\n7 days\n\n<!-- factory-split\n1 -->")?.need, 7);
});

test("readAmount reads none from a missing, empty, repeated or longer section, or one in a code block", () => {
  assert.equal(readAmount("Nothing here.\n\n7 days"), null);
  assert.equal(readAmount(body("")), null);
  assert.equal(readAmount(body("7 days\n10 finished items")), null);
  assert.equal(readAmount(`${body("7 days")}\n${body("8 days")}`), null);
  assert.equal(readAmount("```\n## Enough data\n\n7 days\n```"), null);
});

test("waitLine says how far the count is", () => {
  assert.equal(waitLine({ externalId: "1575", repo: "acme/shop", have: 12, need: 20, what: "red attempts" }), "Waits for data from #1575: 12 of 20 red attempts");
});
