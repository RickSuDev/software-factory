import { test } from "node:test";
import assert from "node:assert/strict";
import { itemData } from "./item-data.ts";

test("an item that isn't a red main's bug item gets only its title and tagged criteria (#996)", () => {
  assert.deepEqual(itemData({ title: "Totals", acceptanceCriteria: ["a", "b"] }), {
    title: "Totals", acceptanceCriteria: [{ tag: "@ac-1", text: "a" }, { tag: "@ac-2", text: "b" }],
  });
});

test("an empty list of failed checks adds nothing (#996)", () => {
  assert.deepEqual(itemData({ title: "T", acceptanceCriteria: ["a"], redMainChecks: [] }), { title: "T", acceptanceCriteria: [{ tag: "@ac-1", text: "a" }] });
});

test("a red main's bug item's data holds each failed check's name, URL and failing tests after its criteria (#996)", () => {
  const data = itemData({ title: "T", acceptanceCriteria: ["every check below passes"], redMainChecks: [
    { name: "test", url: "https://github.com/acme/widgets/runs/901", tests: ["parses the config"] },
    { name: "lint", url: "https://github.com/acme/widgets/runs/903", tests: [] },
  ] });
  assert.deepEqual(Object.keys(data), ["title", "acceptanceCriteria", "failedChecks"]);
  assert.deepEqual(data.failedChecks, [
    { name: "test", url: "https://github.com/acme/widgets/runs/901", failingTests: ["parses the config"] },
    { name: "lint", url: "https://github.com/acme/widgets/runs/903", failingTests: [] },
  ]);
});
