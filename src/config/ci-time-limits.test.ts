// #1282: a CI run that hangs has to fail before the factory's pending-CI cap runs out, or its owner is asked about it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { parse } from "yaml";

type Workflow = { jobs: Record<string, { "timeout-minutes"?: unknown; steps?: { run?: string; "timeout-minutes"?: unknown }[] }> };

/** What breaks the rule in a workflow, naming each job or step and the value found. */
function broken(yaml: string, capMinutes: number): string[] {
  const out: string[] = [];
  for (const [name, job] of Object.entries((parse(yaml) as Workflow).jobs)) {
    // GitHub ends a job past its own limit as cancelled, which the factory reads as neither failed nor passed.
    if (job["timeout-minutes"] !== undefined) out.push(`job ${name} sets timeout-minutes itself, so a hang would end cancelled: put the limit on its steps`);
    let total = 0;
    for (const { run, "timeout-minutes": limit } of job.steps ?? []) {
      const command = /^npm (?:test|run bdd)\b/.exec(run ?? "")?.[0];
      if (!command) continue;
      if (!Number.isInteger(limit) || (limit as number) < 1) out.push(`job ${name}, step "${command}": timeout-minutes is ${limit ?? "missing"}`);
      else total += limit as number;
    }
    if (total >= capMinutes) out.push(`job ${name}: its test steps may take ${total} minutes, and ci_pending_minutes is ${capMinutes}`);
  }
  return out;
}

const read = (...path: string[]) => readFileSync(join(import.meta.dirname, "../..", ...path), "utf8");
const steps = (test: string, bdd: string, job = "") =>
  `jobs:\n  tests:\n${job}    steps:\n      - run: npm test\n${test}      - run: npm run bdd -- --shard 1/8\n${bdd}`;
const limit = (minutes: unknown) => `        timeout-minutes: ${minutes}\n`;

describe("CI's time limits", () => {
  test("a hung test step in ci.yml fails before ci_pending_minutes runs out", () => {
    const ci = read(".github", "workflows", "ci.yml");
    const runs = Object.values((parse(ci) as Workflow).jobs).flatMap((j) => j.steps ?? []).map((s) => s.run ?? "");
    for (const command of ["npm test", "npm run bdd"]) assert.ok(runs.some((r) => r.startsWith(command)), `ci.yml has no step that starts with ${command}`);
    assert.deepEqual(broken(ci, parse(read(".factory", "config.yml")).ci_pending_minutes), []);
  });

  test("limits that together stay below the cap pass", () => {
    assert.deepEqual(broken(steps(limit(15), limit(60)), 90), []);
  });

  test("a test step with no limit, or one that isn't a whole number above zero, is named", () => {
    assert.deepEqual(broken(steps(limit(15), ""), 90), ['job tests, step "npm run bdd": timeout-minutes is missing']);
    assert.deepEqual(broken(steps(limit(1.5), limit(60)), 90), ['job tests, step "npm test": timeout-minutes is 1.5']);
  });

  test("limits that together reach the cap are named with their total", () => {
    assert.deepEqual(broken(steps(limit(30), limit(60)), 90), ["job tests: its test steps may take 90 minutes, and ci_pending_minutes is 90"]);
  });

  test("a limit on the job is named, since GitHub ends that job as cancelled", () => {
    const [found, ...rest] = broken(steps(limit(15), limit(60), "    timeout-minutes: 80\n"), 90);
    assert.match(found!, /^job tests sets timeout-minutes itself/);
    assert.deepEqual(rest, []);
  });
});
