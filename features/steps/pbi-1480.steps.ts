// Step definitions for features/pbi-1480-red-passes-over-a-question-its-agent-answers.feature and
// features/pbi-1480-worker-says-how-red-reads-answered-questions.feature.
//
// The Red scenarios run #820's harness (pbi-820.steps.ts): the real cell engine, a fake shell that writes the report the
// Given describes, and the scripted agent, which ends each Red attempt with the scenario's message. The worker's scenario
// runs the worker's real main in a process of its own, as #1083's scenarios do, and reads its stdout.
import { Before, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { startLineSaid } from "./pbi-1487.steps.ts";
import { endsEachAttemptWith, question } from "./pbi-820.steps.ts";

type Mine = { message: string | null; started: string[] | null };
function mine(world: object): Mine {
  const w = world as { pbi1480?: Mine };
  w.pbi1480 ??= { message: null, started: null };
  return w.pbi1480;
}

// ---- Red's agent ----

Given("Red's agent ends each attempt with this message:", function (message: string) {
  mine(this).message = message;
  endsEachAttemptWith(this, message);
});

Then("the item's question holds that message whole", function () {
  const { message } = mine(this);
  assert.ok(message, "no step gave the agent's message");
  const body = question(this);
  assert.ok(body.includes(message), `the question doesn't hold the whole message:\n${body}`);
});

// ---- the worker's start lines ----

const repo = process.cwd();
const START_WORKER = join(repo, "features", "fixtures", "pbi-1083", "start-worker.ts");

Before({ tags: "@pbi-1480" }, function () {
  (this as { workerStart?: () => Promise<void> }).workerStart = () => new Promise((resolve) => {
    execFile(process.execPath, [START_WORKER, join(repo, "src", "worker", "main.ts")],
      { cwd: repo, env: { PATH: process.env.PATH, HOME: process.env.HOME }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 240_000 },
      (_e, stdout) => {
        mine(this).started = stdout.split("\n").filter((l) => l !== "");
        resolve();
      });
  });
});

/** Whether a line says that a question Red's agent answers itself right after asking it doesn't go to the owner. */
const saysAnsweredStays = (l: string) =>
  /\bquestion\b/i.test(l) && /\bRed's agent\b/.test(l) && /\banswers\b[^.;]*\bitself\b/i.test(l) && /\bright after\b/i.test(l)
  && /\b(?:doesn't|does not|never)\s+goe?s?\s+to\s+the\s+owner\b/i.test(l);

Then("exactly one line it prints as it starts says that a question Red's agent answers itself right after asking it doesn't go to the owner", function () {
  const { started } = mine(this);
  assert.ok(started?.length, "the worker printed no line as it started");
  const saying = started.filter(saysAnsweredStays);
  assert.equal(saying.length, 1, `the worker printed ${saying.length} lines saying so:\n${started.join("\n")}`);
  startLineSaid(this, saying[0]!);
});
