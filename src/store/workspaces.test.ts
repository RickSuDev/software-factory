import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSource, parseBoard } from "./workspaces.ts";

test("a board's address is an org's or a user's project, one of its views included (#447)", () => {
  assert.deepEqual(parseBoard("https://github.com/orgs/acme/projects/7"), { owner: { type: "org", login: "acme" }, number: 7 });
  assert.deepEqual(parseBoard(" https://github.com/users/olga/projects/3/views/2?layout=board "), { owner: { type: "user", login: "olga" }, number: 3 });
  for (const bad of ["", "https://github.com/acme/widgets", "https://github.com/orgs/acme/projects/", "https://github.com/orgs/acme/projects/0", "https://example.com/orgs/acme/projects/7", "http://github.com/orgs/acme/projects/7"]) {
    assert.equal(parseBoard(bad), null, bad);
  }
});

test("a PBI source is kept in one form, and one of no known kind is turned down (#447)", () => {
  assert.deepEqual(checkSource({ kind: "board", value: "https://github.com/orgs/acme/projects/7/views/1" }), { kind: "board", value: "https://github.com/orgs/acme/projects/7" });
  assert.deepEqual(checkSource({ kind: "label", value: " widgets " }), { kind: "label", value: "widgets" });
  assert.deepEqual(checkSource({ kind: "all", value: "ignored" }), { kind: "all", value: null });
  for (const bad of [undefined, null, {}, { kind: "repo" }, "all"]) assert.ok("message" in checkSource(bad), JSON.stringify(bad));
});
