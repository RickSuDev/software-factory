// #546: the module features/steps/pbi-546.steps.ts has each Node process of a run load first, through NODE_OPTIONS. It
// changes nothing in the checkout.
//
// With PBI546_HOLDS_ELSEWHERE=1, holds() in src/worker/main.ts reads a source #376's first-keeps-working fault doesn't
// touch: as the file loads, its question to `pg_locks` is put to `pg_stat_activity` instead, which lists the lock
// session while it lives and no longer once Postgres has ended it. A main.ts that doesn't hold that question throws as
// it loads, so a change to holds() that this stand-in no longer fits fails the run loudly and doesn't run holds() as it is.
//
// With PBI546_STARTS naming a file, each process adds its command line there, as a JSON array on a line of its own.
import { appendFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { isMainThread } from "node:worker_threads";

const MAIN = new URL("../../src/worker/main.ts", import.meta.url).href;
const ASKED = "select 1 from pg_locks where ${LOCK_ROW} and pid = $1";
const ELSEWHERE = "select 1 from pg_stat_activity where pid = $1";

if (process.env.PBI546_STARTS && isMainThread) {
  appendFileSync(process.env.PBI546_STARTS, `${JSON.stringify(process.argv)}\n`);
}

if (process.env.PBI546_HOLDS_ELSEWHERE === "1") {
  registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      if (url !== MAIN) return loaded;
      const source = String(loaded.source);
      if (!source.includes(ASKED)) throw new Error(`#546's stand-in for holds() doesn't fit src/worker/main.ts: it holds no ${JSON.stringify(ASKED)}`);
      return { ...loaded, source: source.replace(ASKED, () => ELSEWHERE) };
    },
  });
}
