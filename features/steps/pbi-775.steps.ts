// Step definitions for features/pbi-775-lock-takeover-scenarios-pass-every-time.feature.
//
// Every scenario runs PBI 582's scenario named in it through `npm run bdd:repeat`, with PBI 376's When and Thens, and
// PBI 798's "the script names no run as failed". The @ac-1 and @ac-2 scenarios aren't tagged @local or @serial, so CI
// runs them beside the rest of the suite.
//
// The fault. "The first worker claims after it has lost the worker lock, in every run" hands each run of the script
// PBI775_FAULT=claim-after-loss. In that run, for PBI 582's scenarios, a hook here makes the first worker's claim go
// ahead as it did before PBI 582: its claim transaction, which the worker runs on its lock connection, is sent instead
// on a connection of its own, opened with the same settings, the first worker's application_name included, as the
// claim's "begin" goes out, and closed once its "commit" or "rollback" has. So Postgres ending the lock session ends
// neither the claim nor the row lock it holds, and the claim commits as though the worker still held the lock. PBI 582's
// pause, which keys on the first worker's application_name, holds that claim as it would have held it on the lock
// connection. Each run under the fault says so in its output.
//
// "Each failed run failed at one of the scenario's Then steps": each failed run's output in the script's report, from
// "run <i> of <n> failed" to "(end of run <i>'s output)", is read for the step or hook its summary names under each
// failed scenario, "<n>) <scenario> # <feature>:<line>". Each run must name at least one, and every one it marks must be a step of the named scenario that comes under a Then,
// itself or an And or But after it, as PBI 582's feature file has it. A failed hook, or a Given or a When, doesn't count.
import { After, Before, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { ctx as p157 } from "./pbi-157.steps.ts";
import { ctx as p376, failedRuns } from "./pbi-376.steps.ts";

const FAULT_ENV = "PBI775_FAULT";
const FAULT = "claim-after-loss";
const FEATURE_582 = join(process.cwd(), "features", "pbi-582-lost-lock-claims-nothing.feature");

// ---- The fault, in a run of the script ----

type Query = pg.Client["query"];
let patched: { query: Query; ours: Query } | undefined;
/** The connection each of the first worker's lock clients sends its open claim transaction on. */
const shadows = new WeakMap<object, Promise<pg.Client>>();
const opened: pg.Client[] = [];

const textOf = (args: unknown[]) => (typeof args[0] === "string" ? args[0] : (args[0] as { text?: string } | undefined)?.text ?? "").trim().toLowerCase();
const appOf = (c: object) => (c as { connectionParameters?: { application_name?: string } }).connectionParameters?.application_name;

/** A new connection with `client`'s settings, its application_name included. */
async function shadowOf(client: object): Promise<pg.Client> {
  const p = (client as { connectionParameters: pg.ClientConfig & { application_name?: string } }).connectionParameters;
  const c = new pg.Client({ user: p.user, password: p.password, host: p.host, port: p.port, database: p.database, application_name: p.application_name });
  c.on("error", () => {});
  opened.push(c);
  await c.connect();
  return c;
}

Before({ tags: "@pbi-582" }, function () {
  if (process.env[FAULT_ENV] !== FAULT || patched) return;
  process.stderr.write("PBI775: the first worker's claims go ahead on a connection apart from its lock connection\n");
  const world = this;
  const proto = pg.Client.prototype as unknown as { query: Query };
  const before = proto.query as (...a: unknown[]) => unknown;
  const lockClients = new WeakSet<object>();
  const firstApp = () => p157(world).workers.find((w) => w.name === "first")?.app;
  const ours = function (this: pg.Client, ...args: unknown[]) {
    const text = textOf(args);
    const app = appOf(this);
    if (app && app === firstApp() && text.includes("pg_try_advisory_lock")) lockClients.add(this);
    if (!lockClients.has(this) || typeof args.at(-1) === "function") return before.apply(this, args);
    let shadow = shadows.get(this);
    if (!shadow && text === "begin") {
      shadow = shadowOf(this);
      shadows.set(this, shadow);
    }
    if (!shadow) return before.apply(this, args);
    if (text === "commit" || text === "rollback") shadows.delete(this);
    return shadow.then(async (s) => {
      try {
        return await before.apply(s, args);
      } finally {
        if (text === "commit" || text === "rollback") await s.end().catch(() => {});
      }
    });
  } as unknown as Query;
  proto.query = ours;
  patched = { query: before as unknown as Query, ours };
});

After({ tags: "@pbi-582" }, async function () {
  if (!patched) return;
  const proto = pg.Client.prototype as unknown as { query: Query };
  if (proto.query === patched.ours) proto.query = patched.query;
  patched = undefined;
  await Promise.all(opened.splice(0).map((c) => c.end().catch(() => {})));
});

// ---- Given ----

Given("the first worker claims after it has lost the worker lock, in every run", function () {
  p376(this).env = { ...p376(this).env, [FAULT_ENV]: FAULT };
});

// ---- Then ----

/** Each failed run's own output in the script's report, by its number. */
function failedOutputs(out: string): Map<number, string> {
  const runs = new Map<number, string>();
  for (const m of out.matchAll(/\brun (\d+) of \d+ failed\b[^\n]*\n([\s\S]*?)\(end of run \1's output\)/gi)) runs.set(Number(m[1]), m[2]);
  return runs;
}

/** The steps of PBI 582's scenario `name` that come under a Then, as "<keyword> <text>". */
function thenSteps(name: string): Set<string> {
  const lines = readFileSync(FEATURE_582, "utf8").split("\n").map((l) => l.trim());
  const start = lines.findIndex((l) => l === `Scenario: ${name}`);
  assert.ok(start >= 0, `PBI 582's feature file has no scenario "${name}"`);
  const steps = new Set<string>();
  let section = "";
  for (const l of lines.slice(start + 1)) {
    if (/^(Scenario|Scenario Outline|Rule|Feature|Examples):/.test(l) || l.startsWith("@")) break;
    const m = /^(Given|When|Then|And|But)\s+(.*)$/.exec(l);
    if (!m) continue;
    if (m[1] !== "And" && m[1] !== "But") section = m[1];
    if (section === "Then") steps.add(`${m[1]} ${m[2]}`);
  }
  assert.ok(steps.size, `PBI 582's scenario "${name}" has no Then step`);
  return steps;
}

/**
 * The steps and hooks a run's output names as failed, without cucumber-js's "# location" after each. Its summary lists
 * each failed scenario as "<n>) <name> # <feature>:<line>", with the step or hook that failed on the next line.
 */
function failedSteps(output: string): string[] {
  return [...output.matchAll(/^[ \t]*\d+\) .*# \S+\.feature:\d+[ \t]*\r?\n[ \t]*(.*?)(?:[ \t]+#[ \t].*)?$/gm)].map((m) => m[1].trim());
}

Then("each failed run failed at one of the scenario's Then steps", function () {
  const r = p376(this).result;
  assert.ok(r, "the script never ran");
  const name = /^Running "(.*)" \d+ times?, one run after another\.$/m.exec(r.out)?.[1];
  assert.ok(name, `the script doesn't say which scenario it ran:\n${r.out}`);
  const thens = thenSteps(name);
  const failed = failedRuns(r.out);
  assert.ok(failed.length, `the script names no run as failed:\n${r.out}`);
  const outputs = failedOutputs(r.out);
  for (const i of failed) {
    const o = outputs.get(i);
    assert.ok(o !== undefined, `the script's report holds no output for run ${i}:\n${r.out}`);
    const at = failedSteps(o);
    assert.ok(at.length, `run ${i}'s output marks no step as failed:\n${o}`);
    const off = at.filter((s) => !thens.has(s));
    assert.deepEqual(off, [], `run ${i} failed at ${JSON.stringify(off)}, not at a Then step of "${name}":\n${o}`);
  }
});
