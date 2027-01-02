// Step definitions for features/pbi-546-first-keeps-working-fault-seen-by-lease-check.feature.
//
// The @regression scenarios open the first worker's lock connection in this process, with src/worker/main.ts's own
// lockConnection on a pool of its own, and set #376's fault on it with keepFirstWorking. The connection runs on a fake
// clock nothing moves, so holds() never gives up on a slow database and always answers from what it was told.
//
// The takeover runs go through #376's steps. "#376's step runs the takeover scenario once under the fault" calls
// #376's repeat(), which every step of #376's that runs bdd:repeat calls, and keeps the error it fails with. The code
// is expected to:
// - have each takeover run under the fault ask holds(), after the lock loss, whether the first worker still holds the
//   lock, and say in the run's report, on one line, "holds() still reported the first worker as holding the worker lock
//   after the lock loss" when it does;
// - fail the run right there, before the takeover Then, with "the fault injection was not observed by holds()", when it
//   doesn't;
// - have repeat() fail with that same message when a run under the fault failed for it, once the script's output is in
//   the scenario's `result`. So the scenario that reads the run's own report still finds it.
// Backticks around holds() are allowed in each.
//
// "`holds()` is changed to read a source the fault doesn't touch" is features/fixtures/pbi-546-holds-elsewhere.ts,
// loaded through NODE_OPTIONS into the processes of the runs the scenario starts, and into nothing else.
//
// The guard test is GUARD_TEST. It runs alone with `node --test` and the TAP reporter. When it isn't there, the run
// fails as Node says so, and the scenarios fail on their Thens. #783's "the guard test fails" reads how it ended. "No
// scenario of the BDD suite ran" reads the command lines of the run's Node processes, which the same fixture records.
//
// The comments are read as blocks: the lines of one /* */ comment, or `//` lines with no other line between them. Those
// "at `holds()`" are the block right above it and the ones inside it. One block must name the other place and its file,
// and a sentence of that same block must say that a change to one must be made with a change to the other.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type pg from "pg";
import { parse } from "yaml";
import { startNestedRun } from "../../src/bdd/nested-runs.ts";
import { fakeClock } from "../../src/clock.ts";
import { createPool } from "../../src/store/db.ts";
import { waitFor } from "../../src/testing/wait.ts";
import { lockConnection } from "../../src/worker/main.ts";
import { keepFirstWorking } from "../fixtures/pbi-376-first-keeps-working.ts";
import { dbUrl, lockSessions, terminate } from "./pbi-157.steps.ts";
import { ctx as p376, failedRuns, repeat, REPEAT_TIMEOUT_MS } from "./pbi-376.steps.ts";
import { report } from "./pbi-571.steps.ts";
import { ctx as p783 } from "./pbi-783.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

const repo = process.cwd();
const TAKEOVER = "When the working worker loses its lock connection, the standby takes over within 30 seconds";
const GUARD_TEST = "src/worker/first-keeps-working.test.ts";
const HOLDS_FILE = "src/worker/main.ts";
const FAULT_FILE = "features/fixtures/pbi-376-first-keeps-working.ts";
const PRELOAD = pathToFileURL(join(repo, "features", "fixtures", "pbi-546-holds-elsewhere.ts")).href;

const SEEN = /`?holds\(\)`? still reported the first worker as holding the worker lock after the lock loss/i;
const NOT_OBSERVED = /the fault injection was not observed by `?holds\(\)`?/i;

type First = {
  app: string;
  pool: pg.Pool;
  lock: Awaited<ReturnType<typeof lockConnection>>;
  pid: number;
  undo?: () => Promise<void>;
  /** What holds() answered, and the queries it sent through the worker's pool. */
  answer?: boolean;
  asked: { text: string; values: unknown[] }[];
};
type Ctx = {
  first?: First;
  elsewhere?: boolean;
  /** What #376's step or the guard test said as it ended, whichever the scenario ran, which "its message" means. */
  message?: string;
  step?: { error?: unknown };
  guard?: { code: number | null; out: string; starts: string[][] };
  ciFiles?: string[];
  /** The comments read, and the one that names the other place, once a Then has found it. */
  comments?: string[];
  naming?: string;
};

function ctx(world: object): Ctx {
  const w = world as { pbi546?: Ctx };
  return (w.pbi546 ??= {});
}

// ---- Hooks ----

// Each scenario here runs bdd:repeat itself, so #376 doesn't run the other faults ahead for it.
Before({ tags: "@pbi-546" }, function () {
  p376(this).env ??= {};
});

After({ tags: "@pbi-546", ...long }, async function () {
  const f = ctx(this).first;
  if (!f) return;
  await f.lock.close();
  await f.undo?.();
  await f.pool.end();
});

// ---- The first worker's lock connection, in this process ----

function first(world: object): First {
  const f = ctx(world).first;
  assert.ok(f, "the first worker never took the worker lock");
  return f;
}

Given("the first worker holds the worker lock", long, async function () {
  const app = `pbi546_${randomUUID().slice(0, 8)}`;
  const url = await dbUrl();
  const pool = createPool(`${url}${url.includes("?") ? "&" : "?"}application_name=${app}`);
  const lock = await lockConnection(pool, fakeClock(), () => {});
  const f: First = { app, pool, lock, pid: 0, asked: [] };
  ctx(this).first = f;
  await waitFor("the first worker takes the worker lock", () => lock.tryLock());
  const pids = await lockSessions(app);
  assert.equal(pids.length, 1, `the first worker has ${pids.length} lock sessions`);
  f.pid = pids[0]!;
});

Given("the first-keeps-working fault is set for the first worker", long, async function () {
  const f = first(this);
  f.undo = keepFirstWorking(() => f.app);
  // The fault knows the lock session by its lock query, so the worker asks again. Postgres grants its holder the lock anew.
  assert.ok(await f.lock.tryLock(), "the first worker no longer holds the worker lock");
});

Given("no fault is set for the first worker", function () {
  assert.equal(first(this).undo, undefined, "a fault is set for the first worker");
});

When("Postgres ends the first worker's lock session and frees the lock", long, async function () {
  const f = first(this);
  await terminate([f.pid]);
  await waitFor("Postgres has ended the first worker's lock session and freed its lock", async () =>
    !(await need().pool.query("select 1 from pg_stat_activity where pid = $1 union all select 1 from pg_locks where locktype = 'advisory' and pid = $1", [f.pid])).rowCount);
});

When(/^`holds\(\)` is called for the first worker$/, long, async function () {
  const f = first(this);
  const query = f.pool.query;
  f.pool.query = function (this: pg.Pool, ...args: unknown[]) {
    const q = args[0] as string | { text: string; values?: unknown[] };
    f.asked.push(typeof q === "string" ? { text: q, values: Array.isArray(args[1]) ? args[1] : [] } : { text: q.text, values: q.values ?? [] });
    return (query as (...a: unknown[]) => unknown).apply(this, args);
  } as pg.Pool["query"];
  try {
    f.answer = await f.lock.holds();
  } finally {
    f.pool.query = query;
  }
});

Then(/^`holds\(\)` answers that the first worker still holds the worker lock$/, function () {
  assert.equal(first(this).answer, true, "`holds()` says the first worker no longer holds the worker lock");
});

Then(/^`holds\(\)` answers that the first worker no longer holds the worker lock$/, function () {
  assert.equal(first(this).answer, false, "`holds()` says the first worker still holds the worker lock");
});

Then(/^`holds\(\)` got that answer by asking for the first worker's lock session in `pg_locks`$/, function () {
  const f = first(this);
  assert.ok(f.asked.some((q) => /\bfrom pg_locks\b/.test(q.text) && q.values.map(Number).includes(f.pid)),
    `\`holds()\` never asked pg_locks for session ${f.pid}, only: ${JSON.stringify(f.asked)}`);
});

// ---- A holds() the fault doesn't reach ----

/** `options` with the fixture loaded first in each Node process. */
const preloaded = (options: string | undefined) => [options, `--import=${PRELOAD}`].filter(Boolean).join(" ");

Given(/^`holds\(\)` is changed to read a source the fault doesn't touch$/, function () {
  ctx(this).elsewhere = true;
  const c = p376(this);
  c.env = { ...c.env, PBI546_HOLDS_ELSEWHERE: "1", NODE_OPTIONS: preloaded(process.env.NODE_OPTIONS) };
});

Given(/^`holds\(\)` is as it is in this checkout$/, function () {
  ctx(this).elsewhere = false;
});

// ---- #376's step and its takeover run ----

When("#376's step runs the takeover scenario once under the fault", { timeout: REPEAT_TIMEOUT_MS }, async function () {
  const c = ctx(this);
  assert.equal(p376(this).fault, "first-keeps-working", "the first-keeps-working fault isn't set for #376's step");
  // Kept, not thrown: the Thens say whether it failed and with what.
  c.step = await repeat(this, ["--times", "1", "--name", TAKEOVER]).then(() => ({}), (error: unknown) => ({ error }));
  const e = c.step.error;
  c.message = e === undefined ? "" : e instanceof Error ? e.message : String(e);
});

Then("#376's step fails", function () {
  const s = ctx(this).step;
  assert.ok(s, "#376's step never ran");
  assert.notEqual(s.error, undefined, `#376's step passed, though \`holds()\` read a source the fault doesn't touch:\n${p376(this).result?.out}`);
});

Then(/^its message says the fault injection was not observed by `holds\(\)`$/, function () {
  const { message } = ctx(this);
  assert.ok(message !== undefined, "neither #376's step nor the guard test ran");
  assert.match(message, NOT_OBSERVED, `it doesn't say the fault injection was not observed by \`holds()\`:\n${message}`);
});

Then(/^the takeover run failed with a message saying the fault injection was not observed by `holds\(\)`$/, function () {
  const r = report(this, 1);
  assert.deepEqual(failedRuns(r), [1], `the takeover run passed:\n${r}`);
  assert.match(r, NOT_OBSERVED, `the takeover run doesn't say the fault injection was not observed by \`holds()\`:\n${r}`);
});

Then("the takeover run stopped before it checked whether the second worker launches a cell for item {string}", function (name: string) {
  const r = report(this, 1);
  assert.ok(!r.includes(`the second worker launches item ${name}'s cell`) && !r.includes(`the takeover Then for item "${name}"`),
    `the takeover run checked whether the second worker launches a cell for item ${name}:\n${r}`);
  // That check is the scenario's last step but one, and a failed step skips each one after it, so it was skipped only
  // when two steps or more were.
  const skipped = Number(/^\d+ steps \(.*?\b(\d+) skipped\b/m.exec(r)?.[1] ?? 0);
  assert.ok(skipped >= 2, `the takeover run skipped ${skipped} steps, so it got as far as that check:\n${r}`);
});

Then(/^the report of the run says `holds\(\)` still reported the first worker as holding the worker lock after the lock loss$/, function () {
  const r = report(this, 1);
  assert.match(r, SEEN, `the report of the run doesn't say \`holds()\` still reported the first worker as holding the worker lock:\n${r}`);
});

Then("each run failed because the first worker kept running after it lost the worker lock", function () {
  const out = p376(this).result?.out ?? "";
  const failed = failedRuns(out);
  assert.ok(failed.length > 0, `the script names no run as failed:\n${out}`);
  for (const i of failed) {
    const r = report(this, i);
    assert.match(r, /AssertionError.*: the first worker kept running after its lock connection closed/, `run ${i} failed for another reason:\n${r}`);
  }
});

// ---- The guard test ----

When("the guard test runs by itself", { timeout: 10 * 60_000 }, async function () {
  const c = ctx(this);
  assert.ok(c.elsewhere !== undefined, "the scenario didn't say what `holds()` reads");
  const dir = mkdtempSync(join(tmpdir(), "pbi546-"));
  try {
    const log = join(dir, "starts.ndjson");
    const env: NodeJS.ProcessEnv = { ...process.env, PBI546_STARTS: log, NODE_OPTIONS: preloaded(process.env.NODE_OPTIONS) };
    delete env.NODE_TEST_CONTEXT;
    delete env.CUCUMBER_WORKER_ID;
    delete env.PBI546_HOLDS_ELSEWHERE;
    if (c.elsewhere) env.PBI546_HOLDS_ELSEWHERE = "1";
    const { code, out } = await startNestedRun({ command: process.execPath, args: ["--test", "--test-reporter=tap", GUARD_TEST], cwd: repo, env }).ended;
    const starts = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as string[]) : [];
    c.guard = { code, out, starts };
    c.message = out;
    p783(this).guard = { ok: code === 0, findings: [], report: out };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function guard(world: object): NonNullable<Ctx["guard"]> {
  const g = ctx(world).guard;
  assert.ok(g, "the guard test never ran");
  return g;
}

Then("the guard test ran and passed", function () {
  const { code, out } = guard(this);
  assert.equal(code, 0, `the guard test ${GUARD_TEST} didn't pass:\n${out}`);
  const count = (what: string) => Number(new RegExp(`^# ${what} (\\d+)$`, "m").exec(out)?.[1] ?? NaN);
  assert.ok(count("pass") > 0, `no test of ${GUARD_TEST} passed:\n${out}`);
  assert.deepEqual([count("skipped"), count("todo")], [0, 0], `${GUARD_TEST} left tests out:\n${out}`);
});

Then("no scenario of the BDD suite ran", function () {
  const { starts, out } = guard(this);
  assert.ok(starts.some((argv) => argv.some((a) => a.split(sep).join("/").endsWith(GUARD_TEST))), `the guard test's own process isn't on record:\n${out}`);
  // cucumber-js itself, and the scripts that start it: `npm run bdd`, `npm run bdd:repeat` and their files.
  const bdd = starts.filter((argv) => argv.slice(1).some((a) => /cucumber|^bdd(?::|$)|[\\/]scripts[\\/]bdd/.test(a)));
  assert.deepEqual(bdd, [], "the guard test started the BDD suite");
});

When(/^the owner lists the test files CI's `npm test` step runs$/, function () {
  const ci = parse(readFileSync(join(repo, ".github", "workflows", "ci.yml"), "utf8")) as { jobs?: Record<string, { steps?: { run?: string }[] }> };
  const runs = Object.values(ci.jobs ?? {}).flatMap((j) => j.steps ?? []).some((s) => s.run?.trim() === "npm test");
  const { scripts } = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { scripts: Record<string, string> };
  const patterns = [...(/\bnode --test\s+([^&|;]*)/.exec(scripts.test ?? "")?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
  ctx(this).ciFiles = runs ? patterns.flatMap((p) => globSync(p, { cwd: repo })).map((f) => f.split(sep).join("/")) : [];
});

Then("the guard test's file is among them", function () {
  const files = ctx(this).ciFiles;
  assert.ok(files, "CI's test files were never listed");
  assert.ok(files.length > 0, "CI's `npm test` step runs no test file");
  assert.ok(files.includes(GUARD_TEST), `none of the ${files.length} test files CI's \`npm test\` step runs is ${GUARD_TEST}`);
});

// ---- The comments ----

/** The comment blocks of `lines`, each as one line of text without its comment marks. */
function commentBlocks(lines: string[]): string[] {
  const blocks: string[][] = [];
  let open: "//" | "/*" | undefined;
  for (const line of lines) {
    const t = line.trim();
    if (open === "/*") {
      blocks.at(-1)!.push(t);
    } else if (t.startsWith("/*")) {
      open = "/*";
      blocks.push([t]);
    } else if (t.startsWith("//")) {
      if (open === "//") blocks.at(-1)!.push(t);
      else blocks.push([t]);
      open = "//";
    } else open = undefined;
    if (open === "/*" && t.endsWith("*/")) open = undefined;
  }
  return blocks.map((b) => b.map((l) => l.replace(/^(?:\/\/|\/\*+|\*(?!\/))\s?/, "").replace(/\s*\*\/$/, "")).join(" "));
}

/** The comments right above holds() in HOLDS_FILE and inside it. */
function commentsAtHolds(): string[] {
  const lines = readFileSync(join(repo, HOLDS_FILE), "utf8").split("\n");
  const at = lines.findIndex((l) => /^\s*async holds\(\)/.test(l));
  assert.ok(at >= 0, `${HOLDS_FILE} has no holds()`);
  const indent = /^\s*/.exec(lines[at]!)![0];
  let from = at;
  while (from > 0 && /^\s*(?:\/\/|\/?\*)/.test(lines[from - 1]!)) from--;
  const end = lines.findIndex((l, i) => i > at && l.startsWith(`${indent}}`));
  return commentBlocks(lines.slice(from, end));
}

When("a reviewer reads the comments at the first-keeps-working fault's code", function () {
  ctx(this).comments = commentBlocks(readFileSync(join(repo, FAULT_FILE), "utf8").split("\n"));
});

When(/^a reviewer reads the comments at `holds\(\)`$/, function () {
  ctx(this).comments = commentsAtHolds();
});

/** Keeps the comments that name the other place, and fails when none does. */
function named(world: object, names: (comment: string) => boolean, what: string): void {
  const c = ctx(world);
  assert.ok(c.comments?.length, "there are no comments to read");
  const naming = c.comments.filter(names);
  assert.ok(naming.length > 0, `no comment names ${what}:\n${c.comments.join("\n\n")}`);
  c.naming = naming.join("\n");
}

Then(/^one of them names `holds\(\)` and the file it is in$/, function () {
  named(this, (t) => t.includes("holds()") && t.includes(HOLDS_FILE), `\`holds()\` and ${HOLDS_FILE}`);
});

Then("one of them names the first-keeps-working fault and the file it is in", function () {
  // The file's own name holds the fault's, so the fault must be named outside it.
  named(this, (t) => t.includes(FAULT_FILE) && /first[- ]keeps[- ]working/i.test(t.replaceAll(FAULT_FILE, "")), `the first-keeps-working fault and ${FAULT_FILE}`);
});

Then("it says that a change to one must be made with a change to the other", function () {
  const text = ctx(this).naming;
  assert.ok(text, "no comment names the other place");
  const says = text.split(/[.:;]\s+|\n/).some((s) => /\bchang(?:e|es|ed|ing)\b/i.test(s) && /\b(?:must|needs?|has to|have to)\b/i.test(s) && /\b(?:other|both|together|with it)\b/i.test(s));
  assert.ok(says, `the comment doesn't say that a change to one must be made with a change to the other:\n${text}`);
});
