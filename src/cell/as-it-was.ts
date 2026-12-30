// #918: runs a command in a half-merged checkout and keeps what it wrote out of the merge commit.
import { execFile } from "node:child_process";
import { chmod, lstat, mkdir, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

type Saved = { kind: "file"; bytes: Buffer; mode: number } | { kind: "link"; to: string } | { kind: "none" } | { kind: "other" };

async function save(path: string): Promise<Saved> {
  const s = await lstat(path).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return null;
    throw e;
  });
  if (!s) return { kind: "none" };
  if (s.isSymbolicLink()) return { kind: "link", to: await readlink(path) };
  // A submodule's folder is left alone.
  return s.isFile() ? { kind: "file", bytes: await readFile(path), mode: s.mode & 0o777 } : { kind: "other" };
}

async function putBack(path: string, saved: Saved): Promise<void> {
  if (saved.kind === "other") return;
  await rm(path, { recursive: true, force: true });
  if (saved.kind === "none") return;
  await mkdir(dirname(path), { recursive: true });
  if (saved.kind === "link") return symlink(saved.to, path);
  await writeFile(path, saved.bytes);
  await chmod(path, saved.mode);
}

/** A .gitignore pattern that matches only `path`, relative to the checkout's root. */
const pattern = (path: string) => `/${path.replace(/[\\*?[ ]/g, "\\$&")}`;

/**
 * Runs `work` in the checkout `dir`, then puts each tracked file back as it was: one that differed from the index, as a
 * conflicted file does, from its saved content, and any other from the index. Untracked files stay on disk, since they
 * may be tools `work` installed, but the clone's .git/info/exclude hides them, so `git add -A` leaves them out. `unhide`
 * puts that file back.
 */
export async function asItWas<T>(dir: string, work: () => Promise<T>): Promise<{ result: T; unhide: () => Promise<void> }> {
  const git = async (...args: string[]) => (await run("git", ["--literal-pathspecs", ...args], { cwd: dir, maxBuffer: 64 * 1024 * 1024 })).stdout;
  const paths = (out: string) => [...new Set(out.split("\0").filter(Boolean))];
  const changed = async () => paths(await git("diff", "--name-only", "--no-renames", "-z"));

  const before = new Map<string, Saved>();
  for (const p of await changed()) before.set(p, await save(join(dir, p)));

  const result = await work();

  for (const [p, saved] of before) await putBack(join(dir, p), saved);
  const others = (await changed()).filter((p) => !before.has(p));
  if (others.length) await git("restore", "--worktree", "--", ...others);

  // A new folder comes back as one entry, so an installed package tree is one pattern.
  const untracked = paths(await git("ls-files", "--others", "--exclude-standard", "--directory", "-z"));
  if (!untracked.length) return { result, unhide: async () => {} };
  const exclude = resolve(dir, (await git("rev-parse", "--git-path", "info/exclude")).trim());
  const old = await readFile(exclude, "utf8").catch(() => "");
  await mkdir(dirname(exclude), { recursive: true });
  await writeFile(exclude, `${old}${old && !old.endsWith("\n") ? "\n" : ""}${untracked.map(pattern).join("\n")}\n`);
  return { result, unhide: () => writeFile(exclude, old) };
}
