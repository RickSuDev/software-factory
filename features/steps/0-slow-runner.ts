// The slow runner (#976), in a run bdd:repeat starts with PBI976_SLOW set: slows this process from as early in the run
// as a step file can, and says how it was slowed in a bdd:repeat note once every other hook has run.
//
// cucumber-js imports the step files in sorted order, and this file's name sorts first, so the slowing starts before
// the rest of the step files load, which is much of a short run. Its AfterAll is defined first, so it runs last.
import { AfterAll } from "@cucumber/cucumber";
import { NOTE } from "../../src/bdd/repeat.ts";
import { parseSlow, SLOW_ENV, slowDown, slowedNote, type Slowing } from "../support/slow-runner.ts";

const slow = parseSlow(process.env[SLOW_ENV]);
let slowing: Slowing | undefined = slow ? slowDown(process.pid, slow) : undefined;

AfterAll(async function () {
  if (!slowing) return;
  const s = await slowing.stop();
  slowing = undefined;
  if (s) process.stderr.write(`${NOTE}${slowedNote(s)}\n`);
});
