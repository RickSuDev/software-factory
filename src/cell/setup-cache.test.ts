import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { startFromCache } from "./setup-cache.ts";

describe("startFromCache (PBI 1076)", () => {
  let root: string;
  let dir: string;
  let volume: string;
  let lines: string[];
  const log = (l: string) => void lines.push(l);
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "setup-cache-"));
    dir = join(root, "home");
    volume = join(root, "volume");
    mkdirSync(dir);
    mkdirSync(volume);
    lines = [];
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  test("copies the cache, nested folders included, into the folder and logs the copy", async () => {
    mkdirSync(join(volume, "_cacache", "index-v5"), { recursive: true });
    writeFileSync(join(volume, "_cacache", "index-v5", "ab"), "index\n");
    await startFromCache({ home: dir, folder: ".npm-cache", volume, log });
    assert.equal(readFileSync(join(dir, ".npm-cache", "_cacache", "index-v5", "ab"), "utf8"), "index\n");
    assert.equal(lines.length, 1);
    assert.match(lines[0]!, /copied the cache into \.npm-cache/);
  });

  test("puts the copy under the home folder by default, outside the clone a stage commits from", async () => {
    writeFileSync(join(volume, "a.tgz"), "a");
    const folder = `.factory-test-cache-${process.pid}`;
    try {
      await startFromCache({ folder, volume, log });
      assert.equal(readFileSync(join(homedir(), folder, "a.tgz"), "utf8"), "a");
    } finally {
      rmSync(join(homedir(), folder), { recursive: true, force: true });
    }
  });

  test("an empty cache is logged and nothing is copied", async () => {
    await startFromCache({ home: dir, folder: ".npm-cache", volume, log });
    assert.match(lines.join("\n"), /empty.*without/);
  });

  test("a failed copy is logged with its reason and doesn't throw", async () => {
    writeFileSync(join(volume, "a.tgz"), "a");
    await startFromCache({ home: dir, folder: ".npm-cache", volume, log, copy: async () => { throw new Error("ENOSPC: no space left on device"); } });
    assert.match(lines.join("\n"), /cache copy into \.npm-cache failed with ENOSPC: no space left on device, so setup runs without it/);
  });

  test("a volume that can't be read is a failed copy", async () => {
    await startFromCache({ home: dir, folder: ".npm-cache", volume: join(root, "missing"), log });
    assert.match(lines.join("\n"), /cache copy.*failed.*ENOENT.*without/);
  });

  test("a repo with no setup_cache does nothing and logs nothing, mount or not", async () => {
    writeFileSync(join(volume, "a.tgz"), "a");
    await startFromCache({ home: dir, folder: undefined, volume, log });
    assert.deepEqual(lines, []);
  });

  test("a repo that sets setup_cache but has no mount yet says so", async () => {
    await startFromCache({ home: dir, folder: ".npm-cache", volume: undefined, log });
    assert.match(lines.join("\n"), /no cache mount.*without/);
  });
});
