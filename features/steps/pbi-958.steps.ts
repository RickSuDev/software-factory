// Step definitions for features/pbi-958-green-brief-leaves-full-suite-to-ci.feature.
//
// Every scenario runs PBI 550's cell harness (pbi-550.steps.ts), whose hooks run for @pbi-958 too: PBI 18's engine from
// the Background's run, PBI 389's gate commands and Definition of Done lines, the fake npm, the fake clock, fake CI on
// the commits Green makes by label, and the scripted Green agent. "Green pushed <c> and ended its claim while CI on it
// was still running", the CI and job log Givens, "the next claim's cell runs from green" and the Thens on the failing
// scenarios and the run's link are PBI 550's. Green's brief is the prompt of the claim's last own Green call, as PBI
// 550 reads it. On top of them:
//
// - "Green's brief says CI runs A, B and C after Green hands over": one paragraph of the brief names CI, as a word in
//   capitals, each of A, B and C, as the repo's config gives them, and says it runs them after Green hands over: it
//   says "after", with "hand" or "turn", as in "after you hand over" or "after your turn ends".
// - "Green's brief doesn't say CI runs the gate's commands after Green hands over": no paragraph names CI with any of
//   the repo's three commands and says "after".
// - "Green's brief tells Green to run only the scenarios and unit tests its change touches": one line of the brief says
//   "only", names scenarios and unit tests, and says what the change touches.
// - "Green's brief tells Green not to run the full suite": one line of the brief says not to run the full suite: it
//   names "the full suite" with "don't", "do not", "not" or "never".
// - "Green's brief says every scenario in the suite must pass, along with the repo's test and lint commands": today's
//   line of Green's prompt, sop/prompts/tdd.md, is in the brief.
// - The repo's commands may run through `npx` or `pnpm`: fakes beside PBI 550's fake npm hand them to it, `npx
//   cucumber-js ...` as `npm run bdd ...` and `pnpm ...` as `npm ...`.
// - CI on a commit no step names passes, as PBI 128's fake repo host has it.
// - "Green ran only the scenario S before it handed over C": C is the commit the earlier claim's Green pushed. The
//   scripted Green runs no scenario itself, so S is only noted: CI's report is what the brief must name.
import { Before, BeforeStep, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ctx as pr128 } from "./pbi-128.steps.ts";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";
import { nextClaim } from "./pbi-423.steps.ts";
import { m389, mine as p550, prepare } from "./pbi-550.steps.ts";

type Mine = { ranOnly: { scenario: string; label: string } | null };

function mine(world: object): Mine {
  const w = world as { pbi958?: Mine };
  assert.ok(w.pbi958, "this isn't a PBI 958 scenario");
  return w.pbi958;
}

Before({ tags: "@pbi-958" }, function () {
  (this as { pbi958?: Mine }).pbi958 = { ranOnly: null };
});

// PBI 550's harness reads CI through PBI 128's fake repo host, which passes CI on any commit no step names. PBI 550's
// Background puts it on the run with "CI passes on every commit unless a scenario says otherwise"; this feature's
// doesn't say it, so it goes on the run here, at the first step after the run is set up.
BeforeStep({ tags: "@pbi-958" }, function () {
  const w = this as { pbi18?: unknown; pbi128?: unknown };
  if (w.pbi18 && !w.pbi128) pr128(this);
});

// A config whose commands run through `npx` or `pnpm` reaches PBI 550's fake npm too: `npx cucumber-js ...` as its
// `npm run bdd ...`, so Red and Green's gate read the report the scripted agent left, and `pnpm ...` as `npm ...`.
BeforeStep({ tags: "@pbi-958" }, function ({ pickleStep }) {
  if (pickleStep.text !== "the cell runs" || !(this as { pbi18?: unknown }).pbi18) return;
  prepare(this);
  const bin = join(cell(this).root, "pbi550-bin");
  const npm = JSON.stringify(join(bin, "npm"));
  writeFileSync(join(bin, "npx"), `#!/bin/sh\nif [ "$1" = "cucumber-js" ]; then shift; exec ${npm} run bdd "$@"; fi\nexec ${npm} "$@"\n`);
  writeFileSync(join(bin, "pnpm"), `#!/bin/sh\nexec ${npm} "$@"\n`);
  for (const f of ["npx", "pnpm"]) chmodSync(join(bin, f), 0o755);
});

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

/** The prompt of the claim's last own Green call, as PBI 550 reads Green's brief. */
function greenBrief(world: object): string {
  if (p550(world).claim > 1) nextClaim(world);
  const c = cell(world);
  assert.equal(c.error, null, `the cell failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
  const own = c.agentCalls.filter((a) => a.stage === "green" && !a.agent && a.mode !== "judge" && !a.prompt.startsWith("# Definition of Done"));
  assert.ok(own.length > 0, "Green's agent didn't run");
  return own.at(-1)!.prompt;
}

const unquote = (s: string) => s.replace(/\\"/g, '"');
const paragraphs = (text: string) => text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);
const namesCi = (s: string) => /\bCI\b/.test(s);
const saysAfterHandover = (s: string) => /\bafter\b/i.test(s) && /\b(hand|hands|handed|turn)\b/i.test(s);
const onlyTouched = (s: string) => /\bonly\b/i.test(s) && /\bscenarios?\b/i.test(s) && /\bunit tests?\b/i.test(s) && /\btouch(es|ed)?\b/i.test(s);
const notFullSuite = (s: string) => /\bfull suite\b/i.test(s) && /\b(don't|do not|not|never)\b/i.test(s);

// ---- Given ----

Given("Green ran only the scenario {string} before it handed over {string}", function (scenario: string, label: string) {
  assert.equal(p550(this).pushed, label, `no earlier claim's Green handed over "${label}"`);
  mine(this).ranOnly = { scenario, label };
});

// ---- Thens ----

Then("Green's brief says CI runs {string}, {string} and {string} after Green hands over", function (a: string, b: string, c: string) {
  const brief = greenBrief(this);
  const cmds = [a, b, c].map(unquote);
  const said = paragraphs(brief).some((p) => namesCi(p) && saysAfterHandover(p) && cmds.every((cmd) => p.includes(cmd)));
  assert.ok(said, `Green's brief doesn't say CI runs ${cmds.map((x) => `\`${x}\``).join(", ")} after Green hands over:\n${brief}`);
});

Then("Green's brief doesn't say CI runs the gate's commands after Green hands over", function () {
  const brief = greenBrief(this);
  const p = m389(this);
  const cmds = [p.bddRun, p.test, p.lint];
  const said = paragraphs(brief).filter((x) => namesCi(x) && /\bafter\b/i.test(x) && cmds.some((cmd) => x.includes(cmd)));
  assert.deepEqual(said, [], "Green's brief says CI runs the gate's commands after Green hands over");
});

Then("Green's brief tells Green to run only the scenarios and unit tests its change touches", function () {
  const brief = greenBrief(this);
  assert.ok(lines(brief).some(onlyTouched), `Green's brief doesn't tell Green to run only the scenarios and unit tests its change touches:\n${brief}`);
});

Then("Green's brief doesn't tell Green to run only the scenarios and unit tests its change touches", function () {
  assert.deepEqual(lines(greenBrief(this)).filter(onlyTouched), [], "Green's brief tells Green to run only the scenarios and unit tests its change touches");
});

Then("Green's brief tells Green not to run the full suite", function () {
  const brief = greenBrief(this);
  assert.ok(lines(brief).some(notFullSuite), `Green's brief doesn't tell Green not to run the full suite:\n${brief}`);
});

Then("Green's brief doesn't tell Green not to run the full suite", function () {
  assert.deepEqual(lines(greenBrief(this)).filter(notFullSuite), [], "Green's brief tells Green not to run the full suite");
});

Then("Green's brief says every scenario in the suite must pass, along with the repo's test and lint commands", function () {
  const brief = greenBrief(this);
  const said = lines(brief).some((l) => /\bevery scenario in the suite must pass\b/i.test(l) && /\btest and lint commands\b/i.test(l));
  assert.ok(said, `Green's brief doesn't say every scenario in the suite must pass, along with the repo's test and lint commands:\n${brief}`);
});

// ---- what PBI 809's "Green's brief doesn't name {string}" hands over to ----

export const pbi958 = {
  active: (world: object) => (world as { pbi958?: Mine }).pbi958 !== undefined,
  doesntName(world: object, text: string) {
    const brief = greenBrief(world);
    const t = unquote(text);
    assert.ok(!brief.includes(t), `Green's brief names "${t}":\n${brief}`);
  },
};
