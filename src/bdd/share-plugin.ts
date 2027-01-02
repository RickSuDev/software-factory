// A cucumber-js plugin that `npm run bdd -- --shard <machine>/<machines>` loads (src/bdd/run.ts): it keeps the scenarios
// that machine runs, shared out by time as src/bdd/shares.ts explains. cucumber-js's own filters, such as --tags, come
// first, so only the scenarios the run would hold are shared out. So does src/bdd/suite-checks.ts (#1753), which leaves
// out the scenarios that test only the suite itself on a branch in CI that doesn't change the test tooling. What it says
// of them goes to stderr, so a formatter that writes to stdout isn't mixed up with it.
import { join } from "node:path";
import { shareOf, TIMES_FILE } from "./shares.ts";
import { withoutSuiteChecks, type SuiteScenario } from "./suite-checks.ts";

/** The key of --plugin-options that holds the machine and how many there are, as `1/4`. */
export const SHARE_OPTION = "share";

type Pickles = readonly SuiteScenario[];
type Context = {
  transform: (event: "pickles:filter", handler: (pickles: Pickles) => Pickles) => void;
  options: string;
  environment: { cwd: string; env: NodeJS.ProcessEnv; stderr: { write(text: string): unknown } };
};

export default {
  type: "plugin",
  optionsKey: SHARE_OPTION,
  coordinator: ({ transform, options, environment }: Context) => {
    const [machine, machines] = options.split("/").map(Number) as [number, number];
    transform("pickles:filter", (pickles) => {
      const { kept, says } = withoutSuiteChecks(pickles, environment);
      if (says) environment.stderr.write(`npm run bdd: ${says}.\n`);
      const mine = new Set(shareOf(kept.map((p) => p.pickle), { machine, machines, timesFile: join(environment.cwd, TIMES_FILE) }));
      return kept.filter((p) => mine.has(p.pickle));
    });
  },
};
