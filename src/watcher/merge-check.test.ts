import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fakeRepoHost } from "../adapters/fake.ts";
import type { RepoHost } from "../adapters/types.ts";
import { fakeClock } from "../clock.ts";
import type { RerunLedger } from "./ci-head.ts";
import { mergeCheck, mergeCheckBranch, mergeCheckChangeDetail, mergeCheckFinding, type MergeCheckInput } from "./merge-check.ts";
import { withoutNul } from "../adapters/types.ts";

const REPO = "acme/widgets";
const input: MergeCheckInput = { repo: REPO, prNumber: 57, headSha: "c0ffee1", base: { name: "main", sha: "b4se002" }, check: "merge-check" };

/** A fake host with the merge check's calls: commits hold what `holds` says, and GitHub merges as `mergeAs` says. */
function host(holds: Record<string, string[]> = {}, mergeAs: Record<string, string> = {}) {
  const h = fakeRepoHost();
  const merges = new Map<string, { baseSha: string; headSha: string }>();
  const asked: { branch: string; baseSha: string; headSha: string }[] = [];
  const deleted: string[] = [];
  const reruns: string[][] = [];
  const rerun = h.rerunChecksOnSha!.bind(h);
  Object.assign(h, {
    async holdsCommit(_repo: string, sha: string, ancestor: string) {
      return sha === ancestor || (holds[sha] ?? []).includes(ancestor);
    },
    async mergeIntoBranch(p: { branch: string; baseSha: string; headSha: string }) {
      asked.push({ branch: p.branch, baseSha: p.baseSha, headSha: p.headSha });
      const sha = mergeAs[`${p.headSha}>${p.baseSha}`];
      merges.set(sha, { baseSha: p.baseSha, headSha: p.headSha });
      h.branches.set(`${REPO}@${p.branch}`, [p.baseSha, sha]);
      return sha;
    },
    async branchMerge(_repo: string, branch: string) {
      const tip = h.branches.get(`${REPO}@${branch}`)?.at(-1);
      if (!tip) return null;
      return { sha: tip, baseSha: merges.get(tip)?.baseSha ?? null, headSha: merges.get(tip)?.headSha ?? null };
    },
    async deleteBranch(_repo: string, branch: string) {
      deleted.push(branch);
      h.branches.delete(`${REPO}@${branch}`);
    },
    async rerunChecksOnSha(repo: string, sha: string, checks: string[]) {
      reruns.push(checks);
      return rerun(repo, sha, checks);
    },
  } satisfies Partial<RepoHost>);
  const pushed = (sha: string, head: string, base: string) => {
    merges.set(sha, { baseSha: base, headSha: head });
    h.branches.set(`${REPO}@${mergeCheckBranch(57)}`, [base, sha]);
  };
  const report = (sha: string, conclusion: "success" | "failure" | "pending", completedAt?: string) =>
    h.ciChecks.set(`${REPO}@${sha}`, [{ name: "merge-check", conclusion, url: `https://ci/${sha}`, ...(completedAt ? { completedAt } : {}) }]);
  return { h, asked, deleted, reruns, pushed, report };
}

/** An in-memory rerun ledger. */
function ledger(): RerunLedger & { rows: Map<string, { checks: string[]; requestedAt: Date }> } {
  const rows = new Map<string, { checks: string[]; requestedAt: Date }>();
  return {
    rows,
    async get(sha) { return rows.get(sha) ?? null; },
    async claim(sha, checks, requestedAt) {
      if (rows.has(sha)) return false;
      rows.set(sha, { checks, requestedAt });
      return true;
    },
    async settle(sha, checks) { if (checks.length) rows.get(sha)!.checks = checks; else rows.delete(sha); },
  };
}

describe("mergeCheck (#1073)", () => {
  test("a head that holds the base's tip merges, and no merge is asked for", async () => {
    const t = host({ c0ffee1: ["b4se002"] });
    assert.deepEqual(await mergeCheck(t.h, input), { kind: "merge" });
    assert.deepEqual(t.asked, []);
  });

  test("a head that holds the base's tip deletes the branch an earlier check left before it merges", async () => {
    const t = host({ c0ffee1: ["b4se002"] });
    t.pushed("m3rg001", "c0ffee0", "b4se001");
    assert.deepEqual(await mergeCheck(t.h, input), { kind: "merge" });
    assert.deepEqual(t.asked, []);
    assert.deepEqual(t.deleted, ["merge-check/pr-57"]);
  });

  test("a head that holds the base's tip with no merge check branch deletes nothing", async () => {
    const t = host({ c0ffee1: ["b4se002"] });
    assert.deepEqual(await mergeCheck(t.h, input), { kind: "merge" });
    assert.deepEqual(t.deleted, []);
  });

  test("a host without the merge check's calls merges a PR behind its base as before", async () => {
    assert.deepEqual(await mergeCheck(fakeRepoHost(), input), { kind: "merge" });
  });

  test("a head behind the base has GitHub merge it into the tip on the PR's merge check branch, and waits", async () => {
    const t = host({}, { "c0ffee1>b4se002": "m3rg002" });
    assert.deepEqual(await mergeCheck(t.h, input), { kind: "wait" });
    assert.deepEqual(t.asked, [{ branch: "merge-check/pr-57", baseSha: "b4se002", headSha: "c0ffee1" }]);
  });

  test("a check still running on the merge of the current pair waits, and pushes no second merge", async () => {
    const t = host();
    t.pushed("m3rg002", "c0ffee1", "b4se002");
    t.report("m3rg002", "pending");
    assert.deepEqual(await mergeCheck(t.h, input), { kind: "wait" });
    assert.deepEqual(t.asked, []);
    assert.deepEqual(t.deleted, []);
  });

  test("a pass on the merge of the current pair merges, and keeps the branch for the poller to delete once GitHub merged the PR", async () => {
    const t = host();
    t.pushed("m3rg002", "c0ffee1", "b4se002");
    t.report("m3rg002", "success");
    assert.deepEqual(await mergeCheck(t.h, input), { kind: "merge", branch: "merge-check/pr-57" });
    assert.deepEqual(t.deleted, []);
    assert.deepEqual(await mergeCheck(t.h, input), { kind: "merge", branch: "merge-check/pr-57" }, "a later poll merges on the same pass");
    assert.deepEqual(t.asked, []);
  });

  test("a cancelled check has GitHub merge the pair again for a new run, and asks for no re-run", async () => {
    const t = host({}, { "c0ffee1>b4se002": "m3rg003" });
    t.pushed("m3rg002", "c0ffee1", "b4se002");
    t.h.ciChecks.set(`${REPO}@m3rg002`, [{ name: "merge-check", conclusion: "cancelled", url: "https://ci/m3rg002" }]);
    const reruns = ledger();
    assert.deepEqual(await mergeCheck(t.h, input, reruns), { kind: "wait" });
    assert.deepEqual(t.asked, [{ branch: "merge-check/pr-57", baseSha: "b4se002", headSha: "c0ffee1" }]);
    assert.deepEqual(t.reruns, []);
    assert.equal(reruns.rows.size, 0);
    assert.deepEqual(t.deleted, []);
  });

  test("a check GitHub doesn't list on the merge waits, and logs at each poll what it waits for", async (ctx) => {
    const t = host();
    t.pushed("m3rg002", "c0ffee1", "b4se002");
    const log = ctx.mock.method(console, "log", () => {});
    assert.deepEqual(await mergeCheck(t.h, input), { kind: "wait" });
    assert.deepEqual(await mergeCheck(t.h, input), { kind: "wait" });
    const lines = log.mock.calls.map((c) => String(c.arguments[0])).filter((l) => l.includes("m3rg002"));
    assert.equal(lines.length, 2);
    assert.ok(lines[0].includes("#57") && lines[0].includes('"merge-check"'));
    assert.deepEqual(t.asked, []);
  });

  test("a pass while the PR isn't ready to merge keeps the branch, so a later poll merges on it", async () => {
    const t = host();
    t.pushed("m3rg002", "c0ffee1", "b4se002");
    t.report("m3rg002", "success");
    assert.deepEqual(await mergeCheck(t.h, { ...input, ready: false }), { kind: "wait" });
    assert.deepEqual(t.deleted, []);
    assert.deepEqual(t.asked, []);
  });

  test("a pass for an older base or an older head doesn't count: the pair as it is now is merged instead", async () => {
    const t = host({}, { "c0ffee1>b4se003": "m3rg003", "c0ffee2>b4se002": "m3rg022" });
    t.pushed("m3rg002", "c0ffee1", "b4se002");
    t.report("m3rg002", "success");
    assert.deepEqual(await mergeCheck(t.h, { ...input, base: { name: "main", sha: "b4se003" } }), { kind: "wait" });
    t.pushed("m3rg002", "c0ffee1", "b4se002");
    assert.deepEqual(await mergeCheck(t.h, { ...input, headSha: "c0ffee2" }), { kind: "wait" });
    assert.deepEqual(t.asked.map((a) => `${a.headSha}>${a.baseSha}`), ["c0ffee1>b4se003", "c0ffee2>b4se002"]);
  });

  test("a first failure asks GitHub to re-run the check once, records it, and waits", async () => {
    const t = host();
    const l = ledger();
    t.pushed("m3rg002", "c0ffee1", "b4se002");
    t.report("m3rg002", "failure");
    assert.deepEqual(await mergeCheck(t.h, input, l), { kind: "wait" });
    assert.deepEqual(t.reruns, [["merge-check"]]);
    assert.ok(l.rows.has("m3rg002"));
    assert.deepEqual(t.deleted, []);
  });

  test("a failure on the re-run fails the check with its output, keeps the branch for the caller and asks for no second re-run", async () => {
    const t = host();
    t.pushed("m3rg002", "c0ffee1", "b4se002");
    t.report("m3rg002", "failure");
    t.h.reruns.push({ key: `${REPO}@m3rg002`, checks: ["merge-check"] });
    t.h.logs.set(`${REPO}@m3rg002:merge-check`, "Two steps match the Backlog watcher row");
    const v = await mergeCheck(t.h, input, ledger());
    assert.deepEqual(v, { kind: "failed", failure: { check: "merge-check", sha: "m3rg002", headSha: "c0ffee1", baseSha: "b4se002", base: "main", output: "Two steps match the Backlog watcher row" } });
    assert.deepEqual(t.reruns, []);
    assert.deepEqual(t.deleted, []);
  });

  test("a failure on the re-run keeps the branch, so each later poll reads the same failure and pushes no new merge", async () => {
    const t = host();
    const l = ledger();
    t.pushed("m3rg002", "c0ffee1", "b4se002");
    t.report("m3rg002", "failure");
    await mergeCheck(t.h, input, l);
    t.h.reruns.push({ key: `${REPO}@m3rg002`, checks: ["merge-check"] });
    t.report("m3rg002", "failure", new Date(Date.now() + 60_000).toISOString());
    for (let i = 0; i < 2; i++) assert.equal((await mergeCheck(t.h, input, l)).kind, "failed");
    assert.deepEqual(t.deleted, []);
    assert.deepEqual(t.asked, []);
    assert.deepEqual(t.reruns, [["merge-check"]]);
  });

  test("a re-run GitHub hasn't shown yet waits, until the deadline leaves the first failure standing", async () => {
    const t = host();
    const l = ledger();
    const clock = fakeClock(new Date("2026-12-24T10:00:00Z"));
    t.pushed("m3rg002", "c0ffee1", "b4se002");
    t.report("m3rg002", "failure", "2026-12-24T09:59:00Z");
    await l.claim("m3rg002", ["merge-check"], new Date("2026-12-24T10:00:00Z"));
    assert.deepEqual(await mergeCheck(t.h, input, l, clock), { kind: "wait" });
    await clock.advance(31 * 60_000);
    const v = await mergeCheck(t.h, input, l, clock);
    assert.equal(v.kind, "failed");
    assert.equal(v.kind === "failed" && v.failure.neverRerun, true);
    assert.deepEqual(t.reruns, []);
  });

  test("the finding names the check, its output, the PR's head and the base's tip", () => {
    const f = mergeCheckFinding({ check: "merge-check", sha: "m3rg002", headSha: "c0ffee1", baseSha: "b4se002", base: "main", output: "Two steps match\n" });
    for (const s of ['"merge-check"', "c0ffee1", "b4se002", '"main"', "Two steps match"]) assert.ok(f.includes(s), s);
  });

  test("each NUL in a check's output is U+FFFD, at its start, side by side and at its end, and nothing else changes", () => {
    assert.equal(withoutNul("\u0000one\u0000\u0000two\u0000"), "\uFFFDone\uFFFD\uFFFDtwo\uFFFD");
    assert.equal(withoutNul("✗ café: expected \\u0000 or \\0"), "✗ café: expected \\u0000 or \\0");
  });

  test("the send-back's cause and Green's finding hold the check's output with U+FFFD in place of each NUL", () => {
    const d = mergeCheckChangeDetail({ check: "merge-check", sha: "m3rg002", headSha: "c0ffee1", baseSha: "b4se002", base: "main", output: "Two steps match\u0000the row" });
    assert.equal(d.cause.output, "Two steps match\uFFFDthe row");
    assert.ok(d.findings[0]!.includes("Two steps match\uFFFDthe row"));
    assert.ok(!JSON.stringify(d).includes("\\u0000"));
  });
});
