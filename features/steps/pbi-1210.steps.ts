// Step definitions for features/pbi-1210-elapsed-time-checks-check-what-code-did.feature.
//
// @ac-1 reads each file of the scenario's table as #783's guard reads it (src/bdd/elapsed-guard.ts): a feature file's
// steps through featureChecks, a step definition's or a unit test's code through clockChecks. "It finds no comparison"
// is every file holding no check. "The guard's allowlist names none of them" reads the allowlist with readAllowlist.
//
// @ac-2 and @ac-3 run other items' scenarios in a nested run, through the shared helper (src/bdd/nested-run.ts, #681),
// or a unit-test file in `node --test`, each with a stand-in that breaks one part of the factory:
// - A stand-in is a file of the repo and edits to its source, each a text and what replaces it. The run starts with
//   NODE_OPTIONS importing features/fixtures/pbi-1210/stand-in-hook.ts and PBI1210_STAND_IN holding the stand-in, so
//   every Node process of the run loads that file with the edits made and the rest of the code as it is.
// - STAND_INS names each stand-in the feature describes by its text. One not there yet is not built: a run with it
//   starts nothing and reports no scenario and no test, so a Then that needs one fails.
// - "The #<item> scenarios that check <behaviour>" are the scenarios of the item's feature file, not tagged @local,
//   with a step that CHECKS says checks that behaviour, read from the feature file as it is when the step runs. A
//   scenario "failed, on the step that checks <behaviour>" when its first step that didn't pass failed, and is such a
//   step, and no hook of its failed.
// - "A test that checks <behaviour>" is a test whose name TESTS says checks it. The tests' results are read from the
//   TAP report `node --test` prints.
// - @ac-2's stand-ins, which hold an outcome back for 20 real seconds, are not built, so its runs report nothing.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { clockChecks, featureChecks, readAllowlist } from "../../src/bdd/elapsed-guard.ts";
import { nestedRun } from "../../src/bdd/nested-run.ts";

const repo = process.cwd();
const HOOK = join(repo, "features/fixtures/pbi-1210/stand-in-hook.ts");
const NESTED_LIMIT_MS = 20 * 60_000;
/** Room for the wait for a nested-run slot as well. */
const nested = { timeout: NESTED_LIMIT_MS + 30 * 60_000 };
const UNIT_LIMIT_MS = 10 * 60_000;
const unit = { timeout: UNIT_LIMIT_MS + 60_000 };

// ---- the stand-ins ----

/** A stand-in: a file of the repo, relative to it, and each text in its source with what replaces it. */
type StandIn = { file: string; edits: [string, string][] };

/** The stand-ins the feature describes, by their text, as built so far. */
const STAND_INS: Record<string, StandIn> = {
  "Floor asks for no new event stream when the old one ends": {
    file: "web/src/live.ts",
    edits: [["    if (session?.status === 401) return stop();\n    retry();", "    if (session?.status === 401) return stop();"]],
  },
  "the factory sets no limit of its own on a GitHub answer whose body stalls": {
    // As before #334: the limit's signal goes to the fetch, but the body is left to Octokit, which swallows a failed read.
    file: "src/adapters/github/timed.ts",
    edits: [["    const res = await base(input, { ...init, signal });", "    const res = await base(input, { ...init, signal });\n    if (res) return res;"]],
  },
  "a move of the fake clock pauses for real once for every 250 milliseconds it moves, as it did before #944": {
    file: "features/support/worker-clocks.ts",
    edits: [
      ["const step = Math.min(left, Math.max(untilNextDue(world) ?? left, CHUNK_MS));", "const step = Math.min(left, CHUNK_MS);"],
      ["  if (!last && s.fired === fired) return;\n", ""],
    ],
  },
  "the liveness check waits out its whole deadline before it passes, even once the process is gone": {
    file: "src/bdd/scenario-processes.ts",
    edits: [["  const deadline = Date.now() + deadlineMs;\n", "  const deadline = Date.now() + deadlineMs;\n  await sleep(deadlineMs);\n"]],
  },
  "the factory reads the CI of the commits items wait on one at a time": {
    file: "src/store/ci-wait.ts",
    edits: [[
      "  const answers = await Promise.all([...byCommit.values()].map(async (ws) => ({ ws, ci: await ciOn(repoHost, ws[0]!.repo, ws[0]!.sha, ws.map((w) => w.itemId)) })));",
      "  const answers: { ws: CiWait[]; ci: CiOnCommit }[] = [];\n  for (const ws of byCommit.values()) answers.push({ ws, ci: await ciOn(repoHost, ws[0]!.repo, ws[0]!.sha, ws.map((w) => w.itemId)) });",
    ]],
  },
};

/** What a stand-in's run is given: the hook and the stand-in, on top of `env`. */
function standInEnv(s: StandIn, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const k of Object.keys(out)) if (/^(CUCUMBER_|PBI\d+_|BDD_WORKERS$)/.test(k)) delete out[k];
  out.NODE_OPTIONS = [env.NODE_OPTIONS, `--import=${HOOK}`].filter(Boolean).join(" ");
  out.PBI1210_STAND_IN = JSON.stringify({ file: join(repo, s.file), edits: s.edits });
  return out;
}

// ---- which scenarios and tests check a behaviour ----

/** The feature file of each item whose scenarios a nested run runs. */
const FEATURES: Record<string, string> = {
  "280": "features/pbi-280-live-floor-events-heartbeat-outbox.feature",
  "290": "features/pbi-290-bff-webhooks-and-events.feature",
  "334": "features/pbi-334-github-body-stall-is-github-failing.feature",
  "396": "features/pbi-396-worker-fake-clock.feature",
  "503": "features/pbi-503-cell-exits-when-claim-ends.feature",
  "634": "features/pbi-634-push-failure-ends-claim.feature",
  "944": "features/pbi-944-fake-clock-moves-cost-per-timer.feature",
  "993": "features/pbi-993-liveness-checks-wait-for-a-killed-process.feature",
  "1073": "features/pbi-1073-merge-check-names-ambiguous-steps.feature",
};

/** The steps, by item and behaviour, that check that behaviour: as the feature files have them, and as #1210 rewords them. */
const CHECKS: Record<string, RegExp> = {
  "280|that the SPA asks for the event stream again": /^the SPA (?:opens|asks for) the event stream at "\/bff\/v1\/events" again\b/,
  "334|that the question fails when the clock reaches GitHub's limit":
    /^the question fails (?:within 30 seconds of GitHub's headers arriving|when the fake clock reaches 30 seconds after GitHub's headers arrived)\b/,
  "944|the real pauses a move of the fake clock makes when few or no timers fall due": /^(?:the step ended within \d+ real seconds?$|the move made no more than \d+ real pauses?\b)/,
  "993|that the liveness check passes as soon as the process is gone":
    /^the check (?:passed within \d+ seconds? of starting$|asked (?:at most once more|once) whether the process was running\b)/,
};

/** The tests, by file and behaviour, that check that behaviour, by their names. */
const TESTS: Record<string, RegExp> = {
  "src/store/ci-wait.test.ts|that every commit's CI is read at once": /\breads every commit at once\b/,
  "src/bdd/scenario-processes.test.ts|that the liveness check passes as soon as the process is gone": /^waitUntilGone settles\b/,
};

const STEP = /^\s*(?:Given|When|Then|And|But|\*)\s+(.*?)\s*$/;
const SCENARIO = /^\s*(?:Scenario|Scenario Outline|Scenario Template|Example):/;

/** The `file:line` of each scenario of `feature` with a step `check` matches, leaving out those tagged @local. */
function scenariosChecking(feature: string, check: RegExp): string[] {
  const lines = readFileSync(join(repo, feature), "utf8").split("\n");
  const out: string[] = [];
  let tags: string[] = [];
  let current: { line: number; local: boolean } | null = null;
  lines.forEach((l, i) => {
    if (/^\s*@/.test(l)) {
      tags.push(...l.trim().split(/\s+/));
      return;
    }
    if (SCENARIO.test(l)) {
      current = { line: i + 1, local: tags.includes("@local") };
      tags = [];
      return;
    }
    if (/^\s*(?:Rule|Background|Feature):/.test(l)) {
      current = null;
      tags = [];
      return;
    }
    if (/^\s*(?:Examples|Scenarios):/.test(l)) {
      tags = [];
      return;
    }
    const m = STEP.exec(l);
    const c = current as { line: number; local: boolean } | null;
    if (m && c && !c.local && check.test(m[1]!)) {
      const at = `${feature}:${c.line}`;
      if (!out.includes(at)) out.push(at);
    }
  });
  return out;
}

// ---- the nested run's report ----

type Step = { text: string; status: string; message?: string };
type Scenario = { name: string; steps: Step[]; hooksFailed: string[]; passed: boolean };

/** Each scenario the report names, with each of its steps' statuses, a retried attempt in place of the one before. */
function scenariosOf(report: string): Scenario[] {
  const pickles = new Map<string, { name: string; steps: Map<string, string> }>();
  const cases = new Map<string, { pickleId: string; steps: [string, string | null][] }>();
  const started = new Map<string, string>();
  const results = new Map<string, Map<string, { status: string; message?: string }>>();
  for (const line of report.split("\n")) {
    if (!line.trim()) continue;
    let m: Record<string, any>;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    if (m.pickle) pickles.set(m.pickle.id, { name: m.pickle.name, steps: new Map(m.pickle.steps.map((s: { id: string; text: string }) => [s.id, s.text])) });
    if (m.testCase) cases.set(m.testCase.id, { pickleId: m.testCase.pickleId, steps: m.testCase.testSteps.map((s: { id: string; pickleStepId?: string }) => [s.id, s.pickleStepId ?? null]) });
    if (m.testCaseStarted) {
      started.set(m.testCaseStarted.id, m.testCaseStarted.testCaseId);
      results.set(m.testCaseStarted.id, new Map());
    }
    if (m.testStepFinished) {
      const r = m.testStepFinished;
      results.get(r.testCaseStartedId)?.set(r.testStepId, { status: r.testStepResult.status, message: r.testStepResult.message });
    }
  }
  const byCase = new Map<string, Scenario>();
  for (const [startedId, caseId] of started) {
    const tc = cases.get(caseId);
    const pickle = tc && pickles.get(tc.pickleId);
    if (!tc || !pickle) continue;
    const res = results.get(startedId)!;
    const steps: Step[] = [];
    const hooksFailed: string[] = [];
    for (const [stepId, pickleStepId] of tc.steps) {
      const r = res.get(stepId);
      if (pickleStepId === null) {
        if (r && r.status !== "PASSED" && r.status !== "SKIPPED") hooksFailed.push(r.message ?? r.status);
        continue;
      }
      steps.push({ text: pickle.steps.get(pickleStepId) ?? "", status: r?.status ?? "UNKNOWN", message: r?.message });
    }
    byCase.set(caseId, { name: pickle.name, steps, hooksFailed, passed: hooksFailed.length === 0 && steps.every((s) => s.status === "PASSED") });
  }
  return [...byCase.values()];
}

// ---- the scenario's state ----

type Ctx = {
  /** @ac-1: each file read, with the lines of the checks the guard found in it. */
  read?: { file: string; checks: number[] }[];
  /** The stand-in the scenario describes, and the stand-in built for it, if any. */
  standIn?: { text: string; built?: StandIn };
  /** The nested run: the scenarios it was asked to run and the step that checks their behaviour. */
  nested?: { selected: string[]; check?: RegExp; behaviour: string; scenarios: Scenario[]; out: string; why?: string };
  /** The unit-test run: each test's name and whether it passed. */
  unit?: { file: string; behaviour: string; tests: { name: string; ok: boolean }[]; out: string; why?: string };
};

function ctx(world: object): Ctx {
  const w = world as { pbi1210?: Ctx };
  w.pbi1210 ??= {};
  return w.pbi1210;
}

const re = (s: string) => new RegExp(`^${s}$`);

// ---- @ac-1 ----

When("the guard reads each of these files:", function (table: { hashes(): { file: string }[] }) {
  ctx(this).read = table.hashes().map(({ file }) => {
    const path = join(repo, file);
    assert.ok(existsSync(path), `there's no ${file}`);
    const text = readFileSync(path, "utf8");
    return { file, checks: file.endsWith(".feature") ? featureChecks(text) : clockChecks(text) };
  });
});

Then("it finds no comparison of real elapsed time with an upper limit in any of them", function () {
  const read = ctx(this).read;
  assert.ok(read, "the guard read no file");
  const found = read.filter((r) => r.checks.length > 0);
  assert.equal(found.length, 0, `the guard finds comparisons of real elapsed time with an upper limit in:\n${found.map((r) => `  ${r.file} at line${r.checks.length > 1 ? "s" : ""} ${r.checks.join(", ")}`).join("\n")}`);
});

Then("the guard's allowlist names none of them", function () {
  const read = ctx(this).read;
  assert.ok(read, "the guard read no file");
  const allowlist = readAllowlist(repo) ?? new Map();
  const named = read.filter((r) => allowlist.has(r.file)).map((r) => r.file);
  assert.deepEqual(named, [], `the guard's allowlist names ${named.join(", ")}`);
});

// ---- the stand-ins ----

/** Notes the stand-in the scenario describes, with the one built for it. */
function describeStandIn(world: object, text: string): void {
  ctx(world).standIn = { text, built: STAND_INS[text] };
}

Given(re(`a stand-in in which (.+)`), function (broken: string) {
  describeStandIn(this, broken);
});

Given("a stand-in for the worker that ends an item's claim 20 real seconds after the cell reports a failed attempt", function () {
  describeStandIn(this, "the worker ends an item's claim 20 real seconds after the cell reports a failed attempt");
});

Given("a stand-in for the BFF that closes the API's stream 20 real seconds after the browser closes its own", function () {
  describeStandIn(this, "the BFF closes the API's stream 20 real seconds after the browser closes its own");
});

Given("a stand-in for the BFF that answers the SPA's request for a new event stream 20 real seconds after it is made", function () {
  describeStandIn(this, "the BFF answers the SPA's request for a new event stream 20 real seconds after it is made");
});

// ---- the nested runs ----

/** Runs the scenarios of #`item` with a step that checks `behaviour` in a nested run, with the scenario's stand-in. */
async function runChecking(world: object, item: string, behaviour: string): Promise<void> {
  const c = ctx(world);
  const s = c.standIn;
  assert.ok(s, "the scenario describes no stand-in");
  const check = CHECKS[`${item}|${behaviour}`];
  const feature = FEATURES[item];
  const none = (why: string) => {
    c.nested = { selected: [], check, behaviour, scenarios: [], out: "", why };
  };
  if (!s.built) return none(`the stand-in in which ${s.text} isn't built, so nothing ran`);
  if (!check || !feature) return none(`no step of #${item}'s is known to check ${behaviour}, so nothing ran`);
  const selected = scenariosChecking(feature, check);
  if (selected.length === 0) return none(`no scenario of ${feature} has a step that checks ${behaviour}`);
  const run = await nestedRun({ cwd: repo, paths: selected, args: ["--tags", "not @local"], env: standInEnv(s.built, process.env), timeoutMs: NESTED_LIMIT_MS });
  c.nested = { selected, check, behaviour, scenarios: scenariosOf(run.report), out: run.out, why: run.stopped ? "the nested run was stopped at its time limit" : undefined };
}

When(re(`a nested run runs the #(\\d+) scenarios that check (.+)`), nested, async function (item: string, behaviour: string) {
  await runChecking(this, item, behaviour);
});

When("a nested run runs every #634 scenario that waits for the item's claim to end after the failed report", nested, async function () {
  await runChecking(this, "634", "that the item's claim ends after the failed report");
});

When("a nested run runs every #290 scenario that waits for the API's stream to the BFF to close", nested, async function () {
  await runChecking(this, "290", "that the API's stream to the BFF closes");
});

When("a nested run runs every #280 scenario that waits for the SPA to open the event stream again", nested, async function () {
  await runChecking(this, "280", "that the SPA opens the event stream again");
});

const tail = (s: string) => s.split("\n").slice(-40).join("\n");

function ran(world: object): NonNullable<Ctx["nested"]> {
  const n = ctx(world).nested;
  assert.ok(n, "no nested run ran");
  return n;
}

Then("the nested run ran at least one such scenario", function () {
  const n = ran(this);
  assert.ok(n.scenarios.length > 0, `the nested run ran no such scenario${n.why ? `: ${n.why}` : ""}${n.out ? `\n${tail(n.out)}` : ""}`);
  if (n.check) {
    const without = n.scenarios.filter((s) => !s.steps.some((st) => n.check!.test(st.text)));
    assert.deepEqual(without.map((s) => s.name), [], `the nested run ran scenarios with no step that checks ${n.behaviour}`);
  }
});

const shownSteps = (s: Scenario) => s.steps.map((st) => `    ${st.status} ${st.text}${st.message ? `\n      ${st.message.split("\n")[0]}` : ""}`).join("\n");

Then("each of them passed", function () {
  const n = ran(this);
  assert.ok(n.scenarios.length > 0, `the nested run ran no scenario${n.why ? `: ${n.why}` : ""}`);
  const failed = n.scenarios.filter((s) => !s.passed);
  assert.equal(failed.length, 0, `these scenarios failed:\n${failed.map((s) => `  ${s.name}\n${s.hooksFailed.map((h) => `    hook: ${h.split("\n")[0]}\n`).join("")}${shownSteps(s)}`).join("\n")}`);
});

Then(re(`each of them failed, on the step that checks (.+)`), function (behaviour: string) {
  const n = ran(this);
  assert.equal(behaviour, n.behaviour);
  assert.ok(n.scenarios.length > 0, `the nested run ran no scenario${n.why ? `: ${n.why}` : ""}`);
  assert.ok(n.check, `no step is known to check ${behaviour}`);
  const wrong = n.scenarios.filter((s) => {
    const first = s.steps.find((st) => st.status !== "PASSED");
    return s.hooksFailed.length > 0 || !first || first.status !== "FAILED" || !n.check!.test(first.text);
  });
  assert.equal(wrong.length, 0, `these scenarios didn't fail on the step that checks ${behaviour}:\n${wrong.map((s) => `  ${s.name}\n${s.hooksFailed.map((h) => `    hook: ${h.split("\n")[0]}\n`).join("")}${shownSteps(s)}`).join("\n")}`);
});

Then(re(`in each of them the stand-in held (?:the claim's end|the stream's close|the new stream) back for 20 real seconds`), function () {
  const n = ran(this);
  assert.ok(n.scenarios.length > 0, `the nested run ran no scenario${n.why ? `: ${n.why}` : ""}`);
  assert.fail("the stand-in that holds an outcome back for 20 real seconds isn't built, so it held nothing back");
});

// ---- the unit-test runs ----

/** Each test `node --test` reported in its TAP output, by name, and whether it passed. */
function tapTests(out: string): { name: string; ok: boolean }[] {
  const tests: { name: string; ok: boolean }[] = [];
  for (const l of out.split("\n")) {
    const m = /^\s*(not ok|ok) \d+ - (.*?)(?:\s+#\s*(?:SKIP|TODO)\b.*)?$/.exec(l);
    if (m) tests.push({ name: m[2]!, ok: m[1] === "ok" });
  }
  return tests;
}

function runTests(file: string, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--test", "--test-reporter=tap", file], { cwd: repo, env, stdio: ["ignore", "pipe", "pipe"] });
    const out: string[] = [];
    for (const s of [child.stdout, child.stderr]) s.on("data", (b: Buffer) => out.push(b.toString()));
    const timer = setTimeout(() => child.kill("SIGKILL"), UNIT_LIMIT_MS);
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve(out.join(""));
    });
  });
}

When(re(`the unit tests in "([^"]+)" run against it`), unit, async function (file: string) {
  const c = ctx(this);
  const s = c.standIn;
  assert.ok(s, "the scenario describes no stand-in");
  assert.ok(existsSync(join(repo, file)), `there's no ${file}`);
  if (!s.built) {
    c.unit = { file, behaviour: "", tests: [], out: "", why: `the stand-in in which ${s.text} isn't built, so no test ran` };
    return;
  }
  const out = await runTests(file, standInEnv(s.built, process.env));
  c.unit = { file, behaviour: "", tests: tapTests(out), out };
});

Then("at least one of them fails", function () {
  const u = ctx(this).unit;
  assert.ok(u, "no unit test ran");
  assert.ok(u.tests.some((t) => !t.ok), `no test in ${u.file} failed${u.why ? `: ${u.why}` : ""}${u.out ? `\n${tail(u.out)}` : ""}`);
});

Then(re(`a test that fails is one that checks (.+)`), function (behaviour: string) {
  const u = ctx(this).unit;
  assert.ok(u, "no unit test ran");
  const checks = TESTS[`${u.file}|${behaviour}`];
  assert.ok(checks, `no test in ${u.file} is known to check ${behaviour}`);
  const failed = u.tests.filter((t) => !t.ok).map((t) => t.name);
  assert.ok(failed.some((n) => checks.test(n)), `no test that checks ${behaviour} failed; the tests that failed: ${JSON.stringify(failed)}`);
});
