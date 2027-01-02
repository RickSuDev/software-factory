// PBI 452: a Retro files a retro PBI for each mistake or inefficiency, or comments on an open one.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type { AgentArgs, AgentResult } from "../agent/run.ts";
import { STAGE_IDS } from "../config/sop.ts";
import { amountOf } from "../core/enough-data.ts";
import { authoringFaults, PLACEHOLDER, specForWriter } from "../gate/authoring.ts";
import { RULES_HEADING, SPEC_PATH } from "../gate/rule-changes.ts";
import type { Policy } from "../policy/policy.ts";
import { dbTest, startTestDb } from "../store/test-db.ts";
import { RateLimited } from "../adapters/github/rate-limit.ts";
import type { CheckVerdict } from "./retro-check.ts";
import type { RetroImprovement } from "./retro.ts";
import { MAX_TRIES, RETRY_BASE_MS } from "./retro.ts";
import {
  agentCovering, agentCoveringFact, blockerIn, blockerMarker, coveringPrompt, DATA_COLLECTION_LABEL, dataCollectionPbi, dataMarker, diffPart, focusPart, mergedPullOf, fileDueRetros, holdsPlaceholder, matchLine, QUOTE_MAX_CHARS, QUOTE_MAX_LINE_CHARS, readFactoryRules, fileRetro, filingMarker, parseCovering, parseWrittenPbi, repoFor, retroComment, retroPbiBody, retroView,
  sourceBoards, sourceLink, writerPrompt, RETRO_LABEL, type RepoLabel, type RetroBoard, type RetroFilingDeps, type RetroIssue, type RetroTracker,
} from "./retro-filing.ts";

const imp: RetroImprovement = { text: "Green broke a lint rule", kind: "inefficiency", stage: "Green", record: "Green attempt 1 transcript", about: "code" };
const source = { title: "Checkout", repo: "acme/shop", externalId: "120" };
/** PBI 917: an item's merged diff, changing two files. */
const diff = [
  "diff --git a/src/cart.ts b/src/cart.ts", "index 1..2 100644", "--- a/src/cart.ts", "+++ b/src/cart.ts", "@@ -1,1 +1,2 @@", " // kept", "+const total = price * qty",
  "diff --git a/src/other.ts b/src/other.ts", "--- a/src/other.ts", "+++ b/src/other.ts", "@@ -1 +1 @@", "-old", "+new", "",
].join("\n");
const specHtml = (rule: string) =>
  `<html><body><section id="s6">\n<h2><span class="n">06</span> Leases</h2>\n<p>${rule}</p>\n</section></body></html>`;
const issue = (number: number, open = true, body = "b"): RetroIssue => ({ repo: "acme/shop", number, title: `#${number}`, body, open, labels: [RETRO_LABEL] });

describe("where a retro PBI goes and what it says", () => {
  test("a process problem goes to the factory's repo, and a code problem to the item's", () => {
    assert.equal(repoFor("process", "acme/factory", "acme/shop"), "acme/factory");
    assert.equal(repoFor("code", "acme/factory", "acme/shop"), "acme/shop");
    assert.equal(repoFor("code", "acme/factory", null), null);
  });

  test("links back to the item's issue, or names it when there's no issue address", () => {
    assert.equal(sourceLink(source), "https://github.com/acme/shop/issues/120");
    assert.equal(sourceLink({ ...source, externalId: "PVTI_x" }), "acme/shop#PVTI_x");
    assert.equal(sourceLink({ ...source, repo: null }), '"Checkout"');
  });

  test("the writer is asked for the problem against every criterion of the repo's Definition of Ready", () => {
    const dor: Policy = { name: "dor", source: "repo", sha: "s", text: "# DoR\n\n- [ ] Names the screen it changes\n", criteria: [] };
    const p = writerPrompt({ source, imp, repo: "acme/shop", dor, closed: [issue(250, false)] });
    for (const s of ["acme/shop", "Names the screen it changes", imp.text, "inefficiency", "Green attempt 1 transcript", "acme/shop#250", '"acceptanceCriteria"']) {
      assert.ok(p.includes(s), s);
    }
  });

  test("the writer for the factory's repo is given each rules file in its own block, the spec read as the check reads it (PBI 752)", () => {
    const dor: Policy = { name: "dor", source: "repo", sha: "s", text: "- [ ] x", criteria: [] };
    const rules = [
      { path: SPEC_PATH, text: specForWriter(specHtml("A lease lasts <em>ten</em> minutes &amp; renews.")) },
      { path: ".factory/dor.md", text: "- [ ] Testable.\n" },
    ];
    const p = writerPrompt({ source, imp, repo: "acme/factory", dor, closed: [], rules });
    assert.ok(p.includes(`<factory-rules path="${SPEC_PATH}">\n§6 Leases\nA lease lasts ten minutes & renews.\n</factory-rules>`), p);
    assert.ok(p.includes('<factory-rules path=".factory/dor.md">\n- [ ] Testable.\n</factory-rules>'), p);
    assert.ok(p.includes("## Changes the factory's rules") && p.includes(PLACEHOLDER));
    assert.ok(p.includes("couldn't be quoted"), p);
    assert.ok(!writerPrompt({ source, imp, repo: "acme/shop", dor, closed: [] }).includes("<factory-rules"));
  });

  test("the factory's rules are read from main, and a spec that can't be read throws naming its path (PBI 752)", async () => {
    const files: Record<string, string> = { [SPEC_PATH]: specHtml("Rule."), "policy/risk.md": "- [ ] Risky." };
    const tracker = { readFile: async (_r: string, path: string) => files[path] ?? null } as RetroTracker;
    assert.deepEqual((await readFactoryRules(tracker, "acme/factory")).map((f) => f.path), [SPEC_PATH, "policy/risk.md"]);
    delete files[SPEC_PATH];
    await assert.rejects(readFactoryRules(tracker, "acme/factory"), (e: Error) => e.message.includes(SPEC_PATH));
  });

  test("a placeholder Before or After of a rule change is caught, and the words elsewhere aren't (PBI 752)", () => {
    const w = { title: "t", body: "b", acceptanceCriteria: ["c"] };
    const change = (before: string, after: string) =>
      `Why.\n\n${RULES_HEADING}\n\n### Spec §6\n\n**Before**\n\n> ${before}\n\n**After**\n\n> ${after}`;
    assert.equal(holdsPlaceholder(w), false);
    assert.equal(holdsPlaceholder({ ...w, body: change("To be filled in", "New rule.") }), true);
    assert.equal(holdsPlaceholder({ ...w, body: change("Old rule.", "to be filled in.") }), true);
    assert.equal(holdsPlaceholder({ ...w, body: change("Old rule.", "New rule.") }), false);
    // The form #749 was filed with: marks before the phrase, and sentences after it.
    const filed749 = "*(To be filled in before approval: the CI row of the spec §6 stage table, quoted word for word from `main`. The author of this item could not read `main` when writing it, so the current text is not reproduced here rather than paraphrased.)*";
    assert.equal(holdsPlaceholder({ ...w, body: change(filed749, "New CI row.") }), true);
    // A rule that only mentions the phrase isn't one.
    assert.equal(holdsPlaceholder({ ...w, body: change('A PBI that still holds a "To be filled in" placeholder isn\'t filed.', "New rule.") }), false);
    // Outside the rules heading, as in a code PBI for an item's repo, the words are the PBI's own.
    assert.equal(holdsPlaceholder({ ...w, body: "**Before**\n\n> To be filled in" }), false);
    assert.equal(holdsPlaceholder({ title: "The address field is to be filled in before checkout", body: "The address is to be filled in.", acceptanceCriteria: ["to be filled in"] }), false);
  });

  test("reads the writer's PBI, and turns down one without a title or a criterion", () => {
    const ok = { title: "Stop it", body: "Why", acceptanceCriteria: ["It stops"] };
    assert.deepEqual(parseWrittenPbi("Here:\n" + JSON.stringify(ok)), { title: "Stop it", body: "Why", acceptanceCriteria: ["It stops"] });
    for (const broken of [{ title: "" }, { acceptanceCriteria: [] }, { acceptanceCriteria: [""] }, { body: 3 }]) {
      assert.equal(parseWrittenPbi(JSON.stringify({ ...ok, ...broken })), null, JSON.stringify(broken));
    }
    assert.equal(parseWrittenPbi("no"), null);
  });

  test("the writer is told each stage id an amount can use, and each is read (#1731)", () => {
    const dor: Policy = { name: "dor", source: "repo", sha: "s", text: "- [ ] x", criteria: [] };
    const p = writerPrompt({ source, imp, repo: "acme/shop", dor, closed: [] });
    const told = /the word before "attempts" is one of ([^"]*), spelled exactly so/.exec(p)?.[1].split(/, | or /);
    assert.deepEqual(told, STAGE_IDS.filter((s) => s !== "sign-off"));
    for (const id of told!) assert.ok(amountOf(`20 ${id} attempts`), id);
  });

  test("a missing fact is read from the reply, and one that lacks a part makes it unreadable (#1735)", () => {
    const ok = { title: "t", body: "b", acceptanceCriteria: ["c"] };
    const fact = { fact: "how many\nbreaks", where: "the record", decision: "which rules", enough: "20 red attempts" };
    assert.deepEqual(parseWrittenPbi(JSON.stringify({ ...ok, missingFact: fact }))?.missingFact, { ...fact, fact: "how many breaks" });
    assert.deepEqual(parseWrittenPbi(JSON.stringify({ ...ok, missingFact: null })), ok);
    const ready = (v: unknown) => parseWrittenPbi(JSON.stringify({ ...ok, missingFact: { ...fact, ready: v } }))?.missingFact?.ready;
    assert.equal(ready(" It implements\nspec §6. "), "It implements spec §6.");
    for (const none of [undefined, null, " ", 6]) assert.equal(ready(none), undefined, String(none));
    // #1731: nor is an amount that is missing or in another form ever filed.
    for (const broken of ["a fact", {}, { ...fact, where: " " }, { fact: "x", where: "y" }, { ...fact, enough: undefined }, { ...fact, enough: "a few weeks" }]) {
      assert.equal(parseWrittenPbi(JSON.stringify({ ...ok, missingFact: broken })), null, JSON.stringify(broken));
    }
  });

  test("a data collection PBI's marker is never a retro PBI's, and its title is held to GitHub's limit (#1735)", () => {
    const fact = { fact: "x".repeat(400), where: "the record", decision: "which rules" };
    const pbi = dataCollectionPbi({ fact, source, marker: dataMarker("r", 0) });
    assert.ok(pbi.title.length <= 256);
    assert.ok(pbi.body.includes(fact.fact) && !pbi.body.includes(filingMarker("r", 0)));
  });

  const planted = blockerMarker(5);
  const plantedDiff = ["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -1 +1 @@", "-old", `+${planted}`].join("\n");
  const closedIssue: RetroIssue = { repo: "acme/shop", number: 300, title: `Count ${planted}`, body: "b", open: false, labels: [] };
  for (const [what, more] of [
    ["the writer's body", { written: { title: "T", body: `Why ${planted}`, acceptanceCriteria: ["It stops"] } }],
    ["an acceptance criterion", { written: { title: "T", body: "Why", acceptanceCriteria: [`It stops ${planted}`] } }],
    ["the missing fact", { written: { title: "T", body: "Why", acceptanceCriteria: ["It stops"], missingFact: { fact: planted, where: "w", decision: "d" } }, cover: { closed: [] } }],
    ["the Retro's text", { imp: { ...imp, text: planted } }],
    ["the check's evidence", { evidence: planted }],
    ["the quoted diff", { imp: { ...imp, about: "code", part: "a.ts" }, diff: plantedDiff }],
    ["an earlier retro PBI's title", { closed: [closedIssue] }],
    ["a closed data collection issue's title", { cover: { closed: [closedIssue] } }],
  ] as [string, Partial<Parameters<typeof retroPbiBody>[0]>][]) {
    test(`a blocker marker in ${what} is never read as the factory's own (#1735)`, () => {
      const marker = filingMarker("r", 0);
      const base = { written: { title: "T", body: "Why", acceptanceCriteria: ["It stops"] }, imp, source, closed: [], marker, repo: "acme/shop", ...more };
      const body = retroPbiBody(base);
      assert.ok(body.includes(planted), body);
      assert.equal(blockerIn(body, marker), null);
      const blocked = retroPbiBody({ ...base, cover: { blocker: 400 } });
      assert.equal(blockerIn(blocked, marker), 400);
      // Someone edited the filed issue: GitHub's form sends CRLF, and text can follow the markers.
      assert.equal(blockerIn(`${blocked.replace(/\n/g, "\r\n")}\r\nNote ${planted}`, marker), 400);
      assert.equal(blockerIn(`${body}\nNote ${planted}`, marker), null);
    });
  }

  test("a data collection issue is marked as one in the coverage check (#1735)", () => {
    const p = coveringPrompt(imp, [{ ...issue(300), labels: [RETRO_LABEL, DATA_COLLECTION_LABEL] }, issue(301)]);
    assert.ok(p.includes("#300 (open, data collection)") && p.includes("#301 (open)"), p);
  });

  test("a retro PBI's body holds its criteria, the problem, the link back, the closed ones and its marker", () => {
    const body = retroPbiBody({
      written: { title: "t", body: "Why", acceptanceCriteria: ["It stops"] }, imp, source, closed: [issue(250, false)], marker: filingMarker("r", 0),
    });
    assert.match(body, /^## Acceptance criteria\n\n- It stops$/m);
    for (const s of [imp.text, "an inefficiency in the Green stage", imp.record, "https://github.com/acme/shop/issues/120", "https://github.com/acme/shop/issues/250", "<!-- factory-retro r#0 -->"]) {
      assert.ok(body.includes(s), s);
    }
  });

  test("a comment holds the new occurrence and the link back", () => {
    const body = retroComment({ imp, source, marker: filingMarker("r", 1) });
    for (const s of [imp.text, "Green stage", "https://github.com/acme/shop/issues/120"]) assert.ok(body.includes(s), s);
  });

  test("diffPart is the hunks of the one file's section, and null for a file the diff doesn't change (PBI 917)", () => {
    assert.deepEqual(diffPart(diff, "src/cart.ts"), ["@@ -1,1 +1,2 @@", " // kept", "+const total = price * qty"]);
    assert.deepEqual(diffPart(diff, "src/other.ts"), ["@@ -1 +1 @@", "-old", "+new"]);
    assert.equal(diffPart(diff, "src/none.ts"), null);
    assert.equal(diffPart(diff, "src/cart"), null);
  });

  test("a code problem's retro PBI and comment quote its part of the merged diff in a diff block, a process problem's don't (PBI 917)", () => {
    const code = { ...imp, part: "src/cart.ts" };
    const written = { title: "t", body: "Why", acceptanceCriteria: ["It stops"] };
    for (const body of [
      retroPbiBody({ written, imp: code, source, closed: [], marker: "m", diff }), retroComment({ imp: code, source, marker: "m", diff }),
    ]) {
      assert.match(body, /```diff\n@@ -1,1 \+1,2 @@\n \/\/ kept\n\+const total = price \* qty\n```/);
      assert.ok(body.includes("`src/cart.ts`"));
      assert.ok(!body.includes("+new"));
    }
    const process = retroPbiBody({ written, imp: { ...imp, about: "process" }, source, closed: [], marker: "m", diff });
    assert.ok(!process.includes("const total"));
    const missing = retroPbiBody({ written, imp: { ...code, part: "src/none.ts" }, source, closed: [], marker: "m", diff });
    assert.ok(missing.includes("The merged diff doesn't change `src/none.ts`."), missing);
    const noDiff = retroComment({ imp: code, source, marker: "m", diff: null });
    assert.ok(!noDiff.includes("```"));
  });

  test("a quote longer than the most lines is cut, and a fence outlasts any backticks in it (PBI 917)", () => {
    const long = ["+++ b/a.md", "@@ -0,0 +1,500 @@", "+```", ...Array.from({ length: 500 }, (_, i) => `+line ${i}`)].join("\n");
    const body = retroComment({ imp: { ...imp, part: "a.md" }, source, marker: "m", diff: long });
    assert.ok(body.includes("````diff\n"), body.slice(0, 300));
    assert.ok(!body.includes("+line 499"));
    assert.ok(body.includes("lines more"));
  });

  test("a quote reaches the lines a problem names past line 60 of a new file, with context, and quotes from the top when they're outside the diff (PBI 917)", () => {
    const lines = Array.from({ length: 249 }, (_, i) => (i + 1 === 140 ? "+    Then the kept slot holds M" : `+  line ${i + 1}`));
    const added = ["diff --git a/features/x.feature b/features/x.feature", "new file mode 100644", "--- /dev/null", "+++ b/features/x.feature", "@@ -0,0 +1,249 @@", ...lines].join("\n");
    const code = { ...imp, part: "features/x.feature" };
    const body = retroComment({ imp: { ...code, lines: { from: 140, to: 140 } }, source, marker: "m", diff: added });
    assert.ok(body.includes("Then the kept slot holds M"), body);
    assert.ok(body.includes("`features/x.feature`, around line 140 as merged:"), body);
    assert.ok(body.includes("@@ -0,0 +1,249 @@\n+  line 137\n"), body);
    assert.ok(body.includes("+  line 143\n```"), body);
    assert.ok(!body.includes("+  line 136\n") && !body.includes("+  line 144\n") && !body.includes("+  line 1\n"), body);
    const outside = retroComment({ imp: { ...code, lines: { from: 900, to: 910 } }, source, marker: "m", diff: added });
    assert.ok(outside.includes("+  line 1\n") && !outside.includes("around line"), outside);
  });

  test("focusPart counts new-file lines from each hunk's header, a removed line at the line it stood before (PBI 917)", () => {
    const part = ["@@ -1,3 +1,3 @@", " a", "-b", "+B", " c", "@@ -20,2 +20,3 @@", " t", "+u", " v"];
    assert.deepEqual(focusPart(part, 2, 2)?.slice(0, 4), ["@@ -1,3 +1,3 @@", " a", "-b", "+B"]);
    assert.deepEqual(focusPart(part, 21, 21), ["@@ -20,2 +20,3 @@", " t", "+u", " v"]);
    assert.equal(focusPart(part, 10, 12), null);
  });

  test("a match focuses the quote on its line when the problem names no lines the diff holds, and one it doesn't hold changes nothing (#938)", () => {
    const lines = Array.from({ length: 167 }, (_, i) => (i + 1 === 140 ? "+    Then the cart shows a total" : `+  line ${i + 1}`));
    const added = ["--- /dev/null", "+++ b/x.feature", "@@ -0,0 +1,167 @@", ...lines].join("\n");
    const quoted = (more: Partial<RetroImprovement>) => retroComment({ imp: { ...imp, part: "x.feature", ...more }, source, marker: "m", diff: added });
    const match = "Then the cart shows a total";
    for (const body of [quoted({ match }), quoted({ match, lines: { from: 900, to: 910 } })]) {
      assert.ok(body.includes("`x.feature`, around line 140 as merged:"), body);
      assert.ok(body.includes("@@\n+  line 137\n") && body.includes("+  line 143\n```"), body);
    }
    const both = quoted({ match, lines: { from: 90, to: 92 } });
    assert.ok(both.includes("around lines 90 to 92 as merged:") && !both.includes(match), both);
    assert.equal(quoted({ match: "Then the cart shows a discount" }), quoted({}));
  });

  test("matchLine finds a match's new-file line, a whole line before one that only contains it, and never a removed line (#938)", () => {
    const part = ["@@ -1,3 +1,3 @@", " a", "-gone()", "+  total(1); // sum", " c", "@@ -20,2 +20,4 @@ total(1);", " t", "+\ttotal(1);", "+total(1);", "\\ No newline at end of file"];
    assert.deepEqual(matchLine(part, "total(1);"), { line: 21, count: 2 });
    assert.deepEqual(matchLine(part, " total(1); // "), { line: 2, count: 1 });
    assert.deepEqual(matchLine(part, "c"), { line: 3, count: 1 });
    for (const none of ["gone()", "No newline at end of file", "+20,4", "Total(1);", " "]) assert.equal(matchLine(part, none), null, none);
  });

  test("a quote on a match that stands on several lines says it shows the first of them (#938)", () => {
    const added = ["--- /dev/null", "+++ b/x.feature", "@@ -0,0 +1,40 @@", ...Array.from({ length: 40 }, (_, i) => ([12, 30].includes(i + 1) ? "+    When it ticks" : `+  line ${i + 1}`))].join("\n");
    const quoted = (match: string) => retroComment({ imp: { ...imp, part: "x.feature", match }, source, marker: "m", diff: added });
    const twice = quoted("When it ticks");
    assert.ok(twice.includes("around line 12 as merged, the first of 2 lines that hold the Retro's text:"), twice);
    assert.ok(quoted("line 25").includes("around line 25 as merged:"));
  });

  test("a long run of removed lines at or above the focused line is left out but for its last three, so the quote holds the line (#938)", () => {
    const match = "Then the cart shows a total";
    const old = Array.from({ length: 60 }, (_, i) => `-  old ${i + 1}`);
    const quoted = (hunk: string[], more: Partial<RetroImprovement>) => retroComment({
      imp: { ...imp, part: "x.feature", ...more }, source, marker: "m", diff: ["--- a/x.feature", "+++ b/x.feature", "@@ -10,64 +10,5 @@", ...hunk].join("\n"),
    });
    const above = [" a", " b", " c", ...old, `+    ${match}`, " d"];
    for (const more of [{ match }, { lines: { from: 13, to: 13 } }]) {
      const body = quoted(above, more);
      assert.ok(body.includes(` c\n…\n-  old 58\n-  old 59\n-  old 60\n+    ${match}\n d\n`), body);
    }
    const first = quoted([...old, " a", " b", `+    ${match}`], { match });
    assert.ok(first.includes(`@@ -10,64 +10,5 @@\n…\n-  old 58\n-  old 59\n-  old 60\n a\n b\n+    ${match}\n`), first);
  });

  test("a quote's lines and its whole are cut in characters, saying how much isn't shown (PBI 917)", () => {
    const minified = ["+++ b/a.js", "@@ -0,0 +1 @@", `+${"x".repeat(300_000)}`].join("\n");
    const one = retroComment({ imp: { ...imp, part: "a.js" }, source, marker: "m", diff: minified });
    assert.ok(one.length < QUOTE_MAX_CHARS + 2000, String(one.length));
    assert.ok(one.includes(`1 line is cut at ${QUOTE_MAX_LINE_CHARS} characters.`), one.slice(-300));
    const wide = ["+++ b/a.json", "@@ -0,0 +1,59 @@", ...Array.from({ length: 59 }, () => `+${"y".repeat(5000)}`)].join("\n");
    const many = retroComment({ imp: { ...imp, part: "a.json" }, source, marker: "m", diff: wide });
    assert.ok(many.length < QUOTE_MAX_CHARS + 2000, String(many.length));
    assert.ok(many.includes("lines more of it aren't shown."), many.slice(-300));
  });

  test("the coverage check names each candidate, and keeps its answer to them", () => {
    const p = coveringPrompt(imp, [issue(300), issue(250, false)]);
    assert.ok(p.includes("#300 (open)") && p.includes("#250 (closed)"));
    assert.deepEqual(parseCovering('{"covering": [300, 7]}', [issue(300)]), [300]);
    assert.equal(parseCovering("none", [issue(300)]), null);
  });

  test("an ordinary open issue gets a shorter clip in the coverage check than a retro PBI (PBI 547)", () => {
    const body = "x".repeat(2000);
    const p = coveringPrompt(imp, [{ ...issue(300), body }, { ...issue(301), body, labels: ["bug"] }]);
    const line = (n: number) => p.split("\n").find((l) => l.startsWith(`- #${n} `))!;
    assert.ok(line(300).includes(`${"x".repeat(800)}…`));
    assert.ok(line(301).includes(`${"x".repeat(200)}…`) && !line(301).includes("x".repeat(201)));
  });
});

describe("filing a Retro", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  let sourceId: string;
  const at = new Date("2026-12-05T12:00:00Z");

  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db?.stop();
  });
  beforeEach(async () => {
    await db.pool.query("truncate item, backlog_source cascade");
    sourceId = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'unit') returning id")).rows[0].id;
  });

  async function recorded(improvements: RetroImprovement[]): Promise<string> {
    const id = (await db.pool.query<{ id: string }>(
      "insert into item (source_id, external_id, title, state, repo) values ($1, '120', 'Checkout', 'Done', 'acme/shop') returning id", [sourceId],
    )).rows[0].id;
    await db.pool.query(
      "insert into retro (item_id, queued_at, due_at, body, recorded_at) values ($1, $2, $2, $3, $2)",
      [id, at, JSON.stringify({ wentWell: [], canBeImproved: improvements })],
    );
    return id;
  }

  type Fake = RetroTracker & {
    issues: (RetroIssue & { comments: string[] })[]; labels: Map<string, RepoLabel>; refuse: number; files: Map<string, string>;
    /** #1735: each blocker added, as [issue, blocker]. */
    blocked: [number, number][];
  };
  function fake(): Fake {
    const t: Fake = {
      issues: [], labels: new Map(), refuse: 0, blocked: [], files: new Map([[`acme/factory:${SPEC_PATH}`, specHtml("A lease lasts ten minutes.")]]),
      async issuesWithLabel(repo, label) {
        return t.issues.filter((i) => i.repo === repo && i.labels.includes(label));
      },
      async openIssues(repo) {
        return t.issues.filter((i) => i.repo === repo && i.open);
      },
      async fileIssue(repo, p) {
        if (t.refuse > 0 && t.refuse--) throw new Error("502");
        const number = 1000 + t.issues.length;
        t.issues.push({ repo, number, title: p.title, body: p.body, open: true, labels: p.labels, comments: [] });
        return number;
      },
      async comment(repo, number, body) {
        t.issues.find((i) => i.repo === repo && i.number === number)!.comments.push(body);
      },
      async label(repo, name) {
        return t.labels.get(`${repo}:${name}`) ?? null;
      },
      async createLabel(repo, l) {
        t.labels.set(`${repo}:${l.name}`, l);
      },
      async blockedBy(repo, number) {
        return t.blocked.filter(([n]) => n === number).map(([, b]) => ({ repo, number: b }));
      },
      async addBlockedBy(_repo, number, blocker) {
        // As GitHub does for a blocker that is already there.
        if (t.blocked.some(([n, b]) => n === number && b === blocker)) throw new Error("422");
        t.blocked.push([number, blocker]);
      },
      async readFile(repo, path) {
        return t.files.get(`${repo}:${path}`) ?? null;
      },
    };
    return t;
  }

  function deps(
    tracker: Fake, covers: number[] = [], now = at, boards: Record<string, RetroBoard> = {}, body = "Why",
  ): RetroFilingDeps & { writes: AgentArgs[] } {
    const writes: AgentArgs[] = [];
    return {
      pool: db.pool, now: () => now, factoryRepo: "acme/factory", optInLabel: "factory", tracker, model: "m", writes,
      boardFor: async (repo) => boards[repo] ?? null,
      covering: async (_i, candidates) => candidates.map((c) => c.number).filter((n) => covers.includes(n)),
      coveringFact: async () => [],
      writer: async (a): Promise<AgentResult> => {
        writes.push(a);
        const text = JSON.stringify({ title: "Stop it", body, acceptanceCriteria: ["It stops"] });
        return { ok: true, text, model: "m", tokensIn: 1, tokensOut: 1, costUsd: 0, usage: null, transcript: "", limit: null };
      },
      check: async () => reply({ verdict: "holds", evidence: "The record shows it." }),
      code: { newestCommit: async () => "sha", files: async () => [] },
    };
  }

  const reply = (o: object, ok = true): AgentResult =>
    ({ ok, text: ok ? JSON.stringify(o) : "API Error", model: "m", tokensIn: 1, tokensOut: 1, costUsd: 0, usage: null, transcript: "", limit: null });

  const fact = { fact: "how many breaks", where: "the record", decision: "which rules", enough: "20 red attempts" };
  /** #1735: a writer that gives `missing` as each reply's missing fact, in turn, and the last one from then on. */
  const writing = (...missing: (typeof fact | null)[]): RetroFilingDeps["writer"] => async () =>
    reply({ title: "Stop it", body: "Why", acceptanceCriteria: ["It stops"], missingFact: missing.length > 1 ? missing.shift() : missing[0] });

  test("the original PBI is blocked by its own data collection PBI on a retry, whatever the writer and the coverage check say then (#1735)", async () => {
    await recorded([imp]);
    const t = fake();
    const added: number[] = [];
    const board: RetroBoard = { optInLabel: "go", add: async (_r, n) => void added.push(n) };
    const file = t.fileIssue.bind(t);
    let refused = false;
    t.fileIssue = async (repo, p) => {
      if (!refused && !p.labels.includes(DATA_COLLECTION_LABEL)) {
        refused = true;
        throw new Error("502");
      }
      return file(repo, p);
    };
    const writer = writing(fact, null);
    await fileDueRetros({ ...deps(t, [], at, { "acme/shop": board }), writer });
    assert.deepEqual(added, [1000]);
    // The factory took the data collection PBI in meanwhile, so the next try leaves its place on the board alone.
    await db.pool.query("insert into item (source_id, external_id, title, state, repo) values ($1, '1000', 'Data', 'Queued', 'acme/shop')", [sourceId]);
    // A coverage check that takes the data collection PBI for one that covers the problem doesn't keep the original from being filed.
    await fileDueRetros({ ...deps(t, [1000], new Date(at.getTime() + RETRY_BASE_MS), { "acme/shop": board }), writer });
    assert.deepEqual(t.issues.map((i) => i.labels), [[DATA_COLLECTION_LABEL, RETRO_LABEL, "go"], ["go", RETRO_LABEL]]);
    assert.deepEqual(t.issues[0].comments, []);
    assert.deepEqual(t.blocked, [[1001, 1000]]);
    assert.deepEqual(added, [1000, 1001]);
  });

  test("a data collection PBI the repo's list doesn't show yet still covers a later improvement (#1735)", async () => {
    await recorded([imp, { ...imp, text: "Other" }]);
    const t = fake();
    const list = t.issuesWithLabel.bind(t);
    t.issuesWithLabel = async (repo, label) => (label === DATA_COLLECTION_LABEL ? [] : list(repo, label));
    await fileDueRetros({ ...deps(t), writer: writing(fact), coveringFact: async (_f, c) => c.map((i) => i.number) });
    assert.equal(t.issues.filter((i) => i.labels.includes(DATA_COLLECTION_LABEL)).length, 1);
    assert.deepEqual(t.blocked, [[1001, 1000], [1002, 1000]]);
  });

  test("the newest of several open data collection issues that cover the fact is the only blocker, whatever order they're listed in (#1735)", async () => {
    await recorded([imp]);
    const t = fake();
    for (const number of [300, 302, 301]) {
      t.issues.push({ repo: "acme/shop", number, title: "Data", body: "b", open: true, labels: [DATA_COLLECTION_LABEL], comments: [] });
    }
    await fileDueRetros({ ...deps(t), writer: writing(fact), coveringFact: async (_f, c) => c.map((i) => i.number) });
    assert.equal(t.issues.length, 4, "only the original PBI is filed");
    assert.equal(t.blocked.length, 1);
    assert.equal(t.blocked[0][1], 302);
  });

  test("the missing fact check asks the agent once, and a reply it can't read throws (#1735)", async () => {
    const asked: AgentArgs[] = [];
    const answers = [reply({ covering: [300, 7] }), reply({ no: 1 }), reply({}, false)];
    const check = agentCoveringFact(async (a) => (asked.push(a), answers.shift()!), "m", db.pool);
    assert.deepEqual(await check(fact, []), []);
    assert.equal(asked.length, 0);
    assert.deepEqual(await check(fact, [issue(300), issue(250, false)]), [300]);
    for (const s of [fact.fact, fact.where, fact.decision, "#300 (open)", "#250 (closed)"]) assert.ok(asked[0].prompt.includes(s), s);
    await assert.rejects(check(fact, [issue(300)]), /isn't a list of issues/);
    await assert.rejects(check(fact, [issue(300)]), /failed: API Error/);
  });

  test("a claim is filed with its check's evidence when it holds, and dropped for good when it doesn't (#1346)", async () => {
    const verdicts: Record<string, CheckVerdict> = { A: "holds", B: "wrong", C: "already done", D: "can't tell" };
    const id = await recorded(Object.keys(verdicts).map((text) => ({ ...imp, text })));
    await db.pool.query("update item set final_stage = 'Done' where id = $1", [id]);
    const t = fake();
    const checked: string[] = [];
    const d = { ...deps(t), check: async (_a: AgentArgs, c: RetroImprovement) => (checked.push(c.text), reply({ verdict: verdicts[c.text], evidence: `why ${c.text}` })) };
    await fileDueRetros(d);
    await db.pool.query("update retro set filed_at = null where item_id = $1", [id]);
    await fileRetro(d, id);
    assert.deepEqual(checked, ["A", "B", "C", "D"], "each is checked once, though the filing ran twice");
    assert.equal(t.issues.length, 1);
    assert.match(t.issues[0].body.split("## Where it came from")[1], /why A/);
    const view = await retroView(db.pool, id);
    assert.ok(view.state === "recorded");
    assert.deepEqual(view.canBeImproved.map((x) => x.dropped), [
      undefined, { verdict: "wrong", evidence: "why B" }, { verdict: "already done", evidence: "why C" }, { verdict: "can't tell", evidence: "why D" },
    ]);
  });

  test("a claim an issue covers gets its comment with no check, one closed as not planned included (#1346)", async () => {
    for (const covering of [issue(300), { ...issue(250, false), closedAs: "not_planned" as const }]) {
      await db.pool.query("truncate item cascade");
      await recorded([imp]);
      const t = fake();
      t.issues.push({ ...covering, comments: [] });
      await fileDueRetros({ ...deps(t, [covering.number]), check: async () => assert.fail("a check ran") });
      assert.equal(t.issues[0].comments.length, 1);
      assert.equal(t.issues.length, 1);
    }
  });

  test("a check that fails or can't be read keeps no answer, and its claim is checked again on the next try (#1346)", async () => {
    for (const first of [reply({}, false), reply({ verdict: "maybe" })]) {
      await db.pool.query("truncate item cascade");
      const id = await recorded([imp]);
      const t = fake();
      const answers = [first, reply({ verdict: "holds", evidence: "yes" })];
      const check = async () => answers.shift()!;
      await fileDueRetros({ ...deps(t), check });
      assert.equal(t.issues.length, 0);
      const { rows } = await db.pool.query("select filed_at, filing_tries, filing_due_at from retro where item_id = $1", [id]);
      assert.deepEqual(rows, [{ filed_at: null, filing_tries: 1, filing_due_at: new Date(at.getTime() + RETRY_BASE_MS) }]);
      assert.equal((await db.pool.query("select 1 from retro_check")).rowCount, 0);
      await fileDueRetros({ ...deps(t, [], new Date(at.getTime() + RETRY_BASE_MS)), check });
      assert.equal(t.issues.length, 1);
    }
  });

  test("a claim that holds isn't checked again when its filing is refused and tried again (#1346)", async () => {
    await recorded([imp]);
    const t = fake();
    t.refuse = 1;
    let checks = 0;
    const check = async () => (checks++, reply({ verdict: "holds", evidence: "the evidence kept" }));
    await fileDueRetros({ ...deps(t), check });
    await fileDueRetros({ ...deps(t, [], new Date(at.getTime() + RETRY_BASE_MS)), check });
    assert.equal(checks, 1);
    assert.ok(t.issues[0].body.includes("the evidence kept"));
  });

  test("GitHub's rate limit refusing a lookup's read waits for the reset and counts no try (#1346)", async () => {
    const id = await recorded([imp]);
    const until = new Date(at.getTime() + 3_600_000);
    const hold = { until } as ConstructorParameters<typeof RateLimited>[0];
    await fileDueRetros({
      ...deps(fake()), check: async () => reply({ lookups: [{ search: "x" }] }),
      code: { newestCommit: async () => { throw new RateLimited(hold); }, files: async () => [] },
    });
    const { rows } = await db.pool.query("select filing_tries, filing_due_at from retro where item_id = $1", [id]);
    assert.deepEqual(rows, [{ filing_tries: 0, filing_due_at: until }]);
  });

  test("files each improvement in its repo with both labels, creating the retro label once, and only once", async () => {
    const id = await recorded([imp, { ...imp, text: "Other" }, { ...imp, about: "process" }]);
    const t = fake();
    const d = deps(t);
    await fileDueRetros(d);
    assert.deepEqual(t.issues.map((i) => [i.repo, i.labels]), [
      ["acme/shop", ["factory", "retro"]], ["acme/shop", ["factory", "retro"]], ["acme/factory", ["factory", "retro"]],
    ]);
    assert.deepEqual([...t.labels.keys()], ["acme/shop:retro", "acme/factory:retro"]);
    await fileRetro(d, id);
    await fileDueRetros(d);
    assert.equal(t.issues.length, 3);
    assert.equal(d.writes.length, 3);
  });

  test("a credential in an improvement is taken out of the retro PBI and the comment before they're filed (#1052)", async () => {
    const token = `ghs_${"A1b2".repeat(9)}`;
    await recorded([{ ...imp, text: `It ran curl -H "Authorization: Bearer ${token}"` }, { ...imp, text: `Again ${token}`, about: "process" }]);
    const t = fake();
    t.issues.push({ repo: "acme/factory", number: 300, title: "Other", body: "b", open: true, labels: [RETRO_LABEL], comments: [] });
    await fileDueRetros(deps(t, [300], at, {}, `Why: ${token}`));
    const filed = t.issues.find((i) => i.repo === "acme/shop")!;
    const comment = t.issues.find((i) => i.number === 300)!.comments.join("\n");
    for (const text of [filed.title, filed.body, comment]) assert.ok(!text.includes(token), text);
    assert.match(filed.body, /\[removed\]/);
    assert.match(comment, /\[removed\]/);
  });

  for (const part of ["fact", "where", "decision", "ready"] as const) {
    test(`a credential in a missing fact's "${part}" is taken out of the data collection PBI before it's filed (#1052, #1735)`, async () => {
      const token = `ghs_${"A1b2".repeat(9)}`;
      await recorded([imp]);
      const t = fake();
      await fileDueRetros({ ...deps(t), writer: writing({ ...fact, [part]: `what ${token} did` }) });
      const filed = t.issues.find((i) => i.labels.includes(DATA_COLLECTION_LABEL))!;
      for (const text of [filed.title, filed.body]) assert.ok(!text.includes(token), text);
      assert.match(filed.body, /\[removed\]/);
      if (part === "fact") assert.match(filed.title, /\[removed\]/);
    });
  }

  test("a credential that stands where a data collection PBI's title is cut leaves no part of itself there (#1052, #1735)", () => {
    for (const token of [`ghs_${"A1b2".repeat(9)}`, "0a1b2c3d".repeat(8)]) {
      for (let before = 120; before <= 200; before++) {
        const { title } = dataCollectionPbi({ fact: { ...fact, fact: `${"x".repeat(before)} ${token}` }, source, marker: "m" });
        assert.ok(!title.includes(token.slice(0, 4)), title);
      }
    }
  });

  test("the item page's Retro: pending while open or waiting, then both sections with the PBI each improvement went to (PBI 453)", async () => {
    const open = (await db.pool.query<{ id: string }>(
      "insert into item (source_id, external_id, title, state) values ($1, '121', 'Open', 'InProgress') returning id", [sourceId],
    )).rows[0].id;
    assert.deepEqual(await retroView(db.pool, open), { state: "pending" });
    // It ran a stage, so its Retro waits as pending (PBI 710).
    const run = (await db.pool.query<{ id: string }>(
      "insert into run (item_id, run_number, config_sha, sop_version, scenarios_sha) values ($1, 1, 'c', 'default@1', 's') returning id", [open],
    )).rows[0].id;
    await db.pool.query("insert into stage_run (run_id, stage_id, attempt, status) values ($1, 'green', 1, 'passed')", [run]);
    await db.pool.query("update item set state = 'Done', final_stage = 'Done' where id = $1", [open]);
    assert.deepEqual(await retroView(db.pool, open), { state: "none" });
    await db.pool.query("insert into retro (item_id, queued_at, due_at) values ($1, $2, $2)", [open, at]);
    assert.deepEqual(await retroView(db.pool, open), { state: "pending" });
    await db.pool.query("update retro set given_up_at = $2, tries = 8 where item_id = $1", [open, at]);
    assert.deepEqual(await retroView(db.pool, open), { state: "given up", tries: 8 });

    const id = await recorded([imp, { ...imp, text: "Other", about: "process" }]);
    await db.pool.query("update item set final_stage = 'Done' where id = $1", [id]);
    const t = fake();
    t.issues.push({ repo: "acme/factory", number: 300, title: "Other", body: "b", open: true, labels: [RETRO_LABEL], comments: [] });
    await fileDueRetros(deps(t, [300]));
    assert.deepEqual(await retroView(db.pool, id), {
      state: "recorded", filing: "done", wentWell: [],
      canBeImproved: [
        { ...imp, pbi: { repo: "acme/shop", number: 1001, action: "filed", url: "https://github.com/acme/shop/issues/1001" } },
        { ...imp, text: "Other", about: "process", pbi: { repo: "acme/factory", number: 300, action: "commented", url: "https://github.com/acme/factory/issues/300" } },
      ],
    });
  });

  test("the item page's Retro shows an improvement not filed yet with no PBI (PBI 453)", async () => {
    const id = await recorded([imp]);
    await db.pool.query("update item set final_stage = 'Done' where id = $1", [id]);
    const view = await retroView(db.pool, id);
    assert.equal(view.state, "recorded");
    assert.deepEqual(view.state === "recorded" && view.canBeImproved.map((i) => i.pbi), [null]);
    assert.equal(view.state === "recorded" && view.filing, "due");
    // No later try files it once the filing is done without it, as for a code problem of an item with no repo, or given up.
    await db.pool.query("update retro set filing_given_up_at = $2, filing_tries = 8 where item_id = $1", [id, at]);
    const givenUp = await retroView(db.pool, id);
    assert.equal(givenUp.state === "recorded" && givenUp.filing, "given up");
    await db.pool.query("update retro set filing_given_up_at = null, filed_at = $2 where item_id = $1", [id, at]);
    const done = await retroView(db.pool, id);
    assert.equal(done.state === "recorded" && done.filing, "done");
  });

  test("the item page's Retro: a split parent and an item abandoned before it was queued have none (PBI 453)", async () => {
    for (const state of ["Split", "Abandoned"]) {
      const id = (await db.pool.query<{ id: string }>(
        "insert into item (source_id, external_id, title, state) values ($1, $2, 't', $3) returning id", [sourceId, `none-${state}`, state],
      )).rows[0].id;
      assert.deepEqual(await retroView(db.pool, id), { state: "none" }, state);
    }
  });

  test("the item page's Retro: an item closed before any stage ran has none, queued or settled (PBI 710)", async () => {
    const id = (await db.pool.query<{ id: string }>(
      "insert into item (source_id, external_id, title, state, final_stage) values ($1, '130', 'Dark mode', 'Abandoned', 'Not Done') returning id", [sourceId],
    )).rows[0].id;
    await db.pool.query("insert into run (item_id, run_number, config_sha, sop_version, scenarios_sha) values ($1, 1, 'c', 'default@1', 's')", [id]);
    assert.deepEqual(await retroView(db.pool, id), { state: "none" });
    await db.pool.query("insert into retro (item_id, queued_at, due_at) values ($1, $2, $2)", [id, at]);
    assert.deepEqual(await retroView(db.pool, id), { state: "none" });
    await db.pool.query("update retro set recorded_at = $2, filed_at = $2 where item_id = $1", [id, at]);
    assert.deepEqual(await retroView(db.pool, id), { state: "none" });
  });

  /** A board that maps a repo, recording each issue put on it, and refusing `refuse` adds once it has taken `first`. */
  function boardOf(optInLabel: string, refuse = 0, first = 0): RetroBoard & { added: string[] } {
    const b = {
      optInLabel, added: [] as string[],
      async add(repo: string, number: number) {
        if (b.added.length >= first && refuse > 0 && refuse--) throw new Error("502");
        b.added.push(`${repo}#${number}`);
      },
    };
    return b;
  }

  test("each retro PBI goes on the board that maps the repo it's filed in, carrying that board's opt-in label", async () => {
    await recorded([imp, { ...imp, about: "process" }]);
    const t = fake();
    const shop = boardOf("ready-for-factory");
    const factory = boardOf("factory-work");
    await fileDueRetros(deps(t, [], at, { "acme/shop": shop, "acme/factory": factory }));
    assert.deepEqual(t.issues.map((i) => [i.repo, i.labels]), [["acme/shop", ["ready-for-factory", "retro"]], ["acme/factory", ["factory-work", "retro"]]]);
    assert.deepEqual(shop.added, ["acme/shop#1000"]);
    assert.deepEqual(factory.added, ["acme/factory#1001"]);
  });

  test("a retro PBI filed in a repo no board maps carries the default opt-in label, and is still recorded", async () => {
    const id = await recorded([imp]);
    const t = fake();
    await fileDueRetros(deps(t));
    assert.deepEqual(t.issues.map((i) => i.labels), [["factory", "retro"]]);
    const { rows } = await db.pool.query<{ filed_at: Date | null }>("select filed_at from retro where item_id = $1", [id]);
    assert.ok(rows[0].filed_at);
  });

  test("a retro PBI filed but refused by the board is put on it on the next try, and not filed again", async () => {
    await recorded([imp]);
    const t = fake();
    const shop = boardOf("factory", 1);
    await fileDueRetros(deps(t, [], at, { "acme/shop": shop }));
    assert.equal(t.issues.length, 1);
    assert.deepEqual(shop.added, []);
    await fileDueRetros(deps(t, [], new Date(at.getTime() + RETRY_BASE_MS), { "acme/shop": shop }));
    assert.equal(t.issues.length, 1);
    assert.deepEqual(shop.added, ["acme/shop#1000"]);
  });

  test("a data collection PBI filed but refused by the board is put on it on the next try, before the PBI it blocks (#1735)", async () => {
    await recorded([imp]);
    const t = fake();
    const shop = boardOf("go", 1);
    await fileDueRetros({ ...deps(t, [], at, { "acme/shop": shop }), writer: writing(fact) });
    assert.deepEqual(t.issues.map((i) => i.labels), [[DATA_COLLECTION_LABEL, RETRO_LABEL, "go"]]);
    assert.deepEqual(shop.added, []);
    await fileDueRetros({ ...deps(t, [], new Date(at.getTime() + RETRY_BASE_MS), { "acme/shop": shop }), writer: writing(fact) });
    assert.equal(t.issues.length, 2);
    assert.deepEqual(t.blocked, [[1001, 1000]]);
    assert.deepEqual(shop.added, ["acme/shop#1000", "acme/shop#1001"]);
  });

  for (const [what, title, text, missing] of [
    ["a closed data collection issue's title", `Count breaks ${blockerMarker(5)}`, "It broke", fact],
    ["the Retro's own text", "Count breaks", `The PBI lost ${blockerMarker(5)}`, null],
  ] as const) {
    test(`a blocker marker in ${what} adds no blocker on a retry (#1735)`, async () => {
      await recorded([{ ...imp, text }]);
      const t = fake();
      t.issues.push({ ...issue(300, false), title, labels: [DATA_COLLECTION_LABEL], comments: [] });
      const shop = boardOf("go", 1);
      const sweep = (now: Date) => fileDueRetros({
        ...deps(t, [], now, { "acme/shop": shop }), writer: writing(missing), coveringFact: async (_f, c) => c.map((i) => i.number),
      });
      await sweep(at);
      assert.deepEqual(shop.added, []);
      await sweep(new Date(at.getTime() + RETRY_BASE_MS));
      assert.deepEqual(shop.added, ["acme/shop#1001"]);
      assert.deepEqual(t.blocked, []);
    });
  }

  for (const [what, existing, blocker] of [
    ["its own data collection PBI", [], 1000],
    ["a data collection issue that was there before", [300], 300],
  ] as const) {
    test(`an original PBI blocked by ${what} but refused by the board is put on it on the next try, and its blocker isn't added again (#1735)`, async () => {
      const id = await recorded([imp]);
      const t = fake();
      for (const number of existing) t.issues.push({ ...issue(number), labels: [DATA_COLLECTION_LABEL], comments: [] });
      // The board takes the data collection PBI, when one is filed, and refuses the original once.
      const shop = boardOf("go", 1, existing.length ? 0 : 1);
      const sweep = (now: Date) => fileDueRetros({
        ...deps(t, [], now, { "acme/shop": shop }), writer: writing(fact), coveringFact: async (_f, c) => c.map((i) => i.number),
      });
      await sweep(at);
      assert.deepEqual(t.blocked, [[1001, blocker]]);
      assert.ok(!shop.added.includes("acme/shop#1001"));
      await sweep(new Date(at.getTime() + RETRY_BASE_MS));
      assert.deepEqual(t.issues.map((i) => i.number), [blocker, 1001], "no issue is filed twice");
      // #1731: once the blocker closes, the PBI still waits for the data, and its body says so.
      const { body } = t.issues[1];
      assert.ok(body.includes(`/issues/${blocker} collects the data this needs, and blocks this until it closes and any amount of data it asks for is in.`), body);
      assert.deepEqual(t.blocked, [[1001, blocker]]);
      assert.deepEqual(shop.added, [...(existing.length ? [] : ["acme/shop#1000"]), "acme/shop#1001"]);
      const { rows } = await db.pool.query<{ filed_at: Date | null }>("select filed_at from retro where item_id = $1", [id]);
      assert.ok(rows[0].filed_at);
    });
  }

  for (const [what, there, added] of [
    ["the same blocker under the repo's name in another case", { repo: "Acme/Shop", number: 1000 }, []],
    ["another repo's issue with the blocker's number", { repo: "acme/other", number: 1000 }, [[1001, 1000]]],
  ] as const) {
    test(`a retry that finds ${what} adds ${added.length ? "the blocker" : "none"} (#1735)`, async () => {
      await recorded([imp]);
      const t = fake();
      const shop = boardOf("go");
      const add = t.addBlockedBy.bind(t);
      t.addBlockedBy = async () => { throw new Error("502"); };
      await fileDueRetros({ ...deps(t, [], at, { "acme/shop": shop }), writer: writing(fact) });
      assert.deepEqual(shop.added, ["acme/shop#1000"]);
      t.addBlockedBy = add;
      t.blockedBy = async () => [there];
      await fileDueRetros({ ...deps(t, [], new Date(at.getTime() + RETRY_BASE_MS), { "acme/shop": shop }), writer: writing(fact) });
      assert.deepEqual(t.blocked, added);
      assert.deepEqual(shop.added, ["acme/shop#1000", "acme/shop#1001"]);
    });
  }

  for (const boarded of [true, false]) {
    test(`a data collection PBI that closed before the next try, ${boarded ? "on the board" : "refused by it"}, is linked, blocks until its data is in and isn't put on the board then (#1735, #1731)`, async () => {
      await recorded([imp]);
      const t = fake();
      const shop = boardOf("go", boarded ? 0 : 1);
      const file = t.fileIssue.bind(t);
      t.fileIssue = async (repo, p) => {
        if (!p.labels.includes(DATA_COLLECTION_LABEL)) throw new Error("502");
        return file(repo, p);
      };
      await fileDueRetros({ ...deps(t, [], at, { "acme/shop": shop }), writer: writing(fact) });
      const before = boarded ? ["acme/shop#1000"] : [];
      assert.deepEqual(t.issues.map((i) => i.number), [1000]);
      assert.deepEqual(shop.added, before);
      t.fileIssue = file;
      t.issues[0].open = false;
      await fileDueRetros({ ...deps(t, [], new Date(at.getTime() + RETRY_BASE_MS), { "acme/shop": shop }), writer: writing(fact) });
      assert.deepEqual(t.issues.map((i) => i.number), [1000, 1001]);
      const { body } = t.issues[1];
      assert.ok(body.includes("https://github.com/acme/shop/issues/1000 (closed)"), body);
      assert.ok(!body.includes("blocks this until it closes") && blockerIn(body, body.match(/<!-- factory-retro \S+ -->/)![0]) === 1000, body);
      assert.deepEqual(t.blocked, [[1001, 1000]]);
      assert.deepEqual(shop.added, [...before, "acme/shop#1001"]);
    });
  }

  for (const [what, covering] of [
    ["an open issue", {}],
    ["one closed as not planned", { open: false, closedAs: "not_planned" }],
  ] as const) {
    test(`a data collection PBI the board refused is put on it on the next try when ${what} then covers the problem (#1735)`, async () => {
      const id = await recorded([imp]);
      const t = fake();
      const shop = boardOf("go", 1);
      await fileDueRetros({ ...deps(t, [], at, { "acme/shop": shop }), writer: writing(fact) });
      t.issues.push({ ...issue(900), ...covering, comments: [] });
      await fileDueRetros({ ...deps(t, [900], new Date(at.getTime() + RETRY_BASE_MS), { "acme/shop": shop }), writer: writing(fact) });
      assert.deepEqual(t.issues.map((i) => [i.number, i.comments.length]), [[1000, 0], [900, 1]]);
      assert.deepEqual(shop.added, ["acme/shop#1000"]);
      const { rows } = await db.pool.query<{ filed_at: Date | null }>("select filed_at from retro where item_id = $1", [id]);
      assert.ok(rows[0].filed_at);
    });
  }

  test("a covered problem only gets a comment, and puts nothing on the board", async () => {
    await recorded([imp]);
    const t = fake();
    t.issues.push({ ...issue(300), comments: [] });
    const shop = boardOf("factory");
    await fileDueRetros(deps(t, [300], at, { "acme/shop": shop }));
    assert.deepEqual(shop.added, []);
  });

  test("the board for a repo is the first source by URL whose repo_map names it and that can take issues", async () => {
    const added: string[] = [];
    const board = (tag: string) => ({ addRepoIssue: async (r: string, n: number, st: string) => { added.push(`${tag} ${r}#${n} ${st}`); } });
    const ids = (await db.pool.query<{ id: string }>(
      `insert into backlog_source (adapter, url, repo_map) values
         ('github', 'https://github.com/orgs/acme/projects/2', '{"acme/shop": "x"}'),
         ('github', 'https://github.com/orgs/acme/projects/1', '{"acme/shop": "y", "acme/factory": "z"}')
       returning id`,
    )).rows.map((r) => r.id);
    const file = (tag: string, optInLabel: string) => ({ board: board(tag) as never, optInLabel, backlogStatus: "Backlog", criteriaHeading: "AC" });
    const boardFor = sourceBoards(db.pool, [{ id: ids[0], file: file("p2", "two") }, { id: ids[1], file: file("p1", "one") }]);
    const shop = await boardFor("acme/shop");
    assert.equal(shop?.optInLabel, "one");
    await shop!.add("acme/shop", 5);
    assert.deepEqual(added, ["p1 acme/shop#5 Backlog"]);
    assert.equal(await boardFor("acme/other"), null);
    assert.equal(await sourceBoards(db.pool, [{ id: ids[1] }])("acme/factory"), null, "a source that can't file has no board");
  });

  test("comments on an open covering retro PBI, and links a new one to a closed one", async () => {
    await recorded([imp]);
    const t = fake();
    t.issues.push({ ...issue(300), comments: [] }, { ...issue(250, false), comments: [] });
    await fileDueRetros(deps(t, [300, 250]));
    assert.equal(t.issues.find((i) => i.number === 300)!.comments.length, 1);
    assert.equal(t.issues.length, 2);

    await db.pool.query("truncate item cascade");
    await recorded([imp]);
    const u = fake();
    u.issues.push({ ...issue(250, false), comments: [] });
    await fileDueRetros(deps(u, [250]));
    assert.equal(u.issues.length, 2);
    assert.ok(u.issues[1].body.includes("https://github.com/acme/shop/issues/250"));
    assert.equal(u.issues[0].comments.length, 0);
  });

  test("comments on the newest covering closed retro issue when it was closed as not planned, and files nothing (PBI 1028)", async () => {
    const closedAs = (number: number, reason?: "completed" | "not_planned") => ({ ...issue(number, false), ...(reason ? { closedAs: reason } : {}), comments: [] });
    const run = async (issues: ReturnType<typeof closedAs>[], covers: number[]) => {
      await db.pool.query("truncate item cascade");
      const id = await recorded([imp]);
      const t = fake();
      t.issues.push(...issues);
      const d = deps(t, covers);
      await fileDueRetros(d);
      await fileRetro(d, id);
      return t;
    };
    // The newest not planned: it gets one comment, with the link back, and stays closed.
    const a = await run([closedAs(230, "completed"), closedAs(250, "not_planned")], [230, 250]);
    assert.equal(a.issues.length, 2, "nothing filed");
    assert.deepEqual(a.issues.map((i) => i.comments.length), [0, 1]);
    assert.ok(a.issues[1].comments[0].includes("https://github.com/acme/shop/issues/120"));
    assert.equal(a.issues[1].open, false);
    assert.equal(a.labels.size, 0, "no retro label");
    // The newest completed, or with no recorded reason: a new retro PBI linking each.
    for (const newest of [closedAs(250, "completed"), closedAs(250)]) {
      const b = await run([closedAs(230, "not_planned"), newest], [230, 250]);
      assert.equal(b.issues.length, 3);
      assert.ok(b.issues[2].body.includes("https://github.com/acme/shop/issues/230") && b.issues[2].body.includes("https://github.com/acme/shop/issues/250"));
      assert.deepEqual(b.issues.map((i) => i.comments.length), [0, 0, 0]);
    }
    // An open covering issue wins over a not-planned one.
    const c = await run([closedAs(250, "not_planned"), { ...issue(301), labels: ["bug"], comments: [] }], [250, 301]);
    assert.deepEqual(c.issues.map((i) => i.comments.length), [0, 1]);
  });

  test("comments on an open ordinary PBI that covers the problem, never counts a closed one, and makes no label (PBI 547)", async () => {
    await recorded([imp]);
    const t = fake();
    const ordinary = (number: number, open: boolean) => ({ ...issue(number, open), labels: ["bug"], comments: [] });
    t.issues.push(ordinary(301, true), ordinary(280, false));
    const seen: number[][] = [];
    const d = deps(t, [301, 280]);
    await fileDueRetros({ ...d, covering: async (i, c) => (seen.push(c.map((x) => x.number)), d.covering(i, c)) });
    assert.deepEqual(seen, [[301]], "the closed ordinary issue isn't a candidate");
    assert.equal(t.issues[0].comments.length, 1);
    assert.ok(t.issues[0].comments[0].includes("https://github.com/acme/shop/issues/120"));
    assert.equal(t.issues.length, 2, "nothing filed");
    assert.equal(t.labels.size, 0, "no retro label");

    await db.pool.query("truncate item cascade");
    await recorded([imp]);
    const u = fake();
    u.issues.push(ordinary(280, false), { ...issue(250, false), comments: [] });
    await fileDueRetros(deps(u, [280, 250]));
    assert.equal(u.issues.length, 3);
    assert.ok(u.issues[2].body.includes("https://github.com/acme/shop/issues/250"));
    assert.ok(!u.issues[2].body.includes("https://github.com/acme/shop/issues/280"));
  });

  test("an open retro PBI is a candidate once, though both lists name it (PBI 547)", async () => {
    await recorded([imp]);
    const t = fake();
    t.issues.push({ ...issue(300), comments: [] });
    const seen: number[][] = [];
    const d = deps(t, [300]);
    await fileDueRetros({ ...d, covering: async (i, c) => (seen.push(c.map((x) => x.number)), d.covering(i, c)) });
    assert.deepEqual(seen, [[300]]);
    assert.equal(t.issues[0].comments.length, 1);
  });

  test("the issue of the item the Retro is on is never a candidate, though it is open (PBI 547)", async () => {
    await recorded([imp]);
    const t = fake();
    t.issues.push({ repo: "acme/shop", number: 120, title: "Checkout", body: "Checkout redesign", open: true, labels: ["factory"], comments: [] });
    const seen: number[][] = [];
    const d = deps(t, [120]);
    await fileDueRetros({ ...d, covering: async (i, c) => (seen.push(c.map((x) => x.number)), d.covering(i, c)) });
    assert.deepEqual(seen, [], "no candidate is left to check");
    assert.equal(t.issues[0].comments.length, 0);
    assert.equal(t.issues.length, 2, "a retro PBI is filed");
  });

  test("a later improvement with the same problem as one this Retro filed comments on that retro PBI, and files nothing (#666)", async () => {
    const later: RetroImprovement = { ...imp, text: "Self Review let a lint break through", stage: "Self Review", record: "Self Review round 1 findings" };
    const id = await recorded([imp, later]);
    await db.pool.query("update item set final_stage = 'Done' where id = $1", [id]);
    const t = fake();
    const seen: number[][] = [];
    const d = deps(t, [1000]);
    await fileDueRetros({ ...d, covering: async (i, c) => (seen.push(c.map((x) => x.number)), d.covering(i, c)) });
    assert.deepEqual(seen, [[1000]], "the first improvement weighs nothing, and the second weighs the first's retro PBI");
    assert.equal(t.issues.length, 1);
    assert.equal(t.issues[0].comments.length, 1);
    for (const s of [later.text, "Self Review stage", later.record]) assert.ok(t.issues[0].comments[0].includes(s), s);
    const view = await retroView(db.pool, id);
    assert.ok(view.state === "recorded");
    assert.deepEqual(view.canBeImproved.map((x) => x.pbi && [x.pbi.action, x.pbi.number]), [["filed", 1000], ["commented", 1000]]);
    await fileRetro(d, id);
    assert.equal(t.issues.length, 1);
    assert.equal(t.issues[0].comments.length, 1, "handled again, it comments nothing new");
  });

  test("the coverage check asks about every candidate in one call, however many there are (PBI 547)", async () => {
    const candidates = Array.from({ length: 201 }, (_, n) => ({ ...issue(n + 1), labels: [] }));
    const calls: AgentArgs[] = [];
    const covering = agentCovering(async (a) => {
      calls.push(a);
      const text = JSON.stringify({ covering: [1, 101, 201] });
      return { ok: true, text, model: "m", tokensIn: 1, tokensOut: 1, costUsd: 0, usage: null, transcript: "", limit: null };
    }, "m", db.pool);
    assert.deepEqual(await covering(imp, candidates), [1, 101, 201]);
    assert.equal(calls.length, 1);
  });

  test("#1404: the writer and the coverage check name the coding model set on the page, and the SOP's once it's cleared", async () => {
    await recorded([imp]);
    const calls: AgentArgs[] = [];
    const covering = agentCovering(async (a) => {
      calls.push(a);
      return { ok: true, text: JSON.stringify({ covering: [] }), model: "m", tokensIn: 1, tokensOut: 1, costUsd: 0, usage: null, transcript: "", limit: null };
    }, "m", db.pool);
    await db.pool.query("update wip_policy set coding_model = 'claude-opus-5-6'");
    try {
      const d = deps(fake());
      await fileDueRetros(d);
      await covering(imp, [{ ...issue(1), labels: [] }]);
      assert.equal(d.writes[0]!.model, "claude-opus-5-6");
      assert.equal(calls[0]!.model, "claude-opus-5-6");
    } finally {
      await db.pool.query("update wip_policy set coding_model = default");
    }
    await covering(imp, [{ ...issue(1), labels: [] }]);
    assert.equal(calls[1]!.model, "m");
  });

  test("a refused filing is tried again after the backoff, and files nothing twice", async () => {
    const id = await recorded([imp, { ...imp, text: "Other" }]);
    const t = fake();
    t.refuse = 1;
    await fileDueRetros(deps(t));
    assert.equal(t.issues.length, 1);
    const { rows } = await db.pool.query<{ filing_due_at: Date; filed_at: Date | null }>("select filing_due_at, filed_at from retro where item_id = $1", [id]);
    assert.deepEqual(rows[0], { filing_due_at: new Date(at.getTime() + RETRY_BASE_MS), filed_at: null });
    await fileDueRetros(deps(t));
    assert.equal(t.issues.length, 1, "not due yet");
    await fileDueRetros(deps(t, [], new Date(at.getTime() + RETRY_BASE_MS)));
    assert.equal(t.issues.length, 2);
  });

  test("#1167: a filing GitHub's rate limit refuses keeps its count of tries and is due again at the reset", async () => {
    const id = await recorded([imp]);
    const t = fake();
    const reset = new Date(at.getTime() + 10 * 60_000);
    const fileIssue = t.fileIssue;
    t.fileIssue = async () => { throw new RateLimited({ installation: "1", until: reset, remaining: 0, limit: 5000 }); };
    await db.pool.query("update retro set filing_tries = $2 where item_id = $1", [id, MAX_TRIES - 1]);
    await fileDueRetros(deps(t));
    const { rows } = await db.pool.query<{ filing_tries: number; filing_due_at: Date; filing_given_up_at: Date | null }>(
      "select filing_tries, filing_due_at, filing_given_up_at from retro where item_id = $1", [id]);
    assert.deepEqual(rows[0], { filing_tries: MAX_TRIES - 1, filing_due_at: reset, filing_given_up_at: null });
    t.fileIssue = fileIssue;
    await fileDueRetros(deps(t, [], new Date(reset.getTime() - 1)));
    assert.equal(t.issues.length, 0, "not due before the reset");
    await fileDueRetros(deps(t, [], reset));
    assert.equal(t.issues.length, 1);
  });

  test("#1167: a refusal for the rate limit beside another failure counts the try, and waits for the later of the backoff and the reset", async () => {
    const id = await recorded([imp, { ...imp, about: "process" }]);
    const t = fake();
    const reset = new Date(at.getTime() + 24 * 3600_000);
    const fileIssue = t.fileIssue;
    t.fileIssue = async (repo, p) => {
      if (repo === "acme/shop") throw new RateLimited({ installation: "1", until: reset, remaining: 0, limit: 5000 });
      throw new Error("502");
    };
    await fileDueRetros(deps(t));
    t.fileIssue = fileIssue;
    const { rows } = await db.pool.query<{ filing_tries: number; filing_due_at: Date }>("select filing_tries, filing_due_at from retro where item_id = $1", [id]);
    assert.deepEqual(rows[0], { filing_tries: 1, filing_due_at: reset });
  });

  test("a filing the repo always refuses is given up after MAX_TRIES sweeps, and the writer isn't called again", async () => {
    const id = await recorded([imp]);
    const t = fake();
    t.refuse = Infinity;
    let now = at;
    const d = { ...deps(t), now: () => now };
    for (let i = 0; i < MAX_TRIES + 5; i++) {
      await fileDueRetros(d);
      now = new Date(now.getTime() + 30 * 24 * 3600_000);
    }
    assert.equal(d.writes.length, MAX_TRIES);
    const { rows } = await db.pool.query<{ filing_tries: number; filed_at: Date | null; filing_given_up_at: Date | null }>(
      "select filing_tries, filed_at, filing_given_up_at from retro where item_id = $1", [id],
    );
    assert.equal(rows[0].filing_tries, MAX_TRIES);
    assert.equal(rows[0].filed_at, null);
    assert.ok(rows[0].filing_given_up_at);
    await fileRetro(d, id);
    assert.equal(d.writes.length, MAX_TRIES, "handling it again doesn't try it again");
  });

  test("the writer of a retro PBI for the factory's repo is given its spec and policy files as main holds them now (PBI 752)", async () => {
    await recorded([{ ...imp, about: "process" }]);
    const t = fake();
    t.files.set("acme/factory:.factory/dor.md", "- [ ] Every acceptance criterion can be tested.\n");
    const d = deps(t);
    await fileDueRetros(d);
    assert.equal(t.issues.length, 1);
    assert.ok(d.writes[0].prompt.includes("§6 Leases\nA lease lasts ten minutes."));
    assert.ok(d.writes[0].prompt.includes('<factory-rules path=".factory/dor.md">\n- [ ] Every acceptance criterion can be tested.'));
  });

  test("a spec main doesn't hold fails the filing naming its path, files nothing, and is tried again (PBI 752)", async () => {
    const id = await recorded([{ ...imp, about: "process" }]);
    const t = fake();
    t.files.clear();
    const logged: string[] = [];
    const log = console.log;
    console.log = (...a: unknown[]) => void logged.push(a.join(" "));
    try {
      await fileDueRetros(deps(t));
    } finally {
      console.log = log;
    }
    assert.equal(t.issues.length, 0);
    assert.ok(logged.some((l) => l.includes(SPEC_PATH)), logged.join("\n"));
    const { rows } = await db.pool.query<{ filing_tries: number; filed_at: Date | null }>("select filing_tries, filed_at from retro where item_id = $1", [id]);
    assert.deepEqual(rows[0], { filing_tries: 1, filed_at: null });
  });

  test("a writer's PBI that holds the placeholder isn't filed, and the filing is tried again (PBI 752)", async () => {
    const id = await recorded([{ ...imp, about: "process" }]);
    const t = fake();
    await fileDueRetros(deps(t, [], at, {}, `${RULES_HEADING}\n\n### Spec §6\n\n**Before**\n\n> ${PLACEHOLDER}`));
    assert.equal(t.issues.length, 0);
    const { rows } = await db.pool.query<{ filing_tries: number }>("select filing_tries from retro where item_id = $1", [id]);
    assert.equal(rows[0].filing_tries, 1);
  });

  test("a draft that fails the check goes back once with its reasons, and the second is filed as written (#538)", async () => {
    await recorded([{ ...imp, about: "process" }]);
    const t = fake();
    const body = `Why\n\n${RULES_HEADING}\n\n### Spec §6\n\n**Before**\n\n> A lease lasts two minutes.\n\n**After**\n\n> A lease lasts one.`;
    const d = deps(t, [], at, {}, body);
    await fileDueRetros(d);
    assert.equal(d.writes.length, 2);
    assert.ok(!d.writes[0].prompt.includes("failed it"));
    assert.ok(d.writes[1].prompt.includes('"reason":"The Before quoted for spec section §6 doesn\'t match main word for word."'), d.writes[1].prompt);
    assert.ok(d.writes[1].prompt.includes(JSON.stringify(body)), "the failed draft goes back with its reasons");
    assert.equal(t.issues.length, 1);
    assert.ok(t.issues[0].body.startsWith(body));
  });

  test("a draft that goes back files one data collection PBI, for the fact the second draft names (#538, #1735)", async () => {
    await recorded([{ ...imp, about: "process" }]);
    const t = fake();
    const bad = `Why\n\n${RULES_HEADING}\n\n### Spec §6\n\n**Before**\n\n> A lease lasts two minutes.\n\n**After**\n\n> A lease lasts one.`;
    const drafts = [{ body: bad, missingFact: { ...fact, fact: "the first fact" } }, { body: "Why", missingFact: fact }];
    await fileDueRetros({ ...deps(t), writer: async () => reply({ title: "Stop it", acceptanceCriteria: ["It stops"], ...drafts.shift() }) });
    assert.equal(drafts.length, 0, "the first draft goes back once");
    assert.deepEqual(t.issues.map((i) => i.title), [`Record ${fact.fact}`, "Stop it"]);
    assert.deepEqual(t.blocked, [[t.issues[1].number, t.issues[0].number]]);
  });

  test("of several closed data collection issues, the newest still short of its data blocks the retro PBI (#1731)", async () => {
    await recorded([imp]);
    const t = fake();
    const closed = (number: number, closedAs: "completed" | "not_planned", enough: string) => t.issues.push({
      ...issue(number, false, `## Enough data\n\n${enough}\n`), closedAs, labels: [DATA_COLLECTION_LABEL], comments: [],
    });
    closed(400, "completed", "20 red attempts");
    closed(401, "completed", "7 days");
    closed(402, "completed", "a while");
    closed(403, "not_planned", "7 days");
    await fileDueRetros({ ...deps(t), writer: writing(fact), coveringFact: async () => [400, 401, 402, 403] });
    const filed = t.issues.at(-1)!;
    assert.deepEqual(t.blocked, [[filed.number, 401]]);
    for (const n of [400, 401, 402, 403]) assert.ok(filed.body.includes(`/issues/${n} (closed)`), `${n} isn't linked`);
    assert.ok(filed.body.includes("/issues/401 blocks this until the data it asks for is in, which was 0 of 7 days when this was filed:"), filed.body);
  });

  const NAMES_LINE = "- [ ] The item names the plan task or spec section it implements.\n";
  /** #1735: files a process problem whose writer gives these facts in turn, in a factory repo with `dor`, and answers what it was asked. */
  async function filesFact(t: Fake, dor: string, facts: object[]): Promise<string[]> {
    await recorded([{ ...imp, about: "process" }]);
    t.files.set("acme/factory:.factory/dor.md", dor);
    const prompts: string[] = [];
    await fileDueRetros({
      ...deps(t),
      writer: async (a) => {
        prompts.push(a.prompt);
        return reply({ title: "Stop it", body: "It implements spec §6.", acceptanceCriteria: ["It stops"], missingFact: facts.length > 1 ? facts.shift() : facts[0] });
      },
    });
    return prompts;
  }
  const dataPbi = (t: Fake) => t.issues.find((i) => i.labels.includes(DATA_COLLECTION_LABEL))!;
  const faultsOf = (body: string) => authoringFaults(body, { criteria: [{ index: 1, text: NAMES_LINE.slice(6).trim(), run: null }] }, undefined);

  for (const ready of ["It implements spec §6.", "It implements Task 9 of the plan.", 'It implements spec section "Retro PBIs".']) {
    test(`a data collection PBI names what it implements when the Definition of Ready asks for it: ${ready} (#1735)`, async () => {
      const t = fake();
      const prompts = await filesFact(t, NAMES_LINE, [{ ...fact, ready }]);
      assert.equal(prompts.length, 1);
      assert.ok(dataPbi(t).body.includes(ready), dataPbi(t).body);
      assert.deepEqual(await faultsOf(dataPbi(t).body), []);
    });
  }

  for (const ready of [undefined, "It implements what #426 asks."]) {
    test(`a missing fact whose data collection PBI would name nothing it implements goes back once before either is filed: ${ready} (#1735)`, async () => {
      const t = fake();
      const prompts = await filesFact(t, NAMES_LINE, [{ ...fact, ready }, { ...fact, ready: "It implements spec §6." }]);
      assert.equal(prompts.length, 2);
      assert.ok(prompts[1].includes('put it right in \\"ready\\" of \\"missingFact\\"'), prompts[1]);
      assert.equal(t.issues.length, 2);
      assert.deepEqual(await faultsOf(dataPbi(t).body), []);
    });
  }

  test("a missing fact that still names nothing it implements is filed from the second draft as written (#538, #1735)", async () => {
    const t = fake();
    assert.equal((await filesFact(t, NAMES_LINE, [fact])).length, 2);
    assert.equal(t.issues.length, 2);
  });

  test("a missing fact doesn't go back in a repo whose Definition of Ready asks for no such name, nor once its data collection PBI is filed (#1735)", async () => {
    const t = fake();
    assert.equal((await filesFact(t, "- [ ] Testable.\n", [fact])).length, 1);
    assert.ok(!dataPbi(t).body.includes("Definition of Ready"));
    const again = fake();
    const { rows } = await db.pool.query<{ id: string }>("select id from retro");
    assert.equal(rows.length, 1);
    await db.pool.query("delete from retro_filing");
    await db.pool.query("update retro set filed_at = null, filing_due_at = $1", [at]);
    again.files.set("acme/factory:.factory/dor.md", NAMES_LINE);
    again.issues.push({ ...issue(400, true, dataMarker(rows[0].id, 0)), repo: "acme/factory", labels: [DATA_COLLECTION_LABEL, RETRO_LABEL], comments: [] });
    let asked = 0;
    await fileDueRetros({
      ...deps(again),
      writer: async () => (asked++, reply({ title: "Stop it", body: "It implements spec §6.", acceptanceCriteria: ["It stops"], missingFact: fact })),
    });
    assert.equal(asked, 1);
    assert.deepEqual(again.blocked, [[again.issues[1].number, 400]]);
  });

  test("a retro PBI for another repo is held to the factory's rules on the factory's main, not that repo's (#538)", async () => {
    await recorded([imp]);
    const t = fake();
    t.files.set(`acme/shop:${SPEC_PATH}`, specHtml("A lease lasts two minutes."));
    const body = `Why\n\n${RULES_HEADING}\n\n### Spec §6\n\n**Before**\n\n> A lease lasts ten minutes.\n\n**After**\n\n> A lease lasts one.`;
    const d = deps(t, [], at, {}, body);
    await fileDueRetros(d);
    assert.equal(d.writes.length, 1, "a section that holds on the factory's main went back");
    assert.deepEqual(t.issues.map((i) => i.repo), ["acme/shop"]);
  });

  test("a second draft that holds the placeholder isn't filed either, and the filing is tried again (#538)", async () => {
    const id = await recorded([{ ...imp, about: "process" }]);
    const t = fake();
    const body = (before: string) => `Why\n\n${RULES_HEADING}\n\n### Spec §6\n\n**Before**\n\n> ${before}\n\n**After**\n\n> A lease lasts one.`;
    const first = deps(t, [], at, {}, body("A lease lasts two minutes."));
    const second = deps(t, [], at, {}, body(PLACEHOLDER));
    await fileDueRetros({ ...first, writer: (a, repo) => (first.writes.length === 0 ? first : second).writer(a, repo) });
    assert.deepEqual([first.writes.length, second.writes.length], [1, 1], "the first draft goes back once");
    assert.equal(t.issues.length, 0);
    const { rows } = await db.pool.query<{ filing_tries: number }>("select filing_tries from retro where item_id = $1", [id]);
    assert.equal(rows[0].filing_tries, 1);
  });

  test("each code problem quotes the item's merged diff, read once for its Retro (PBI 917)", async () => {
    const id = await recorded([{ ...imp, part: "src/cart.ts" }, { ...imp, text: "Other", part: "src/cart.ts" }, { ...imp, about: "process" }]);
    const t = fake();
    const reads: string[] = [];
    await fileDueRetros({ ...deps(t), mergedDiff: async (itemId) => (reads.push(itemId), diff) });
    assert.deepEqual(reads, [id]);
    const [a, b, c] = t.issues;
    assert.ok(a.body.includes("+const total = price * qty") && b.body.includes("+const total = price * qty"));
    assert.ok(!c.body.includes("const total"));
  });

  test("the merged pull of an item is its latest run's that merged, in the run's repo or else the item's (PBI 917)", async () => {
    const id = await recorded([]);
    assert.equal(await mergedPullOf(db.pool, id), null);
    await db.pool.query("insert into run (item_id, run_number, pr_number, merge_sha) values ($1, 1, 7, 'abc'), ($1, 2, 9, null)", [id]);
    assert.deepEqual(await mergedPullOf(db.pool, id), { repo: "acme/shop", number: 7 });
    const repo = (await db.pool.query<{ id: string }>(
      "insert into repo (host_adapter, url) values ('github', 'https://github.com/acme/shop-code') on conflict (url) do update set url = excluded.url returning id",
    )).rows[0].id;
    await db.pool.query("update run set repo_id = $2, merge_sha = 'def' where item_id = $1 and run_number = 2", [id, repo]);
    assert.deepEqual(await mergedPullOf(db.pool, id), { repo: "acme/shop-code", number: 9 });
  });

  test("an issue filed but not recorded is found by its marker, not filed again", async () => {
    const id = await recorded([imp]);
    const retroId = (await db.pool.query<{ id: string }>("select id from retro where item_id = $1", [id])).rows[0].id;
    const t = fake();
    t.issues.push({ ...issue(1500, true, `x\n${filingMarker(retroId, 0)}`), comments: [] });
    await fileDueRetros(deps(t, [1500]));
    assert.equal(t.issues.length, 1);
    assert.equal(t.issues[0].comments.length, 0);
  });
});
