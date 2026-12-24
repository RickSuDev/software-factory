// `npm run coverage` (#726) runs the scenario suite the way `npm run bdd` does and measures the line and branch coverage
// of the code under src/, counting code run in any child process a scenario starts, and writes
// reports/coverage-summary.json. It runs the suite as CI does, with `--tags "not @local"`, since a @local scenario needs
// the owner's machine and one of them runs `npm run coverage` itself. Arguments after `--` go on to `npm run bdd`, and
// cucumber-js joins a caller's own `--tags` to that one with `and`.
//
// The suite runs with NODE_V8_COVERAGE naming a directory of the run's own. Node passes the setting on to every
// process under it, a scenario's BFF or worker and their own children too, and each writes the coverage of every
// script it ran there when it exits, by process.exit, a signal it handles, or running out of work. A process killed
// outright, or ended by a signal it has no handler for, writes none. Once the suite ends, the run reads what each process wrote of the files under src/, sums it up
// with src/coverage/summarize.ts, and writes the summary in istanbul's json-summary shape: an entry per source file
// under src/, keyed by its path from the project root, unit tests left out, and the totals as "total". A file no
// process loaded is listed with nothing covered.
//
// The run exits with the suite's exit code, so a run whose scenarios fail exits non-zero, though it still writes the
// summary of what ran.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { addProcess, fileFigures, newFileCounts, totals, type FileCounts, type Figures, type V8Function } from "./summarize.ts";

export const SUMMARY = join("reports", "coverage-summary.json");

const BDD = join(import.meta.dirname, "..", "..", "scripts", "bdd.ts");
const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const NOT_SOURCE = /(\.test\.[a-z]+|\.d\.[cm]?ts)$/;

/** Every source file under `cwd`'s src/, as its path from `cwd` with forward slashes, unit tests left out. */
export function sourceFiles(cwd: string, under = "src"): string[] {
  let entries;
  try {
    entries = readdirSync(join(cwd, under), { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    const path = `${under}/${e.name}`;
    if (e.isDirectory()) out.push(...sourceFiles(cwd, path));
    else if (e.isFile() && SOURCE.test(e.name) && !NOT_SOURCE.test(e.name)) out.push(path);
  }
  return out.sort();
}

type ScriptCoverage = { url: string; functions: V8Function[] };

/** The summary of what the processes that wrote to `coverageDir` ran of the source files under `cwd`'s src/. */
export function summarize(cwd: string, coverageDir: string): Record<string, Figures> {
  const counts = new Map<string, FileCounts>();
  for (const file of sourceFiles(cwd)) counts.set(file, newFileCounts(readFileSync(join(cwd, file), "utf8"), file));
  let written: string[] = [];
  try {
    written = readdirSync(coverageDir).filter((f) => f.startsWith("coverage-") && f.endsWith(".json"));
  } catch {
    // No process wrote any.
  }
  for (const name of written) {
    let result: ScriptCoverage[];
    try {
      result = (JSON.parse(readFileSync(join(coverageDir, name), "utf8")) as { result: ScriptCoverage[] }).result;
    } catch {
      // A process that died while writing leaves a file that isn't whole; what it ran is lost either way.
      continue;
    }
    for (const script of result ?? []) {
      if (!script.url.startsWith("file:")) continue;
      const file = relative(cwd, fileURLToPath(script.url)).split(sep).join("/");
      const c = counts.get(file);
      if (c) addProcess(c, script.functions);
    }
  }
  const out: Record<string, Figures> = {};
  const files: Figures[] = [];
  for (const [file, c] of counts) {
    const f = fileFigures(c);
    out[file] = f;
    files.push(f);
  }
  return { total: totals(files), ...out };
}

/** Runs `npm run bdd`'s suite from `cwd` under `env` with coverage written to `coverageDir`, and gives its exit code. */
function runSuite(argv: string[], cwd: string, env: NodeJS.ProcessEnv, coverageDir: string): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BDD, "--tags", "not @local", ...argv], { cwd, env: { ...env, NODE_V8_COVERAGE: coverageDir }, stdio: "inherit" });
    const forward = (signal: NodeJS.Signals) => () => child.kill(signal);
    const handlers = (["SIGINT", "SIGTERM"] as const).map((s) => [s, forward(s)] as const);
    for (const [s, h] of handlers) process.on(s, h);
    child.on("error", (e) => {
      process.stderr.write(`npm run coverage: couldn't start the suite: ${e.message}\n`);
    });
    child.on("close", (code, signal) => {
      for (const [s, h] of handlers) process.off(s, h);
      resolve(code ?? (signal ? 1 : 0));
    });
  });
}

/** Runs the suite under coverage from `cwd` and gives back the exit code. */
export async function main(argv: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<number> {
  const coverageDir = mkdtempSync(join(tmpdir(), "coverage-v8-"));
  try {
    const code = await runSuite(argv, cwd, env, coverageDir);
    const summary = summarize(cwd, coverageDir);
    mkdirSync(join(cwd, "reports"), { recursive: true });
    writeFileSync(join(cwd, SUMMARY), JSON.stringify(summary, null, 2) + "\n");
    const t = summary.total;
    process.stdout.write(
      `npm run coverage: ${SUMMARY} gives ${Object.keys(summary).length - 1} files under src/ ${t.lines.pct}% line coverage (${t.lines.covered} of ${t.lines.total}) and ${t.branches.pct}% branch coverage (${t.branches.covered} of ${t.branches.total}).\n`,
    );
    if (code !== 0) process.stderr.write(`npm run coverage: the suite exited ${code}, so the run does too.\n`);
    return code;
  } finally {
    rmSync(coverageDir, { recursive: true, force: true });
  }
}
