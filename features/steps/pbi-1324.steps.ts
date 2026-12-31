// Step definitions for features/pbi-1324-npm-test-runs-the-restart-scripts-selftest.feature.
//
// "The restart script check" is the test CHECK_NAME in CHECK_TEST, which calls checkRestartScript in
// src/restart-script.ts on the restart script.
//
// "Runs as `npm test` runs it" is `node --test` on CHECK_TEST, once package.json's `test` script is seen to give
// `node --test` a pattern that matches that file, with only the check's own test picked. The rest of `npm test` is left
// out. features/fixtures/pbi-1324-record-starts.ts, loaded into every Node process under the run, records each start of
// a watch-floor.mjs with its arguments, so "has run the script with `--selftest`" reads what was really started.
//
// "Runs on the copy" calls the same checkRestartScript on the copy. The check fails when it rejects, and its failure is
// the error's message.
//
// A copy is watch-floor.mjs written to a temporary directory with one change. Each Given then runs the copy's self-test
// itself, to see that it's broken as the scenario says, and keeps the lines it printed. "Shows every line" looks for
// each of those lines in the check's failure.
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, globSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { keepProcess } from "../../src/bdd/scenario-processes.ts";
import { checkRestartScript, RESTART_SCRIPT } from "../../src/restart-script.ts";

const REPO = process.cwd();
const CHECK_TEST = "src/restart-script.test.ts";
const CHECK_NAME = "the restart script passes its self-test";
const RECORDER = pathToFileURL(join(REPO, "features", "fixtures", "pbi-1324-record-starts.ts")).href;
/** For a step that starts Node processes, which a busy machine can be slow to run. */
const long = { timeout: 300_000 };

type Ended = { code: number | null; stdout: string; stderr: string };
type Start = { program: string; args: string[] };
type Ctx = {
  dir?: string;
  copy?: string;
  /** The lines the copy's self-test printed when its Given ran it. */
  printed?: string[];
  /** How the check ended: whether it passed, and what it showed. */
  check?: { passed: boolean; shown: string };
  starts?: Start[];
};

function ctx(world: object): Ctx {
  const w = world as { pbi1324?: Ctx };
  return (w.pbi1324 ??= {});
}

After({ tags: "@pbi-1324" }, function () {
  const { dir } = ctx(this);
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function scratch(world: object): string {
  return (ctx(world).dir ??= mkdtempSync(join(tmpdir(), "pbi-1324-")));
}

function runNode(args: string[], env: NodeJS.ProcessEnv = process.env): Promise<Ended> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: REPO, env, stdio: ["ignore", "pipe", "pipe"] });
    keepProcess(child);
    let stdout = "", stderr = "";
    child.stdout.setEncoding("utf8").on("data", (s: string) => { stdout += s; });
    child.stderr.setEncoding("utf8").on("data", (s: string) => { stderr += s; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

const linesOf = (text: string) => text.split(/\r?\n/).filter((l) => l.trim() !== "");

/** The restart script's text with `from`, which it must hold exactly once, replaced by `to`. */
function scriptWith(from: string, to: string): string {
  const parts = readFileSync(RESTART_SCRIPT, "utf8").split(from);
  assert.equal(parts.length, 2, `the restart script should hold "${from}" once`);
  return parts.join(to);
}

/** Writes the copy, and runs its self-test to see that it ends with a failure. */
async function writeCopy(world: object, text: string): Promise<Ended> {
  const c = ctx(world);
  c.copy = join(scratch(world), "watch-floor.mjs");
  writeFileSync(c.copy, text);
  const ran = await runNode([c.copy, "--selftest"]);
  assert.ok(ran.code !== null && ran.code !== 0, `the copy's self-test should end with a failure, but its exit code was ${ran.code}:\n${ran.stdout}${ran.stderr}`);
  c.printed = linesOf(`${ran.stdout}\n${ran.stderr}`);
  return ran;
}

// ---- the script and its copies ----

Given("the restart script as it stands in this repo", function () {
  assert.ok(existsSync(RESTART_SCRIPT), `there is no ${RESTART_SCRIPT}`);
});

Given("a copy of the restart script that leaves every item out of its line about Floor", long, async function () {
  const ran = await writeCopy(this, scriptWith("export function digest(", [
    "export function digest(floor, config, now) {",
    "  return digestAsWritten({ ...floor, waitingOnYou: [], productionLine: [], failed: [] }, config, now);",
    "}",
    "function digestAsWritten(",
  ].join("\n")));
  assert.match(ran.stderr, /^selftest failed: /m, "the copy's self-test should say what it found");
});

Given(/^a copy of the restart script whose self-test prints these lines to (standard output|standard error) and ends with a failure:$/, long,
  async function (stream: string, lines: string) {
    const to = stream === "standard output" ? "stdout" : "stderr";
    const ran = await writeCopy(this, scriptWith("function selftest() {",
      `function selftest() {\n  process.${to}.write(${JSON.stringify(`${lines}\n`)});\n  process.exitCode = 1;\n  return;`));
    assert.deepEqual(linesOf(ran[to]), linesOf(lines), `the copy's self-test should print the scenario's lines to ${stream}`);
  });

Given("a copy of the restart script with a syntax error in it", long, async function () {
  const ran = await writeCopy(this, `${readFileSync(RESTART_SCRIPT, "utf8")}\nconst = ;\n`);
  assert.match(ran.stderr, /^SyntaxError: /m, "the copy should end with a syntax error");
});

// ---- the check ----

When("the restart script check runs as `npm test` runs it", long, async function () {
  const c = ctx(this);
  const { scripts } = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { scripts: Record<string, string> };
  const args = /\bnode --test\s+([^&|;]*)/.exec(scripts.test ?? "")?.[1] ?? "";
  const patterns = args.split(/\s+/).map((a) => a.replace(/^["']|["']$/g, "")).filter((a) => a && !a.startsWith("-"));
  const files = patterns.flatMap((p) => globSync(p, { cwd: REPO })).map((f) => f.split(sep).join("/"));
  assert.ok(files.includes(CHECK_TEST), `\`npm test\` doesn't run ${CHECK_TEST}`);

  const record = join(scratch(this), "starts.jsonl");
  const env: NodeJS.ProcessEnv = {
    ...process.env, PBI1324_STARTS: record, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${RECORDER}`.trim(),
  };
  delete env.NODE_TEST_CONTEXT; // or the run under this one would report to a parent test run, not print its results
  const ran = await runNode(["--test", "--test-reporter=tap", `--test-name-pattern=^${CHECK_NAME}$`, CHECK_TEST], env);
  const shown = `${ran.stdout}${ran.stderr}`;
  const results = [...ran.stdout.matchAll(/^\s*(ok|not ok) \d+ - (.*?)(?: # .*)?$/gm)].filter((m) => m[2] === CHECK_NAME);
  assert.equal(results.length, 1, `the run should report the test "${CHECK_NAME}" once:\n${shown}`);
  c.check = { passed: ran.code === 0 && results[0]![1] === "ok", shown };
  c.starts = existsSync(record) ? linesOf(readFileSync(record, "utf8")).map((l) => JSON.parse(l) as Start) : [];
});

When("the restart script check runs on the copy", long, async function () {
  const c = ctx(this);
  assert.ok(c.copy, "no copy of the restart script was written");
  try {
    await checkRestartScript(c.copy);
    c.check = { passed: true, shown: "" };
  } catch (e) {
    c.check = { passed: false, shown: e instanceof Error ? e.message : String(e) };
  }
});

function checked(world: object): { passed: boolean; shown: string } {
  const { check } = ctx(world);
  assert.ok(check, "the restart script check never ran");
  return check;
}

Then("the restart script check has run the script with `--selftest`", function () {
  const { shown } = checked(this);
  const script = realpathSync(RESTART_SCRIPT);
  const starts = (ctx(this).starts ?? []).map((s) => ({ program: realpathSync(s.program), args: s.args }));
  assert.deepEqual(starts, [{ program: script, args: ["--selftest"] }], `the check should start the restart script once, with --selftest. It showed:\n${shown}`);
});

Then("the restart script check passes", function () {
  const { passed, shown } = checked(this);
  assert.ok(passed, `the restart script check failed:\n${shown}`);
});

Then("the restart script check fails", function () {
  assert.equal(checked(this).passed, false, "the restart script check passed on a copy whose self-test fails");
});

Then("the check's failure shows every line the copy's self-test printed", function () {
  const { shown } = checked(this);
  const printed = ctx(this).printed ?? [];
  assert.ok(printed.length > 0, "the copy's self-test printed nothing");
  const missing = printed.filter((l) => !shown.includes(l));
  assert.deepEqual(missing, [], `the check's failure leaves out lines the self-test printed. It shows:\n${shown}`);
});

Then("the check's failure shows the syntax error the copy ended with", function () {
  const { shown } = checked(this);
  const error = ctx(this).printed?.find((l) => l.startsWith("SyntaxError: "));
  assert.ok(error, "the copy ended with no syntax error");
  assert.ok(shown.includes(error), `the check's failure doesn't show "${error}". It shows:\n${shown}`);
});
