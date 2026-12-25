// PBI 1136: the starting repo the cell engine's scenarios run in, a bare origin holding main, and for a signed-off run
// the run's branch with its locked feature file, plus a checkout cloned from it.
//
// While PBI 1136's practice scenarios run, PBI1136_RECORDS names a file, and every build of a starting repo writes one
// line to it, with where it was built and the commits it holds, so the test can tell how many times a cucumber worker
// built one and whether a scenario ran in a copy of it. Its refs are read from the files under the bare origin, not by
// starting git, so recording adds no git process to what a scenario is counted for.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type StartingRepoBuild = {
  /** The directory the starting repo was built in. A copy of it is anywhere outside this directory. */
  path: string;
  signedOff: boolean;
  /** The branches the built origin holds, by name, at their commits. */
  refs: Record<string, string>;
  /** What `app.txt` holds in the built repo. */
  app: string;
};

/** Writes a build of the starting repo to PBI1136_RECORDS, when it's set. */
export function recordStartingRepoBuild(build: StartingRepoBuild): void {
  const file = process.env.PBI1136_RECORDS;
  if (file) appendFileSync(file, JSON.stringify({ event: "build", at: Date.now(), ...build }) + "\n");
}

/** The branches a bare repo holds, by name, at their commits, read from its loose refs and its packed-refs file. */
export function branchesOf(gitDir: string, names: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const packed = join(gitDir, "packed-refs");
  const packedLines = existsSync(packed) ? readFileSync(packed, "utf8").split("\n") : [];
  for (const name of names) {
    const loose = join(gitDir, "refs", "heads", name);
    if (existsSync(loose)) {
      out[name] = readFileSync(loose, "utf8").trim();
      continue;
    }
    const line = packedLines.find((l) => l.endsWith(` refs/heads/${name}`));
    if (line) out[name] = line.split(" ")[0];
  }
  return out;
}
