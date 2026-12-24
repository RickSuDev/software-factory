// The settings #819's scenarios give the unit test "an event stream to the API closes when the browser leaves", in
// src/bff/app.test.ts, and the record that test writes for them to read.
//
// A scenario runs that one test in a process of its own, with these in its environment:
//
// - PBI819_API_START_AFTER_MS: how long the stand-in API waits, after the call comes, before it starts its answer to
//   the event stream. Unset means it answers straight away, as it does today.
// - PBI819_API_END_AFTER_MS: when set, the stand-in API ends the stream this long after its answer starts.
// - PBI819_BFF_CLOSE_AFTER_MS: when set, the test's BFF closes its event stream to the API this long after the API's
//   answer starts, standing in for a BFF that gives up on the stream before the browser leaves.
// - PBI819_RECORD: a file the test writes, as JSON, once it has run, whether it passes or fails: a `StreamRecord`.
//
// With none of them set the test runs as it always has.
import type { ApiStream } from "./pbi-289-api.ts";

export type StreamTestSettings = {
  apiStartAfterMs?: number;
  apiEndAfterMs?: number;
  bffCloseAfterMs?: number;
  recordFile?: string;
};

/** What the test saw: every stream the stand-in API held for it, and when the browser left (epoch milliseconds), if
 * the test got that far. */
export type StreamRecord = { streams: ApiStream[]; leftAt?: number };

/** The settings in `env`. */
export function streamTestSettings(_env: NodeJS.ProcessEnv = process.env): StreamTestSettings {
  return {};
}

/** Writes `record` to the settings' record file, when they name one. */
export function writeStreamRecord(_settings: StreamTestSettings, _record: StreamRecord): void {}
