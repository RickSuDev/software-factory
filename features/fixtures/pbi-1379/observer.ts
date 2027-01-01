// #1379: what a nested run of features/steps/pbi-1379.steps.ts really ran. The step file puts this module in the run's
// NODE_OPTIONS as an --import, so every Node process under the run loads it first, and it appends what it sees, one JSON
// line each (Note below), to the file OBSERVE_LOG names. Its settings don't start with "PBI", since #1210's steps take
// such settings out of the runs they start.
// - "file": a `*.test.ts` file a process loaded, with the npm script the process belongs to, if any.
// - "test": a unit test that ran, by its name with those of the tests and suites around it, and whether it passed. A
//   test a name filter leaves out never runs, so it gives no line.
// - "npm": an npm command that ended, with its arguments and its exit code.
//
// Two settings change the run:
// - OBSERVE_FAIL_FILE: a `*.test.ts` file's path from its project's root. The file's code is replaced, as it loads, by
//   one test that fails.
// - OBSERVE_HUNG: a file a stand-in command makes to say it will never end. A timer of 1 to 10 minutes, as a command's
//   time limit is, then fires at once, so the scenario doesn't wait the limit out. Without the file the timer keeps
//   its own time.
import { appendFileSync, existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { isMainThread } from "node:worker_threads";

export type Note =
  | { kind: "file"; at: number; file: string; script?: string; command?: string }
  | { kind: "test"; at: number; file: string; names: string[]; passed: boolean }
  | { kind: "npm"; at: number; args: string[]; code: number };

const log = process.env.OBSERVE_LOG;
const entry = process.argv[1] ?? "";

function note(n: Note): void {
  if (log) appendFileSync(log, `${JSON.stringify(n)}\n`);
}

if (log) {
  const failing = process.env.OBSERVE_FAIL_FILE;
  registerHooks({
    load(url, context, nextLoad) {
      if (!url.startsWith("file:") || !/\.test\.ts(?:$|\?)/.test(url)) return nextLoad(url, context);
      const file = fileURLToPath(url);
      note({ kind: "file", at: Date.now(), file, script: process.env.npm_lifecycle_event, command: process.env.npm_lifecycle_script });
      const loaded = nextLoad(url, context);
      if (!failing || !file.endsWith(`/${failing}`)) return loaded;
      return { ...loaded, source: 'import { test } from "node:test";\ntest("the probe fails, as the scenario planned", () => { throw new Error("made to fail"); });\n' };
    },
  });
  // Only a process `node --test` started for one test file: node:test's hooks would make any other process a test run.
  if (isMainThread && process.env.NODE_TEST_CONTEXT && entry.endsWith(".test.ts")) {
    process.getBuiltinModule("node:test").afterEach((t) => {
      const c = t as unknown as { name: string; fullName: string; passed: boolean };
      note({ kind: "test", at: Date.now(), file: entry, names: c.fullName.split(" > "), passed: c.passed });
    });
  }
  if (isMainThread && /(?:^|\/)npm(?:-cli\.js)?$/.test(entry)) {
    process.on("exit", (code) => note({ kind: "npm", at: Date.now(), args: process.argv.slice(2), code }));
  }
}

const hung = process.env.OBSERVE_HUNG;
if (hung) {
  const realTimeout = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const polls = new Map<unknown, NodeJS.Timeout>();
  const stopPoll = (timer: unknown) => {
    clearInterval(polls.get(timer));
    polls.delete(timer);
  };
  const early = (fn: (...a: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
    if (!(Number(ms) >= 60_000 && Number(ms) <= 600_000)) return realTimeout(fn, ms, ...rest);
    const timer = realTimeout(() => {
      stopPoll(timer);
      fn(...rest);
    }, ms);
    const poll = setInterval(() => {
      if (!existsSync(hung)) return;
      stopPoll(timer);
      realClear(timer);
      fn(...rest);
    }, 100);
    poll.unref();
    polls.set(timer, poll);
    return timer;
  };
  Object.defineProperties(early, Object.getOwnPropertyDescriptors(realTimeout));
  globalThis.setTimeout = early as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((timer?: NodeJS.Timeout) => {
    stopPoll(timer);
    realClear(timer);
  }) as typeof clearTimeout;
}
