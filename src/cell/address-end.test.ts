import assert from "node:assert/strict";
import { test } from "node:test";
import { ADDRESS_DONE, addressEnd, addressUnfinished } from "./address-end.ts";

const r = (text: string, more: { ok?: boolean; lastMessage?: string; deniedTools?: { tool: string; input: Record<string, unknown> }[] } = {}) =>
  ({ ok: true, text, ...more });

test("an agent whose last line is the completion result finished", () => {
  assert.deepEqual(addressEnd(r(`Fixed the total.\n${ADDRESS_DONE}\n`)), { finished: true, deniedTools: [] });
});

test("an agent that waits for instructions didn't finish, and its last message is the reason", () => {
  assert.deepEqual(addressEnd(r("Waiting for instructions.", { lastMessage: "Waiting for instructions." })),
    { finished: false, deniedTools: [], failureReason: "Waiting for instructions." });
});

test("the completion result in the middle of the message isn't the end", () => {
  assert.equal(addressEnd(r(`Fixed.\n${ADDRESS_DONE}\nbut I'm not finished yet.`)).finished, false);
});

test("a call that didn't succeed didn't finish, even with the completion result, and its last message is the reason", () => {
  const e = addressEnd(r("Reached maximum number of turns (40)", { ok: false, lastMessage: "Now updating the tax table lookup." }));
  assert.equal(e.finished, false);
  assert.equal(e.failureReason, "Now updating the tax table lookup.");
});

test("an empty last message didn't finish, and says so as its reason", () => {
  const e = addressEnd(r(""));
  assert.equal(e.finished, false);
  assert.match(e.failureReason!, /empty/);
});

test("the denied tool calls come through, and the finding names each with the reason", () => {
  const denied = [{ tool: "Read", input: { file_path: "/tmp/outside-the-repo/secret.txt" } }];
  const e = addressEnd(r("I can't read that file, so I'm stopping.", { deniedTools: denied }));
  assert.deepEqual(e.deniedTools, denied);
  const f = addressUnfinished(e);
  assert.match(f, new RegExp(ADDRESS_DONE));
  assert.match(f, /I can't read that file, so I'm stopping\./);
  assert.match(f, /\/tmp\/outside-the-repo\/secret\.txt/);
});
