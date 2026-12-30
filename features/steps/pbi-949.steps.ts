// Step definitions for features/pbi-949-claude-files-need-no-restart.feature. The scenarios reuse PBI 210's fake
// `main`, fake image builder and Floor, through the steps in pbi-210.steps.ts, and PBI 445's checks on what the worker's
// cell image loop logs. The steps here add the worker's start and a reading of the design spec, as text, in this
// checkout.
import { After, Before, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { startCellImage } from "../../src/worker/cell-image.ts";
import { ctx, deps, endFactory } from "./pbi-210.steps.ts";
import { long } from "./pbi-8.steps.ts";

const SPEC = new URL("../../docs/superpowers/specs/2026-11-05-software-factory-design.html", import.meta.url);

type World949 = { workerStart?: () => Promise<void>; pbi949sentences?: string[] };

// PBI 156's "When the worker starts" hands the start to `workerStart` when a scenario sets one. Here the worker's start
// is its cell image start-up, as in PBI 445's scenarios.
Before({ tags: "@pbi-949" }, function () {
  (this as World949).workerStart = async () => {
    const c = ctx(this);
    c.polled = true;
    await startCellImage(deps(c));
  };
});

After({ tags: "@pbi-949", ...long }, async function () {
  // The spec's scenario may have no fake `main`; endFactory clears up whatever there is.
  await endFactory(this);
});

// ---- the design spec ----

/** The spec's text, its tags dropped and its white space collapsed, with no space before a comma, full stop or bracket. */
function textOf(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/ ([.,;:)])(?=[\s,.;:)]|$)/g, "$1")
    .trim();
}

/** The list in brackets after "no process runs", which holds no brackets of its own. */
const LIST = /\bno process runs \(([^()]*)\)/;

When("a reader reads the design spec's sentence that lists the files no process runs", function () {
  const sentences = textOf(readFileSync(SPEC, "utf8")).split(/(?<=[.!?])\s+(?=[A-Z])/);
  (this as World949).pbi949sentences = sentences.filter((s) => LIST.test(s));
});

Then("that sentence names files under {string} among them", function (dir: string) {
  const found = (this as World949).pbi949sentences ?? [];
  assert.equal(found.length, 1, `the design spec has ${found.length} sentences that list the files no process runs, not one`);
  const list = LIST.exec(found[0])![1];
  assert.ok(list.split(/[\s,]+/).includes(dir), `the files the design spec says no process runs don't include those under ${dir}: ${list}`);
});
