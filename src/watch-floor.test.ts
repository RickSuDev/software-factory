// Runs the watch-floor skill's script, .claude/skills/watch-floor/watch-floor.mjs, with a stand-in `gh` first on PATH.
// The board's own scenarios are in features/pbi-1566-watch-floor-sets-priority-by-board-entry.feature and
// features/pbi-1648-watch-floor-priority-costs-few-points.feature.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { Board, Call } from "../features/fixtures/pbi-1566-stand-in-gh.ts";

const STAND_IN = join(import.meta.dirname, "../features/fixtures/pbi-1566-stand-in-gh.ts");
const SCRIPT = join(import.meta.dirname, "../.claude/skills/watch-floor/watch-floor.mjs");

/** Windows passes over a shell script named gh and runs the machine's own gh.exe, which would reach the real board. */
const posixOnly = { skip: process.platform === "win32" ? "the stand-in gh is a shell script" : false };

describe("watch-floor --priority", posixOnly, () => {
  let dir: string;
  let asked: string; // the stand-in creates this file when it's called
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "watch-floor-"));
    asked = join(dir, "asked");
    // It never answers. exec leaves no child behind when the script kills it.
    writeFileSync(join(dir, "gh"), '#!/bin/sh\n: > "$GH_ASKED"\nexec sleep 100000\n', { mode: 0o755 });
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  const priority = (...args: string[]) => {
    rmSync(asked, { force: true });
    const env = { ...process.env, PATH: `${dir}${delimiter}${process.env["PATH"] ?? ""}`, GH_ASKED: asked, GH_TIMEOUT_MS: "1000" };
    return spawnSync(process.execPath, [SCRIPT, "--priority", ...args], { encoding: "utf8", env, timeout: 120_000, killSignal: "SIGKILL" });
  };

  for (const args of [[], ["7"], ["", "1"], ["0", "1"], ["7x", "1"], ["#7", "1"], ["7", "P1"], ["7", "0"], ["7", "3"], ["7", "5"], ["7", "6"], ["7", "12"]]) {
    test(`refuses ${JSON.stringify(args)} before it asks gh for anything`, () => {
      const r = priority(...args);
      assert.equal(r.status, 1, r.stderr);
      assert.match(r.stderr, /--priority takes an issue's number and a priority of 1 or 2/);
      assert.equal(existsSync(asked), false, "gh should not have been called");
    });
  }

  test("ends with an error when gh doesn't answer", () => {
    const r = priority("7", "1");
    assert.equal(r.status, 1, `it should end by itself, not with ${r.signal}`);
    assert.match(r.stderr, /gh api graphql failed: no answer within 1000 ms/);
  });

  /** Runs `--priority 7 1` with a gh that is this shell script, in a directory of its own, and answers the run and what `read` makes of it. */
  const withGh = <T>(script: string, files: Record<string, string>, read: (dir: string) => T) => {
    const ghDir = mkdtempSync(join(tmpdir(), "watch-floor-gh-"));
    try {
      for (const [name, text] of Object.entries(files)) writeFileSync(join(ghDir, name), text);
      writeFileSync(join(ghDir, "gh"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
      const env = { ...process.env, PATH: `${ghDir}${delimiter}${process.env["PATH"] ?? ""}`, PBI1566_DIR: ghDir };
      const r = spawnSync(process.execPath, [SCRIPT, "--priority", "7", "1"], { encoding: "utf8", env, timeout: 120_000, killSignal: "SIGKILL" });
      return { r, read: read(ghDir) };
    } finally {
      rmSync(ghDir, { recursive: true, force: true });
    }
  };

  test("ends with an error when a page says more follow but gives no cursor to read them from", () => {
    const page = { data: { user: { projectV2: { items: { nodes: [null], pageInfo: { hasNextPage: true, endCursor: null } } } } } };
    const { r } = withGh(`echo '${JSON.stringify(page)}'`, {}, () => null);
    assert.equal(r.status, 1, `it should end by itself, not with ${r.signal}`);
    assert.match(r.stderr, /no cursor for the board's next page, so issue #7 wasn't edited/);
  });

  // GitHub answers null for a field the board doesn't have, and {} for one that isn't a single select.
  for (const field of [null, {}, { id: "F", options: [{ id: "o", name: "P1" }] }]) {
    test(`ends with an error and edits nothing when the board's Priority field is ${JSON.stringify(field)}`, () => {
      const content = { __typename: "Issue", number: 7, repository: { nameWithOwner: "RickSuDev/software-factory" } };
      const items = { nodes: [{ id: "E7", content }], pageInfo: { hasNextPage: false, endCursor: null } };
      const page = { data: { user: { projectV2: { id: "P", field, items } } } };
      const { r, read } = withGh(`echo "$1 $2" >> "$PBI1566_DIR/asked"\necho '${JSON.stringify(page)}'`, {}, (d) => readFileSync(join(d, "asked"), "utf8"));
      assert.equal(r.status, 1, r.stderr);
      assert.match(r.stderr, /Priority field has no option 1, so issue #7 wasn't edited/);
      assert.equal(read, "api graphql\n");
    });
  }

  // `gh project field-list` and `item-list` read 100 entries a page with all their field values, about 100 points each
  // time (#1648). So the edit is the only gh project command allowed, whichever page holds the issue.
  for (const [where, before, status] of [["on the first page", 0, 0], ["on a later page", 250, 0], ["not on the board", null, 1]] as const) {
    test(`runs no gh project command but the edit for an issue ${where}`, () => {
      const others = Array.from({ length: before ?? 250 }, (_, i) => ({ issue: 1000 + i, entry: `E${1000 + i}`, priority: "3" }));
      const board: Board = { entries: before === null ? others : [...others, { issue: 7, entry: "E7", priority: "3" }] };
      const { r, read } = withGh(`exec "${process.execPath}" "${STAND_IN}" "$@"`, { "board.json": JSON.stringify(board) },
        (d) => readFileSync(join(d, "calls.ndjson"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Call));
      assert.equal(r.status, status, r.stderr);
      const commands = read.filter((c) => c.args[0] !== "api").map((c) => c.args.slice(0, 2).join(" "));
      assert.deepEqual(commands, status === 0 ? ["project item-edit"] : []);
    });
  }
});
