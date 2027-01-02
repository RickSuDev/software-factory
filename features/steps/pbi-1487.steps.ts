// Step definitions for features/pbi-1487-live-evidence-is-items-own-start-line.feature.
//
// Every scenario but the last runs the cell engine through #18's harness, with other items' steps giving the run
// (#1005, #1202), the Definition of Done (#960, #1202), Open PR's agent and judge (#1139, #1322) and the PR addresser
// (#1202). "The run's item is issue #77" gives the cell's context that number. This file gives the branch's files, the
// run about to start a stage, and the Thens about the item's own start line.
//
// - A file "on the branch" is committed on the run's branch in the cell's checkout and pushed before the cell runs.
//   "The repo has the start lines folder" is `src/worker/start-lines/41.ts`, the start line of item 41, on that branch.
// - An "ordinary code file" is `src/orders-<n>.ts`, which prints its line with console.log. "Only" that file holds the
//   line: git grep finds it in no other file.
// - A review comment "asks at address" as octo's thread, and "at PR review" as a finding of the PR reviewer's.
// - "The worker starts" runs the worker's real main in a process of its own, as #1083's scenarios do, and reads its stdout.
import { Before, BeforeStep, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { holding, liveJudged, verdict } from "./pbi-1139.steps.ts";
import { asksForSummary, brief as addresserBrief, install as install1202, writesSummary } from "./pbi-1202.steps.ts";
import { greenBrief, install as install1322, openPrBriefAfterGreen } from "./pbi-1322.steps.ts";
import { commitWork, nameItem, setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";

const SECTION = "Live evidence";
const FOLDER = "src/worker/start-lines";
const OTHER_ITEM = 41;

type Mine = { files: number; module: { path: string; text: string } | null; started: string[] | null; saying: string | null };
function mine(world: object): Mine {
  const w = world as { pbi1487?: Mine };
  w.pbi1487 ??= { files: 0, module: null, started: null, saying: null };
  return w.pbi1487;
}

function cell(world: object): CellCtx {
  const c = (world as { pbi18?: CellCtx }).pbi18;
  assert.ok(c, "no run was set up");
  return c;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const shown = (c: CellCtx) => (c.error ? `the cell failed: ${String(c.error)}` : `the cell ended ${c.result}`);

// #1322's and #1202's fakes go on the run just before it runs, in the scenarios whose steps gave them something.
BeforeStep({ tags: "@pbi-1487" }, function ({ pickleStep }) {
  if (pickleStep.text !== "the cell runs") return;
  const w = this as { pbi1202?: unknown; pbi1322?: unknown };
  if (w.pbi1202) install1202(this);
  else if (w.pbi1322) install1322(this);
});

// ---- the run ----

Given("the run's item is issue #{int}", function (n: number) {
  nameItem(cell(this), n);
});

Given(/^a run for item (\d+) that is about to start (Green|Open PR)$/, function (item: string, stage: string) {
  nameItem(setUp(this, stage === "Green" ? "green" : "open-pr", true), Number(item));
});

// ---- the branch ----

function onBranch(world: object, path: string, text: string): void {
  const c = cell(world);
  mkdirSync(dirname(join(c.dir, path)), { recursive: true });
  writeFileSync(join(c.dir, path), text);
  commitWork(c.dir, `add ${path}`, path);
  git(c.dir, "push", "-q", "origin", "HEAD");
  assert.equal(git(c.dir, "show", `HEAD:${path}`), text.trim(), `${path} isn't committed at the branch's head`);
}

const startLine = (line: string) => `export const line = ${JSON.stringify(line)};\n`;

Given("the repo has the start lines folder, which holds another item's start line", function () {
  onBranch(this, `${FOLDER}/${OTHER_ITEM}.ts`, startLine(`worker: stock is counted each night (#${OTHER_ITEM})`));
});

Given("the repo has no start lines folder", function () {
  assert.equal(git(cell(this).dir, "ls-files", "--", FOLDER), "", `the repo has ${FOLDER}`);
});

Given("the branch's file {string} holds the line {string}", function (path: string, line: string) {
  onBranch(this, path, startLine(line));
});

Given("the branch's file {string} gives its line as the template string {string}", function (path: string, template: string) {
  const name = /\$\{(\w+)\}/.exec(template)?.[1];
  assert.ok(name, `"${template}" holds no value`);
  onBranch(this, path, `const ${name} = 50;\nexport const line = (): string => \`${template}\`;\n`);
});

Given("only an ordinary code file on the branch prints the line {string}", function (line: string) {
  const path = `src/orders-${++mine(this).files}.ts`;
  onBranch(this, path, `export function save(): void {\n  console.log(${JSON.stringify(line)});\n}\n`);
  assert.deepEqual(holding(cell(this), line), [path]);
});

Given("only the start line file of item {int} on the branch holds the line {string}", function (item: number, line: string) {
  const path = `${FOLDER}/${item}.ts`;
  onBranch(this, path, startLine(line));
  assert.deepEqual(holding(cell(this), line), [path]);
});

Given("another module on the branch holds the text {string}", function (text: string) {
  const path = "src/orders-line.ts";
  onBranch(this, path, `export const ORDERS_LINE = ${JSON.stringify(text)};\n`);
  mine(this).module = { path, text };
});

Given("the branch's file {string} takes its line from that module", function (path: string) {
  const { module } = mine(this);
  assert.ok(module, "no step gave the module");
  onBranch(this, path, 'import { ORDERS_LINE } from "../../orders-line.ts";\n\nexport const line = (): string => ORDERS_LINE;\n');
  assert.deepEqual(holding(cell(this), module.text), [module.path]);
});

// ---- the verdict ----

/** The "Live evidence" verdict's reason, without the log line the body names, so the line's own number never counts. */
function finding(world: object): string {
  const v = verdict(world);
  assert.equal(v.status, "failed", `the "${SECTION}" line ${v.status}: ${v.reason}`);
  const named = [...((world as { pbi1139?: { section: string | null } }).pbi1139?.section ?? "").matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!);
  return named.reduce((text, line) => text.replaceAll(line, "<the line>"), v.reason);
}

Then("the judge isn't asked about the {string} line", function (section: string) {
  assert.equal(section, SECTION);
  assert.equal(liveJudged(this).length, 0, `the judge was asked about the "${SECTION}" line`);
});

Then("its finding names the start line file {string}", function (path: string) {
  const f = finding(this);
  assert.ok(f.includes(path), `the finding doesn't name ${path}: ${f}`);
});

Then("its finding names the ending {string}", function (ending: string) {
  const f = finding(this);
  assert.ok(f.includes(ending), `the finding doesn't name the ending ${ending}: ${f}`);
});

Then("its finding says the log line must end with {string}", function (ending: string) {
  const f = finding(this);
  const says = [...f.matchAll(/\bmust end (?:with|in)\b/gi)].some((m) => f.slice(m.index, m.index + 60).includes(ending));
  assert.ok(says, `the finding doesn't say the log line must end with ${ending}: ${f}`);
});

Then("its finding says the file {string} must hold the line's text itself", function (path: string) {
  const f = finding(this);
  assert.ok(f.includes(path), `the finding doesn't name ${path}: ${f}`);
  assert.match(f, /\bmust hold\b[^\n]*\bitself\b/i, `the finding doesn't say the file must hold the text itself: ${f}`);
});

// ---- the briefs ----

Then("Green's brief names {string} and the ending {string}", function (path: string, ending: string) {
  const b = greenBrief(this);
  assert.ok(b.includes(path), `Green's brief doesn't name ${path}:\n${b}`);
  assert.ok(b.includes(ending), `Green's brief doesn't name the ending ${ending}:\n${b}`);
});

Then("Open PR runs again after that Green attempt", function () {
  openPrBriefAfterGreen(this);
});

Then("Open PR's first brief after Green doesn't name the line {string} as one the branch already prints", function (line: string) {
  const b = openPrBriefAfterGreen(this);
  // Read sentence by sentence: one that says the branch doesn't print the line, or that it doesn't count, is no such claim.
  const claims = b.split(/\n|(?<=[.!?])\s/).filter((s) => s.includes(line)
    && /\balready\b/i.test(s) && /\bprint(?:s|ed)?\b/i.test(s) && !/\b(?:no|not|never|\w+n't)\b/i.test(s));
  assert.deepEqual(claims, [], `Open PR's brief names "${line}" as one the branch already prints`);
});

Then(/^the first brief at (Green|Open PR) says a log line used as Live evidence goes in "([^"]+)" and ends with "([^"]+)"$/, function (stage: string, path: string, ending: string) {
  const c = cell(this);
  const id = stage === "Green" ? "green" : "open-pr";
  const first = c.agentCalls.find((a) => a.stage === id && a.agent === undefined && a.mode !== "judge" && !a.prompt.startsWith("# Definition of Done"));
  assert.ok(first, `${stage}'s agent was never briefed; ${shown(c)}`);
  const says = first.prompt.split("\n\n").some((p) => p.includes(path) && p.includes(ending)
    && /\blog line\b/i.test(p) && /\blive evidence\b/i.test(p) && /\bend(?:s|ing)?\b/i.test(p));
  assert.ok(says, `${stage}'s first brief doesn't say a log line used as Live evidence goes in ${path} and ends with ${ending}:\n${first.prompt}`);
});

// ---- a review comment ----

Given(/^a review comment on PR 57 asks at (address|PR review) for a change to the PR's description$/, function (stage: string) {
  asksForSummary(this, stage === "address" ? "address" : "pr-review", "The description should say each batch holds 50 orders.");
});

Given("the PR addresser writes this new summary each time it's asked, and makes no commit:", function (text: string) {
  writesSummary(this, text);
});

Then(/^the PR addresser's (\w+) brief names the start line file "([^"]+)"$/, function (which: string, path: string) {
  const b = addresserBrief(this, which);
  assert.ok(b.includes(path), `the PR addresser's ${which} brief doesn't name ${path}:\n${b}`);
});

// ---- the worker's start lines ----

const repo = process.cwd();
const START_WORKER = join(repo, "features", "fixtures", "pbi-1083", "start-worker.ts");

Before({ tags: "@pbi-1487 and @ac-13" }, function () {
  (this as { workerStart?: () => Promise<void> }).workerStart = () => new Promise((resolve) => {
    execFile(process.execPath, [START_WORKER, join(repo, "src", "worker", "main.ts")],
      { cwd: repo, env: { PATH: process.env.PATH, HOME: process.env.HOME }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 240_000 },
      (_e, stdout) => {
        mine(this).started = stdout.split("\n").filter((l) => l !== "");
        resolve();
      });
  });
});

Then("exactly one line it prints as it starts says that a log line counts as Live evidence only when it's the item's own numbered start line", function () {
  const m = mine(this);
  assert.ok(m.started?.length, "the worker printed no line as it started");
  const saying = m.started.filter((l) => /\blog line\b/i.test(l) && /\blive evidence\b/i.test(l) && /\bonly (?:when|if)\b/i.test(l)
    && /\bown\b/i.test(l) && /\bnumbered\b/i.test(l) && /\bstart line\b/i.test(l));
  assert.equal(saying.length, 1, `the worker printed ${saying.length} lines saying so:\n${m.started.join("\n")}`);
  m.saying = saying[0]!;
});

/** Keeps the startup line another item's step found, as #1699's does, for "that line ends with {string}" below. */
export function keepLine(world: object, line: string): void {
  mine(world).saying = line;
}

Then("that line ends with {string}", function (ending: string) {
  const { saying } = mine(this);
  assert.ok(saying?.endsWith(ending), `the line doesn't end with ${ending}: ${saying}`);
});
