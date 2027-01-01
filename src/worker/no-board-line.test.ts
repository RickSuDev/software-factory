import assert from "node:assert/strict";
import { test } from "node:test";
import { noBoardLine } from "./main.ts";

test("with no board, a test run's worker says it's a test run that takes no item, and asks for no board (#1647)", () => {
  const line = noBoardLine({ FACTORY_FLOAT_PORTS: "1" });
  assert.match(line, /\btest run\b.*\btakes no item\b/);
  assert.doesNotMatch(line, /config\/sources\.yml/);
});

test("with no board, a real start's worker says how to add one, whatever FACTORY_FLOAT_PORTS says but 1 (#1647)", () => {
  for (const env of [{}, { FACTORY_FLOAT_PORTS: "0" }, { FACTORY_FLOAT_PORTS: "" }]) {
    assert.equal(noBoardLine(env), "No backlog source is configured yet, so the factory takes no item. Add config/sources.yml and restart aspire run.");
  }
});
