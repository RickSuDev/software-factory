// #1168: no module under src/ makes its own GitHub API client; each takes its client from the tracker's module.
// The test reads the `src/` folder this file sits in, so a scratch copy of src/ is checked by running the copy's file.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { ownClients } from "./own-clients.ts";

test("no module under src/ makes its own GitHub API client", () => {
  const found = ownClients(join(import.meta.dirname, "..", ".."));
  assert.deepEqual(found, [], `these modules make their own GitHub API client; take it from src/adapters/github/rate-limit.ts instead:\n${found.join("\n")}`);
});
