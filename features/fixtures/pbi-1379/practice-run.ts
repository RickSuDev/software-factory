// #1379: the stand-in for `npm run bdd` over #649's practice suite. features/steps/pbi-1379.steps.ts puts an `npm` that
// starts this file first on the nested run's PATH. Each run is sound: it says the idle window it watches for, writes a
// report in which every scenario of the practice project's feature files passed, and exits 0. The third run has the
// problem STAND_IN_PROBLEM names. Each run is logged to OBSERVE_LOG as the observer logs an npm command, as it starts,
// since the killed one never ends.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { selectedPickles } from "../../../src/bdd/step-files.ts";
import { IDLE_SETTING, STOPPED_EXIT, stopReport } from "../../../src/bdd/watchdog.ts";
import type { Note } from "./observer.ts";

const log = process.env.OBSERVE_LOG!;
const args = process.argv.slice(2);
appendFileSync(log, `${JSON.stringify({ kind: "npm", at: Date.now(), args, code: 0 } satisfies Note)}\n`);
const runs = readFileSync(log, "utf8").split("\n").filter((l) => l && (JSON.parse(l) as Note).kind === "npm").length;
const problem = runs === 3 ? process.env.STAND_IN_PROBLEM : undefined;
const seconds = Number(process.env[IDLE_SETTING]);

if (problem !== "the run never says the idle window it watches for") {
  console.log(`npm run bdd: the watchdog stops the run after an idle window of ${seconds} seconds`);
}

const lines: object[] = [];
selectedPickles({ cwd: process.cwd(), paths: ["features"] }).forEach((p, i) => {
  const fails = i === 0 && problem === "one practice scenario fails";
  // Ids are unique only within a feature file, so each scenario gets its own.
  const steps = p.steps.map((s, n) => ({ id: `s${i}-${n}`, text: s.text, type: s.type }));
  lines.push({ pickle: { ...p, id: `p${i}`, steps } });
  lines.push({ testCase: { id: `c${i}`, pickleId: `p${i}`, testSteps: steps.map((s) => ({ id: `t${s.id}`, pickleStepId: s.id })) } });
  lines.push({ testCaseStarted: { id: `r${i}`, testCaseId: `c${i}`, attempt: 0 } });
  steps.forEach((s, n) => {
    const failed = fails && n === steps.length - 1;
    lines.push({ testStepFinished: { testCaseStartedId: `r${i}`, testStepId: `t${s.id}`, testStepResult: failed ? { status: "FAILED", message: "made to fail" } : { status: "PASSED" } } });
  });
  lines.push({ testCaseFinished: { testCaseStartedId: `r${i}` } });
});
mkdirSync("reports", { recursive: true });
writeFileSync(join("reports", "bdd.ndjson"), lines.map((l) => `${JSON.stringify(l)}\n`).join(""));

if (problem === "the run is killed before it ends by itself") {
  writeFileSync(process.env.OBSERVE_HUNG!, "");
  setInterval(() => {}, 60_000);
} else if (problem === "the watchdog stops the run") {
  process.stderr.write(stopReport({ seconds, running: [], stacks: new Map(), threads: new Map() }));
  process.exitCode = STOPPED_EXIT;
} else if (problem === "one practice scenario fails") {
  process.exitCode = 1;
}
