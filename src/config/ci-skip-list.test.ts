// #1719: src/docs-guidance.test.ts guards CLAUDE.md, so CI has to run the tests on a branch that changes that file alone.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const CI = readFileSync(join(import.meta.dirname, "../..", ".github", "workflows", "ci.yml"), "utf8");

/** Whether a workflow's own `scope` step skips the tests on a branch that changes `files`. Only git's answers are made up. */
function skipsTests(workflow: string, files: string[]): boolean {
  const { jobs } = parse(workflow) as { jobs: { tests: { steps: { id?: string; run?: string }[] } } };
  const script = jobs.tests.steps.find((s) => s.id === "scope")?.run;
  assert.ok(script, "the tests job has no scope step");
  const git = `git() { case "$1" in merge-base) echo base ;; diff) printf '%s\\n' "$CHANGED" ;; *) return 1 ;; esac; }`;
  // The step needs bash, as on GitHub's machines. Git for Windows' `sh` is bash, while `bash` there may be WSL's.
  const r = spawnSync(process.platform === "win32" ? "sh" : "bash", ["-e", "-c", `${git}\n${script}`], {
    encoding: "utf8",
    env: { ...process.env, CHANGED: files.join("\n"), GITHUB_REF: "refs/heads/a-branch", GITHUB_OUTPUT: "/dev/null" },
  });
  const said = /^docs_only=(true|false)$/m.exec(r.stdout ?? "")?.[1];
  assert.ok(r.status === 0 && said, `the scope step gave no answer: ${r.error ?? r.stderr}`);
  return said === "true";
}

/** The guarded files a workflow would skip the tests for when a branch changes that file alone. */
const unguarded = (workflow: string) => ["CLAUDE.md", ".github/pull_request_template.md"].filter((f) => skipsTests(workflow, [f]));

test("CI runs the tests on a branch that changes only a file src/docs-guidance.test.ts guards", () => {
  assert.deepEqual(unguarded(CI), []);
});

test("CI still skips the tests on a branch that changes only files on its list", () => {
  const listed = ["AGENTS.md", "docs/superpowers/runbooks/phase-0.md"];
  assert.equal(skipsTests(CI, listed), true);
  assert.equal(skipsTests(CI, [...listed, "CLAUDE.md"]), false);
});

test("CLAUDE.md back on the list is caught", () => {
  const back = CI.replace("AGENTS.md|", "CLAUDE.md|AGENTS.md|");
  assert.notEqual(back, CI);
  assert.deepEqual(unguarded(back), ["CLAUDE.md"]);
});
