// #536: what test files a Red or Green attempt changed, read from git as the attempt ends, for its /stage report.
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { isTestFile, type TestChange } from "../core/test-changes.ts";

const run = promisify(execFile);
const OPTS = { maxBuffer: 64 * 1024 * 1024 };

/** A commit a push took in from GitHub, and the local commit it was merged into, which holds all the cell had by then. */
export type TakenIn = { remote: string; local: string };
/** The checkout at one moment: its head, the test files with uncommitted changes, and a tree or commit that holds both. */
export type CheckoutState = { head: string; dirty: string[]; tree: string };

/**
 * The checkout as it stands at `head`, with `uncommitted`, the paths git status gives. Their test files go into a tree
 * built in an index of its own, so the checkout's index stays as it is. With none, `tree` is `head`.
 */
export async function checkoutState(dir: string, head: string, uncommitted: string[]): Promise<CheckoutState> {
  const dirty = uncommitted.filter(isTestFile);
  if (!dirty.length) return { head, dirty, tree: head };
  const tmp = await mkdtemp(join(tmpdir(), "test-changes-"));
  try {
    const opts = { cwd: dir, env: { ...process.env, GIT_INDEX_FILE: join(tmp, "index") }, ...OPTS };
    await run("git", ["read-tree", head], opts);
    await run("git", ["update-index", "--add", "--remove", "--replace", "--", ...dirty], opts);
    return { head, dirty, tree: (await run("git", ["write-tree"], opts)).stdout.trim() };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/**
 * The test files that differ between `start` and `end`, the checkout as the attempt began and as it ended, and that the
 * attempt itself changed, in a commit of its own or in what it left uncommitted. What an earlier attempt left
 * uncommitted is in `start`, so committing it as it was isn't a change. A rename is one file deleted and one added.
 * Commits that `base` or the start holds aren't the attempt's, nor are those a push took in from GitHub, which are the
 * ones `remote` holds and `local` didn't: the remote's history may hold what the attempt itself pushed before. Of a
 * merge commit, only what differs from git's own merge of its parents counts.
 */
export async function testChanges(dir: string, start: CheckoutState, end: CheckoutState, base: string, takenIn: TakenIn[] = []): Promise<TestChange[]> {
  if (start.tree === end.tree) return [];
  const git = async (...args: string[]) => (await run("git", args, { cwd: dir, ...OPTS })).stdout;
  const fields = (await git("diff", "--name-status", "-z", "--no-renames", start.tree, end.tree)).split("\0");
  const changes: TestChange[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const path = fields[i + 1]!;
    if (isTestFile(path)) changes.push({ path, change: fields[i] === "A" ? "added" : fields[i] === "D" ? "deleted" : "modified" });
  }
  // Most attempts that change no test file end here, with one git process.
  if (!changes.length) return [];
  let commits = [end.head, "--not", start.head, base];
  if (takenIn.length) {
    const shas = async (...args: string[]) => (await git("rev-list", ...args)).split("\n").filter(Boolean);
    const others = new Set<string>();
    for (const t of takenIn) for (const sha of await shas(t.remote, "--not", t.local)) others.add(sha);
    commits = (await shas(...commits)).filter((sha) => !others.has(sha));
    // With no commit named, git log would read HEAD's.
    if (commits.length) commits.unshift("--no-walk");
  }
  const own = new Set(end.dirty);
  if (commits.length) for (const p of (await git("log", "--no-renames", "--diff-merges=remerge", "--name-only", "-z", "--format=", ...commits)).split("\0")) own.add(p);
  return changes.filter((c) => own.has(c.path));
}
