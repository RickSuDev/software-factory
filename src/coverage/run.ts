// `npm run coverage` (#726) runs the scenario suite the way `npm run bdd` does and measures the line and branch coverage
// of the code under src/, counting code run in any child process a scenario starts, and writes
// reports/coverage-summary.json. Not built yet: this stub measures nothing and writes nothing.

/** Runs the suite under coverage from `cwd` and gives back the exit code. */
export async function main(_argv: string[], _cwd: string, _env: NodeJS.ProcessEnv): Promise<number> {
  return 0;
}
