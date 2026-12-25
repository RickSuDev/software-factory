import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_STEP_LIMIT_MS } from "./step-limit.ts";

test("a step that sets no limit of its own gets 60 seconds, not cucumber's 5", () => {
  assert.equal(DEFAULT_STEP_LIMIT_MS, 60_000);
});
