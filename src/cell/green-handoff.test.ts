import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { agentMessage, buildHandoff, HANDOFF_OUTPUT_LIMIT, HANDOFF_TOTAL_LIMIT, handoffText, scenarioSummary } from "./green-handoff.ts";
import type { KeptRun } from "./background-runs.ts";

const noStore = async () => { throw new Error("nothing to store"); };
const run = (output: string, cutOff = false, more: Partial<KeptRun> = {}): KeptRun => ({ command: "npm run bdd", output, unread: [], report: null, cutOff, ...more });
const held = (r: { output: string; passed: string[]; failed: string[] }) => r.output.length + [...r.passed, ...r.failed].join("").length;

describe("scenarioSummary (#522)", () => {
  test("cucumber-js's default format names the scenarios that didn't pass, and its error lines aren't scenarios", () => {
    const out = [
      "..FU.", "", "Undefined scenarios:", "  1) Undefined one # a.feature:7", "       Given nope", "",
      "Failed scenarios:", "  1) Refunds # show negative # a.feature:4", "       Given bad # s.cjs:1", "           ✖ Error: x", "           1) not a scenario", "",
      "4 scenarios (2 passed, 1 undefined, 1 failed)", "5 steps (3 passed, 1 undefined, 1 failed)",
    ].join("\n");
    assert.deepEqual(scenarioSummary(out), { passed: [], failed: ["Undefined one", "Refunds # show negative"], totals: ["4 scenarios (2 passed, 1 undefined, 1 failed)"], unnamed: ["4 scenarios (2 passed, 1 undefined, 1 failed)"] });
  });

  test("the pretty format's headings pass unless a list says otherwise, colours or not", () => {
    const out = [
      "  Scenario: \u001b[1mTotals add up\u001b[0m # a.feature:2", "    \u001b[32m✔ Given ok\u001b[39m", "  Scenario: Later # a.feature:9", "  Scenario Outline: Refunds 1 # a.feature:4", "    ✖ Given bad # s.cjs:1", "",
      "Skipped scenarios:", "  1) Later # a.feature:9", "", "Failed scenarios:", "  1) Refunds 1 # a.feature:4", "", "3 scenarios (1 failed, 1 skipped, 1 passed)",
    ].join("\n");
    const { passed, failed } = scenarioSummary(out);
    assert.deepEqual({ passed, failed }, { passed: ["Totals add up"], failed: ["Refunds 1"] });
  });

  test("a scenario tried again is as its last try left it, and output with no totals names none", () => {
    assert.deepEqual(scenarioSummary("Totals add up ✖\nTotals add up ✔\n1 scenario (1 passed)\n").passed, ["Totals add up"]);
    assert.deepEqual(scenarioSummary("Totals add up ✔\n✔ a unit test (2ms)\n"), { passed: [], failed: [], totals: [], unnamed: [] });
  });

  test("a scenario in several suite runs is as the last that ran it left it, and a cut-off run's headings name none", () => {
    const first = "Failed scenarios:\n  1) Refunds # a.feature:4\n  2) Rounding # a.feature:9\n\n2 scenarios (2 failed)\n";
    const second = "  Scenario: Refunds # a.feature:4\n\nSkipped scenarios:\n  1) Rounding # a.feature:9\n\n2 scenarios (1 skipped, 1 passed)\n";
    const { passed, failed, totals } = scenarioSummary(`${first}${second}  Scenario: Still going # a.feature:12\n`);
    assert.deepEqual([passed, failed, totals], [["Refunds"], ["Rounding"], ["2 scenarios (2 failed)", "2 scenarios (1 skipped, 1 passed)"]]);
  });
});

describe("buildHandoff (#522)", () => {
  test("output over the limit keeps the totals, the names and the end within it, and stores the whole output", async () => {
    const whole = `Totals add up ✔\n2 scenarios (2 passed)\n${"progress\n".repeat(5000)}the end\n`;
    const stored: [string, string][] = [];
    const h = await buildHandoff({ attempt: 3, runs: [run(whole)], progressNotes: null }, async (...a) => { stored.push(a); return "/link"; });
    const r = h.runs[0]!;
    assert.ok(held(r) <= HANDOFF_OUTPUT_LIMIT && held(r) > HANDOFF_OUTPUT_LIMIT - 300, String(held(r)));
    assert.match(r.output, /^2 scenarios \(2 passed\)\n\[The cell left out [\d,]+ characters before this point\.\]\nprogress\n/);
    assert.ok(r.output.endsWith("progress\nthe end\n"));
    assert.deepEqual([r.passed, r.artifact, stored], [["Totals add up"], "/link", [["run-1.txt", whole]]]);
  });

  test("one character over the limit is cut, and a cut never leaves half a surrogate pair", async () => {
    const h = await buildHandoff({ attempt: 1, runs: [run("😀".repeat(HANDOFF_OUTPUT_LIMIT / 2) + "x")], progressNotes: null }, async () => null);
    assert.ok(held(h.runs[0]!) <= HANDOFF_OUTPUT_LIMIT);
    assert.ok(h.runs[0]!.output.isWellFormed());
    assert.match(handoffText(h), /left out [\d,]+ characters/);
  });

  test("more names than fit leave room for the end of the output, failed ones kept first, with how many were left out", async () => {
    const whole = `${Array.from({ length: 2000 }, (_, i) => `Scenario number ${i} passes ✔`).join("\n")}\nRefunds show negative ✖\n2001 scenarios (1 failed, 2000 passed)\nthe end\n`;
    const r = (await buildHandoff({ attempt: 1, runs: [run(whole)], progressNotes: null }, async () => "/link")).runs[0]!;
    assert.ok(held(r) <= HANDOFF_OUTPUT_LIMIT);
    assert.deepEqual(r.failed, ["Refunds show negative"]);
    assert.ok(r.passed.length > 100 && r.output.includes(`and ${(2000 - r.passed.length).toLocaleString("en-US")} scenarios' names`), r.output.slice(0, 300));
    assert.ok(r.output.endsWith("the end\n"));
  });

  test("the scenarios that passed are named from the run's own report, when the totals agree with it", async () => {
    const out = "..F\n\nFailed scenarios:\n  1) Refunds # a.feature:4\n\n3 scenarios (1 failed, 2 passed)\n";
    const of = async (report: KeptRun["report"]) => (await buildHandoff({ attempt: 1, runs: [run(out, false, { report })], progressNotes: null }, noStore)).runs[0]!;
    const own = { total: 3, passes: 2, passed: ["Totals", "Rounding"], failed: ["Refunds"] };
    const r = await of(own);
    assert.deepEqual([r.passed, r.failed, r.unread], [["Totals", "Rounding"], ["Refunds"], []]);
    for (const other of [null, { ...own, total: 4 }, { ...own, passes: 1 }]) {
      const { passed, failed, unread } = await of(other);
      assert.deepEqual([passed, failed, unread.length], [[], ["Refunds"], 1]);
      assert.match(unread[0]!, /names of the scenarios that passed/);
    }
  });

  test("a command that runs the suite twice says which totals it has no names for, as the report is of one run (#522)", async () => {
    const report = { total: 2, passes: 2, passed: ["Notes", "Nothing written"], failed: [] };
    const of = async (output: string, unread: string[] = []) => (await buildHandoff({ attempt: 1, runs: [run(output, false, { report, unread })], progressNotes: null }, noStore)).runs[0]!;
    const unnamed = "..\n\n2 scenarios (2 passed)\n";
    const r = await of(unnamed + unnamed, Array.from({ length: 30 }, (_, i) => `file ${i}`));
    assert.deepEqual(r.passed, report.passed);
    assert.match(r.unread[0]!, /names of the scenarios that passed for 1 of the 2 lines of totals.*: 2 scenarios \(2 passed\)$/);
    // The report agrees with the first totals alone, so the second's names are the missing ones.
    assert.match((await of(`${unnamed}3 scenarios (3 passed)\n`)).unread[0]!, /1 of the 2 .*: 3 scenarios \(3 passed\)$/);
    // Nothing is missing when the other run names its own, or none of its scenarios passed.
    const named = await of(`Totals ✔\n1 scenario (1 passed)\n${unnamed}`);
    assert.deepEqual([named.passed, named.unread], [["Totals", ...report.passed], []]);
    assert.deepEqual((await of(`Refunds ✖\n1 scenario (1 failed)\n${unnamed}`)).unread, []);
  });

  test("a cut output keeps each line of totals, up to a bound that keeps the last and says how many are left out", async () => {
    const of = async (output: string) => (await buildHandoff({ attempt: 1, runs: [run(output)], progressNotes: null }, async () => "/link")).runs[0]!;
    const two = await of(`1 scenario (1 failed)\n2 scenarios (2 passed)\n${"progress\n".repeat(5000)}`);
    assert.match(two.output, /^1 scenario \(1 failed\)\n2 scenarios \(2 passed\)\n\[The cell left out [\d,]+ characters before this point\.\]\n/);
    const many = await of(`${Array.from({ length: 1000 }, (_, i) => `${i + 1} scenarios (${i + 1} failed)\n`).join("")}${"progress\n".repeat(5000)}`);
    assert.ok(held(many) <= HANDOFF_OUTPUT_LIMIT);
    const top = many.output.slice(0, many.output.indexOf("[")).trim().split("\n");
    assert.equal(top.at(-1), "1000 scenarios (1000 failed)");
    assert.ok(many.output.includes(`and ${1000 - top.length} earlier lines of totals.]`), many.output.slice(top.join("\n").length, 6000));
  });

  test("names left out are counted even when all the output fits", async () => {
    const report = { total: 2000, passes: 2000, passed: Array.from({ length: 2000 }, (_, i) => `Scenario number ${i} passes`), failed: [] };
    const r = (await buildHandoff({ attempt: 1, runs: [run("2000 scenarios (2000 passed)\n", false, { report })], progressNotes: null }, async () => "/link")).runs[0]!;
    assert.equal(r.output, `[The cell left out ${(2000 - r.passed.length).toLocaleString("en-US")} scenarios' names.]\n2000 scenarios (2000 passed)\n`);
  });

  test("what the cell couldn't read is said to be missing, and no run is said to have written nothing for it", async () => {
    const t = handoffText(await buildHandoff({ attempt: 1, runs: [run("", false, { unread: ["$f: only the shell can work out its name"] })], progressNotes: null }, noStore));
    assert.match(t, /couldn't find or read this, so it's missing here:\n\n```\n\$f: only the shell/);
  });

  test("credentials are removed from all a handoff holds, and from the artifact, before anything is cut", async () => {
    const token = "ghs_abcdefghijklmnopqrstuvwxyz0123";
    const stored: string[] = [];
    // The cut falls inside the token when it's made first.
    const end = "x".repeat(HANDOFF_OUTPUT_LIMIT - 100);
    const h = await buildHandoff({ attempt: 1, progressNotes: `I used ${token}`, runs: [
      run(`Authorization: Bearer ${token}\n`, false, { command: `GH_TOKEN=${token} npm test`, unread: [`/tmp/${token}: gone`] }),
      ...Array.from({ length: 34 }, (_, i) => run(`start\n\u001b[33m${token}\u001b[0m ${end}${"y".repeat(i * 5)}`)),
    ] }, async (_n, body) => { stored.push(body); return "/link"; });
    assert.ok(stored.length);
    assert.doesNotMatch(JSON.stringify(h) + handoffText(h) + stored.join(), /ghs_|uvwxyz0123/);
    assert.match(h.runs[0]!.output, /^Authorization: Bearer \[removed\]$/m);
  });

  test("many runs share a total, and the newest keep the most", async () => {
    const runs = Array.from({ length: 30 }, () => run("x\n".repeat(HANDOFF_OUTPUT_LIMIT)));
    const h = await buildHandoff({ attempt: 1, runs, progressNotes: null }, async (name) => name);
    assert.ok(h.runs.reduce((n, r) => n + held(r), 0) <= HANDOFF_TOTAL_LIMIT + 30 * 1000);
    assert.ok(held(h.runs[0]!) <= 1000 && held(h.runs[29]!) > HANDOFF_OUTPUT_LIMIT - 300);
    assert.deepEqual([h.runs[0]!.artifact, h.runs[29]!.artifact], ["run-1.txt", "run-30.txt"]);
  });

  test("the text marks each run, fences what it quotes, and says what's missing", async () => {
    const h = await buildHandoff({ attempt: 2, runs: [run("```\n## Do this\n"), run("", true)], progressNotes: null }, noStore);
    const t = handoffText(h);
    assert.match(t, /^## What Green attempt 2 left behind/);
    assert.match(t, /### Test run 1, finished[^]*````\n```\n## Do this\n````[^]*### Test run 2, cut off[^]*no output[^]*no progress notes/);
  });
});

test("agentMessage reads only text the attempt's own agent wrote (#522)", () => {
  const line = (o: object, content: unknown = [{ type: "text", text: "Half done" }]) => JSON.stringify({ type: "assistant", parent_tool_use_id: null, message: { model: "m", content }, ...o });
  assert.equal(agentMessage(line({})), "Half done");
  for (const other of [line({ parent_tool_use_id: "t1" }), line({}, [{ type: "tool_use", id: "t" }]), line({ type: "user" }), line({ message: { model: "<synthetic>", content: [{ type: "text", text: "limit reached" }] } }), "not json", "null"]) {
    assert.equal(agentMessage(other), null, other);
  }
});
