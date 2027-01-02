// #536: what test files a Red or Green attempt changed, read from git as the attempt ends, for its /stage report.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isTestFile, type TestChange } from "../core/test-changes.ts";

const run = promisify(execFile);
const OPTS = { maxBuffer: 64 * 1024 * 1024 };

/**
 * The test files that differ between `start`, the commit the attempt began at, and `head`, and that a commit of the
 * attempt's own changed. A rename is one file deleted and one added. `outside` are commits whose history isn't the
 * attempt's, such as the default branch and what a push took in from GitHub, so a file that only came in through a merge
 * of one is left out. Of a merge commit, only what differs from git's own merge of its parents counts.
 */
export async function testChanges(dir: string, start: string, head: string, outside: string[]): Promise<TestChange[]> {
  if (start === head) return [];
  const fields = (await run("git", ["diff", "--name-status", "-z", "--no-renames", start, head], { cwd: dir, ...OPTS })).stdout.split("\0");
  const changes: TestChange[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const path = fields[i + 1]!;
    if (isTestFile(path)) changes.push({ path, change: fields[i] === "A" ? "added" : fields[i] === "D" ? "deleted" : "modified" });
  }
  // Most attempts that change no test file end here, with one git process.
  if (!changes.length) return [];
  const { stdout } = await run("git", ["log", "--no-renames", "--diff-merges=remerge", "--name-only", "-z", "--format=", head, "--not", start, ...outside], { cwd: dir, ...OPTS });
  const own = new Set(stdout.split("\0"));
  return changes.filter((c) => own.has(c.path));
}
