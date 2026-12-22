// Step definitions for features/pbi-1031-command-time-limit-60.feature.
//
// The scenarios run on PBI 399's harness (features/steps/pbi-399.steps.ts): the cell engine against a fake control
// plane, agent and repo, a fake `npm` first on PATH for the repo's commands, and a fake clock. PBI 399's own steps
// ("the cell runs Green", "Green's gate passes", "the config is valid" and the rest) run here as they run there.
//
// "The repo's config is this repo's .factory/config.yml" reads this checkout's own file and gives the cell its
// bdd.parse, bdd.run, commands.test, `command_timeout_minutes` and `ci_pending_minutes`. Those commands are all `npm`
// commands, which the fake npm stands in for. commands.lint and commands.setup aren't: lint runs a script of this repo
// the fake repo hasn't got, and setup installs this repo's packages. So lint stays PBI 399's stand-in "npm run lint",
// which passes, and the cell gets no setup. No scenario here is about either.
//
// PBI 18's harness runs the run for item 482, whose scenarios were signed off, and tags them @pbi-482. The feature's
// item 1031 is that run: the item's number changes nothing these scenarios check.
import { Before, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseRepoConfig } from "../../src/config/repo-config.ts";
import { pbi399, pbi399Parts as p, type Pbi399Row as Row } from "./pbi-399.steps.ts";

const repo = process.cwd();
const CONFIG = ".factory/config.yml";

Before({ tags: "@pbi-1031" }, function () {
  pbi399.begin(this);
});

/** The command the scenario names, as "bdd.run" or "commands.test", and what the repo's config runs for it. */
function command(world: object, name: string): { name: string; cmd: string } {
  const m = p.ctx(world);
  const cmd = name === "bdd.run" ? m.bddRun : name === "commands.test" ? m.test : name === "bdd.parse" ? m.parse : null;
  assert.ok(cmd !== null, `no repo command "${name}"`);
  return { name, cmd };
}

/** The repo's scenarios, as the harness set them up, every one passing. */
function passing(world: object): Row[] {
  return p.ctx(world).scenarios.map((r) => ({ ...r, state: "passed" }));
}

/** The report bdd.run leaves when the cell stops it: the first scenario ended, the next still running, no end of run. */
function cutShort(rows: Row[]): string {
  return p.report(rows.slice(0, 2).map((r, i) => ({ ...r, state: i === 0 ? "passed" : "given" })), { end: false });
}

/** bdd.run's next run: `minutes` long, leaving a whole report of `rows`, exiting 1 when one of them failed. */
function bddRuns(world: object, minutes: number, rows: Row[]): void {
  const m = p.ctx(world);
  m.scenarios = rows;
  p.plan(m, m.bddRun).push({
    minutes, exit: rows.some((r) => r.state !== "passed") ? 1 : 0, report: p.report(rows, { end: true }), partial: cutShort(rows),
  });
}

/** Every finding of the stage's attempts that failed. An attempt that passed has none. */
function allFindings(world: object, stage: string): string[] {
  const c = p.cell(world);
  const out: string[] = [];
  for (let n = 1; p.outcome(c, stage, n) !== null; n++) if (p.outcome(c, stage, n) === "failed") out.push(...p.findingsOf(world, stage, n));
  return out;
}

/** A text that says the cell stopped the command, by its name or what it runs, at its time limit of `n` minutes. */
const saysStopped = (text: string, c: { name: string; cmd: string }, n: number) => p.saysStopped(text, c.name, n) || p.saysStopped(text, c.cmd, n);

function assertStopped(texts: string[], c: { name: string; cmd: string }, n: number, what: string): void {
  assert.ok(texts.some((t) => saysStopped(t, c, n)),
    `${what} says nothing of the cell stopping ${c.name} (\`${c.cmd}\`) at its time limit of ${n} minutes:\n${texts.map((t) => `- ${t}`).join("\n") || "(none)"}`);
}

// ---- Given ----

Given(/^the repo's config is this repo's "\.factory\/config\.yml"$/, function () {
  const m = p.ctx(this);
  const config = parseRepoConfig(readFileSync(join(repo, CONFIG), "utf8"));
  m.parse = config.bdd.parse;
  m.bddRun = config.bdd.run;
  m.test = config.commands.test;
  m.timeout = config.commandTimeoutMinutes === undefined ? null : String(config.commandTimeoutMinutes);
  if (config.ciPendingMinutes !== undefined) pbi399.addLine(this, `ci_pending_minutes: ${config.ciPendingMinutes}`);
  // The whole report bdd.run writes unless a step sets its runs: every scenario passed.
  m.scenarios = passing(this);
});

Given("the repo's bdd.run runs for {int} minutes and writes a whole report with every scenario passed", function (minutes: number) {
  bddRuns(this, minutes, passing(this));
});

Given("the repo's bdd.run runs for {int} minutes and writes a whole report in which every new scenario fails on a Then", function (minutes: number) {
  bddRuns(this, minutes, passing(this).map((r) => ({ ...r, state: "failedThen" })));
});

Given("the repo's bdd.run runs for {int} minutes and writes a whole report in which {string} fails and every other scenario passes", function (minutes: number, failing: string) {
  bddRuns(this, minutes, [...passing(this).filter((r) => r.name !== failing), { name: failing, tags: ["@pbi-482"], state: "failedThen" }]);
});

Given(/^the repo's (bdd\.run|commands\.test) runs for (\d+) minutes$/, function (name: string, minutes: string) {
  const m = p.ctx(this);
  const { cmd } = command(this, name);
  p.plan(m, cmd).push({ minutes: Number(minutes), ...(name === "bdd.run" ? { partial: cutShort(passing(this)) } : {}) });
});

Given("the repo's bdd.run runs for {int} minutes on Green's first attempt and passes in {int} minutes after that", function (first: number, after: number) {
  const m = p.ctx(this);
  const rows = passing(this);
  p.plan(m, m.bddRun).push({ minutes: first, partial: cutShort(rows) }, { minutes: after, exit: 0, report: p.report(rows, { end: true }) });
});

// ---- Then ----

Then(/^the cell didn't stop the repo's (bdd\.run|commands\.test)$/, function (name: string) {
  const { cmd } = command(this, name);
  const stopped = p.runsOf(this, cmd).filter((e) => e.stopped);
  assert.deepEqual(stopped, [], `the cell stopped the repo's ${name}, \`${cmd}\`, at ${stopped.map((e) => `${e.minutes} minutes`).join(", ")}`);
});

Then(/^the cell stopped the repo's (bdd\.run|commands\.test) after (\d+) minutes$/, function (name: string, n: string) {
  const { cmd } = command(this, name);
  const r = p.runsOf(this, cmd);
  assert.ok(r.some((e) => e.stopped && e.minutes === Number(n)), `the cell didn't stop the repo's ${name} after ${n} minutes: its runs were ${JSON.stringify(r)}`);
});

Then(/^the attempt's finding says the cell stopped the repo's (bdd\.run|commands\.test) at its time limit of (\d+) minutes$/, function (name: string, n: string) {
  const m = p.ctx(this);
  assert.ok(m.ran, "the cell didn't run");
  assertStopped(p.findingsOf(this, m.ran, 1), command(this, name), Number(n), "the attempt's findings");
});

Then("no finding of the attempt says the cell stopped a command at its time limit", function () {
  const m = p.ctx(this);
  assert.ok(m.ran, "the cell didn't run");
  const bad = allFindings(this, m.ran).filter((f) => /\bstop(ped|s)?\b/i.test(f) && /\btime limit\b/i.test(f));
  assert.deepEqual(bad, [], "a finding of the attempt says the cell stopped a command at its time limit");
});

Then("Red's check of the report passes", function () {
  const m = p.ctx(this);
  const c = p.cell(this);
  assert.equal(m.ran, "red", "the cell didn't run Red");
  const ended = p.outcome(c, "red", 1);
  assert.equal(ended, "passed", `Red's first attempt ${ended ?? "didn't end"}${ended === "failed" ? `:\n${p.findingsOf(this, "red", 1).map((f) => `- ${f}`).join("\n")}` : ""}`);
});

Then("the attempt's finding reports {string} as a failing scenario", function (name: string) {
  const m = p.ctx(this);
  assert.ok(m.ran, "the cell didn't run");
  const f = p.findingsOf(this, m.ran, 1);
  assert.ok(f.some((x) => p.failingScenario(x) && x.includes(name)), `no finding reports "${name}" as a failing scenario:\n${f.map((x) => `- ${x}`).join("\n")}`);
});

/** What Green's second attempt's brief says under "Your last attempt failed". */
function secondTold(world: object): string {
  const c = p.cell(world);
  assert.equal(c.error, null, `the cell failed: ${String(c.error)}`);
  const second = p.briefs(c, "green")[1];
  assert.ok(second, "Green had no second attempt");
  const told = p.lastFailed(second);
  assert.ok(told, "Green's second attempt's brief has no \"Your last attempt failed\"");
  return told;
}

Then(/^Green's second attempt's brief, under "Your last attempt failed", says the cell stopped the repo's (bdd\.run|commands\.test) at its time limit of (\d+) minutes$/, function (name: string, n: string) {
  assertStopped(p.items(secondTold(this)), command(this, name), Number(n), "Green's second attempt's brief");
});

Then("Green's second attempt's brief doesn't mention a time limit of {int} minutes", function (n: number) {
  const c = p.cell(this);
  const second = p.briefs(c, "green")[1];
  assert.ok(second, "Green had no second attempt");
  const said = second.split("\n").filter((l) => /\blimit\b/i.test(l) && new RegExp(`\\b${n} minutes?\\b`).test(l));
  assert.deepEqual(said, [], `Green's second attempt's brief mentions a time limit of ${n} minutes`);
});

Then("its `command_timeout_minutes` is {int}", function (n: number) {
  const r = pbi399.read(this);
  assert.ok(r?.config, `the factory didn't read a valid config${r?.error ? `: ${r.error}` : ""}`);
  assert.equal(r.config.commandTimeoutMinutes, n, `the config's command_timeout_minutes is ${r.config.commandTimeoutMinutes ?? "not set"}`);
});

Then("its `command_timeout_minutes` is not {int}", function (n: number) {
  const r = pbi399.read(this);
  assert.ok(r?.config, `the factory didn't read a valid config${r?.error ? `: ${r.error}` : ""}`);
  assert.notEqual(r.config.commandTimeoutMinutes, n, `the config's command_timeout_minutes is ${n}`);
});
