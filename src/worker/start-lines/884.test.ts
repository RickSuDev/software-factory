// #884: the start line's text stands in 884.ts itself, and names every policy file a merge can change without a restart.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { POLICY_FILES } from "../cell-image.ts";
import * as startLine from "./884.ts";

test("the start line stands whole in its own file and names each policy file", () => {
  const line: unknown = startLine.line;
  assert.ok(typeof line === "string", "the line is text, not a function that takes it from elsewhere");
  assert.ok(readFileSync(join(import.meta.dirname, "884.ts"), "utf8").includes(line));
  assert.ok(line.endsWith("(#884)"));
  for (const f of POLICY_FILES) assert.ok(line.includes(f), f);
});
