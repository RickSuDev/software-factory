import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { linkFindings, reviewBody, reviewFirstLine, roundIn, SEVERITY_ICONS, summaryFindings } from "./review-summary.ts";

const HEAD = "abcdef0123456789abcdef0123456789abcdef01";
const COMMIT = `[abcdef0](https://github.com/o/r/commit/${HEAD})`;
const URL1 = "https://github.com/o/r/pull/3#discussion_r1";
const { High, Medium, Low } = SEVERITY_ICONS;
const at = (body: string, line = 4, path = "a.ts") => ({ path, line, body });
const base = { repo: "o/r", round: 2, head: HEAD, findings: [], held: [], checked: [], why: "diff" as const };
const bulletsOf = (body: string) => body.split("\n").slice(1).filter((l) => l.startsWith("- "));

test("the severity icons are #1533's three images, which the PR review's prompt gives beside each severity", () => {
  // Written out, so another icon in the constant and the prompt alike turns this red.
  assert.deepEqual(SEVERITY_ICONS, {
    High: "![High severity](https://github.githubassets.com/static/images/icons/copilot-code-review/high-v2-dark.svg)",
    Medium: "![Medium severity](https://github.githubassets.com/static/images/icons/copilot-code-review/medium-v2-dark.svg)",
    Low: "![Low severity](https://github.githubassets.com/static/images/icons/copilot-code-review/low-v2-dark.svg)",
  });
  const prompt = readFileSync(join(import.meta.dirname, "../../sop/prompts/pr-review.md"), "utf8");
  for (const [severity, icon] of Object.entries(SEVERITY_ICONS)) assert.ok(prompt.includes(`- ${severity}: \`${icon}\``), severity);
});

describe("the review's first line (#1533)", () => {
  test("says Changes requested while anything is open, and Approved otherwise", () => {
    assert.equal(reviewFirstLine({ repo: "o/r", head: HEAD, round: 1, findings: 1, held: 0 }), `⌛ Changes requested on ${COMMIT}, round 1: 1 new finding, 0 earlier threads still open.`);
    assert.equal(reviewFirstLine({ repo: "o/r", head: HEAD, round: 2, findings: 0, held: 1 }), `⌛ Changes requested on ${COMMIT}, round 2: 0 new findings, 1 earlier thread still open.`);
    assert.equal(reviewFirstLine({ repo: "o/r", head: HEAD, round: 3, findings: 0, held: 0 }), `✅ Approved ${COMMIT}, round 3: 0 new findings, 0 earlier threads still open.`);
  });

  test("its round is read back, as the old first line's is, and no other text gives one", () => {
    for (const findings of [0, 1]) assert.equal(roundIn(reviewFirstLine({ repo: "o/r", head: HEAD, round: 12, findings, held: 0 })), 12);
    assert.equal(roundIn(`The factory's PR review, round 10, at ${HEAD}: 1 new finding, 0 earlier threads still open.`), 10);
    assert.equal(roundIn("Some other comment, round 7."), null);
    assert.equal(roundIn(`I read it.\n${reviewFirstLine({ repo: "o/r", head: HEAD, round: 4, findings: 0, held: 0 })}`), null);
  });
});

describe("the review's bullets (#1533)", () => {
  test("the new findings come first, the worst first and one not in the layout last, then the held threads", () => {
    const body = reviewBody({ ...base,
      findings: [at("Plain.", 9), at(`### ${Low} Standards · Vague name`), at(`### ${High} Correctness · No VAT\n\nWhy.`), at(`### ${Medium} Reliability · Hangs`)].map((f) => ({ ...f, url: URL1 })),
      held: [{ ...at(`### ${High} Security · Leak`), url: `${URL1}2` }] });
    assert.deepEqual(bulletsOf(body), [
      `- ${High} **Correctness** · [No VAT](${URL1})`, `- ${Medium} **Reliability** · [Hangs](${URL1})`, `- ${Low} **Standards** · [Vague name](${URL1})`,
      `- [\`a.ts:9\`](${URL1})`, `- ${High} **Security** · [Leak](${URL1}2) (still open)`,
    ]);
  });

  test("a finding with no link names its place", () => {
    const body = reviewBody({ ...base, findings: [at(`### ${Low} Standards · Vague name`), at("Plain.", 9)] });
    assert.deepEqual(bulletsOf(body), [`- ${Low} **Standards** · Vague name · \`a.ts:4\``, "- `a.ts:9`"]);
  });

  test("a held finding of an earlier review's summary says where its text is, and an outdated thread names its file alone", () => {
    const body = reviewBody({ ...base, held: [{ ...at("Plain.", 9), inSummary: true }, at("Old.", 0)] });
    assert.deepEqual(bulletsOf(body), ["- `a.ts:9` (still open, in full in an earlier review)", "- `a.ts` (still open)"]);
  });

  test("a finding outside the diff is whole under its bullet, its heading's title once and no link", () => {
    const body = reviewBody({ ...base, findings: [{ ...at(`### ${Medium} Reliability · Hangs\r\n\r\nWhy.\n\n\`\`\`\na\n\n  b\n\`\`\`\n`, 90), outside: true }] });
    assert.ok(body.endsWith(`\n\n- ${Medium} **Reliability** · Hangs · \`a.ts:90\`\n\n  Why.\n\n  \`\`\`\n  a\n\n    b\n  \`\`\``), body);
    assert.match(body, /outside the PR's diff/);
    const alone = reviewBody({ ...base, findings: [{ ...at(`### ${Low} Standards · Vague name`, 90), outside: true }] });
    assert.deepEqual(bulletsOf(alone), [`- ${Low} **Standards** · Vague name · \`a.ts:90\` (this is its whole text)`]);
  });

  test("a title's brackets, code, backslashes and stray marks can't end or break its link", () => {
    const title = (t: string) => bulletsOf(reviewBody({ ...base, findings: [{ ...at(`### ${High} Spec · ${t}`), url: URL1 }] }))[0]!.slice(`- ${High} **Spec** · `.length);
    assert.equal(title("`totals[0]` of an empty [list]"), `[\`totals[0]\` of an empty \\[list\\]](${URL1})`);
    assert.equal(title("ends ] here"), `[ends \\] here](${URL1})`);
    assert.equal(title("[a](http://x) <b>"), `[\\[a\\](http://x) \\<b>](${URL1})`);
    assert.equal(title("kept \\] and C:\\"), `[kept \\] and C:\\\\](${URL1})`);
    assert.equal(title("a stray ` tick"), `[a stray \\\` tick](${URL1})`);
  });

  test("a heading with no icon, an unknown one or no kind isn't in the layout", () => {
    for (const first of ["### No VAT", "### 🎉 Spec · No VAT", "### ![High severity](https://example.com/high.svg) Spec · No VAT", `### ${High} No VAT`, `## ${High} Spec · No VAT`, "**High · Spec · No VAT**"]) {
      assert.deepEqual(bulletsOf(reviewBody({ ...base, findings: [{ ...at(first), url: URL1 }] })), [`- [\`a.ts:4\`](${URL1})`], first);
    }
  });

  test("an approval lists what was checked, one line each, and a review with something open doesn't", () => {
    const approved = reviewBody({ ...base, checked: ["The VAT, in `a.ts:4`", "Two\nlines"] });
    assert.ok(approved.startsWith("✅ Approved ["));
    assert.deepEqual(bulletsOf(approved), ["- The VAT, in `a.ts:4`", "- Two lines"]);
    assert.ok(!reviewBody({ ...base, checked: ["The VAT"], findings: [at("Plain.")] }).includes("The VAT"));
    assert.ok(!reviewBody(base).includes("\n"));
  });
});

describe("summaryFindings (#1549)", () => {
  const heading = `### ${High} Correctness · \`x[0]\` · No VAT`;
  const outside = [at(`${heading}\n\nWhy.\n\n- one\n  - two\n\n\`\`\`\n- a\n\n  b\n\`\`\``, 90), at(`### ${Low} Standards · Vague name`, 91),
    at("Plain.", 92), at("Plain.\n\n- more", 93)];
  const placed = [at(`### ${Medium} Reliability · Hangs\n\nWhy.`), at("Line comment.", 5)];

  test("reads back each finding outside the diff as it was written, and no line comment's", () => {
    const body = reviewBody({ ...base, findings: [...placed, ...outside.map((f) => ({ ...f, outside: true }))], held: [at("Held.", 6)] });
    for (const b of [body, body.replace(/\n/g, "\r\n")]) assert.deepEqual(summaryFindings(b, []), [outside[0], outside[1], outside[2], outside[3]]);
    assert.deepEqual(summaryFindings(reviewBody({ ...base, findings: placed }), []), []);
  });

  test("a held finding's text comes from the newest earlier review that has it in full", () => {
    const earlier = outside.map((f, i) => reviewBody({ ...base, why: i % 2 ? "422" : "diff", findings: [{ ...f, outside: true }] }));
    const old = reviewBody({ ...base, findings: [{ ...at("Older.", 92), outside: true }] });
    const body = reviewBody({ ...base, findings: placed, held: outside.map((f) => ({ ...f, inSummary: true })) });
    assert.deepEqual(summaryFindings(body, [old, ...earlier]), outside);
  });
});

describe("the verdicts on the criteria and the factory's checks (#1376)", () => {
  const criteria = [{ index: 1, criterion: "It works", check: false, status: "failed" as const, files: ["src/a.ts", "a `b`"] },
    { index: 2, criterion: "It has a test", check: false, status: "no verdict" as const, files: [] }];
  const check = { index: 4, criterion: "No scenario is skipped.", check: true, status: "passed" as const, files: [] as string[] };
  const verdicts = [...criteria, check];
  const criteriaList = "\n\nThe reviewer's verdict on each `pr-review.md` criterion:\n\n1. **failed** · It works · read `src/a.ts`, `` a `b` ``\n2. **no verdict** · It has a test";
  const checksList = "\n\nThe reviewer's verdict on each of the factory's own checks it judged:\n\n4. **passed** · No scenario is skipped. · no file named";

  test("close the body, after the findings or what was checked", () => {
    for (const p of [{ findings: [at("Plain.")] }, { checked: ["The VAT"] }, {}]) {
      assert.equal(reviewBody({ ...base, ...p, verdicts }), reviewBody({ ...base, ...p }) + criteriaList + checksList);
      assert.equal(reviewBody({ ...base, ...p, verdicts: criteria }), reviewBody({ ...base, ...p }) + criteriaList);
      assert.equal(reviewBody({ ...base, ...p, verdicts: [check] }), reviewBody({ ...base, ...p }) + checksList);
    }
  });

  test("a verdict names ten of its files and counts the rest, so a large PR's body stays within GitHub's limit", () => {
    const line = (n: number) => reviewBody({ ...base, verdicts: [{ ...check, files: Array.from({ length: n }, (_, i) => `f${i}`) }] }).split("\n").at(-1)!;
    assert.ok(line(10).endsWith("`f8`, `f9`"), line(10));
    assert.ok(line(400).endsWith("`f8`, `f9` and 390 more"), line(400));
  });

  test("are no part of the last finding read back from the body", () => {
    const f = at("Plain.\n\nMore.", 90);
    for (const given of [verdicts, criteria, [check]]) {
      const body = reviewBody({ ...base, findings: [{ ...f, outside: true }], verdicts: given });
      for (const b of [body, body.replace(/\n/g, "\r\n")]) assert.deepEqual(summaryFindings(b, []), [f]);
      // A line comment's bullet mustn't look like a finding in full because the verdicts follow it.
      assert.deepEqual(summaryFindings(reviewBody({ ...base, findings: [at(`### ${High} Spec · No VAT`)], verdicts: given }), []), []);
    }
  });
});

describe("linkFindings (#1533)", () => {
  test("a finding that names a tag is linked to the comment the adapter posted with the tag in a code span (#1560)", () => {
    const found = linkFindings([{ path: "a.ts", line: 3, body: "This breaks @pbi-7." }], [{ path: "a.ts", line: 3, body: "This breaks `@pbi-7`.", url: "u" }]);
    assert.deepEqual(found, [{ path: "a.ts", line: 3, body: "This breaks @pbi-7.", url: "u" }]);
  });

  test("each finding gets its own thread's page, whatever order the threads come in and however GitHub kept its line ends", () => {
    const threads = [{ ...at("B", 4), url: "b" }, { ...at("Same", 7), url: "7" }, { ...at("Same", 0), url: "0" }, { ...at("A\nx", 4), url: "a" }];
    assert.deepEqual(linkFindings([at("A\r\nx\n"), at("B"), at("Same", 5), at("Same", 7)], threads).map((f) => f.url), ["a", "b", "0", "7"]);
  });

  test("two alike findings on one line don't share a thread, and one with no thread or page gets no link", () => {
    const threads = [{ ...at("A"), url: "1" }, { ...at("A"), url: "2" }, at("C")];
    assert.deepEqual(linkFindings([at("A"), at("A"), at("A"), at("C")], threads).map((f) => f.url), ["1", "2", undefined, undefined]);
  });
});
