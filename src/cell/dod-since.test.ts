// #1577's git cases that its scenarios don't already pin.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { changedSince, MAX_PROMPT_DIFF, mergedTree, passedAt, sinceNote, wholeBranch, wholeBranchCommand, wholeNote, type NewestVerdict } from "./dod-since.ts";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** A repo on the item's branch, which left `origin/main` with `shared.txt` on it. */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), "dod-since-"));
  dirs.push(dir);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const commit = (path: string, text: string | null) => {
    if (text === null) git("rm", "-q", "--", path);
    else writeFileSync(join(dir, path), text);
    git("add", "-A");
    git("commit", "-q", "-m", `change ${path}`);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "item");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  // Git for Windows turns this on, and the marker tests match lines that end in a bare newline.
  git("config", "core.autocrlf", "false");
  git("update-ref", "refs/remotes/origin/main", commit("shared.txt", "shared\n"));
  const onBase = (path: string, text: string) => {
    git("checkout", "-q", "--detach", "origin/main");
    git("update-ref", "refs/remotes/origin/main", commit(path, text));
    git("checkout", "-q", "item");
  };
  return { dir, git, commit, onBase };
}

describe("changedSince", () => {
  test("a delete conflict settled as git left it gives null, so the line is judged whole", async () => {
    const { dir, git, commit, onBase } = repo();
    const passed = commit("shared.txt", null);
    onBase("shared.txt", "the base's edit\n");
    assert.throws(() => git("merge", "-q", "origin/main"));
    git("add", "-A");
    git("commit", "-q", "-m", "keep the base's file");
    assert.equal(await changedSince(dir, "origin/main", passed, git("rev-parse", "HEAD")), null);
  });

  test("a delete conflict settled as git left it gives null when something else changed since too", async () => {
    const { dir, git, commit, onBase } = repo();
    const passed = commit("shared.txt", null);
    onBase("shared.txt", "the base's edit\n");
    assert.throws(() => git("merge", "-q", "origin/main"));
    git("add", "-A");
    git("commit", "-q", "-m", "keep the base's file");
    assert.equal(await changedSince(dir, "origin/main", passed, commit("limit.txt", "limit\n")), null);
  });

  test("a delete conflict beside a text conflict gives null, though the text conflict's settlement shows", async () => {
    const { dir, git, commit, onBase } = repo();
    commit("both.txt", "the item's\n");
    const passed = commit("shared.txt", null);
    onBase("both.txt", "the base's\n");
    onBase("shared.txt", "the base's edit\n");
    assert.throws(() => git("merge", "-q", "origin/main"));
    assert.equal(await changedSince(dir, "origin/main", passed, commit("both.txt", "settled\n")), null);
  });

  test("a text conflict's settlement shows beside another change", async () => {
    const { dir, git, commit, onBase } = repo();
    const passed = commit("shared.txt", "the item's\n");
    onBase("shared.txt", "the base's\n");
    assert.throws(() => git("merge", "-q", "origin/main"));
    commit("shared.txt", "settled\n");
    const since = await changedSince(dir, "origin/main", passed, commit("limit.txt", "limit\n"));
    assert.equal(since!.conflicted, true);
    assert.match(since!.changes!.diff!, /^\+settled$/m);
    assert.match(since!.changes!.diff!, /^\+limit$/m);
  });

  /** A passed commit whose `shared.txt` conflicts with the base in two places, with a real `git merge` of the base under way. */
  const midMerge = (...config: string[]) => {
    const r = repo();
    const text = (first: string, last: string) => `${first}\n${"same\n".repeat(10)}${last}\n`;
    r.onBase("shared.txt", text("first", "last"));
    r.git("merge", "-q", "--ff-only", "origin/main");
    const passed = r.commit("shared.txt", text("the item's first", "the item's last"));
    r.onBase("shared.txt", text("the base's first", "the base's last"));
    assert.throws(() => r.git(...config, "merge", "-q", "origin/main"));
    const marked = readFileSync(join(r.dir, "shared.txt"), "utf8");
    assert.equal(marked.match(/^<{7} HEAD$/gm)?.length, 2, marked);
    return { ...r, passed, marked };
  };

  for (const style of ["merge", "diff3"]) {
    test(`a real merge committed with its markers in it gives null, in git's ${style} style`, async () => {
      const { dir, commit, passed, marked } = midMerge("-c", `merge.conflictStyle=${style}`);
      assert.equal(await changedSince(dir, "origin/main", passed, commit("shared.txt", marked)), null);
    });
  }

  test("markers as `git merge-tree` labels them give null too", async () => {
    const { dir, git, passed } = midMerge();
    const tip = git("rev-parse", "origin/main");
    const { tree } = await mergedTree(dir, passed, tip);
    const head = git("commit-tree", tree, "-p", passed, "-p", tip, "-m", "merge with the markers left in");
    assert.equal(await changedSince(dir, tip, passed, head), null);
  });

  test("markers left in give null when something else changed since too", async () => {
    const { dir, commit, passed, marked } = midMerge();
    commit("shared.txt", marked);
    assert.equal(await changedSince(dir, "origin/main", passed, commit("limit.txt", "limit\n")), null);
  });

  test("one conflict settled and another left with its markers gives null", async () => {
    const { dir, commit, passed, marked } = midMerge();
    const half = marked.replace(/^<{7}[^]*?^>{7}.*\n/m, "settled\n");
    assert.equal(half.match(/^<{7} HEAD$/gm)?.length, 1, half);
    assert.equal(await changedSince(dir, "origin/main", passed, commit("shared.txt", half)), null);
  });

  test("one marker line left behind gives null", async () => {
    const { dir, commit, passed, marked } = midMerge();
    const settled = marked.replace(/^<{7}[^]*?^>{7}.*\n/gm, "settled\n");
    assert.doesNotMatch(settled, /^[<|>]{7}/m);
    assert.equal(await changedSince(dir, "origin/main", passed, commit("shared.txt", `${settled}>>>>>>> origin/main\n`)), null);
  });

  test("a file moved with its markers in it gives null", async () => {
    const { dir, git, commit, passed, marked } = midMerge();
    commit("shared.txt", marked);
    git("mv", "shared.txt", "moved.txt");
    git("commit", "-q", "-m", "move it");
    assert.equal(await changedSince(dir, "origin/main", passed, git("rev-parse", "HEAD")), null);
  });

  test("markers committed and then settled show how they were settled", async () => {
    const { dir, commit, passed, marked } = midMerge();
    commit("shared.txt", marked);
    const since = await changedSince(dir, "origin/main", passed, commit("shared.txt", "settled\n"));
    assert.match(since!.changes!.diff!, /^\+settled$/m);
  });

  test("a base commit the branch doesn't hold yet changes nothing", async () => {
    const { dir, commit, onBase } = repo();
    const passed = commit("a.txt", "first\n");
    onBase("other.txt", "another item's\n");
    assert.deepEqual(await changedSince(dir, "origin/main", passed, passed), { sha: passed, changes: null, conflicted: false });
  });

  test("an item's edit that undoes what the base brought in is the item's change", async () => {
    const { dir, git, commit, onBase } = repo();
    const passed = commit("a.txt", "first\n");
    onBase("other.txt", "another item's\n");
    git("merge", "-q", "--no-edit", "origin/main");
    const since = await changedSince(dir, "origin/main", passed, commit("other.txt", null));
    assert.match(since!.changes!.diff!, /^-another item's$/m);
  });
});

/** Each way git can be told to leave out a submodule's move, or to show it in another format. */
const submoduleSettings: { name: string; gitmodules?: string; config?: [string, string] }[] = [
  { name: "`ignore = all` in .gitmodules", gitmodules: "\tignore = all\n" },
  { name: "`submodule.<name>.ignore` in the config", config: ["submodule.sub.ignore", "all"] },
  { name: "`diff.ignoreSubmodules` in the config", config: ["diff.ignoreSubmodules", "all"] },
  { name: "`diff.submodule` in the config", config: ["diff.submodule", "log"] },
];
for (const { name, gitmodules = "", config } of submoduleSettings) {
  test(`a moved submodule shows in both diffs, and in their commands, despite ${name}`, async () => {
    const { dir, git } = repo();
    const base = git("rev-parse", "origin/main");
    writeFileSync(join(dir, ".gitmodules"), `[submodule "sub"]\n\tpath = sub\n\turl = https://example.com/x\n${gitmodules}`);
    git("add", ".gitmodules");
    git("update-index", "--add", "--cacheinfo", `160000,${base},sub`);
    git("commit", "-q", "-m", "add the submodule");
    const passed = git("rev-parse", "HEAD");
    git("update-index", "--cacheinfo", `160000,${passed},sub`);
    git("commit", "-q", "-m", "move the submodule");
    const head = git("rev-parse", "HEAD");
    if (config) git("config", ...config);
    const since = (await changedSince(dir, "origin/main", passed, head))!.changes!;
    const whole = await wholeBranch(dir, "origin/main", head);
    for (const changes of [since, whole]) {
      assert.ok(changes.diff!.includes(`+Subproject commit ${passed}\n`), changes.diff!);
      assert.equal(git(...changes.command.split(" ").slice(1)), changes.diff!.trim());
    }
    assert.equal(git(...wholeBranchCommand("origin/main", head).split(" ").slice(1)), whole.diff!.trim());
  });
}

test("a diff too long for a prompt is named by the command that gives it", async () => {
  const { dir, git, commit } = repo();
  const passed = commit("a.txt", "first\n");
  const head = commit("big.txt", "x".repeat(MAX_PROMPT_DIFF));
  const since = await changedSince(dir, "origin/main", passed, head);
  for (const [note, changes] of [[sinceNote({ ...since!, changes: since!.changes! }), since!.changes!], [wholeNote(await wholeBranch(dir, "origin/main", head)), await wholeBranch(dir, "origin/main", head)]] as const) {
    assert.equal(changes.diff, null);
    assert.ok(note.length < 2000 && note.includes(changes.command), note.slice(0, 2000));
    assert.match(git(...changes.command.split(" ").slice(1)), /big\.txt/);
  }
});

test("sinceNote explains the conflict markers only when a merge of the base conflicted", () => {
  const note = (conflicted: boolean) => sinceNote({ sha: "abc1234", changes: { diff: "-<<<<<<< ours\n+settled\n", command: "git diff a b" }, conflicted });
  const explained = /conflicted with the item's work\. The diff starts from git's own merge, so the conflict markers it removes show both sides/;
  assert.match(note(true), explained);
  assert.doesNotMatch(note(false), /conflicted|conflict markers/);
  for (const n of [note(true), note(false)]) assert.match(n, /^\+settled$/m);
});

test("passedAt rests only on a pass on the same text", () => {
  const c = { index: 3, text: "The docs say so", run: null };
  const at = (v: Partial<NewestVerdict>) => passedAt(c, new Map([[3, { index: 3, criterion: c.text, status: "passed", reason: "", checkedSha: "abc", ...v }]]));
  assert.equal(at({}), "abc");
  assert.equal(at({ status: "person" }), null);
  assert.equal(at({ criterion: "Other text" }), null);
  assert.equal(passedAt(c, new Map()), null);
});
