import assert from "node:assert/strict";
import { test } from "node:test";
import { line } from "./1525.ts";

test("the startup line says an attempt the factory closes keeps the usage its cell last reported (#1525)", () => {
  assert.match(line, /attempt the factory closes keeps the usage its cell last reported.*\(#1525\)$/);
});
