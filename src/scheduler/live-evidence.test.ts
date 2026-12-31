import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type pg from "pg";
import { RateLimited } from "../adapters/github/rate-limit.ts";
import type { RepoHost } from "../adapters/types.ts";
import { safeMentions } from "../core/mentions.ts";
import {
  checkLiveEvidence, describeCheck, evidenceOfPr, isFactoryRepo, LIVE_EVIDENCE_REREAD_MS, liveEvidenceMemo, liveEvidenceSection, parseLiveEvidence,
  type LiveEvidenceMemo, type RunningFactory,
} from "./live-evidence.ts";

const body = (section: string) => `## Problem\n\nIt asked.\n\n## Live evidence\n\n${section}\n\n## Review focus\n\nThe \`x\` file.`;

describe("liveEvidenceSection", () => {
  test("null when the body has no Live evidence heading", () => {
    assert.equal(liveEvidenceSection("## Problem\n\nIt asked."), null);
  });

  test("the text under the heading, up to the next heading of its level", () => {
    assert.equal(liveEvidenceSection(body("The worker prints `a`.\n\n### Detail\n\nmore")), "The worker prints `a`.\n\n### Detail\n\nmore");
  });
});

describe("parseLiveEvidence", () => {
  test("a log line is the first text in backticks", () => {
    assert.deepEqual(parseLiveEvidence(body("The worker prints the log line `outbox drained 0 rows`.")), { kind: "log", line: "outbox drained 0 rows" });
  });

  test("a route is `GET /route`, then what its answer holds", () => {
    assert.deepEqual(parseLiveEvidence(body("`GET /api/floor` answers with a body that holds `liveEvidence`.")),
      { kind: "route", route: "/api/floor", holds: "liveEvidence" });
  });

  test("a section naming nothing in backticks names no evidence", () => {
    assert.equal(parseLiveEvidence(body("None: this change shows nothing at run time.")), null);
  });

  test("a route with nothing said of its answer names no evidence", () => {
    assert.equal(parseLiveEvidence(body("`GET /api/floor` answers.")), null);
  });

  test("text in backticks outside the section doesn't count", () => {
    assert.equal(parseLiveEvidence(body("None.")), null);
  });

  test("the factory's trailer ends the section, so the policy it names isn't the log line", () => {
    const trailer = "\n\nRefs #482\n\nReviewed against [`.factory/pr-review.md`](https://github.com/a/b/blob/c/.factory/pr-review.md).";
    assert.equal(parseLiveEvidence(body(`None.${trailer}`)), null);
    assert.equal(parseLiveEvidence("## Live evidence\n\nNone.\n\nRefs #482\n\nReviewed against the factory's default `pr-review.md`."), null);
    assert.deepEqual(parseLiveEvidence(body(`The worker prints \`a b\`.${trailer}`)), { kind: "log", line: "a b" });
  });

  test("a span on a line of its own is the log line, ahead of code the prose names", () => {
    assert.deepEqual(parseLiveEvidence(body("The `check` pass logs. It prints:\n\n`checked 3 items`")), { kind: "log", line: "checked 3 items" });
  });

  test("a bare tag the factory puts in code as it posts the body changes nothing the section names (#1560)", () => {
    const route = { kind: "route", route: "/api/floor", holds: "liveEvidence" };
    const log = { kind: "log", line: "checked 3 items" };
    for (const [section, named] of [
      ["This changes only the @local scenarios.", null],
      ["This changes only the scenarios tagged:\n\n@local", null],
      ["`GET /api/floor`, which @db scenarios cover, answers with a body that holds `liveEvidence`.", route],
      ["`GET /api/floor` answers the @db scenarios.", null],
      ["For @acme/core-team, the worker prints `checked 3 items`.", log],
      ["@regression\n\nThe worker prints:\n\n`checked 3 items`", log],
    ] as const) {
      const posted = safeMentions(body(section));
      assert.notEqual(posted, body(section));
      assert.deepEqual(parseLiveEvidence(body(section)), named, section);
      assert.deepEqual(parseLiveEvidence(posted), named, section);
    }
  });

  test("a log line that holds a tag among other words is still read", () => {
    assert.deepEqual(parseLiveEvidence(body("The worker prints `ran the @local scenarios`.")), { kind: "log", line: "ran the @local scenarios" });
  });

  test("no section names no evidence", () => {
    assert.equal(parseLiveEvidence("## Problem\n\nThe `x` file."), null);
  });
});

describe("describeCheck", () => {
  test("names the line or the route and what its answer holds", () => {
    assert.match(describeCheck({ kind: "log", line: "a b" }), /worker log line `a b`/);
    assert.match(describeCheck({ kind: "route", route: "/r", holds: "h" }), /`GET \/r`.*`h`/);
  });
});

describe("isFactoryRepo", () => {
  test("only the repo the running factory runs, in any case, and none when it isn't known", () => {
    assert.equal(isFactoryRepo({ repo: "Acme/Factory" }, "acme/factory"), true);
    assert.equal(isFactoryRepo({ repo: "acme/factory" }, "acme/widgets"), false);
    assert.equal(isFactoryRepo({ repo: null }, "acme/factory"), false);
    assert.equal(isFactoryRepo(undefined, "acme/factory"), false);
  });
});

describe("checkLiveEvidence's GitHub reads", () => {
  const row = {
    item_id: "i1", run_id: "r1", merge_sha: "m3rge01", repo_url: "https://github.com/acme/factory", source_id: "s1", external_id: "482",
    live_evidence: { kind: "log", line: "never printed" }, live_evidence_since: null, live_evidence_overdue: null,
  };
  const setup = (after: string[]) => {
    const calls: string[] = [];
    const pool = { query: async (sql: string) => ({ rows: /^\s*select/i.test(sql) ? [row] : [] }) } as unknown as pg.Pool;
    const repoHost = {
      commitsAfter: async () => { calls.push("compare"); return after; },
      readFile: async () => { calls.push("readFile config.yml"); return "live_evidence_hours: 24\n"; },
    } as unknown as RepoHost;
    const factory: RunningFactory = {
      repo: "acme/factory",
      commit: async () => ({ sha: "n3wer01", since: new Date("2026-12-20T00:00:00Z") }),
      workerOutput: async () => ({ startedAt: new Date("2026-12-20T00:00:00Z"), lines: [] }),
      answer: async () => ({ status: 0, body: "" }),
    };
    return { calls, deps: (now: Date, memo?: LiveEvidenceMemo) => ({ pool, repoHost, backlogFor: () => ({}) as never, now, factory, ...(memo ? { memo } : {}) }) };
  };

  test("with a memo, asks GitHub once whether the running commit contains the merge and once for the hours, over many ticks", async () => {
    const { calls, deps } = setup(["n3wer01"]);
    const memo = liveEvidenceMemo();
    for (let t = 0; t < 4; t++) await checkLiveEvidence(deps(new Date(Date.parse("2026-12-20T01:00:00Z") + t * 15_000), memo));
    assert.deepEqual(calls, ["compare", "readFile config.yml"]);
    // Long after, the hours are read again, but a commit that contains the merge always does.
    await checkLiveEvidence(deps(new Date(Date.parse("2026-12-20T01:00:00Z") + LIVE_EVIDENCE_REREAD_MS), memo));
    assert.deepEqual(calls, ["compare", "readFile config.yml", "readFile config.yml"]);
  });

  test("asks again whether a running commit contains the merge once a no is LIVE_EVIDENCE_REREAD_MS old", async () => {
    const { calls, deps } = setup([]);
    const memo = liveEvidenceMemo();
    const at = Date.parse("2026-12-20T01:00:00Z");
    await checkLiveEvidence(deps(new Date(at), memo));
    await checkLiveEvidence(deps(new Date(at + 15_000), memo));
    assert.deepEqual(calls, ["compare"]);
    await checkLiveEvidence(deps(new Date(at + LIVE_EVIDENCE_REREAD_MS), memo));
    assert.deepEqual(calls, ["compare", "compare"]);
  });
});

describe("checkLiveEvidence reads the merged PR's body with the current parser (PBI 1034)", () => {
  const kept = { kind: "log", line: "outbox started" };
  const prBody = "## Live evidence\n\nOnce the outbox empties, the worker prints `outbox drained 0 rows` in its output.";
  const setup = (o: { body?: string; prNumber?: number | null; mergeViewFails?: boolean; evidence?: object } = {}) => {
    const row = {
      item_id: "i1", run_id: "r1", merge_sha: "m3rge01", repo_url: "https://github.com/acme/factory", source_id: "s1", external_id: "482",
      pr_number: o.prNumber === undefined ? 57 : o.prNumber, live_evidence: o.evidence ?? kept,
      live_evidence_since: new Date("2026-12-18T09:00:00Z"), live_evidence_overdue: null,
    };
    const calls: string[] = [];
    const writes: { sql: string; params: unknown[] }[] = [];
    const pool = {
      query: async (sql: string, params: unknown[] = []) => {
        if (/^\s*select/i.test(sql)) return { rows: [row] };
        writes.push({ sql, params });
        return { rows: [] };
      },
    } as unknown as pg.Pool;
    const repoHost = {
      commitsAfter: async () => ["n3wer01"],
      readFile: async () => "live_evidence_hours: 24\n",
      mergeView: async (_repo: string, n: number) => {
        calls.push(`mergeView ${n}`);
        if (o.mergeViewFails) throw new Error("GitHub is down");
        return { body: o.body ?? prBody };
      },
    } as unknown as RepoHost;
    const factory: RunningFactory = {
      repo: "acme/factory",
      commit: async () => ({ sha: "n3wer01", since: new Date("2026-12-18T09:00:00Z") }),
      workerOutput: async () => ({ startedAt: new Date("2026-12-18T09:00:00Z"), lines: [] }),
      answer: async () => ({ status: 404, body: "" }),
    };
    const deps = (memo?: LiveEvidenceMemo) => ({
      pool, repoHost, backlogFor: () => ({}) as never, now: new Date("2026-12-19T09:30:00Z"), factory, ...(memo ? { memo } : {}),
    });
    const overdue = () => {
      const w = writes.find((x) => /live_evidence_overdue = \$3/.test(x.sql));
      assert.ok(w, "the check recorded no outcome");
      return w.params[2] === null ? null : JSON.parse(w.params[2] as string) as { check: string };
    };
    const kept_ = () => writes.filter((x) => /set live_evidence = \$2/.test(x.sql)).map((x) => JSON.parse(x.params[1] as string));
    return { calls, deps, overdue, kept: kept_ };
  };

  test("when the current reading differs from the kept one, it keeps the current reading and looks for it", async () => {
    const s = setup();
    await checkLiveEvidence(s.deps());
    assert.deepEqual(s.kept(), [{ kind: "log", line: "outbox drained 0 rows" }]);
    const o = s.overdue();
    assert.ok(o);
    assert.match(o.check, /outbox drained 0 rows/);
    assert.doesNotMatch(o.check, /outbox started/);
  });

  test("when the current reading matches the kept one, nothing is rewritten and the check is as before", async () => {
    const s = setup({ evidence: { kind: "log", line: "outbox drained 0 rows" } });
    await checkLiveEvidence(s.deps());
    assert.deepEqual(s.kept(), []);
    assert.match(s.overdue()!.check, /outbox drained 0 rows/);
  });

  test("when the PR's body can't be read, or the run has no PR, it looks for what it kept", async () => {
    for (const o of [{ mergeViewFails: true }, { prNumber: null }]) {
      const s = setup(o);
      await checkLiveEvidence(s.deps());
      assert.deepEqual(s.kept(), []);
      assert.match(s.overdue()!.check, /outbox started/);
    }
  });

  test("what it prints as it changes the reading doesn't show the evidence it now looks for", async (t) => {
    // The worker's output holds the worker's own lines, so a line naming the evidence would show it.
    const s = setup();
    const printed: string[] = [];
    t.mock.method(console, "log", (...a: unknown[]) => { printed.push(a.map(String).join(" ")); });
    await checkLiveEvidence(s.deps());
    assert.equal(printed.length, 1);
    for (const line of printed) {
      assert.doesNotMatch(line, /outbox drained 0 rows/);
      assert.doesNotMatch(line, /outbox started/);
    }
  });

  test("with a memo, reads each run's PR body once over many ticks", async () => {
    const s = setup();
    const memo = liveEvidenceMemo();
    for (let t = 0; t < 3; t++) await checkLiveEvidence(s.deps(memo));
    assert.deepEqual(s.calls, ["mergeView 57"]);
  });
});

describe("evidenceOfPr and GitHub's rate limit (#826)", () => {
  const limited = new RateLimited({ installation: "826", until: new Date("2026-12-24T14:30:00Z"), remaining: 0, limit: 5000 });
  test("throws a rate-limit refusal, so the item stays Accepted rather than going to Done unchecked", async () => {
    const repoHost = { mergeView: async () => { throw limited; } } as unknown as RepoHost;
    await assert.rejects(evidenceOfPr(repoHost, "acme/factory", 57), (e) => e === limited);
  });
  test("still answers null for any other failure", async () => {
    const repoHost = { mergeView: async () => { throw new Error("boom"); } } as unknown as RepoHost;
    assert.equal(await evidenceOfPr(repoHost, "acme/factory", 57), null);
  });
});
