// Step definitions for features/pbi-1248-main-green-after-f4ae912.feature.
//
// "A nested run" starts cucumber-js through the shared helper (#681, src/bdd/nested-run.ts) in a scratch copy of the
// repo (PBI 390's scratchRepo), with one worker and `--order defined`, so its scenarios run one after another, in the
// order given, on the one test database its worker starts (PBI 8's testDb). The helper loads features/support and only
// the step files that define the steps of the scenarios it runs.
//
// "A practice scenario" is written into the scratch copy: each practice scenario is a feature file of its own, named
// so the files sort in the order they run, and they share one practice step file, features/steps/pbi-12481.steps.ts,
// named for another item so no helper finds it by this item's name. Its steps all speak of "the practice factory of
// #1248", so no step of the suite's matches them. They change only the settings the scenario says, on the shared test
// database through PBI 8's testDb, and reset nothing. A practice scenario that records the factory settings appends
// the wip_policy row, as Postgres's to_jsonb gives it without its id, to the file PBI1248_RECORDS names in the run's
// environment, with the scenario's name and the step it was read at.
//
// "A new factory database's settings" are read the same way from a new database in the outer scenario's shared test
// server, made for the step, migrated with src/store/db.ts's migrate and nothing else, then dropped.
//
// "Both practice scenarios passed" is PBI 390's step, which reads PBI 390's last run, so the nested run is handed to it.
import { Given, Then, When } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { nestedRun, type NestedRun } from "../../src/bdd/nested-run.ts";
import { stepFilesFor } from "../../src/bdd/step-files.ts";
import { migrate } from "../../src/store/db.ts";
import { cleanEnv, ctx as pbi390, scratchRepo } from "./pbi-390.steps.ts";
import { scenarioResults } from "./pbi-681.steps.ts";
import { long, testDb } from "./pbi-8.steps.ts";

const repo = process.cwd();
const RUN_LIMIT_MS = 20 * 60_000;
const nested = { timeout: RUN_LIMIT_MS + 5 * 60_000 };

const WALKING_SKELETON = "features/pbi-21-walking-skeleton.feature";
const PRACTICE_STEPS = "features/steps/pbi-12481.steps.ts";
const RECORDS = "PBI1248_RECORDS";
const TAGS = "@db @practice-1248";

/** One setting a practice step changes: a column of wip_policy and the value it gets. */
type Change = { column: string; value: string };
type Practice = { name: string; feature: string; background: string[]; steps: string[] };
type Recorded = { scenario: string; at: string; settings: Record<string, unknown> };

type Ctx = {
  practices: Practice[];
  run?: NestedRun;
  dir?: string;
  records?: Recorded[];
  /** The step files each scenario of the run uses, by src/bdd/step-files.ts, relative to the scratch copy. */
  used?: string[];
};

export function ctx(world: object): Ctx {
  const w = world as { pbi1248?: Ctx };
  w.pbi1248 ??= { practices: [] };
  return w.pbi1248;
}

const tail = (out: string, n = 40) => out.split("\n").slice(-n).join("\n");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ---- the practice files ----

const PRACTICE_STEP_FILE = `import { Before, Given, Then } from "@cucumber/cucumber";
import { appendFileSync } from "node:fs";
import { testDb } from "./pbi-8.steps.ts";

const COLUMNS = new Set(["current_wip", "wip_min", "wip_max", "mode", "review_capacity", "usage_paused_until", "effort"]);

async function pool() {
  const d = await testDb();
  if (!d) throw new Error("the practice factory of #1248 has no test database");
  return d.pool;
}

Before({ tags: "@practice-1248" }, function ({ pickle }) {
  this.practice1248 = pickle.name;
});

Given("the practice factory of #1248 sets {word} to {string}", async function (column, value) {
  if (!COLUMNS.has(column)) throw new Error("the practice factory of #1248 has no setting " + column);
  const v = value === "tomorrow" ? new Date(Date.now() + 24 * 60 * 60_000).toISOString() : value;
  const r = await (await pool()).query("update wip_policy set " + column + " = $1", [v]);
  if (r.rowCount !== 1) throw new Error("the practice factory of #1248 changed " + r.rowCount + " settings rows");
});

async function record(world, at) {
  const r = await (await pool()).query("select to_jsonb(w) - 'id' as settings from wip_policy w");
  if (r.rows.length !== 1) throw new Error("the practice factory of #1248 found " + r.rows.length + " settings rows");
  const file = process.env.${RECORDS};
  if (!file) throw new Error("${RECORDS} isn't set in the run");
  appendFileSync(file, JSON.stringify({ scenario: world.practice1248, at, settings: r.rows[0].settings }) + "\\n");
}

Given("the practice factory of #1248 records its settings as it starts", async function () {
  await record(this, "start");
});

Then("the practice factory of #1248 records its settings at its last step", async function () {
  await record(this, "last");
});

Then("the practice factory of #1248 is done", function () {});

Then("the practice factory of #1248 fails", function () {
  throw new Error("the practice factory of #1248 fails on its last step, as it was written to");
});
`;

export const NAMES = {
  "no free slot": "The practice factory of #1248 leaves no free WIP slot and a review capacity of 0",
  first: "The practice factory of #1248 changes its settings",
  second: "The practice factory of #1248 records the settings it starts with",
} as const;

const setStep = (c: Change) => `the practice factory of #1248 sets ${c.column} to ${JSON.stringify(c.value)}`;

/** The changes a practice scenario's words name, such as "the current WIP to 0 and the review capacity to 0". */
function changes(words: string): Change[] {
  const out: Change[] = [];
  const re = /the (current WIP|WIP limits|WIP mode|review capacity|usage pause|effort) to (.+?)(?=, the | and the |$)/g;
  let seen = "";
  for (const m of words.matchAll(re)) {
    seen += m[0];
    const [, setting, value] = m as unknown as [string, string, string];
    switch (setting) {
      case "current WIP":
        out.push({ column: "current_wip", value });
        break;
      case "WIP limits": {
        const range = /^a minimum of (\d+) and a maximum of (\d+)$/.exec(value);
        const [min, max] = range ? [range[1]!, range[2]!] : [value, value];
        assert.match(`${min} ${max}`, /^\d+ \d+$/, `"${value}" isn't a WIP limit`);
        out.push({ column: "wip_min", value: min }, { column: "wip_max", value: max });
        break;
      }
      case "WIP mode":
        out.push({ column: "mode", value });
        break;
      case "review capacity":
        out.push({ column: "review_capacity", value });
        break;
      case "usage pause":
        assert.match(value, /^(paused until )?tomorrow$/, `"${value}" isn't a usage pause`);
        out.push({ column: "usage_paused_until", value: "tomorrow" });
        break;
      case "effort":
        out.push({ column: "effort", value });
        break;
    }
  }
  assert.ok(out.length > 0, `no setting in "${words}"`);
  return out;
}

function feature(p: Practice): string {
  const lines = [TAGS, `Feature: ${p.name}`, ""];
  if (p.background.length) lines.push("  Background:", ...p.background.map((s, i) => `    ${i ? "And" : "Given"} ${s}`), "");
  lines.push(`  Scenario: ${p.name}`);
  p.steps.forEach((s, i) => lines.push(`    ${i === 0 ? (p.background.length ? "Then" : "Given") : "And"} ${s}`));
  return lines.join("\n") + "\n";
}

function addPractice(world: object, p: Omit<Practice, "feature">) {
  const c = ctx(world);
  c.practices.push({ ...p, feature: `features/pbi-12480-${String.fromCharCode(97 + c.practices.length)}-practice.feature` });
}

// ---- Givens ----

Given("a practice scenario that leaves the factory with no free WIP slot and a review capacity of 0", function () {
  const set = changes("the current WIP to 0 and the review capacity to 0");
  addPractice(this, { name: NAMES["no free slot"], background: [], steps: [...set.map(setStep), "the practice factory of #1248 is done"] });
});

Given(/^a practice scenario that sets (.+?)(, then fails on its last step)?$/, function (words: string, fails: string | undefined) {
  const set = changes(words);
  const last = fails ? "the practice factory of #1248 fails" : "the practice factory of #1248 is done";
  addPractice(this, { name: NAMES.first, background: [], steps: [...set.map(setStep), last] });
});

Given("a second practice scenario that changes no setting and records the factory settings as it starts", function () {
  addPractice(this, { name: NAMES.second, background: [], steps: ["the practice factory of #1248 records its settings as it starts", "the practice factory of #1248 is done"] });
});

Given(
  "a second practice scenario whose Background sets the current WIP to 2, and which records the factory settings at its last step",
  function () {
    addPractice(this, {
      name: NAMES.second,
      background: changes("the current WIP to 2").map(setStep),
      steps: ["the practice factory of #1248 records its settings at its last step"],
    });
  },
);

// ---- the nested run ----

/** Runs the practice scenarios, and `also` after them, in one worker in a scratch copy, and keeps what it reported. */
export async function runNested(world: object, also?: { name: string; feature: string }): Promise<void> {
  const c = ctx(world);
  assert.ok(c.practices.length > 0, "no practice scenario was written");
  const dir = scratchRepo(world);
  c.dir = dir;
  writeFileSync(join(dir, PRACTICE_STEPS), PRACTICE_STEP_FILE);
  for (const p of c.practices) writeFileSync(join(dir, p.feature), feature(p));
  const records = mkdtempSync(join(tmpdir(), "pbi1248-records-"));
  const file = join(records, "records.ndjson");
  const paths = [...c.practices.map((p) => p.feature), ...(also ? [also.feature] : [])];
  const names = [...new Set(c.practices.map((p) => p.name)), ...(also ? [also.name] : [])];
  const args = ["--order", "defined", ...names.flatMap((n) => ["--name", `^${escape(n)}$`])];
  try {
    const run = await nestedRun({ cwd: dir, paths, args: [...args, "--parallel", "1"], env: { ...cleanEnv("1"), [RECORDS]: file }, timeoutMs: RUN_LIMIT_MS });
    c.run = run;
    c.records = existsSync(file)
      ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Recorded)
      : [];
    c.used = [
      ...c.practices.flatMap((p) => stepFilesFor({ cwd: dir, paths: [p.feature] })),
      ...(also ? stepFilesFor({ cwd: dir, paths: [also.feature], args: ["--name", `^${escape(also.name)}$`] }) : []),
    ];
    pbi390(world).run = { status: run.status, out: run.out, stopped: run.stopped, report: run.report, records: [] };
    console.log(`[pbi-1248] nested run of ${paths.join(" ")}: ${run.stopped ? "killed at its time limit" : `exit ${run.status}`}, ` +
      [...scenarioResults(run.report)].map(([n, s]) => `"${n}" ${s}`).join("; "));
  } finally {
    rmSync(records, { recursive: true, force: true });
  }
}

When("a nested run with one worker runs, in this order on one test database:", nested, async function (table: DataTable) {
  const rows = table.hashes() as { scenario: string; from: string }[];
  const c = ctx(this);
  assert.equal(rows.length, 2, "the run takes the practice scenario and one scenario of the suite's");
  assert.equal(rows[0]!.scenario, "the practice scenario");
  assert.equal(rows[0]!.from, "its practice feature");
  assert.equal(c.practices.length, 1, "one practice scenario was written");
  const { scenario, from } = rows[1]!;
  assert.ok(existsSync(join(repo, from)), `the repo has no ${from}`);
  assert.ok(readFileSync(join(repo, from), "utf8").includes(`Scenario: ${scenario}\n`), `${from} has no scenario "${scenario}"`);
  // The practice feature's name sorts before the suite's, so it runs first however cucumber-js orders the paths.
  assert.ok(c.practices[0]!.feature < from, "the practice feature doesn't sort before the suite's");
  await runNested(this, { name: scenario, feature: from });
});

When("a nested run with one worker runs the first practice scenario and then the second on one test database", nested, async function () {
  assert.equal(ctx(this).practices.length, 2, "two practice scenarios were written");
  await runNested(this);
});

// ---- reading the run ----

export function run(world: object): NestedRun {
  const r = ctx(world).run;
  assert.ok(r, "the nested run never ran");
  return r;
}

/** The scenarios the run started, by name, in the order it started them, each once. */
export function order(report: string): string[] {
  const pickles = new Map<string, string>();
  const cases = new Map<string, string>();
  const out: string[] = [];
  for (const line of report.split("\n")) {
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    if (m.pickle) pickles.set(m.pickle.id, m.pickle.name);
    if (m.testCase) cases.set(m.testCase.id, m.testCase.pickleId);
    if (m.testCaseStarted) {
      const name = pickles.get(cases.get(m.testCaseStarted.testCaseId) ?? "") ?? "(unknown)";
      if (!out.includes(name)) out.push(name);
    }
  }
  return out;
}

function statusOf(world: object, name: string): string {
  const r = run(world);
  const status = scenarioResults(r.report).get(name);
  assert.ok(status, `the nested run didn't run "${name}" (${r.stopped ? "killed at its time limit" : `exit ${r.status}`}):\n${tail(r.out)}`);
  return status;
}

export function passed(world: object, name: string) {
  const status = statusOf(world, name);
  assert.equal(status, "PASSED", `"${name}" ${status}:\n${tail(run(world).out, 80)}`);
}

/** The settings the second practice scenario recorded at `at`. */
function recorded(world: object, at: "start" | "last"): Record<string, unknown> {
  const c = ctx(world);
  const r = (c.records ?? []).filter((x) => x.scenario === NAMES.second && x.at === at);
  assert.equal(r.length, 1, `the second practice scenario recorded its settings at its ${at === "start" ? "start" : "last step"} ${r.length} times:\n${tail(run(world).out)}`);
  return r[0]!.settings;
}

/** The factory settings of a new database in the outer scenario's test server, just after every migration. */
async function newDatabaseSettings(): Promise<Record<string, unknown>> {
  const d = await testDb();
  assert.ok(d, "src/store/test-db.ts doesn't exist");
  const base = (d as unknown as { url?: string }).url;
  assert.ok(base, "the test database has no url");
  const name = `pbi1248_${Math.random().toString(36).slice(2, 10)}`;
  await d.pool.query(`create database ${name}`);
  // The url may name a socket directory in its query, which WHATWG URL can't parse, so only the database name is swapped.
  const [path, query] = base.split("?");
  const url = `${path!.slice(0, path!.lastIndexOf("/"))}/${name}${query ? `?${query}` : ""}`;
  const pool = new pg.Pool({ connectionString: url });
  pool.on("error", (e: Error & { code?: string }) => {
    if (e.code !== "57P01") throw e;
  });
  try {
    await migrate(pool);
    const r = await pool.query<{ settings: Record<string, unknown> }>("select to_jsonb(w) - 'id' as settings from wip_policy w");
    assert.equal(r.rows.length, 1, `a new factory database holds ${r.rows.length} settings rows`);
    return r.rows[0]!.settings;
  } finally {
    await pool.end();
    await d.pool.query(`drop database if exists ${name} with (force)`);
  }
}

// ---- Thens ----

Then("the nested run ran the practice scenario before the walking-skeleton scenario", function () {
  const r = run(this);
  const ran = order(r.report);
  const practice = ran.indexOf(NAMES["no free slot"]);
  const skeleton = ran.findIndex((n) => n !== NAMES["no free slot"]);
  assert.ok(practice >= 0, `the nested run didn't run the practice scenario:\n${tail(r.out)}`);
  assert.ok(skeleton >= 0, `the nested run didn't run the walking-skeleton scenario:\n${tail(r.out)}`);
  assert.deepEqual(ran.length, 2, `the nested run ran ${ran.length} scenarios: ${ran.join("; ")}`);
  assert.ok(practice < skeleton, `the nested run ran them in this order: ${ran.join("; ")}`);
});

Then("the practice scenario passed", function () {
  passed(this, NAMES["no free slot"]);
});

Then("the walking-skeleton scenario {string} passed", function (name: string) {
  passed(this, name);
});

Then("the nested run exits 0", function () {
  const r = run(this);
  assert.ok(!r.stopped, `the nested run was killed at its time limit:\n${tail(r.out)}`);
  assert.equal(r.status, 0, `the nested run exited ${r.status}:\n${tail(r.out, 80)}`);
});

Then("the nested run loaded no step file under features\\/steps that neither scenario uses", function () {
  const c = ctx(this);
  const r = run(this);
  const used = new Set(c.used ?? []);
  assert.ok(used.has(PRACTICE_STEPS), "the practice scenario uses no practice step file");
  const others = r.stepFiles.filter((f) => !used.has(f));
  assert.deepEqual(others, [], `the nested run loaded ${others.length} step files neither scenario uses`);
});

Then("the first practice scenario failed", function () {
  const status = statusOf(this, NAMES.first);
  assert.equal(status, "FAILED", `the first practice scenario ${status}:\n${tail(run(this).out)}`);
});

Then("the second practice scenario passed", function () {
  passed(this, NAMES.second);
});

Then("the second practice scenario started with a new factory database's settings", long, async function () {
  const started = recorded(this, "start");
  assert.deepEqual(started, await newDatabaseSettings(), "the second practice scenario didn't start with a new factory database's settings");
});

Then("at its last step the second practice scenario had a current WIP of {int}", function (n: number) {
  assert.equal(recorded(this, "last").current_wip, n, "the second practice scenario's current WIP at its last step");
});

Then("at its last step every other factory setting of the second practice scenario was a new factory database's", long, async function () {
  const { current_wip: _, ...rest } = recorded(this, "last");
  const { current_wip: __, ...fresh } = await newDatabaseSettings();
  assert.deepEqual(rest, fresh, "the second practice scenario's other settings at its last step weren't a new factory database's");
});
