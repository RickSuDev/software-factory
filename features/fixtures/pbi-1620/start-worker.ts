// #1620's scenarios start the worker through this script, in a process of its own, as the worker resource starts it:
// src/worker/main.ts's real main, on this process's environment. The step that runs it holds the worker lock, so the
// worker does all that its start does, then stands by: it sets up no proxy, builds no cell image and ticks nothing. Then
// it's stopped. The last stderr line, `worker start: <outcome>`, says how the start went.
import { main } from "../../../src/worker/main.ts";

let outcome: string;
try {
  const worker = await main(process.env, async () => {
    throw new Error("the worker took the worker lock, which the step should hold");
  });
  await worker.stop();
  outcome = "started";
} catch (e) {
  outcome = e instanceof Error ? e.message : String(e);
}
console.error(`worker start: ${outcome}`);
process.exit(0);
