import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { DEADLOCK, missingFix, putBackWithoutFix } from "./deadlock.ts";

// These tests build a git repo of their own, with a commit before the fix and the fix's commit on top, so they need no
// history from the repo they run in: `npm test` also runs in copies of the code that have no .git, or a shallow one.
// The scenarios of features/pbi-990-main-green-after-1ba833e.feature check putBackWithoutFix against the real fix.

const BEFORE = "before the fix\n";
const FIXED = "the fix\n";

/** A git repo whose last commit, returned as `fix`, changes each of DEADLOCK.fixFiles; README.md it leaves alone. */
function history(t: TestContext): { root: string; fix: string } {
  const root = mkdtempSync(join(tmpdir(), "deadlock-history-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=deadlock-test", "-c", "user.email=deadlock-test@example.invalid", ...args], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const write = (file: string, content: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  };
  git("init", "--quiet");
  for (const file of [...DEADLOCK.fixFiles, DEADLOCK.regressionTest, "README.md"]) write(file, BEFORE);
  git("add", "-A");
  git("commit", "--quiet", "--no-verify", "-m", "before the fix");
  for (const file of [...DEADLOCK.fixFiles, DEADLOCK.regressionTest]) write(file, FIXED);
  git("add", "-A");
  git("commit", "--quiet", "--no-verify", "-m", "the fix");
  return { root, fix: git("rev-parse", "HEAD") };
}

function copy(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "deadlock-copy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("putBackWithoutFix puts each file the fix changed back as it stood before the fix, whatever the code holds now", (t) => {
  const { root, fix } = history(t);
  const dir = copy(t);
  const made = putBackWithoutFix(root, dir, DEADLOCK.fixFiles, fix);
  assert.deepEqual(made.problems, []);
  assert.deepEqual(made.putBack, DEADLOCK.fixFiles);
  for (const file of DEADLOCK.fixFiles) assert.equal(readFileSync(join(dir, file), "utf8"), BEFORE);
});

test("putBackWithoutFix names a file the fix never changed, and only that file, and doesn't write it", (t) => {
  const { root, fix } = history(t);
  const dir = copy(t);
  const made = putBackWithoutFix(root, dir, [...DEADLOCK.fixFiles, "README.md"], fix);
  assert.deepEqual(made.putBack, DEADLOCK.fixFiles);
  assert.equal(made.problems.length, 1);
  assert.match(made.problems[0]!, /^README\.md: .*never changed/);
  assert.throws(() => readFileSync(join(dir, "README.md")));
});

test("putBackWithoutFix keeps the regression test as it is", (t) => {
  const { root, fix } = history(t);
  const dir = copy(t);
  const made = putBackWithoutFix(root, dir, [DEADLOCK.regressionTest], fix);
  assert.deepEqual(made.putBack, []);
  assert.equal(made.problems.length, 1);
  assert.throws(() => readFileSync(join(dir, DEADLOCK.regressionTest)));
});

test("missingFix says nothing of a branch that holds the fix, however far main has moved on past it", (t) => {
  const { root, fix } = history(t);
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=deadlock-test", "-c", "user.email=deadlock-test@example.invalid", ...args], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("checkout", "--quiet", "-b", "item");
  git("commit", "--quiet", "--allow-empty", "--no-verify", "-m", "the item's own commit");
  git("checkout", "--quiet", "-B", "main", fix);
  for (const n of [1, 2, 3]) git("commit", "--quiet", "--allow-empty", "--no-verify", "-m", `main's newer commit ${n}`);
  git("checkout", "--quiet", "item");
  assert.equal(missingFix(root, "HEAD", fix), null);
});

test("missingFix says a branch without the fix doesn't hold #971's deadlock fix, naming the fix's commit", (t) => {
  const { root, fix } = history(t);
  execFileSync("git", ["checkout", "--quiet", `${fix}^`], { cwd: root, stdio: "ignore" });
  const said = missingFix(root, "HEAD", fix);
  assert.ok(said);
  assert.match(said, /branch doesn't hold #971's deadlock fix/);
  assert.ok(said.includes(fix));
  assert.doesNotMatch(said, /doesn't hold (origin\/)?main\b/i);
});
