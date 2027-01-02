import assert from "node:assert/strict";
import { test } from "node:test";
import { line } from "./1792.ts";

test("the startup line says the usage so far counts a finished response's real output (#1792)", () => {
  assert.match(line, /usage so far counts each finished response's real output tokens.*\(#1792\)$/);
});
