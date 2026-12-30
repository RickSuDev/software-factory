import assert from "node:assert/strict";
import { test } from "node:test";
import { readStartLines } from "../start-lines.ts";

test("the worker's startup lines say the rules section isn't held to a path no rule change can name (#857)", async () => {
  const given = (await readStartLines()).find((l) => l.file === "857.ts");
  assert.ok(given && "line" in given, "857.ts gives a startup line");
  assert.match(given.line, /^readiness: .*rules section isn't held to a path .*no rule change can name.*\(#857\)$/);
});
