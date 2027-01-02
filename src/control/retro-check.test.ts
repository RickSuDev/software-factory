// #1346: the check of a Retro's claim: what it is asked, what its lookups find, and how its replies are read.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AgentArgs, AgentResult } from "../agent/run.ts";
import { ISSUE_REFERENCE_RULE } from "../core/issue-refs.ts";
import {
  answerLookups, checkClaim, checkPrompt, codeOnce, EVIDENCE_MAX_CHARS, LOOKUP_LINE_CHARS, parseCheckReply, type CheckCode,
} from "./retro-check.ts";
import { FACTORY_STEP_NOTES, type RetroImprovement, type RetroRecord } from "./retro.ts";

const claim: RetroImprovement = { text: "Green broke a lint rule", kind: "mistake", stage: "Green", record: "green attempt 1 transcript", about: "code", part: "src/a.ts", lines: { from: 3, to: 9 } };
const records: RetroRecord[] = [
  { stage: "specify", record: "specify attempt 1 transcript", detail: "passed" },
  { stage: "green", record: "green attempt 1 transcript", detail: "failed. Its last message: all of it", whole: true },
];
const files = [{ path: "src/a.ts", text: "one\ntwo skip\r\nthree\n" }, { path: "src/b.ts", text: "skip" }];

describe("a check's reply", () => {
  test("is an answer with its evidence on one line and no credential in it", () => {
    const token = `ghs_${"A1b2".repeat(9)}`;
    assert.deepEqual(parseCheckReply(`Here: ${JSON.stringify({ verdict: "holds", evidence: `a\n## b ${token}` })}`), { verdict: "holds", evidence: "a ## b [removed]" });
    assert.deepEqual(parseCheckReply('{"verdict": "can\'t tell"}'), { verdict: "can't tell", evidence: "" });
    const long = parseCheckReply(JSON.stringify({ verdict: "wrong", evidence: "x".repeat(EVIDENCE_MAX_CHARS + 5) }));
    assert.equal(long && "evidence" in long && long.evidence.length, EVIDENCE_MAX_CHARS + 1);
  });

  test("or asks for lookups, a text search or a line range", () => {
    assert.deepEqual(parseCheckReply('{"lookups": [{"search": " a"}, {"path": "src/a.ts", "from": 9, "to": 2}]}'),
      { lookups: [{ search: " a" }, { path: "src/a.ts", from: 2, to: 9 }] });
  });

  test("and anything else isn't one", () => {
    for (const t of [
      "no", "{", "[]", "{}", '{"verdict": "maybe", "evidence": "x"}', '{"verdict": "holds"}', '{"verdict": "wrong", "evidence": " "}',
      '{"lookups": []}', '{"lookups": [{"search": " "}]}', '{"lookups": [{"search": "a"}, {"path": "a", "from": 0, "to": 2}]}', '{"lookups": [null]}',
    ]) assert.equal(parseCheckReply(t), null, t);
  });
});

describe("what lookups find", () => {
  test("a search gives each matching line with its path and number, or says nothing matched", () => {
    assert.match(answerLookups([{ search: "skip" }], files), /^The search for "skip" matched 2 lines:\n```\nsrc\/a\.ts:2: two skip\nsrc\/b\.ts:1: skip\n```$/);
    assert.equal(answerLookups([{ search: "Skip" }], files), 'The search for "Skip" matched nothing.');
  });

  test("a line range gives those lines, or says the file or the lines aren't there", () => {
    assert.match(answerLookups([{ path: "src/a.ts", from: 2, to: 50 }], files), /^Lines 2 to 3 of "src\/a\.ts", which has 3 lines:\n```\nsrc\/a\.ts:2: two skip\nsrc\/a\.ts:3: three\n```$/);
    assert.match(answerLookups([{ path: "src/a.ts", from: 4, to: 5 }], files), /There is no line 4 in "src\/a\.ts", which has 3 lines/);
    assert.match(answerLookups([{ path: "src/c.ts", from: 1, to: 5 }], files), /holds no text file "src\/c\.ts"/);
  });

  test("what one reply's lookups find stays within the limit, and says how much is left out", () => {
    const big = [{ path: "min.js", text: `x${"y".repeat(LOOKUP_LINE_CHARS * 2)}\n`.repeat(200) }];
    const got = answerLookups([{ search: "x" }, { search: "xy" }], big);
    assert.ok(got.length < 20_000 + 1000, String(got.length));
    const shown = got.split("\n").filter((l) => l.startsWith("min.js:")).length;
    const left = [...got.matchAll(/^(\d+) more lines aren't shown/gm)].map((m) => Number(m[1]));
    assert.equal(left.length, 2);
    assert.equal(shown + left[0] + left[1], 400);
  });

  test("one reply's first ten lookups are answered, and the rest are counted", () => {
    const ask = (n: number) => answerLookups(Array.from({ length: n }, (_, i) => ({ search: `none${i}` })), files);
    assert.equal(ask(10).match(/^The search for/gm)?.length, 10);
    assert.doesNotMatch(ask(10), /looked up/);
    assert.equal(ask(11), `${ask(10)}\n\nThe last lookup wasn't looked up, since one reply gets 10 at most.`);
    assert.match(ask(12), /The last 2 lookups weren't looked up, since one reply gets 10 at most\.$/);
  });
});

describe("the check's request", () => {
  test("holds the claim, the cited record apart from the others, the repo and what each lookup found", () => {
    const p = checkPrompt({ claim, title: "Checkout", repo: "acme/shop", records, answers: ["FIRST", "SECOND"] });
    for (const s of [claim.text, "src/a.ts, lines 3 to 9", "acme/shop", "What lookup 1 found there:\nFIRST", "What lookup 2 found there:\nSECOND", "one more time at most", "10 lookups at most, and 20,000 characters", ...FACTORY_STEP_NOTES, ISSUE_REFERENCE_RULE]) {
      assert.ok(p.includes(s), s);
    }
    assert.ok(p.indexOf("in full:") < p.indexOf("all of it") && p.indexOf("all of it") < p.indexOf("cut short:"));
    assert.equal(p.split("all of it").length, 2, "the cited record is given once");
    assert.ok(checkPrompt({ claim, title: "t", repo: "r", records, answers: ["", "", ""] }).includes("answer now"));
    assert.ok(checkPrompt({ claim, title: "t", repo: "r", records: [], answers: [] }).includes("no longer holds the record it cites"));
  });
});

describe("checking a claim", () => {
  const result = (text: string, ok = true): AgentResult => ({ ok, text, model: "m", tokensIn: 0, tokensOut: 0, costUsd: 0, usage: null, transcript: "", limit: null });
  function run(replies: AgentResult[], code: Partial<CheckCode> = {}) {
    const calls: AgentArgs[] = [];
    const read: string[] = [];
    const full: CheckCode = {
      newestCommit: async () => (read.push("newest"), `sha${read.length}`), files: async (repo, sha) => (read.push(`${repo}@${sha}`), files), ...code,
    };
    const done = checkClaim({
      agent: async (a) => (calls.push(a), replies[calls.length - 1]), code: full, claim, title: "t", repo: "acme/shop", records, model: "m", effort: "high",
    });
    return { done, calls, read };
  }
  const ask = result('{"lookups": [{"search": "skip"}]}');
  const holds = result('{"verdict": "holds", "evidence": "e"}');

  test("an answer at once reads no code, and each call has no tools and one turn", async () => {
    const r = run([holds]);
    assert.deepEqual(await r.done, { verdict: "holds", evidence: "e" });
    assert.deepEqual(r.read, []);
    assert.deepEqual([r.calls[0].mode, r.calls[0].maxTurns, r.calls[0].model, r.calls[0].effort], ["judge", 1, "m", "high"]);
  });

  test("lookups are answered three times from one commit, and a fourth ask counts as can't tell", async () => {
    const r = run([ask, ask, ask, holds]);
    assert.equal((await r.done).verdict, "holds");
    assert.deepEqual(r.read, ["newest", ...Array(3).fill("acme/shop@sha1")]);
    assert.ok(r.calls[3].prompt.includes("What lookup 3 found there"));
    const s = run([ask, ask, ask, ask, holds]);
    assert.equal((await s.done).verdict, "can't tell");
    assert.equal(s.calls.length, 4);
  });

  test("a failed call, an unreadable reply or code that can't be read throws", async () => {
    await assert.rejects(run([result("API Error", false)]).done, /API Error/);
    await assert.rejects(run([result("hm")]).done, /neither/);
    await assert.rejects(run([ask], { files: async () => { throw new Error("502"); } }).done, /502/);
  });

  test("codeOnce reads a commit's files once, and again after a read that failed", async () => {
    let reads = 0;
    const code = codeOnce({ newestCommit: async () => "s", files: async () => { if (reads++ === 0) throw new Error("502"); return files; } });
    await assert.rejects(code.files("r", "s"));
    await code.files("r", "s");
    await code.files("r", "s");
    assert.equal(reads, 2);
  });
});
