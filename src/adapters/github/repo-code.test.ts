// #1346: a repo's text files at one commit, read from the tarball GitHub gives of it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { githubCheckCode, tarFiles } from "./repo-code.ts";

test("gives each text file of the commit by its path in the repo, long and accented paths included, and no binary or link", async () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-code-"));
  try {
    const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: dir, maxBuffer: 1 << 26 });
    const long = `src/${"deep-folder-name/".repeat(9)}${"n".repeat(120)}.ts`;
    const text: Record<string, string> = { "README.md": "# Shop\n", "src/é.ts": "é\n", "empty.txt": "", [long]: "x".repeat(2000), "src/exact.ts": "y".repeat(512) };
    for (const [path, t] of Object.entries(text)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), t);
    }
    writeFileSync(join(dir, "logo.png"), Buffer.from([1, 0, 2]));
    symlinkSync("README.md", join(dir, "link.md"));
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "c");
    const tar = git("archive", "--format=tar", "--prefix=acme-shop-abc/", "HEAD");
    const calls: unknown[] = [];
    const code = githubCheckCode(async () => "abc", async () => ({
      async request(route: string, params?: Record<string, unknown>) {
        calls.push([route, params]);
        return { data: new Uint8Array(gzipSync(tar)).buffer };
      },
    }));
    assert.equal(await code.newestCommit("acme/shop"), "abc");
    const files = await code.files("acme/shop", "abc");
    assert.deepEqual(Object.fromEntries(files.map((f) => [f.path, f.text])), text);
    assert.deepEqual(calls, [["GET /repos/{owner}/{repo}/tarball/{ref}", { owner: "acme", repo: "shop", ref: "abc" }]]);
    // Cut inside a file's data: git archive pads the archive's end, so half of it ends in the long file or before.
    const at = tar.indexOf("x".repeat(600));
    assert.throws(() => tarFiles(tar.subarray(0, at + 100)), /cut short/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
