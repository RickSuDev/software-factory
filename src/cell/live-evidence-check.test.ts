import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { checkLiveEvidenceFindable, templateEmits } from "./live-evidence-check.ts";

/** A git checkout holding `files`, committed. */
function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "live-evidence-check-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "files");
  return dir;
}

const body = (section: string) => `## Problem\n\nIt asked.\n\n## Live evidence\n\n${section}`;

describe("checkLiveEvidenceFindable (#1139)", () => {
  test("a section naming nothing in backticks has no evidence and no problem", async () => {
    const r = await checkLiveEvidenceFindable({ dir: repo({ "a.ts": "" }), body: body("None. The change touches only docs and tests.") });
    assert.deepEqual(r, { evidence: null, printedBy: [], problem: null });
  });

  test("code under three words read as the log line is a problem, naming what the factory would look for", async () => {
    const dir = repo({ "src/a.ts": "main();\nconsole.log(\"worker: X\");\n" });
    const r = await checkLiveEvidenceFindable({ dir, body: body("The worker prints a line once as `main()` starts. Check that the worker log holds `worker: X`.") });
    assert.deepEqual(r.evidence, { kind: "log", line: "main()" });
    assert.match(r.problem ?? "", /would look for the log line `main\(\)`/);
    assert.match(r.problem ?? "", /at least three words/);
  });

  test("a log line a code file on the branch prints as written passes, naming the file", async () => {
    const dir = repo({ "src/a.ts": "console.log(\"live evidence: checked 3 items\");\n" });
    const r = await checkLiveEvidenceFindable({ dir, body: body("The worker prints:\n\n`live evidence: checked 3 items`") });
    assert.deepEqual(r.evidence, { kind: "log", line: "live evidence: checked 3 items" });
    assert.deepEqual(r.printedBy, ["src/a.ts"]);
    assert.equal(r.problem, null);
  });

  test("a log line no file prints is a problem; a feature, doc or test file holding it doesn't print it", async () => {
    const dir = repo({
      "features/x.feature": "live evidence: checked 3 items\n",
      "docs/x.md": "live evidence: checked 3 items\n",
      "src/a.test.ts": "\"live evidence: checked 3 items\"\n",
    });
    const r = await checkLiveEvidenceFindable({ dir, body: body("`live evidence: checked 3 items`") });
    assert.deepEqual(r.printedBy, []);
    assert.match(r.problem ?? "", /would look for the log line `live evidence: checked 3 items`/);
    assert.match(r.problem ?? "", /no file on the branch prints it/);
  });

  test("a log line a template string builds passes", async () => {
    const dir = repo({ "src/a.ts": "export const say = (minutes: number) => console.log(`gives each command ${minutes} minutes`);\n" });
    const r = await checkLiveEvidenceFindable({ dir, body: body("`gives each command 90 minutes`") });
    assert.deepEqual(r.printedBy, ["src/a.ts"]);
    assert.equal(r.problem, null);
  });

  test("a placeholder in what a route's answer holds is a problem naming it", async () => {
    const r = await checkLiveEvidenceFindable({ dir: repo({ "a.ts": "" }), body: body("`GET /v1/floor` answers with a body that holds `startNowFrom: [{ id: <A's id> }]`.") });
    assert.equal(r.evidence?.kind, "route");
    assert.match(r.problem ?? "", /placeholder `<A's id>`/);
  });

  test("a placeholder in the route is a problem naming it", async () => {
    const r = await checkLiveEvidenceFindable({ dir: repo({ "a.ts": "" }), body: body("`GET /v1/items/<id>` answers with a body that holds `startNowFrom`.") });
    assert.match(r.problem ?? "", /placeholder `<id>`/);
  });

  test("a route without a placeholder has no problem", async () => {
    const r = await checkLiveEvidenceFindable({ dir: repo({ "a.ts": "" }), body: body("`GET /v1/floor` answers with a body that holds `startNowFrom`.") });
    assert.deepEqual(r.evidence, { kind: "route", route: "/v1/floor", holds: "startNowFrom" });
    assert.equal(r.problem, null);
  });
});

describe("templateEmits (#1139)", () => {
  test("a line that fills in the template's values", () => {
    assert.equal(templateEmits("gives each command ${minutes} minutes", "gives each command 90 minutes"), true);
  });

  test("a line that is part of what the template prints", () => {
    assert.equal(templateEmits("worker: gives each command ${minutes} minutes (#1031)", "gives each command 90 minutes"), true);
  });

  test("a line whose fixed words differ", () => {
    assert.equal(templateEmits("gives each command ${minutes} minutes", "gives each run 90 minutes"), false);
  });

  test("a template of values alone prints no line the check can tell", () => {
    assert.equal(templateEmits("${a} ${b} ${c}", "one two three"), false);
  });
});
