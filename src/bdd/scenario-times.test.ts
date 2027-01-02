// #1636: the times file check. CI shares the scenarios out by the committed times file, and times measured anywhere but
// on CI's own machines share them out badly. This reads the file alone, so it still passes once GitHub has deleted the
// run's reports, and it can't tell whether the times match the run the file names.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { CI_RUN, ciRunOf, TIMES_FILE } from "./shares.ts";

test("the committed times file names the CI run its times came from", () => {
  assert.ok(
    ciRunOf(join(import.meta.dirname, "..", "..", TIMES_FILE)),
    `${TIMES_FILE} names no GitHub Actions run of RickSuDev/software-factory under "${CI_RUN}". Its times must come from a CI run: scripts/scenario-times.ts writes them, with the run's URL, from that run's reports.`,
  );
});
