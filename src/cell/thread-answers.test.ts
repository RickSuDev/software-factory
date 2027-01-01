import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReviewComment } from "../adapters/types.ts";
import { answeredThreads, answersAbout, answersIn, asksAboutThreads, cameBack, declinedReply, fixedReply, missingNote, needsHumanReply, personQuestion, waitsForPerson } from "./thread-answers.ts";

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
  test("a fix links its commit, or the PR when the fix is its description, or says the commit isn't known", () => {
    assert.equal(fixedReply({ repo: "acme/app", prNumber: 7, fix: { commit: SHA }, account: "Done." }), `✅ Fixed in [\`aaaaaaa\`](https://github.com/acme/app/commit/${SHA}).\n\nDone.`);
    assert.equal(fixedReply({ repo: "acme/app", prNumber: 7, fix: "description", account: "Done." }), "✅ Fixed in [the PR's description](https://github.com/acme/app/pull/7).\n\nDone.");
    assert.equal(fixedReply({ repo: "acme/app", prNumber: 7, fix: "unknown", account: "Done." }),
      "✅ Fixed in [this PR's commits](https://github.com/acme/app/pull/7/commits). The PR addresser didn't say which of them holds the fix.\n\nDone.");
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

describe("answeredThreads (#1637)", () => {
  const URL = "https://github.com/acme/app/pull/7#discussion_r12";
  const replied = "2026-12-20T10:00:00Z";
  const waits = (over: Partial<ReviewComment> = {}) => thread(["octo", "Why?"], [BOT, needsHumanReply("No fix passes.")])
    .map((c, i) => ({ ...c, url: i ? `${URL}9` : URL, createdAt: i ? replied : "2026-12-20T09:00:00Z", ...over }));
  const ask = (t: ReviewComment) => personQuestion({ repo: "acme/app", prNumber: 7, threads: [{ ...t, reason: "No fix passes." }] });
  const q = (question: string, at = "2026-12-20T11:00:00Z", answer = "Use the old rate.") => ({ question, answer, at });
  const ids = (list: ReviewComment[], ...questions: ReturnType<typeof q>[]) => answeredThreads(list, BOT, questions).map((a) => [a.threadId, a.answer]);

  test("gives a thread the newest answer given after its last reply, to a question that names it", () => {
    const asked = ask(waits()[0]!);
    assert.deepEqual(answeredThreads(waits(), BOT, [q(asked)]), [{ threadId: "T1", ...q(asked) }]);
    assert.deepEqual(ids(waits(), q(asked), q(asked, "2026-12-20T12:00:00Z", "Newer."), q("Which?", "2026-12-20T13:00:00Z")), [["T1", "Newer."]]);
    assert.deepEqual(ids(waits(), q(asked, "2026-12-20T09:30:00Z")), [], "answered before the reply, so the reply is a new one");
    assert.deepEqual(ids(waits(), q("Which total?")), [], "a question about something else");
    assert.deepEqual(ids(waits()), []);
  });

  test("knows the thread by its link when its line moved, and not by a longer link or one a reason quotes", () => {
    const asked = ask(waits()[0]!);
    assert.deepEqual(ids(waits({ line: null }), q(asked)), [["T1", "Use the old rate."]]);
    assert.deepEqual(ids(waits(), q(ask({ ...waits()[0]!, url: `${URL}3` }))), []);
    assert.deepEqual(ids(waits(), q(`- [\`b.ts\`](${URL}3), "Why?": As [the other](${URL}) says.`)), []);
  });

  test("knows a thread with no link or times by its place and text, and leaves out one never left for a person", () => {
    const bare = thread(["octo", "Why?"], [BOT, needsHumanReply("No fix passes.")]);
    assert.deepEqual(ids(bare, q(ask(bare[0]!))), [["T1", "Use the old rate."]]);
    assert.deepEqual(ids(bare, q(ask({ ...bare[0]!, body: "Why not?" }))), []);
    assert.deepEqual(ids(thread(["octo", "Why?"], [BOT, "Done."]), q(ask(bare[0]!))), []);
  });
});

describe("answersAbout (#1637)", () => {
  const url = "https://github.com/acme/app/pull/7#discussion_r12";
  const finding = { threadId: "F1", path: "a.ts", line: 3, body: "Rename it.", url };
  const inSummary = { threadId: "summary-1-1", path: "a.ts", line: 90, body: "Charged twice." };
  const ask = (...threads: Parameters<typeof personQuestion>[0]["threads"][number][]) => personQuestion({ repo: "acme/app", prNumber: 7, threads });
  const q = (question: string, at: string) => ({ question, answer: at, at });
  const about = (t: Parameters<typeof answersAbout>[0][number], ...questions: ReturnType<typeof q>[]) => answersAbout([t], questions).map((a) => a.at);

  test("gives the newest answer to a question that names the thread, once for several threads", () => {
    const old = q(ask({ ...finding, reason: "r" }), "2026-12-20T11:00:00Z");
    const other = { ...finding, threadId: "F2", url: `${url}3` };
    const both = q(ask({ ...finding, reason: "r" }, { ...other, reason: "r" }), "2026-12-20T12:00:00Z");
    assert.deepEqual(answersAbout([finding, other], [old, both]), [both]);
    assert.deepEqual(about(other, old), [], "a linked thread on the same file is another finding");
  });

  test("a finding only a summary held is matched by its file, since the next review words it anew, and a named thread's answer comes first", () => {
    const summary = q(ask({ ...inSummary, reason: "r" }), "2026-12-20T12:00:00Z");
    assert.deepEqual(about({ ...finding, body: "Refunds are charged two times." }, summary), [summary.at]);
    assert.deepEqual(about({ ...finding, path: "a.tsx" }, summary), []);
    assert.deepEqual(about(finding, summary, q(ask({ ...finding, reason: "r" }), "2026-12-20T11:00:00Z")), ["2026-12-20T11:00:00Z"]);
  });

  test("asksAboutThreads knows the question for one thread and for several, on that PR only", () => {
    for (const body of [ask({ ...finding, reason: "r" }), ask({ ...finding, reason: "r" }, { ...inSummary, reason: "r" })]) {
      assert.ok(asksAboutThreads(body, "acme/app", 7));
      assert.ok(!asksAboutThreads(body, "acme/app", 77));
    }
    assert.ok(!asksAboutThreads("Which total?", "acme/app", 7));
  });
});

test("missingNote names each thread and what its line lacks (#1637)", () => {
  const t = { threadId: "T1", path: "a.ts", line: 3, body: "Why?" };
  const note = missingNote([{ thread: t, account: true, commit: null }, { thread: { ...t, threadId: "T2" }, account: false, commit: "none" },
    { thread: { ...t, threadId: "T3" }, account: false, commit: "unknown" }]);
  assert.match(note, /- `T1`, "Why\?": its account of what changed is missing\.\n- `T2`, "Why\?": no commit fixes it\.\n- `T3`, "Why\?": its line doesn't name a commit on this branch that fixes it\./);
});
