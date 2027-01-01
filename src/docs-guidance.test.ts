import { test } from "node:test";
import assert from "node:assert/strict";
import { docsGuidanceProblems } from "./docs-guidance.ts";

// It reads the folder the run starts in, which `npm test` makes the repo's root. #652's scenarios start it in a scratch folder.
test("the repo's guidance says that the docs move with the behaviour", () => {
  const problems = docsGuidanceProblems(process.cwd());
  assert.equal(problems.length, 0, problems.join("\n"));
});
