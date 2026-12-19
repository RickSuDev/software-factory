// What the harness records of each scenario's memory, and the checks it makes as the scenario finishes (#661). The
// rules are src/bdd/memory.ts's and src/bdd/nested-runs.ts's.
//
// cucumber-js loads the support files in name order, before the step files, and runs Before hooks in the order they
// were defined and After hooks in the reverse. So this file's Before runs before every other Before hook, and its After
// after every other After hook: the test process's resident memory is read just before the scenario and just after it.
// The After hook:
// - ends the scenario's nested runs, killing any still running, which fails the scenario, naming each;
// - fails a scenario that started a nested run and grew the test process's resident memory by more than the harness's
//   threshold, naming the threshold, the increase and the scenario;
// - writes what it recorded of the scenario to the run's directory, which `npm run bdd` names in RUN_MEMORY, for the
//   run's memory record.
import { After, Before } from "@cucumber/cucumber";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { grewTooMuch, runMemoryDir, SCENARIO_LINES, type ScenarioLine } from "../../src/bdd/memory.ts";
import { beginScenario, endScenario } from "../../src/bdd/nested-runs.ts";

type Open = { id: string; name: string; startedAt: number; rssBeforeBytes: number };
let open: Open | undefined;

function write(line: ScenarioLine): void {
  const dir = runMemoryDir(process.env);
  if (!dir) return;
  try {
    appendFileSync(join(dir, SCENARIO_LINES), `${JSON.stringify(line)}\n`);
  } catch {
    // The run's directory is gone, so the run has ended.
  }
}

Before(function ({ pickle, testCaseStartedId }) {
  open = { id: testCaseStartedId, name: pickle.name, startedAt: Date.now(), rssBeforeBytes: process.memoryUsage.rss() };
  beginScenario(pickle.name);
  write({ event: "start", id: open.id, name: open.name, startedAt: open.startedAt });
});

After({ timeout: 30_000 }, async function () {
  const o = open;
  open = undefined;
  const ended = await endScenario();
  if (!o) return;
  const rssAfterBytes = process.memoryUsage.rss();
  const finishedAt = Date.now();
  write({
    event: "finish",
    id: o.id,
    scenario: { name: o.name, startedAt: o.startedAt, finishedAt, rssBeforeBytes: o.rssBeforeBytes, rssAfterBytes, nestedRuns: ended.nestedRuns },
    oomKills: ended.oomKills,
  });
  const failures = [ended.failure, ended.nestedRuns.length ? grewTooMuch(o.name, o.rssBeforeBytes, rssAfterBytes) : undefined].filter(Boolean);
  if (failures.length) throw new Error(failures.join("\n"));
});
