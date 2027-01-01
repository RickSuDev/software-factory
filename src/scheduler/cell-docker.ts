// #1597: a worker's own Docker side: the launcher that starts its cells, the egress proxy and cell network those cells go
// out through, and what the worker takes down as it stops. A test run (FACTORY_FLOAT_PORTS=1) gets a proxy and a network
// under names of its own, so it leaves the running factory's `factory-egress` and `factory-cells` alone, and it removes
// both as it stops. A real start's stay up when its worker stops, since its live cells outlive a restart.
import { createHash } from "node:crypto";
import { join } from "node:path";
import { isTestRun } from "../apphost/start.ts";
import { defaultRun, dockerLauncher, ensureEgress, FACTORY_NET, stderrOf, timedRun, type CellExit, type CellNet, type Launcher, type Run } from "./launcher.ts";

export type CellDocker = {
  /** The names of the worker's cell network and egress proxy. */
  net: CellNet;
  /** Starts and stops the worker's cells, on its cell network and out through its proxy. */
  launcher: Launcher;
  /** Sets up the worker's cell network and egress proxy. The worker calls it once, before its first tick. */
  egress(cfg: { image: string; controlUrl: string; blob: string }): Promise<void>;
  /** What the worker calls as it stops. A test run's proxy and network are gone once it resolves, its cells with them. */
  stop(): Promise<void>;
};

/** How many times a test run's stop tries to empty and remove its network, and the wait between two tries. */
const STOP_TRIES = 5;
const STOP_PAUSE_MS = 500;
/** How long each docker command of that stop may take, so a Docker that doesn't answer can't keep a stopping process up. */
const STOP_COMMAND_MS = 10_000;

/** This checkout's AppHost directory, whose path also names the Postgres volume (pgVolume in aspire-apphost/apphost.mts). */
const APPHOST_DIR = join(import.meta.dirname, "..", "..", "aspire-apphost");

/**
 * The names of a worker's cell network and egress proxy. A test run's carry the same hash of the checkout's path as its
 * Postgres volume, not a port, which changes at each start. So a worker started again finds the ones it set up, and the
 * next test run from the checkout finds what a killed one left: ensureEgress replaces the proxy, and stop() removes both.
 * Two test runs at once from one checkout would share them, as they share its data volumes.
 */
export function cellNet(env: NodeJS.ProcessEnv, appHostDir = APPHOST_DIR): CellNet {
  if (!isTestRun({ env })) return FACTORY_NET;
  const run = `test-${createHash("sha256").update(appHostDir.toLowerCase()).digest("hex").slice(0, 10)}`;
  return { network: `${FACTORY_NET.network}-${run}`, proxy: `${FACTORY_NET.proxy}-${run}` };
}

/** Removes `net`'s proxy, every container on its network, and the network. What's already gone counts as removed. */
async function takeDown(net: CellNet, run: Run, pause: () => Promise<unknown>): Promise<void> {
  for (let tries = 1; ; tries++) {
    // Docker refuses to remove a network while a container is on it, so the run's cells go too.
    const on = (await run("docker", ["ps", "-aq", "--no-trunc", "--filter", `network=${net.network}`])).stdout.split("\n").map((l) => l.trim()).filter(Boolean);
    try {
      await run("docker", ["rm", "-f", net.proxy, ...on]);
    } catch (e) {
      // The proxy, listed by its id as well, is gone by the second mention, and a cell may remove itself under --rm.
      if (!/no such container|already in progress/i.test(stderrOf(e))) throw e;
    }
    try {
      await run("docker", ["network", "rm", net.network]);
      return;
    } catch (e) {
      if (/not found|no such network/i.test(stderrOf(e))) return;
      // A container that joined since the list, or one Docker is still removing.
      if (tries === STOP_TRIES || !/active endpoints/i.test(stderrOf(e))) throw e;
    }
    await pause();
  }
}

/**
 * `env` is the worker's environment, whose FACTORY_FLOAT_PORTS says whether it's a test run's. `image` is CELL_IMAGE.
 * `pause` waits between two tries of a test run's stop, and `stopCommandMs` limits each docker command of it. A `run`
 * given here is used for the stop as it is, with no limit.
 */
export function cellDocker(
  env: NodeJS.ProcessEnv,
  cfg: { image: string; run?: Run; watch?: (id: string) => Promise<CellExit | null>; pause?: () => Promise<unknown>; stopCommandMs?: number },
): CellDocker {
  const net = cellNet(env);
  const run = cfg.run ?? defaultRun;
  const stopRun = cfg.run ?? timedRun(cfg.stopCommandMs ?? STOP_COMMAND_MS);
  const pause = cfg.pause ?? (() => new Promise((resolve) => setTimeout(resolve, STOP_PAUSE_MS)));
  return {
    net,
    launcher: dockerLauncher({ image: cfg.image, run, net, ...(cfg.watch ? { watch: cfg.watch } : {}) }),
    egress: (e) => ensureEgress({ ...e, run, net }),
    async stop() {
      if (net !== FACTORY_NET) await takeDown(net, stopRun, pause);
    },
  };
}
