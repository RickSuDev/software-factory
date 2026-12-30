import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { inBashPipefail, pipefailed, withShellPipefail } from "./pipefail.ts";

const status = (shell: string, command: string) => spawnSync(shell, ["-c", command], { encoding: "utf8" }).status;

test("pipefailed: a failing command piped through a filter that exits 0 ends with the command's status, in bash", () => {
  assert.equal(status("bash", "(exit 3) | cat"), 0);
  assert.equal(status("bash", pipefailed("(exit 3) | cat")), 3);
  assert.equal(status("bash", pipefailed("(exit 2) | cat | tail -n 5")), 2);
});

test("pipefailed: a bash -c call inside the command runs with pipefail", () => {
  assert.equal(status("bash", pipefailed(`bash -c "(exit 1) | cat"`)), 1);
  assert.equal(status("bash", pipefailed(`bash -lc '(exit 1) | cat' | cat`)), 1);
  assert.equal(status("bash", pipefailed(`bash -c "bash -c '(exit 5) | cat'"`)), 5);
});

test("pipefailed: pipefail doesn't reach a bash the command's own program starts, so the suite runs as it does in the gate", () => {
  // A stand-in suite: a program that starts bash with a pipe whose default status is 0, and reports what it got.
  const suite = `node -e 'process.exit(require("node:child_process").spawnSync("bash", ["-c", "(exit 3) | cat"]).status)'`;
  assert.equal(status("bash", pipefailed(suite)), 0);
  assert.equal(status("bash", pipefailed(`${suite} | cat`)), 0);
  assert.doesNotMatch(spawnSync("bash", ["-c", pipefailed("env")], { encoding: "utf8" }).stdout, /^SHELLOPTS=.*pipefail/m);
});

test("withShellPipefail: -o pipefail goes after each bash, zsh or ksh call's program, not after sh's", () => {
  assert.equal(withShellPipefail(`bash -c "npm test | grep failing"`), `bash -o pipefail -c "npm test | grep failing"`);
  assert.equal(withShellPipefail(`/bin/bash -lc 'npm test' | tail`), `/bin/bash -o pipefail -lc 'npm test' | tail`);
  assert.equal(withShellPipefail(`sh -c "npm test | grep x"`), `sh -c "npm test | grep x"`);
  assert.equal(withShellPipefail(`echo "bash -c 'x'"`), `echo "bash -c 'x'"`);
  assert.equal(withShellPipefail(`npm test | grep -E 'passing|failing'`), `npm test | grep -E 'passing|failing'`);
});

test("withShellPipefail: -o pipefail goes after a call's long options, which bash takes only before the short ones", () => {
  assert.equal(withShellPipefail(`bash --noprofile -c "npm test"`), `bash --noprofile -o pipefail -c "npm test"`);
  assert.equal(withShellPipefail(`bash --login --rcfile x -lc 'npm test'`), `bash --login --rcfile x -o pipefail -lc 'npm test'`);
  assert.equal(withShellPipefail(`bash --init-file x --norc -c 'npm test'`), `bash --init-file x --norc -o pipefail -c 'npm test'`);
  assert.equal(status("bash", pipefailed(`bash --noprofile -c "(exit 3) | cat"`)), 3);
  assert.equal(status("bash", pipefailed(`bash --noprofile --norc -c "echo 1 passing | grep passing"`)), 0);
  assert.equal(status("bash", pipefailed(`bash --login -lc "(exit 4) | cat"`)), 4);
});

test("withShellPipefail: a call quoted as $'...' or after -- gets -o pipefail too, and still runs (#841)", () => {
  assert.equal(withShellPipefail(`bash -c $'npm test | grep x'`), `bash -o pipefail -c $'npm test | grep x'`);
  assert.equal(withShellPipefail(`bash -c -- "npm test | grep x"`), `bash -o pipefail -c -- "npm test | grep x"`);
  assert.equal(status("bash", pipefailed(`bash -c $'(exit 3) | cat'`)), 3);
  assert.equal(status("bash", pipefailed(`bash -c -- "(exit 4) | cat"`)), 4);
  assert.equal(status("bash", pipefailed(`bash -c $'echo \\'a b\\' | grep -q "a b" && (exit 6) | cat'`)), 6);
});

test("withShellPipefail: a $'...' body that holds an escape stays as it is, so text an escaped quote opens isn't read as a command (#841)", () => {
  assert.equal(withShellPipefail(String.raw`bash -c $'npm test -- -t \'runs bash -c "x"\''`), String.raw`bash -o pipefail -c $'npm test -- -t \'runs bash -c "x"\''`);
  assert.equal(withShellPipefail(String.raw`bash -c $'npm test -- -t \x27runs bash -c "x"\x27'`), String.raw`bash -o pipefail -c $'npm test -- -t \x27runs bash -c "x"\x27'`);
  assert.equal(withShellPipefail(`bash -c $'bash -c "npm test | tail"'`), `bash -o pipefail -c $'bash -o pipefail -c "npm test | tail"'`);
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
