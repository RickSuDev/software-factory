// The load `npm run bdd:repeat -- --load <k>` puts on the machine while its runs go on (#1026): k processes, each of which
// keeps a processor busy (src/bdd/load-process.ts).
//
// stop() kills every one of them and waits until each is gone. A script killed before it can call stop() ends them too,
// as each one's stdin is a pipe from the script, and a load process ends once that pipe closes.
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";

const LOAD_PROCESS = join(import.meta.dirname, "load-process.ts");

export type Load = {
  pids: number[];
  /** How many of the processes have ended. */
  ended: () => number;
  /** Kills every process still running, and settles once all are gone. */
  stop: () => Promise<void>;
};

const over = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

/** Starts `k` load processes, and settles once each has started. When one can't start, it stops the others and throws. */
export async function startLoad(k: number, env: NodeJS.ProcessEnv): Promise<Load> {
  const children: ChildProcess[] = [];
  const stop = async () => {
    await Promise.all(children.filter((c) => c.pid !== undefined && !over(c)).map(async (c) => {
      const gone = once(c, "exit");
      c.kill("SIGKILL");
      await gone;
    }));
  };
  try {
    for (let i = 0; i < k; i++) {
      const child = spawn(process.execPath, [LOAD_PROCESS], { env, stdio: ["pipe", "ignore", "ignore"] });
      children.push(child);
      await once(child, "spawn");
    }
  } catch (e) {
    await stop();
    throw e;
  }
  return { pids: children.map((c) => c.pid!), ended: () => children.filter(over).length, stop };
}
