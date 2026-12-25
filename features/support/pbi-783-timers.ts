// #783: the real sleeps and timers a run's steps start. A nested run that #783's @ac-4 steps start sets PBI783_TIMERS to
// a file, and every setTimeout or setInterval, global, node:timers' or node:timers/promises', that a step definition
// sets while a step runs is appended to it, one JSON line each, with the scenario and the step. A timer counts when
// the nearest caller past Node's internals and the suite's support code is a file under features/steps/. Other runs
// leave the clock alone.
import { AfterStep, BeforeStep } from "@cucumber/cucumber";
import { appendFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const RECORD = process.env.PBI783_TIMERS;
const STEPS = join(process.cwd(), "features", "steps") + sep;
const SUPPORT = join(process.cwd(), "features", "support") + sep;

let current: { scenario: string; step: string } | undefined;

function frameFile(line: string): string | undefined {
  const m = /\((.*?):\d+:\d+\)$/.exec(line) ?? /at (?:async )?(.*?):\d+:\d+$/.exec(line);
  if (!m) return undefined;
  return m[1].startsWith("file://") ? fileURLToPath(m[1]) : m[1];
}

function caller(): string | undefined {
  for (const line of (new Error().stack ?? "").split("\n").slice(1)) {
    const f = frameFile(line.trim());
    if (!f || f.startsWith("node:") || f.startsWith(SUPPORT) || f === "<anonymous>") continue;
    return f;
  }
  return undefined;
}

function wrap<F extends (...args: any[]) => unknown>(kind: string, original: F): F {
  const wrapped = function (this: unknown, ...args: unknown[]) {
    if (current) {
      const file = caller();
      if (file?.startsWith(STEPS)) {
        appendFileSync(RECORD!, `${JSON.stringify({ ...current, kind, ms: Number(args[kind === "sleep" ? 0 : 1] ?? 0), caller: file.slice(process.cwd().length + 1) })}\n`);
      }
    }
    return original.apply(this, args);
  };
  for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(original))) {
    if (k !== "length" && k !== "name" && k !== "prototype") Object.defineProperty(wrapped, k, d);
  }
  for (const s of Object.getOwnPropertySymbols(original)) Object.defineProperty(wrapped, s, Object.getOwnPropertyDescriptor(original, s)!);
  return wrapped as unknown as F;
}

if (RECORD) {
  const require = createRequire(import.meta.url);
  const timers = require("node:timers") as typeof import("node:timers");
  const promises = require("node:timers/promises") as typeof import("node:timers/promises");
  const st = wrap("setTimeout", globalThis.setTimeout);
  const si = wrap("setInterval", globalThis.setInterval);
  globalThis.setTimeout = st;
  globalThis.setInterval = si;
  timers.setTimeout = st;
  timers.setInterval = si;
  promises.setTimeout = wrap("sleep", promises.setTimeout);
  syncBuiltinESMExports();

  BeforeStep(function ({ pickle, pickleStep }) {
    current = { scenario: pickle.name, step: pickleStep.text };
  });
  AfterStep(function () {
    current = undefined;
  });
}
