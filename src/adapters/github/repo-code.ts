// #1346: a repo's code as the check of a Retro's claim looks things up in it: every text file of one commit, read from
// GitHub's tarball of it in one request, on the App's installation token. The tarball leaves out a path the repo's
// .gitattributes marks export-ignore, so a lookup doesn't see one.
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import type { CheckCode } from "../../control/retro-check.ts";
import type { GitHubClient } from "./repo-host.ts";

const unzip = promisify(gunzip);

/** The most bytes a repo's tarball may unpack to, so one repo can't use up the worker's memory. */
const MAX_BYTES = 512 * 1024 * 1024;
const BLOCK = 512;

/** The files of the unpacked tar `tar`, by path. It reads what `git archive` writes: ustar, with pax headers for long paths. */
export function tarFiles(tar: Buffer): { path: string; data: Buffer }[] {
  const out: { path: string; data: Buffer }[] = [];
  const field = (at: number, from: number, length: number) => tar.toString("utf8", at + from, at + from + length).replace(/\0[^]*$/, "");
  let longPath: string | null = null;
  for (let at = 0; at + BLOCK <= tar.length && tar[at] !== 0; ) {
    const size = parseInt(field(at, 124, 12).trim() || "0", 8);
    const start = at + BLOCK;
    if (!Number.isInteger(size) || start + size > tar.length) throw new Error("the repo's tarball is cut short or can't be read");
    const data = tar.subarray(start, start + size);
    const type = field(at, 156, 1);
    const prefix = field(at, 345, 155);
    if (type === "x") longPath = paxPath(data);
    else if (type !== "g") {
      if (type === "" || type === "0") out.push({ path: longPath ?? `${prefix ? `${prefix}/` : ""}${field(at, 0, 100)}`, data });
      longPath = null;
    }
    at = start + Math.ceil(size / BLOCK) * BLOCK;
  }
  return out;
}

/** The path a pax header gives the entry after it, or null when it gives none. Each record is "<length> <key>=<value>\n". */
function paxPath(data: Buffer): string | null {
  for (let at = 0; at < data.length; ) {
    const space = data.indexOf(" ", at);
    const length = Number(data.toString("utf8", at, space));
    if (space < 0 || !Number.isInteger(length) || length <= 0) return null;
    const record = data.toString("utf8", space + 1, at + length - 1);
    if (record.startsWith("path=")) return record.slice("path=".length);
    at += length;
  }
  return null;
}

/**
 * The text files of `repo` at commit `sha`, from its tarball. A binary file is left out, and so is a path the repo's
 * .gitattributes marks export-ignore.
 */
export async function tarballFiles(gh: Pick<GitHubClient, "request">, repo: string, sha: string): Promise<{ path: string; text: string }[]> {
  const [owner, name] = repo.split("/");
  const { data } = await gh.request("GET /repos/{owner}/{repo}/tarball/{ref}", { owner, repo: name, ref: sha });
  const tar = await unzip(Buffer.from(data as ArrayBuffer), { maxOutputLength: MAX_BYTES });
  return tarFiles(tar)
    // A NUL byte marks a binary file, as git reads one.
    .filter((f) => !f.data.subarray(0, 8000).includes(0))
    // GitHub puts every file under one folder named for the repo and the commit.
    .map((f) => ({ path: f.path.slice(f.path.indexOf("/") + 1), text: f.data.toString("utf8") }));
}

/** The CheckCode on `client`, the installation's Octokit. `newestCommit` reads the default branch's newest commit. */
export function githubCheckCode(newestCommit: CheckCode["newestCommit"], client: () => Promise<Pick<GitHubClient, "request">>): CheckCode {
  return {
    newestCommit,
    files: async (repo, sha) => tarballFiles(await client(), repo, sha),
  };
}
