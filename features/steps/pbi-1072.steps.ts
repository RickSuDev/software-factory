// Step definitions for features/pbi-1072-main-green-after-c9e3a9f.feature.
//
// #578 merged in c9e3a9f and #579 in c565d6d, and each item's feature reads the spec's §4 Backlog watcher row with the
// step "the owner reads the Backlog watcher row of the spec's §4". The spec-row scenarios are the five that step
// starts: #578's three and #579's two, named in SPEC_ROW below.
//
// "The suite runs" starts a nested run through the shared helper (#681, src/bdd/nested-run.ts) in a scratch copy of the
// repo (PBI 390's scratchRepo), so it runs as CI runs it, with the suite's support code and the step files its scenarios
// need, and reads the Cucumber Messages report it writes. A run of a handful of scenarios takes one worker, and a run
// of whole features the worker count `npm run bdd` takes by default; the helper takes one of the suite's nested-run
// slots (features/support/nested-runs.ts) for each run. "A copy of the spec" is the spec as the repo holds it, with one sentence of the
// Backlog watcher row taken out or changed, written into the scratch copy before the run.
//
// A step "matched more than one step definition" when the report's test case names more than one step definition for
// it, which cucumber-js reports as AMBIGUOUS.
//
// The whole-suite and the type check scenarios use PBI 990's steps; "the run exits 0, with no scenario failed,
// ambiguous, undefined or pending" reads the run PBI 990's When keeps.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nestedRun as startNestedRun } from "../../src/bdd/nested-run.ts";
import { DEFAULT_WORKERS } from "../../src/bdd/run.ts";
import { cleanEnv, scratchRepo } from "./pbi-390.steps.ts";
import { tally } from "./pbi-649.steps.ts";
import { practiceRunExitedZero } from "./pbi-661.steps.ts";
import { ctx as pbi990 } from "./pbi-990.steps.ts";
import { coverageExits0, coverageRan, coverageSuiteClean } from "./pbi-726.steps.ts";

const repo = process.cwd();
const SPEC = "docs/superpowers/specs/2026-11-05-software-factory-design.html";
const F578 = "features/pbi-578-short-reads-miss-no-change.feature";
const F579 = "features/pbi-579-deleted-issue-withdrawn-frees-slot.feature";
/** The commits that merged #578 and #579. */
const MERGES: Record<number, string> = { 578: "c9e3a9f", 579: "c565d6d" };

/** Each item's spec-row scenarios, and the feature they're in. */
const SPEC_ROW: Record<number, { feature: string; scenarios: string[] }> = {
  578: {
    feature: F578,
    scenarios: [
      "The row says an item changed on a page that short reads missed is listed once the board reads in full again",
      "The row says a board that really shrank, or a read within 10% of the last, still lists from the cursor",
      "The row cites this item for its rule on listing after a short read",
    ],
  },
  579: {
    feature: F579,
    scenarios: [
      "The Backlog watcher row in the spec's §4 says a deleted issue counts as closed",
      "The Backlog watcher row says when an issue that answers 404 counts as deleted",
    ],
  },
};

const NESTED_LIMIT_MS = 30 * 60_000;
const nested = { timeout: NESTED_LIMIT_MS + 5 * 60_000 };
const WHOLE_LIMIT_MS = 3 * 60 * 60_000;
const whole = { timeout: WHOLE_LIMIT_MS + 5 * 60_000 };

/** One scenario's outcome in a nested run's report. */
type Verdict = { name: string; uri: string; status: string; failure?: string; ambiguousSteps: string[] };
type Nested = { status: number | null; stopped: boolean; out: string; verdicts: Verdict[] };

type Ctx = {
  /** The spec's text, with the change the Given made, for the scratch copy. */
  spec?: string;
  nested?: Nested;
  /** The scenario the outline's When ran. */
  scenario?: { name: string; feature: string };
};

function ctx(world: object): Ctx {
  const w = world as { pbi1072?: Ctx };
  w.pbi1072 ??= {};
  return w.pbi1072;
}

const tail = (out: string, n = 30) => out.split("\n").slice(-n).join("\n");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function isAncestor(a: string, b: string): boolean {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", a, b], { cwd: repo, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

// ---- the report ----

/** The kinds of message `verdicts` reads. It parses no other, since a dry run of the whole suite reports about 690,000. */
const READ = /^\{"(pickle|testCase|testCaseStarted|testStepFinished)":/;

/** Each scenario's last attempt in the lines of a Cucumber Messages report: its status, its first failure, its ambiguous steps. */
export function verdicts(lines: Iterable<string>): Verdict[] {
  const pickles = new Map<string, { name: string; uri: string; steps: Map<string, string> }>();
  const cases = new Map<string, { pickleId: string; ambiguous: string[] }>();
  const last = new Map<string, string>();
  const started = new Map<string, string>();
  // Of each attempt's step results, only the first that isn't a pass, or the first pass while there's none.
  const results = new Map<string, { status: string; message?: string } | undefined>();
  for (const line of lines) {
    if (!READ.test(line)) continue;
    let m: Record<string, any>;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    if (m.pickle) {
      const steps = new Map<string, string>((m.pickle.steps ?? []).map((s: { id: string; text: string }) => [s.id, s.text]));
      pickles.set(m.pickle.id, { name: m.pickle.name, uri: m.pickle.uri, steps });
    } else if (m.testCase) {
      const p = pickles.get(m.testCase.pickleId);
      const ambiguous = (m.testCase.testSteps ?? [])
        .filter((s: { stepDefinitionIds?: string[] }) => (s.stepDefinitionIds?.length ?? 0) > 1)
        .map((s: { pickleStepId?: string }) => p?.steps.get(s.pickleStepId ?? "") ?? "a step");
      cases.set(m.testCase.id, { pickleId: m.testCase.pickleId, ambiguous });
    } else if (m.testCaseStarted) {
      started.set(m.testCaseStarted.id, m.testCaseStarted.testCaseId);
      const tc = cases.get(m.testCaseStarted.testCaseId);
      if (tc) last.set(tc.pickleId, m.testCaseStarted.id);
      results.set(m.testCaseStarted.id, undefined);
    } else if (m.testStepFinished) {
      const { testCaseStartedId: id, testStepResult: result } = m.testStepFinished;
      const kept = results.get(id);
      if (results.has(id) && (!kept || (kept.status === "PASSED" && result.status !== "PASSED"))) results.set(id, { status: result.status, message: result.message });
    }
  }
  const out: Verdict[] = [];
  for (const [pickleId, startedId] of last) {
    const p = pickles.get(pickleId)!;
    const tc = cases.get(started.get(startedId)!)!;
    const result = results.get(startedId);
    out.push({ name: p.name, uri: p.uri, status: result?.status ?? "NO RESULT", failure: result?.status === "PASSED" ? undefined : result?.message, ambiguousSteps: tc.ambiguous });
  }
  return out;
}

// ---- running the suite ----

/** Runs `paths` with `args` in a scratch copy of the repo, with the Given's spec, through the shared helper, and keeps what it reported. */
async function runSuite(world: object, run: { paths: string[]; args: string[] }, workers: string | null, limitMs: number): Promise<Nested> {
  const c = ctx(world);
  const dir = scratchRepo(world);
  if (c.spec !== undefined) writeFileSync(join(dir, SPEC), c.spec);
  const args = [...run.args, "--parallel", workers ?? String(DEFAULT_WORKERS)];
  let read: Verdict[] = [];
  const out = await startNestedRun({ cwd: dir, paths: run.paths, args, env: cleanEnv(workers), timeoutMs: limitMs, readReport: (lines) => { read = verdicts(lines); } });
  const n: Nested = { status: out.status, stopped: out.stopped, out: out.out, verdicts: read };
  console.log(`[pbi-1072] nested run of ${[...args, ...run.paths].join(" ")}: ${out.stopped ? "killed at its time limit" : `exit ${out.status}`}, ` +
    (n.verdicts.length <= 10 ? n.verdicts.map((v) => `"${v.name}" ${v.status}`).join("; ")
      : [...Map.groupBy(n.verdicts, (v) => v.status)].map(([s, vs]) => `${vs.length} ${s}`).join(", ")));
  c.nested = n;
  return n;
}

/** A nested run of the scenarios named `names` from `features`, and no others. */
const byName = (names: string[], features: string[]) => ({ paths: features, args: names.flatMap((n) => ["--name", `^${escape(n)}$`]) });

function nestedRun(world: object): Nested {
  const n = ctx(world).nested;
  assert.ok(n, "the suite didn't run");
  return n;
}

function verdictOf(world: object, name: string): Verdict {
  const n = nestedRun(world);
  const v = n.verdicts.filter((x) => x.name === name);
  assert.equal(v.length, 1, `the run reported "${name}" ${v.length} times:\n${tail(n.out)}`);
  return v[0]!;
}

const describe = (v: Verdict) => `"${v.name}" ${v.status}${v.ambiguousSteps.length ? `, its steps matching more than one step definition: ${v.ambiguousSteps.join("; ")}` : ""}${v.failure ? `: ${v.failure}` : ""}`;

// ---- the spec's Backlog watcher row ----

/** The spec's text with `change` made to its §4 Backlog watcher row only. */
function changeRow(change: (row: string) => string): string {
  const html = readFileSync(join(repo, SPEC), "utf8");
  const start = html.indexOf("<tr><td>Backlog watcher</td>");
  assert.ok(start >= 0, "§4 has no Backlog watcher row");
  const end = html.indexOf("</tr>", start);
  assert.ok(end > start, "the Backlog watcher row never ends");
  const row = html.slice(start, end);
  const changed = change(row);
  assert.notEqual(changed, row, "the change left the Backlog watcher row as it was");
  return html.slice(0, start) + changed + html.slice(end);
}

// ---- Givens ----

Given("the code as main holds it now, with #578 and #579 both merged", function () {
  for (const [item, commit] of Object.entries(MERGES)) {
    assert.ok(isAncestor(commit, "HEAD"), `this branch doesn't hold ${commit}, #${item}'s merge`);
  }
  for (const { feature } of Object.values(SPEC_ROW)) assert.ok(existsSync(join(repo, feature)), `the repo has no ${feature}`);
});

Given("a copy of the spec whose Backlog watcher row has no sentence saying a deleted issue counts as closed", function () {
  ctx(this).spec = changeRow((row) => {
    const without = row.replace(/[^.>]*\bdeleted\b[^.]*\bcounts as closed\b[^.]*\./gi, "");
    assert.ok(!/\bdeleted\b[^.]*\bcounts as closed\b/i.test(without), "the row still says a deleted issue counts as closed");
    return without;
  });
});

Given("a copy of the spec whose Backlog watcher row has no sentence citing #578 for listing after a short read", function () {
  ctx(this).spec = changeRow((row) => row.replace(/\s*\((PBI |#)578\)/g, ""));
});

// ---- Whens ----

When("the suite runs the scenario {string} from {word}", nested, async function (name: string, feature: string) {
  assert.ok(existsSync(join(repo, feature)), `the repo has no ${feature}`);
  const c = ctx(this);
  c.scenario = { name, feature };
  await runSuite(this, byName([name], [feature]), "1", NESTED_LIMIT_MS);
  verdictOf(this, name);
  // PBI 990's "that scenario passes" asks the world how to judge its scenario.
  (this as { thatScenarioPasses?: () => void }).thatScenarioPasses = () => {
    const v = verdictOf(this, name);
    assert.equal(v.status, "PASSED", describe(v));
  };
});

When(/^the suite runs (\S+\.feature) and (\S+\.feature) together$/, whole, async function (a: string, b: string) {
  for (const f of [a, b]) assert.ok(existsSync(join(repo, f)), `the repo has no ${f}`);
  const n = await runSuite(this, { paths: [a, b], args: [] }, null, WHOLE_LIMIT_MS);
  assert.ok(n.stopped || n.status !== null, "the run neither finished nor was stopped at its time limit");
  assert.ok(n.verdicts.length > 0, `the run reported no scenario:\n${tail(n.out)}`);
});

When("the suite runs the spec-row scenarios of #578's and #579's features against that copy", nested, async function () {
  assert.ok(ctx(this).spec !== undefined, "no copy of the spec was made");
  const names = Object.values(SPEC_ROW).flatMap((s) => s.scenarios);
  await runSuite(this, byName(names, [F578, F579]), "1", NESTED_LIMIT_MS);
  for (const name of names) verdictOf(this, name);
});

When("the owner dry-runs every scenario CI runs, with `npm run bdd -- --dry-run --tags \"not @local\"`", nested, async function () {
  const n = await runSuite(this, { paths: [], args: ["--dry-run", "--tags", "not @local"] }, null, NESTED_LIMIT_MS);
  assert.ok(n.stopped || n.status !== null, "the dry run neither finished nor was stopped at its time limit");
  assert.ok(n.verdicts.length > 0, `the dry run reported no scenario:\n${tail(n.out)}`);
});

// ---- Thens ----

Then("no step in it matched more than one step definition", function () {
  const s = ctx(this).scenario;
  assert.ok(s, "no scenario ran");
  const v = verdictOf(this, s.name);
  assert.deepEqual(v.ambiguousSteps, [], `steps of "${s.name}" matched more than one step definition`);
});

// #661's budget scenarios and #726's coverage runs share this step, and a step has one definition, so it hands their
// runs to their own step files.
Then("the run exits 0", function () {
  if (practiceRunExitedZero(this)) return;
  if (coverageRan(this)) return coverageExits0(this);
  const n = nestedRun(this);
  assert.ok(!n.stopped, `the run was killed at its time limit:\n${tail(n.out)}`);
  assert.equal(n.status, 0, `the run exited ${n.status}: ${n.verdicts.filter((v) => v.status !== "PASSED").map(describe).join("\n")}\n${tail(n.out)}`);
});

function noneAmbiguous(world: object): void {
  const n = nestedRun(world);
  const ambiguous = n.verdicts.filter((v) => v.status === "AMBIGUOUS" || v.ambiguousSteps.length > 0);
  assert.deepEqual(ambiguous.map((v) => `${v.uri}: ${describe(v)}`), [], `${ambiguous.length} scenarios were reported ambiguous`);
}

Then("no scenario in it is reported ambiguous", function () {
  noneAmbiguous(this);
});

Then("no scenario is reported ambiguous", function () {
  noneAmbiguous(this);
});

Then("#{int}'s scenario {string} fails", function (item: number, name: string) {
  assert.ok(SPEC_ROW[item]?.scenarios.includes(name), `"${name}" isn't one of #${item}'s spec-row scenarios`);
  const v = verdictOf(this, name);
  assert.equal(v.status, "FAILED", describe(v));
  (this as { pbi1072Failed?: Verdict }).pbi1072Failed = v;
});

function failure(world: object): string {
  const v = (world as { pbi1072Failed?: Verdict }).pbi1072Failed;
  assert.ok(v, "no scenario failed");
  return v.failure ?? "";
}

Then("its failure says the row doesn't say a deleted issue counts as closed", function () {
  const f = failure(this);
  assert.match(f, /the row doesn't say a deleted issue counts as closed/, `the failure says:\n${f}`);
});

Then("its failure says the row doesn't cite item {int}", function (item: number) {
  const f = failure(this);
  assert.match(f, new RegExp(`the row doesn't cite item ${item}\\b`), `the failure says:\n${f}`);
});

const NUMBER: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };

Then("each of #{int}'s {word} spec-row scenarios passes", function (item: number, count: string) {
  const s = SPEC_ROW[item];
  assert.ok(s, `#${item} has no spec-row scenarios`);
  assert.equal(s.scenarios.length, NUMBER[count], `#${item} has ${s.scenarios.length} spec-row scenarios, not ${count}`);
  const bad = s.scenarios.map((name) => verdictOf(this, name)).filter((v) => v.status !== "PASSED");
  assert.deepEqual(bad.map(describe), [], `#${item}'s spec-row scenarios didn't all pass`);
});

// #726's whole-suite coverage run shares this step, and its step file reads it.
Then("the run exits 0, with no scenario failed, ambiguous, undefined or pending", function () {
  if (coverageRan(this)) return coverageSuiteClean(this);
  const r = pbi990(this).suite;
  assert.ok(r, "the suite didn't run");
  const t = tally(r.report);
  const bad = verdicts(r.report.split("\n")).filter((v) => v.status !== "PASSED" && v.status !== "SKIPPED");
  assert.deepEqual(bad.map((v) => `${v.uri}: ${describe(v)}`), [], `${bad.length} scenarios didn't pass (${t.passed} passed, ${t.failed} failed)`);
  assert.equal(r.status, 0, `the run exited ${r.status}:\n${tail(r.out)}`);
});
