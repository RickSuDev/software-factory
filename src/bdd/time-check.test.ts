// #1099: the time check's arithmetic, its wording and its calls to GitHub. features/pbi-1099 runs the script itself.
import assert from "node:assert/strict";
import { constants } from "node:buffer";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { duration, ISSUE_MARK, issueBody, main, readReport, SUITE_LIMIT_MS, type ScenarioTime } from "./time-check.ts";

const MINUTE = 60_000;
const stamp = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 });

/** One machine's report, its ids starting with `prefix`. Each scenario's attempts last the given times. */
function report(scenarios: { name: string; attempts: number[] }[], prefix = "a"): string {
  const lines: object[] = [{ testRunStarted: { timestamp: stamp(0) } }];
  scenarios.forEach(({ name, attempts }, i) => {
    const id = `${prefix}${i}`;
    lines.push({ pickle: { id: `p${id}`, uri: "features/x.feature", name, location: { line: i + 1 } } }, { testCase: { id: `c${id}`, pickleId: `p${id}`, testSteps: [] } });
    attempts.forEach((ms, n) => lines.push(
      { testCaseStarted: { id: `s${id}-${n}`, testCaseId: `c${id}`, timestamp: stamp(5_900) } },
      { testCaseFinished: { testCaseStartedId: `s${id}-${n}`, timestamp: stamp(5_900 + ms) } },
    ));
  });
  lines.push({ testRunFinished: { timestamp: stamp(0) } });
  return `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`;
}

describe("reading a report", () => {
  test("a scenario's time is the sum of its attempts, and machines' reports joined into one all count", () => {
    const times = readReport((report([{ name: "one", attempts: [1_250, 300] }]) + report([{ name: "two", attempts: [30_000] }], "b")).split("\n"));
    assert.deepEqual(times, [
      { name: "one", uri: "features/x.feature", line: 1, ms: 1_550 },
      { name: "two", uri: "features/x.feature", line: 1, ms: 30_000 },
    ]);
  });

  test("a report cut short between two lines, or whose last machine's is, can't be read", () => {
    const cut = report([{ name: "one", attempts: [1] }]).trimEnd().split("\n").slice(0, -1).join("\n");
    assert.throws(() => readReport(cut.split("\n")), /end of run/);
    assert.throws(() => readReport((report([{ name: "two", attempts: [1] }], "b") + cut).split("\n")), /end of run/);
  });

  test("JSON that isn't Cucumber's, or a message without its time, can't be read", () => {
    assert.throws(() => readReport(["null"]), /line 1/);
    assert.throws(() => readReport(["{}"]), /no test run/);
    assert.throws(() => readReport(report([{ name: "one", attempts: [1] }]).replace(/"seconds":5/, '"second":5').split("\n")), /no time/);
    assert.throws(() => readReport(["", '{"testRunStarted":{}}', "", "{"]), /line 4/);
  });

  test("the lines are taken one at a time, so a report longer than a string can be is still measured", () => {
    const text = report([{ name: "one", attempts: [1_250] }]).trimEnd().split("\n");
    const filler = JSON.stringify({ attachment: { body: "x".repeat(1 << 20) } });
    let length = 0;
    function* lines() {
      for (const [i, line] of text.entries()) {
        if (i === 1) for (; length <= constants.MAX_STRING_LENGTH; length += filler.length) yield filler;
        yield line;
      }
    }
    assert.deepEqual(readReport(lines()).map((s) => s.ms), [1_250]);
    assert.ok(length > constants.MAX_STRING_LENGTH);
  });
});

test("a time is given in minutes and seconds, rounded up to a tenth, so one just over a limit never reads as the limit", () => {
  assert.equal(duration(30_000), "30 seconds");
  assert.equal(duration(30_001), "30.1 seconds");
  assert.equal(duration(1_000), "1 second");
  assert.equal(duration(MINUTE), "1 minute");
  assert.equal(duration(101 * MINUTE + 1_500), "101 minutes 1.5 seconds");
  assert.equal(duration(59_999), "1 minute");
});

test("the issue keeps a scenario's name in code, so a tag or an issue number in it mentions and links nothing", () => {
  const slow: ScenarioTime[] = [{ name: "Runs `x` for @ac-1 of #7", uri: "features/x.feature", line: 3, ms: 2_000 }];
  assert.ok(issueBody(slow, 2_000, "https://example.test/run").includes("``Runs `x` for @ac-1 of #7``"));
});

describe("the check", () => {
  const ENV = { GITHUB_REF_NAME: "main", GITHUB_REF_TYPE: "branch", GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "7", GITHUB_API_URL: "https://api.test", GH_TOKEN: "stand-in" };
  const over = report([{ name: "slow: 50%", attempts: [SUITE_LIMIT_MS + MINUTE] }]);

  /** Runs the check on `text` with GitHub's answers given by `answer`. */
  async function check(t: TestContext, text: string, env: NodeJS.ProcessEnv, answer: (method: string, url: URL, body: string) => Response | Promise<Response>) {
    const dir = mkdtempSync(join(tmpdir(), "time-check-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "bdd.ndjson");
    writeFileSync(file, text);
    const lines: string[] = [];
    const calls: string[] = [];
    const code = await main([file], env, {
      print: (line) => lines.push(line),
      fetch: async (url, init) => {
        const method = init?.method ?? "GET";
        calls.push(`${method} ${new URL(String(url)).search}`);
        return answer(method, new URL(String(url)), String(init?.body ?? ""));
      },
    });
    return { code, out: lines.join("\n"), calls };
  }

  test("the open issue is found on a later page", async (t) => {
    const full = Array.from({ length: 100 }, () => ({ body: null }));
    const { code, calls } = await check(t, over, ENV, (_, url) => Response.json(url.searchParams.get("page") === "1" ? full : [{ number: 5, body: `text\n${ISSUE_MARK}` }]));
    assert.equal(code, 0);
    assert.equal(calls.length, 2);
    assert.ok(calls.every((c) => c.startsWith("GET")), calls.join("; "));
  });

  test("when GitHub won't list the issues, the check says so, opens none and exits 0", async (t) => {
    const { code, out, calls } = await check(t, over, ENV, () => new Response("no", { status: 403 }));
    assert.equal(code, 0);
    assert.equal(calls.length, 1);
    assert.match(out, /::warning::.*couldn't open an issue.*403/);
  });

  test("of two runs that each find no issue and open one, the later issue is closed", async (t) => {
    const issues: { number: number; body: string; state: string; state_reason?: string }[] = [];
    // Both runs' first looks are held until both have asked, so neither sees the other's issue there.
    let looks = 0;
    let release = () => {};
    const bothLooked = new Promise<void>((r) => { release = r; });
    const github = async (method: string, url: URL, body: string): Promise<Response> => {
      if (method === "POST") {
        const issue = { number: issues.length + 1, body: JSON.parse(body).body, state: "open" };
        issues.push(issue);
        return Response.json(issue, { status: 201 });
      }
      if (method === "PATCH") return Response.json(Object.assign(issues.find((i) => url.pathname.endsWith(`/issues/${i.number}`))!, JSON.parse(body)));
      const open = issues.filter((i) => i.state === "open");
      if (++looks === 2) release();
      await bothLooked;
      return Response.json(open);
    };
    const runs = await Promise.all([check(t, over, ENV, github), check(t, over, { ...ENV, GITHUB_RUN_ID: "8" }, github)]);
    assert.deepEqual(runs.map((r) => r.code), [0, 0]);
    assert.deepEqual(issues.map((i) => [i.number, i.state, i.state_reason]), [[1, "open", undefined], [2, "closed", "duplicate"]]);
    assert.match(runs.map((r) => r.out).join("\n"), /closed issue #2 again, since another run had opened issue #1/);
  });

  test("when the look after opening an issue fails, the check says which issue it opened and exits 0", async (t) => {
    let opened = false;
    const { code, out } = await check(t, over, ENV, (method) => {
      if (method === "POST") {
        opened = true;
        return Response.json({ number: 9 }, { status: 201 });
      }
      return opened ? new Response("no", { status: 403 }) : Response.json([]);
    });
    assert.equal(code, 0);
    assert.match(out, /it opened issue #9/);
    assert.match(out, /::warning::.*couldn't make sure issue #9 is the only one.*403/);
    assert.doesNotMatch(out, /couldn't open an issue/);
  });

  test("when GitHub can't be reached, the check says so and exits 0", async (t) => {
    const { code, out } = await check(t, over, ENV, () => { throw new TypeError("fetch failed"); });
    assert.equal(code, 0);
    assert.match(out, /couldn't open an issue.*fetch failed/);
  });

  test("a tag named main is no run on main", async (t) => {
    const { calls } = await check(t, over, { ...ENV, GITHUB_REF_TYPE: "tag" }, () => Response.json([]));
    assert.deepEqual(calls, []);
  });

  test("a warning escapes what GitHub would read as part of the command", async (t) => {
    const { out } = await check(t, over, {}, () => Response.json([]));
    assert.match(out, /^::warning file=features\/x\.feature,line=1::.*slow: 50%25/m);
  });
});
