// Preloaded through NODE_OPTIONS into every node process of the @local scenario of
// features/pbi-695-nested-run-coordinator-hang.feature, in its cell. In each nested cucumber-js coordinator, one a step
// started with its message report somewhere other than the run's own reports/bdd.ndjson, it logs to PBI695_CELL_LOG
// the coordinator's pid, feature files and tags as it starts, and, when it ends of itself, whether its report holds a
// `testRunFinished`. A coordinator that is killed logs no end.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { isMainThread } from "node:worker_threads";

const LOG = process.env.PBI695_CELL_LOG;
const args = process.argv.slice(2);
const report = args.find((a) => a.startsWith("message:"))?.slice("message:".length);

if (LOG && isMainThread && /cucumber\.js$/.test(process.argv[1] ?? "") && report && report !== "reports/bdd.ndjson") {
  const at = args.indexOf("--tags");
  const files = args.filter((a) => a.endsWith(".feature"));
  appendFileSync(LOG, `${JSON.stringify({ pid: process.pid, files, tags: at >= 0 ? args[at + 1] : undefined, at: Date.now() })}\n`);
  process.on("exit", () => {
    const finished = existsSync(report) && readFileSync(report, "utf8").includes('"testRunFinished"');
    appendFileSync(LOG, `${JSON.stringify({ pid: process.pid, exited: true, finished, at: Date.now() })}\n`);
  });
}
