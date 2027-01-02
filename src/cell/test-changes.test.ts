import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { testChanges } from "./test-changes.ts";

describe("testChanges (#536)", () => {
  let dir: string;
  let start: string;
  const g = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8" }).trim();
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const commit = (m: string) => { g("add", "-A"); g("commit", "-q", "-m", m); return g("rev-parse", "HEAD"); };
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "test-changes-"));
    g("init", "-q", "-b", "main");
    for (const p of ["a.test.ts", "b.test.ts", "c.test.ts", "steps/dé.ts", "src/a.ts"]) put(p, `${p}\n1\n2\n3\n4\n5\n6\n7\n8\n9\n`);
    start = commit("base");
    g("branch", "item");
    appendFileSync(join(dir, "b.test.ts"), "main\n");
    put("main.test.ts", "main\n");
    commit("main moves");
    g("checkout", "-q", "item");
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  test("lists added, modified, deleted and renamed test files, and no other file", async () => {
    g("checkout", "-q", "-b", "kinds", start);
    appendFileSync(join(dir, "steps/dé.ts"), "x\n");
    appendFileSync(join(dir, "src/a.ts"), "x\n");
    g("mv", "a.test.ts", "z.test.ts");
    const head = commit("work");
    assert.deepEqual(await testChanges(dir, start, head, ["main"]), [
      { path: "a.test.ts", change: "deleted" }, { path: "steps/dé.ts", change: "modified" }, { path: "z.test.ts", change: "added" },
    ]);
    assert.deepEqual(await testChanges(dir, head, head, ["main"]), []);
  });

  test("leaves out what a merge of the default branch brought in, and keeps what the attempt also changed there", async () => {
    g("checkout", "-q", "-b", "merged", start);
    appendFileSync(join(dir, "c.test.ts"), "x\n");
    commit("work");
    g("merge", "-q", "-m", "merge", "main");
    assert.deepEqual(await testChanges(dir, start, "HEAD", ["main"]), [{ path: "c.test.ts", change: "modified" }]);
    put("b.test.ts", "mine\n");
    commit("more work");
    assert.deepEqual(await testChanges(dir, start, "HEAD", ["main"]), [{ path: "b.test.ts", change: "modified" }, { path: "c.test.ts", change: "modified" }]);
  });

  test("leaves out a change the attempt took back", async () => {
    g("checkout", "-q", "-b", "undone", start);
    appendFileSync(join(dir, "c.test.ts"), "x\n");
    commit("work");
    g("revert", "--no-edit", "HEAD");
    assert.deepEqual(await testChanges(dir, start, "HEAD", ["main"]), []);
  });
});
