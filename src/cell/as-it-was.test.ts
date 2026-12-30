import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { asItWas } from "./as-it-was.ts";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** A checkout where merging "side" conflicts in "a file.txt" and "gone.txt", which HEAD deleted, and takes in "lock.json". */
function halfMerged(): string {
  const dir = mkdtempSync(join(tmpdir(), "as-it-was-"));
  dirs.push(dir);
  const put = (files: Record<string, string>, msg: string) => {
    for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", msg);
  };
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "core.autocrlf", "false");
  put({ "a file.txt": "one\n", "gone.txt": "one\n", "lock.json": "old\n", "kept.txt": "kept\n" }, "init");
  git(dir, "checkout", "-q", "-b", "side");
  put({ "a file.txt": "side\n", "gone.txt": "side\n", "lock.json": "side\n" }, "side");
  git(dir, "checkout", "-q", "main");
  rmSync(join(dir, "gone.txt"));
  put({ "a file.txt": "main\n" }, "main");
  assert.throws(() => git(dir, "merge", "-q", "side"));
  return dir;
}

describe("asItWas (#918)", () => {
  test("puts tracked files back as the merge left them and hides new files until unhide", async () => {
    const dir = halfMerged();
    const exclude = join(dir, ".git/info/exclude");
    const [status, conflict, excluded] = [git(dir, "status", "--porcelain"), readFileSync(join(dir, "a file.txt"), "utf8"), readFileSync(exclude, "utf8")];
    const { result, unhide } = await asItWas(dir, async () => {
      for (const f of ["a file.txt", "lock.json", "new [1] file.log"]) writeFileSync(join(dir, f), "setup\n");
      for (const f of ["gone.txt", "kept.txt"]) rmSync(join(dir, f));
      mkdirSync(join(dir, "tools"));
      writeFileSync(join(dir, "tools/bin"), "setup\n");
      return "said";
    });
    assert.equal(result, "said");
    assert.equal(git(dir, "status", "--porcelain"), status);
    assert.deepEqual(["a file.txt", "gone.txt", "lock.json", "kept.txt"].map((f) => readFileSync(join(dir, f), "utf8")), [conflict, "side\n", "side\n", "kept\n"]);
    assert.ok(existsSync(join(dir, "tools/bin")), "the installed tools stay");
    await unhide();
    assert.equal(readFileSync(exclude, "utf8"), excluded);
    assert.match(git(dir, "status", "--porcelain"), /\?\? tools\//);
  });

  test("leaves the exclude file alone when the command wrote nothing", async () => {
    const dir = halfMerged();
    const exclude = readFileSync(join(dir, ".git/info/exclude"), "utf8");
    await (await asItWas(dir, async () => {})).unhide();
    assert.equal(readFileSync(join(dir, ".git/info/exclude"), "utf8"), exclude);
  });
});
