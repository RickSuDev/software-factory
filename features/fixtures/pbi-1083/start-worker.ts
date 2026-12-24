// PBI 1083's scenarios start the worker through this script, in a process of its own, from a scratch copy of the repo:
// `node start-worker.ts <path to the copy's src/worker/main.ts>`. It calls the worker's real main with settings that
// pass no further than its start-up's settings check, so no board, repo host, database or Docker is reached, and its
// startup lines are printed to this process's stdout. Its last stderr line, `worker start: <outcome>`, says how far the
// start went: the settings check's message, when the worker went on starting past its startup lines.
import { pathToFileURL } from "node:url";

const [mainPath] = process.argv.slice(2);
const mod = await import(pathToFileURL(mainPath).href) as {
  main(env: Record<string, string>, egress: () => Promise<void>): Promise<unknown>;
};
let outcome: string;
try {
  await mod.main({ FACTORY_ENV: "pbi-1083-scenario" }, async () => {});
  outcome = "started";
} catch (e) {
  outcome = e instanceof Error ? e.message : String(e);
}
console.error(`worker start: ${outcome}`);
process.exit(0);
