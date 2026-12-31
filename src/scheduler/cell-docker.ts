// #1597: a worker's own Docker side: the launcher that starts its cells, the egress proxy and cell network those cells go
// out through, and what the worker takes down as it stops. A test run (FACTORY_FLOAT_PORTS=1) is to get a proxy and a
// network under names of its own, so it leaves the running factory's `factory-egress` and `factory-cells` alone.
//
// Red's stub: every worker still gets today's `factory-egress` and `factory-cells`, and stopping takes nothing down.
// src/worker/main.ts doesn't use this module yet.
import { dockerLauncher, ensureEgress, type CellExit, type Launcher, type Run } from "./launcher.ts";

export type CellDocker = {
  /** Starts and stops the worker's cells, on its cell network and out through its proxy. */
  launcher: Launcher;
  /** Sets up the worker's cell network and egress proxy. The worker calls it once, before its first tick. */
  egress(cfg: { image: string; controlUrl: string; blob: string }): Promise<void>;
  /** What the worker calls as it stops. A test run's proxy and network are to be gone once it resolves. */
  stop(): Promise<void>;
};

/** `env` is the worker's environment, whose FACTORY_FLOAT_PORTS says whether it's a test run's. `image` is CELL_IMAGE. */
export function cellDocker(
  _env: NodeJS.ProcessEnv, cfg: { image: string; run?: Run; watch?: (id: string) => Promise<CellExit | null> },
): CellDocker {
  return {
    launcher: dockerLauncher(cfg),
    egress: (e) => ensureEgress({ ...e, ...(cfg.run ? { run: cfg.run } : {}) }),
    async stop() {},
  };
}
