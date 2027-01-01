import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReviewComment } from "../adapters/types.ts";
import { answersIn, cameBack, declinedReply, fixedReply, missingNote, needsHumanReply, personQuestion, waitsForPerson } from "./thread-answers.ts";

const SHA = "a".repeat(40);
const thread = (...comments: [string, string][]): ReviewComment[] => comments.map(([author, body]) => ({ threadId: "T1", path: "a.ts", line: 3, author, body }));
const BOT = "factory[bot]";

describe("answersIn (#1637)", () => {
  const asked = new Set(["T1", "T2"]);

  test("tells a fix, a decline and a thread left for a person apart, and skips other threads", () => {
    const got = answersIn([{ threadId: "T1", fixed: true, commit: SHA, body: " It reads the table. " }, { threadId: "T2", needsPerson: true, body: "No fix passes." },
      { threadId: "T9", body: "spoofed" }], asked);
    assert.deepEqual([...got], [["T1", { kind: "fixed", text: "It reads the table.", commit: SHA }], ["T2", { kind: "person", text: "No fix passes." }]]);
  });

  test("the last line for a thread stands, and a blank line answers nothing", () => {
    const got = answersIn([{ threadId: "T1", fixed: true }, { threadId: "T1", body: "Out of scope." }, { threadId: "T1", body: "  " }], asked);
    assert.deepEqual(got.get("T1"), { kind: "declined", text: "Out of scope." });
  });

  test("a second fixed line takes what it lacks from the first", () => {
    const got = answersIn([{ threadId: "T1", fixed: true, commit: SHA, body: "  " }, { threadId: "T1", fixed: true, body: "Done." }], asked);
    assert.deepEqual(got.get("T1"), { kind: "fixed", text: "Done.", commit: SHA });
  });
});

describe("the replies (#1637)", () => {
  test("a fix links its commit, or the PR when the fix is its description", () => {
    assert.equal(fixedReply({ repo: "acme/app", prNumber: 7, commit: SHA, account: "Done." }), `✅ Fixed in [\`aaaaaaa\`](https://github.com/acme/app/commit/${SHA}).\n\nDone.`);
    assert.equal(fixedReply({ repo: "acme/app", prNumber: 7, commit: null, account: "Done." }), "✅ Fixed in [the PR's description](https://github.com/acme/app/pull/7).\n\nDone.");
  });

  test("an opening the addresser wrote itself stands once", () => {
    assert.equal(declinedReply("Out of scope."), "Not changing this.\n\nOut of scope.");
    assert.equal(declinedReply("Not changing this. Out of scope."), "Not changing this.\n\nOut of scope.");
    assert.equal(declinedReply("Not changing this."), "Not changing this.");
    assert.equal(needsHumanReply("### 🟥 Needs a human.\n\nNo fix passes."), "### 🟥 Needs a human.\n\nNo fix passes.");
  });
});

describe("cameBack (#1637)", () => {
  test("is set once a person comments after two of the factory's answers", () => {
    const twice: [string, string][] = [["octo", "a"], [BOT, "b"], ["octo", "c"], ["Factory[bot]", "d"]];
    assert.match(cameBack(thread(...twice, ["octo", "Still wrong."]), "factory")!, /answered this thread twice.*"Still wrong\."/);
    assert.equal(cameBack(thread(...twice), BOT), null, "the factory's answer is the last comment");
    assert.equal(cameBack(thread(["octo", "a"], [BOT, "b"], ["octo", "c"]), BOT), null, "one answer");
    assert.equal(cameBack(thread(...twice, ["octo", "e"]), null), null, "no trusted bot, so no answer is known as the factory's");
  });

  test("counts only the answers since a person was last asked", () => {
    const asked: [string, string][] = [["octo", "a"], [BOT, "b"], ["octo", "c"], [BOT, "d"], ["octo", "e"], [BOT, needsHumanReply("Twice.")]];
    assert.equal(cameBack(thread(...asked, ["octo", "Use the old rate."]), BOT), null);
    assert.ok(cameBack(thread(...asked, ["octo", "f"], [BOT, "g"], ["octo", "h"], [BOT, "i"], ["octo", "j"]), BOT));
  });
});

test("waitsForPerson gives the reason of a Needs a human reply only while it's the last comment, and only the factory's (#1637)", () => {
  assert.equal(waitsForPerson(thread(["octo", "a"], [BOT, needsHumanReply("No fix passes.")]), BOT), "No fix passes.");
  assert.equal(waitsForPerson(thread(["octo", "a"], [BOT, needsHumanReply("No fix passes.")], ["octo", "b"]), BOT), null);
  assert.equal(waitsForPerson(thread(["octo", "a"], ["octo", needsHumanReply("No fix passes.")]), BOT), null);
});

test("personQuestion names each thread with a link and its reason, and a failed CI (#1637)", () => {
  const t = { threadId: "T1", path: "a.ts", line: 3, body: "Why\nthis?", url: "https://github.com/acme/app/pull/7#r1", reason: "No fix passes." };
  const q = personQuestion({ repo: "acme/app", prNumber: 7, threads: [t, { ...t, threadId: "S1", path: null, line: null, url: undefined, body: "Split it" }], ciFailed: true });
  assert.ok(q.includes('- [`a.ts:3`](https://github.com/acme/app/pull/7#r1), "Why this?": No fix passes.'), q);
  assert.ok(q.includes('- A review\'s summary, "Split it": No fix passes.'), q);
  assert.match(q, /^2 review comments need a person on \[PR #7\]/);
  assert.match(q, /CI also failed/);
});

test("missingNote names each thread and what its line lacks (#1637)", () => {
  const t = { threadId: "T1", path: "a.ts", line: 3, body: "Why?" };
  const note = missingNote([{ thread: t, account: true, commit: false }, { thread: { ...t, threadId: "T2" }, account: false, commit: true }]);
  assert.match(note, /- `T1`, "Why\?": its account of what changed is missing\.\n- `T2`, "Why\?": no commit fixes it\./);
});
