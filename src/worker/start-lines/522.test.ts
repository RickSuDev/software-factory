import assert from "node:assert/strict";
import { test } from "node:test";
import { line } from "./522.ts";

test("the startup line says a stopped or failed Green attempt hands its findings on (#522)", () => {
  assert.match(line, /stopped or fails hands its test runs' output and last progress notes on to the next one \(#522\)$/);
});
