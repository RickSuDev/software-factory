import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { personThreadWaits, type ReviewComment } from "./types.ts";

// Each comment is [thread, author], oldest first. A thread named "summary" is a review's summary.
const waits = (bot: string | null, ...list: [string, string][]) => personThreadWaits(
  list.map(([threadId, author]): ReviewComment => ({ threadId, author, body: "x", ...(threadId === "summary" ? { path: null, line: null } : { path: "a.ts", line: 1 }) })),
  ["Octo", "ricksu978"], bot);

describe("personThreadWaits (#1703)", () => {
  for (const [what, want, ...list] of [
    ["a trusted person's thread", true, ["a", "octo"]],
    ["no thread", false],
    ["a stranger's thread", false, ["a", "mallory"]],
    ["a stranger's thread a trusted person replied in", false, ["a", "mallory"], ["a", "octo"]],
    ["the factory's thread a trusted person replied in", false, ["a", "factory[bot]"], ["a", "octo"]],
    ["a thread address answered", false, ["a", "octo"], ["a", "factory[bot]"]],
    ["a thread answered, with a stranger's comment since", false, ["a", "octo"], ["a", "factory[bot]"], ["a", "mallory"]],
    ["a thread answered, with the person's reply since", true, ["a", "octo"], ["a", "factory[bot]"], ["a", "octo"]],
    ["a thread answered, with another trusted person's reply since", true, ["a", "octo"], ["a", "factory[bot]"], ["a", "ricksu978"]],
    ["an answered thread beside one that waits", true, ["a", "octo"], ["b", "octo"], ["a", "factory[bot]"]],
    ["a review's summary alone", false, ["summary", "octo"]],
  ] as [string, boolean, ...[string, string][]][]) {
    test(`${what}: ${want}`, () => assert.equal(waits("factory", ...list), want));
  }
});
