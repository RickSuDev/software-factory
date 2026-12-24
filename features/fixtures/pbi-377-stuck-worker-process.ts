// A worker process whose worker never comes up, as one whose start is stuck on a database that stopped answering, for
// src/worker/main.test.ts: runProcess must still exit on SIGTERM, after its stop limit. It needs no database.
import { runProcess } from "../../src/worker/main.ts";

runProcess(() => new Promise(() => {}), Number(process.env.STOP_WAIT_MS));
process.send?.("ready");
