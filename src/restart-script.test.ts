// #1324: `npm test` runs the restart script's own self-test, so a change that breaks the script fails CI.
import { test } from "node:test";
import { checkRestartScript, RESTART_SCRIPT } from "./restart-script.ts";

test("the restart script passes its self-test", async () => {
  await checkRestartScript(RESTART_SCRIPT);
});
