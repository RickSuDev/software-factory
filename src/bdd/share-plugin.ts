// A cucumber-js plugin that `npm run bdd -- --shard <machine>/<machines>` loads (src/bdd/run.ts): it keeps the scenarios
// that machine runs, shared out by time as src/bdd/shares.ts explains. cucumber-js's own filters, such as --tags, come
// first, so only the scenarios the run would hold are shared out.
import { join } from "node:path";
import { shareOf, TIMES_FILE } from "./shares.ts";

/** The key of --plugin-options that holds the machine and how many there are, as `1/4`. */
export const SHARE_OPTION = "share";

type Pickles = readonly { pickle: { name: string; uri: string } }[];
type Context = {
  transform: (event: "pickles:filter", handler: (pickles: Pickles) => Pickles) => void;
  options: string;
  environment: { cwd: string };
};

export default {
  type: "plugin",
  optionsKey: SHARE_OPTION,
  coordinator: ({ transform, options, environment }: Context) => {
    const [machine, machines] = options.split("/").map(Number) as [number, number];
    transform("pickles:filter", (pickles) => {
      const mine = new Set(shareOf(pickles.map((p) => p.pickle), { machine, machines, timesFile: join(environment.cwd, TIMES_FILE) }));
      return pickles.filter((p) => mine.has(p.pickle));
    });
  },
};
