import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { inBashPipefail, pipefailed } from "./pipefail.ts";

const status = (shell: string, command: string) => spawnSync(shell, ["-c", command], { encoding: "utf8" }).status;

test("pipefailed: a failing command piped through a filter that exits 0 ends with the command's status, in bash", () => {
  assert.equal(status("bash", "(exit 3) | cat"), 0);
  assert.equal(status("bash", pipefailed("(exit 3) | cat")), 3);
  assert.equal(status("bash", pipefailed("(exit 2) | cat | tail -n 5")), 2);
});

test("pipefailed: a bash -c call inside the command inherits pipefail", () => {
  assert.equal(status("bash", pipefailed(`bash -c "(exit 1) | cat"`)), 1);
});

test("pipefailed: a passing pipeline still ends with 0", () => {
  assert.equal(status("bash", pipefailed("echo '1 passing' | grep passing")), 0);
});

test("inBashPipefail: sh runs it in bash with pipefail, quotes and all", () => {
  assert.equal(status("sh", inBashPipefail("{ echo '2 failed'; exit 4; } | grep -v '^$'")), 4);
  assert.equal(status("sh", inBashPipefail(`bash -c "{ echo a; exit 1; } | grep -E 'a|b'"`)), 1);
  assert.equal(status("sh", inBashPipefail("echo \"it's 1 passing\" | grep passing")), 0);
});

test("pipefailed: a shell without pipefail still runs the command", () => {
  assert.equal(spawnSync("sh", ["-c", pipefailed("echo '1 passing' | grep passing")], { encoding: "utf8" }).stdout, "1 passing\n");
});
