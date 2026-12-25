// Speeds up the timers of the separate cucumber run #1190's scenarios start, 10 times. It's loaded with node's
// --import, before cucumber-js loads, since cucumber-js keeps its own copy of setTimeout from the moment it loads, and
// times a step's limit with that copy. So a step limit of 60 seconds passes in 6 real ones, a limit of 2 seconds in
// 0.2, and a stand-in step that waits 8 seconds waits 0.8. Every limit and wait keeps its own number, so a timed-out
// step's message still names the limit in full, "within 60000 milliseconds".
import timers from "node:timers";
import { syncBuiltinESMExports } from "node:module";

export const SPEED_UP = 10;

const realTimeout = globalThis.setTimeout;
const realInterval = globalThis.setInterval;
const faster = (ms: unknown) => Math.max(0, Number(ms ?? 0) / SPEED_UP);

const st = function (this: unknown, fn: (...a: unknown[]) => void, ms?: number, ...rest: unknown[]) {
  return realTimeout.call(this, fn, faster(ms), ...rest);
} as unknown as typeof setTimeout;
const si = function (this: unknown, fn: (...a: unknown[]) => void, ms?: number, ...rest: unknown[]) {
  return realInterval.call(this, fn, faster(ms), ...rest);
} as unknown as typeof setInterval;

globalThis.setTimeout = st;
globalThis.setInterval = si;
timers.setTimeout = st;
timers.setInterval = si;
syncBuiltinESMExports();
