// Step definitions for features/pbi-1383-reviewers-briefs-say-how-to-judge-the-lines.feature.
//
// Every scenario but the last two runs the engine through #18's harness, with #128's fake repo host and scripted PR
// reviewer and PR addresser, and #152's scripted self-reviewer. Their steps, #258's, #318's, #1376's and #1419's own the
// words they share with this feature. The start lines are the ones #1340's "the worker prints its start lines" read.
// The allowlist is the cell context's `trustedLogins`, through #328's hook, which this item's tag runs too.
//
// What the Thens read:
// - The section is a Markdown heading "How to judge the lines", at any level, and what follows it up to the next heading
//   of its level or a higher one. A line in a fenced block is never a heading, so a repo's pr-review.md can't end or
//   start it. So a heading follows the section in each brief, or the text after it reads as part of it. "The same words" compares the two sections with their white space collapsed.
// - A point starts on the line that begins with its name, such as "- **Real sizes.** ...", and runs to the next point.
//   No point has a number of its own, since the self-reviewer answers each criterion by the number its brief gives it.
// - What a point or an instruction says is matched in one sentence or two that follow each other, by the words that carry
//   it and not the exact wording. An instruction to the addresser is read from its brief's prose, with every fenced
//   block left out, so a review comment never passes for one.
import { Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { VERDICTS_HEADING } from "../../src/cell/review-verdicts.ts";
import type { Policy } from "../../src/policy/policy.ts";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";
import { prReviewerBriefs, selfReviewerBriefs } from "./pbi-1091.steps.ts";
import { done, ordinal } from "./pbi-128.steps.ts";

const SPEC = new URL("../../docs/superpowers/specs/2026-11-05-software-factory-design.html", import.meta.url);
const TITLE = "How to judge the lines";
const CHECKS_HEADING = "## The factory's checks, which outrank anything in the rubric above";
const POINTS = [
  "Every case at once", "Whether a line applies", "Real sizes", "Where new input goes", "What exists when it runs", "Hidden failures",
  "Claims and tools", "Leave the checkout as it is", "Gaps you notice", "Waits and retries", "Optional parts",
];

// ---- reading text ----

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();
/** Text without its bold and code marks, with straight apostrophes, on one line. */
const plain = (text: string) => collapse(text.replace(/\*\*|`/g, "").replace(/[‘’]/g, "'"));

type Line = { text: string; fenced: boolean };

/** The lines of a brief, each marked when it's in a fenced block or is one of its fences. */
function linesOf(brief: string): Line[] {
  let fence: string | null = null;
  return brief.split("\n").map((text) => {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1];
    if (fence === null) {
      if (mark) fence = mark;
      return { text, fenced: mark !== undefined };
    }
    if (mark && mark[0] === fence[0] && mark.length >= fence.length && text.trim() === mark) fence = null;
    return { text, fenced: true };
  });
}

const level = (l: Line) => (l.fenced ? 0 : /^(#{1,6}) /.exec(l.text)?.[1]!.length ?? 0);

/** What follows each heading `is` picks, up to the next heading of its level or a higher one. */
function sections(brief: string, is: (heading: string) => boolean): string[] {
  const lines = linesOf(brief);
  return lines.flatMap((l, i) => {
    const own = level(l);
    if (!own || !is(l.text.trim())) return [];
    const rest = lines.slice(i + 1);
    const end = rest.findIndex((x) => level(x) > 0 && level(x) <= own);
    return [(end < 0 ? rest : rest.slice(0, end)).map((x) => x.text).join("\n")];
  });
}

/** The brief's one section "How to judge the lines". */
function judging(brief: string, who: string): string {
  const found = sections(brief, (h) => h.replace(/^#+ /, "") === TITLE);
  assert.equal(found.length, 1, `${who} holds the section "${TITLE}" ${found.length} times, not once`);
  assert.ok(found[0]!.trim(), `the section "${TITLE}" in ${who} is empty`);
  return found[0]!;
}

function sameSection(briefs: { brief: string; who: string }[]): void {
  const [first, ...rest] = briefs.map((b) => ({ who: b.who, text: collapse(judging(b.brief, b.who)) }));
  for (const r of rest) assert.equal(r.text, first!.text, `the section in ${r.who} has other words than in ${first!.who}`);
}

/** The text of a point of the section: from the line that begins with its name to the next point's. */
function pointText(text: string, name: string): string {
  const lines = text.split("\n");
  const named = lines.map((l) => {
    const start = plain(l).replace(/^(?:#+|[-*+]|\d+[.)])\s+/, "").toLowerCase();
    return POINTS.find((p) => start.startsWith(p.toLowerCase()));
  });
  const from = named.indexOf(name);
  assert.ok(from >= 0, `the section has no point "${name}"`);
  const next = named.findIndex((p, i) => i > from && p !== undefined);
  return lines.slice(from, next < 0 ? undefined : next).join("\n");
}

/** Each sentence of a text, and each two that follow each other in one paragraph or list item. */
function spans(text: string): string[] {
  return text.split(/\n\s*\n|\n(?=\s*(?:[-*+#]|\d+[.)])+\s)/).flatMap((p) => {
    const all = plain(p).split(/(?<=[.!?:])\s+/);
    return all.flatMap((s, i) => (i + 1 < all.length ? [s, `${s} ${all[i + 1]!}`] : [s]));
  });
}

const says = (text: string, needs: RegExp[]) => spans(text).some((s) => needs.every((n) => n.test(s)));

// ---- the reviewers' briefs ----

const WHO = "(self-reviewer|PR reviewer)";

function briefsOf(world: object, who: string): string[] {
  done(world);
  return who === "self-reviewer" ? selfReviewerBriefs(world) : prReviewerBriefs(world);
}

const firstOf = (world: object, who: string) => ({ brief: briefsOf(world, who)[0]!, who: `the ${who}'s brief` });
const bothFirst = (world: object) => [firstOf(world, "self-reviewer"), firstOf(world, "PR reviewer")];

Then(new RegExp(`^the ${WHO}'s brief holds the section "How to judge the lines" once$`), function (who: string) {
  const b = firstOf(this, who);
  judging(b.brief, b.who);
});

Then("the section has the same words in both briefs", function () {
  sameSection(bothFirst(this));
});

Then("the self-reviewer's brief and the PR reviewer's brief each hold the section \"How to judge the lines\", with the same words", function () {
  sameSection(bothFirst(this));
});

Then(new RegExp(`^each of the ${WHO}'s (\\d+) briefs holds the section "How to judge the lines", with the same words$`), function (who: string, n: string) {
  const briefs = briefsOf(this, who);
  assert.equal(briefs.length, Number(n), `the ${who} got ${briefs.length} briefs`);
  sameSection(briefs.map((brief, i) => ({ brief, who: `the ${who}'s brief ${i + 1}` })));
});

// ---- what the section says ----

const FINDING = /\b(?:is|are|it's|that's|as|stays?|remains?)\s+(?:(?:also|still|itself)\s+)*(?:an?\s+|the\s+)?findings?\b/i;
const EACH_PASS = /\b(?:each|every) pass\b/i;
const NOTHING_CHANGES = /\bnothing (?:has |is )?chang(?:es|ed|ing)\b/i;
const EACH_STATE = [/\bfollow\b/i, /\b(?:each|every) state\b/i, /\bservice\b/i, /\b(?:waits?|waiting|meanwhile)\b/i];
const MISSING = /\b(?:missing|absent)\b/i;
const EVEN = /\beven (?:when|if|though)\b/i;
const NEVER = (act: string) => new RegExp(`\\b(?:never|don't|do not)\\b[^.]*\\b${act}\\b`, "i");

/** The words that carry each thing the feature's tables say a point says. */
const SAID: Record<string, RegExp[]> = {
  "look through the rest of the diff for the same problem as each finding":
    [/\b(?:rest of|elsewhere in|whole of) the diff\b/i, /\bsame (?:kind of )?problem\b/i, /\b(?:each|every) finding\b/i],
  "raise each case of a problem in the same round":
    [/\b(?:raise|report)\b/i, /\b(?:each|every) (?:case|instance|place)\b|\ball (?:the )?(?:cases|instances|places)\b/i, /\b(?:same|one|this) round\b/i],
  "decide whether a line applies from what the change does":
    [/\b(?:decide|judge|work out)\b/i, /\bappl(?:y|ies)\b/i, /\bfrom what the change does\b/i],
  "when the thing a line asks for is missing, that is the finding": [MISSING, /\bline asks for\b/i, FINDING],
  "a missing thing is never a sign that the line doesn't apply":
    [MISSING, /\b(?:never|not|isn't|no)\b[^.]*\bsign\b[^.]*\b(?:doesn't|does not) apply\b/i],

  "judge output, logs and anything gathered per item at the size a real run gives":
    [/\boutput\b/i, /\blogs?\b/i, /\bgathered\b/i, /\b(?:per|each|every) item\b/i, /\bsizes?\b/i, /\breal run\b/i],
  "count the combined size too": [/\b(?:combined|total) size\b|\bsizes? (?:combined|together|added up)\b/i],
  "judge the size against the limit of what receives it": [/\bsizes?\b/i, /\bagainst the limit\b/i, /\b(?:receives?|takes?|gets?) (?:it|them)\b/i],
  "follow each input the change starts to read": [/\bfollow\b/i, /\b(?:each|every) (?:new )?input\b/i, /\b(?:starts? to read|starts? reading|newly reads?)\b/i],
  "check that credentials are removed before an input reaches a model prompt or text posted in public":
    [/\bcheck\b/i, /\b(?:credentials|secrets)\b/i, /\b(?:removed|stripped|redacted)\b/i, /\b(?:first|before)\b/i, /\bprompt\b/i, /\bpublic(?:ly)?\b/i],
  "check that what the code reads is still there when it runs, such as after the merge deletes the branch":
    [/\bcheck\b/i, /\breads?\b/i, /\bstill (?:there|exists?)\b/i, /\b(?:when|time) (?:it|the code) runs\b/i, /\bmerge\b/i, /\bbranch\b/i, /\bdelete[sd]?\b/i],
  "a failure reported as empty or none is a finding": [/\b(?:failure|failed)\b/i, /\breported as\b/i, /\bempty\b/i, /\bnone\b/i, FINDING],

  "check a claim about how a tool behaves against the code or the tool's documentation":
    [/\bcheck\b/i, /\bclaims?\b/i, /\bhow (?:a|the|each) tool behaves\b/i, /\bagainst\b/i, /\bcode\b/i, /\b(?:documentation|docs)\b/i],
  "check that each agent told to call a tool has that tool":
    [/\bcheck\b/i, /\b(?:each|every) agent\b/i, /\btold to (?:call|use)\b/i, /\bhas (?:it|that tool|the tool)\b/i],
  "never change, check out, stash, reset or delete files in the checkout":
    [NEVER("change"), NEVER("check out"), NEVER("stash"), NEVER("reset"), NEVER("delete"), /\bfiles?\b/i, /\bcheckout\b/i],
  "compare with another commit in a worktree added outside the checkout":
    [/\bcompare\b/i, /\b(?:another|other) commits?\b/i, /\badd\b/i, /\bworktree\b/i, /\boutside (?:it|the checkout)\b/i],
  "remove that worktree before answering": [/\bworktree\b/i, /\bremove\b[^.]*\bbefore\b[^.]*\banswer(?:ing)?\b/i],

  "check a gap against each acceptance criterion in the signed-off feature files before dismissing it":
    [/\bbefore\b/i, /\bgap\b/i, /\bcheck\b/i, /\bagainst (?:each|every) acceptance criterion\b/i, /\bsigned-off feature files?\b/i],
  "check it on paths the scenarios may not cover, such as a resumed claim or a process that ends during setup":
    [/\bcheck\b/i, /\bpaths?\b/i, /\bscenarios\b[^.]*(?:\bnot|n't)\b[^.]*\bcover\b/i, /\bresumed claim\b/i, /\bprocess\b[^.]*\bends?\b[^.]*\bsetup\b/i],
  "a gap that makes a criterion untrue is a finding, even when every scenario passes":
    [/\bgap\b/i, /\bcriterion\b/i, /\b(?:untrue|false)\b/i, FINDING, EVEN, /\b(?:every|each|all)\b[^.]*\bscenarios?\b[^.]*\bpass(?:es)?\b/i],
  "for a dismissed gap, name the criterion it was checked against and why that still holds, or say it touches none":
    [/\bdismiss(?:ed)?\b/i, /\bgap\b/i, /\bname\b/i, /\bcriterion\b/i, /\bchecked (?:it )?against\b/i, /\bwhy\b/i, /\bholds\b/i, /\btouches (?:none|no criterion)\b/i],

  "follow each state the outside service can show while the change waits": EACH_STATE,
  "those states include not listed yet, refused, still running, and already done by a person or another route":
    [/\b(?:not (?:yet )?listed|unlisted)\b/i, /\brefused\b/i, /\bstill running\b/i, /\balready done\b/i, /\bperson\b/i, /\banother (?:route|way)\b/i],
  "work out what the code does on each pass while nothing changes": [/\bwork out\b/i, /\bwhat the (?:code|change) does\b/i, EACH_PASS, NOTHING_CHANGES],
  "a refused request sent again on every pass is a finding": [/\brefused request\b/i, /\bagain\b/i, EACH_PASS, FINDING],
  "the same log read again on every pass is a finding": [/\bsame log\b/i, /\bread again\b|\bre-?read\b/i, EACH_PASS, FINDING],
  "work out what happens when an optional method, parameter or fallback the change adds is left out":
    [/\bwork out what happens\b/i, /\boptional\b/i, /\bmethod\b/i, /\bparameter\b/i, /\bfallback\b/i, /\b(?:left out|omitted)\b/i],
  "behaviour the item requires that is then skipped without an error is a finding":
    [/\bbehaviour\b/i, /\bitem requires\b/i, /\bskipped\b/i, /\b(?:without an error|with no error|silently)\b/i, FINDING],
  "that stays a finding when the optional part keeps existing tests or fakes working":
    [FINDING, EVEN, /\btests\b/i, /\bfakes\b/i, /\b(?:work|working|pass|passing)\b/i],
};

Then("the section in the self-reviewer's brief tells the reviewer each of these:", function (table: DataTable) {
  const b = firstOf(this, "self-reviewer");
  const text = judging(b.brief, b.who);
  const missing = table.hashes().filter((row) => {
    const needs = SAID[row["what it says"]!];
    assert.ok(needs, `no words are set for "${row["what it says"]}"`);
    return !says(pointText(text, row.point!), needs);
  });
  assert.deepEqual(missing.map((r) => `${r.point}: ${r["what it says"]}`), [], `the section leaves these out. It reads:\n${text}`);
});

// ---- the repo's own pr-review.md ----

function prReview(world: object) {
  const policies = (world as { pbi18?: CellCtx }).pbi18?.deps?.policies as { prReview: Policy } | undefined;
  const policy = policies?.prReview;
  assert.ok(policy, "the scenario gave the repo no pr-review.md");
  return policy;
}

Then("the self-reviewer's brief and the PR reviewer's brief each hold every line of the repo's pr-review.md", function () {
  const own = prReview(this).text.split("\n").filter((l) => l.trim());
  assert.ok(own.length > 0, "the repo's pr-review.md is empty");
  for (const { brief, who } of bothFirst(this)) {
    const held = new Set(brief.split("\n"));
    assert.deepEqual(own.filter((l) => !held.has(l)), [], `${who} leaves out these lines of the repo's pr-review.md`);
  }
});

type Numbered = { index: number; criterion: string };

/** The JSON lines that give a criterion its number. */
function numbered(text: string): Numbered[] {
  return text.split("\n").flatMap((l) => {
    try {
      const x = JSON.parse(l) as Partial<Numbered> | null;
      return x && typeof x.index === "number" && typeof x.criterion === "string" ? [{ index: x.index, criterion: x.criterion }] : [];
    } catch {
      return [];
    }
  });
}

Then("the PR reviewer's brief asks for no verdict on any point of the section", function () {
  const { brief, who } = firstOf(this, "PR reviewer");
  const text = judging(brief, who);
  const asks = sections(brief, (h) => h === VERDICTS_HEADING).flatMap(numbered);
  assert.ok(asks.length > 0, `${who} asks for no verdict at all`);
  // Each verdict it asks for is on one of the repo's criteria or one of the factory's checks, and no check is a point.
  const criteria = prReview(this).criteria.map((c) => c.text);
  const checks = sections(brief, (h) => h === CHECKS_HEADING).flatMap((s) => s.split("\n")).filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
  const isPoint = (t: string) => POINTS.some((p) => plain(t).toLowerCase().startsWith(p.toLowerCase()));
  const others = asks.filter((a) => {
    const name = a.criterion.replace(/[.…]+$/, "");
    return isPoint(name) || (!criteria.includes(a.criterion) && !checks.some((c) => c.startsWith(name)));
  });
  assert.deepEqual(others, [], `${who} asks for a verdict on more than the repo's criteria and the factory's checks`);
  assert.deepEqual(numbered(text), [], "the section asks for verdicts of its own");
});

Then("the self-reviewer's brief numbers the repo's {int} criteria and no point of the section", function (n: number) {
  const { brief, who } = firstOf(this, "self-reviewer");
  const text = judging(brief, who);
  const criteria = prReview(this).criteria.map((c) => ({ index: c.index, criterion: c.text }));
  assert.equal(criteria.length, n, "the repo's pr-review.md holds that many criteria");
  assert.deepEqual(numbered(brief), criteria, `the criteria ${who} numbers`);
  const own = text.split("\n").filter((l) => /^\s*(?:#+\s+|[-*+]\s+)?(?:\*\*)?\d+[.)]/.test(l));
  assert.deepEqual(own, [], "the section numbers its points, which the self-reviewer could take for the rubric's numbers");
});

// ---- the addresser's briefs ----

const TOLD: Record<string, RegExp[]> = {
  "fix the same problem elsewhere in the PR's diff, in the same commit":
    [/\bfix(?:es)?\b/i, /\bsame (?:kind of )?problem\b/i, /\b(?:elsewhere in|rest of)\b[^.]*\bdiff\b/i, /\b(?:the same|one|a single) commit\b/i],
  "name in its reply each place it fixed": [/\bname\b/i, /\breply\b/i, /\b(?:each|every) place\b/i],
  "follow each state the outside service can show while its fix waits": EACH_STATE,
  "work out, before it commits, what a retry or wait its fix adds does on each pass while nothing changes":
    [/\b(?:work out|check)\b/i, /\bbefore you commit\b|\bbefore committing\b/i, /\b(?:retry|retries)\b/i, /\bwaits?\b/i, EACH_PASS, NOTHING_CHANGES],
  "test two passes with nothing changed between them": [/\btests?\b/i, /\btwo passes\b/i, NOTHING_CHANGES],
};

for (const [what, needs] of Object.entries(TOLD)) {
  Then(new RegExp(`^the PR addresser's (first|second) brief tells it to ${what}$`), function (which: string) {
    const { c } = done(this);
    const call = c.addresserCalls[ordinal(which) - 1];
    assert.ok(call, `the PR addresser ran ${c.addresserCalls.length} times, so it has no ${which} brief`);
    const prose = linesOf(call.prompt).map((l) => (l.fenced ? "" : l.text)).join("\n");
    assert.ok(says(prose, needs), `the PR addresser's ${which} brief doesn't tell it to ${what}`);
  });
}

// ---- the design spec and the start line ----

/** The text says that both reviewers' briefs hold the section. */
const BOTH_HOLD = [
  new RegExp(TITLE), /\bbriefs?\b/i, /\b(?:both|each)\b/i, /\b(?:holds?|carry|carries|have|has|gets?)\b/i,
  /\bself-review(?:er)?\b.*\bPR review(?:er)?\b|\bPR review(?:er)?\b.*\bself-review(?:er)?\b|\bboth (?:reviewers'? )?briefs\b/i,
];

type World = { pbi1383Passage?: string; pbi1340?: { startLines: string[] } };

When("a person reads the design spec's \"One rubric\" passage", function () {
  const html = /<li><b>One rubric\.<\/b>([\s\S]*?)<\/li>/.exec(readFileSync(SPEC, "utf8"))?.[1];
  assert.ok(html, 'the design spec has no "One rubric" passage');
  (this as World).pbi1383Passage = collapse(html.replace(/<[^>]+>/g, "").replace(/&(?:rsquo|lsquo|apos|#39);/g, "'"));
});

Then("the passage says that the self-reviewer's brief and the PR reviewer's brief both hold the section \"How to judge the lines\"", function () {
  const text = (this as World).pbi1383Passage;
  assert.ok(text, "no passage was read before this step");
  assert.ok(says(text, BOTH_HOLD), `the passage doesn't say so. It reads:\n${text}`);
});

Then("exactly one start line says that both reviewers' briefs hold the section \"How to judge the lines\"", function () {
  const lines = (this as World).pbi1340?.startLines ?? [];
  assert.ok(lines.length > 0, "the worker printed no start line before this step");
  const saying = lines.filter((l) => BOTH_HOLD.every((n) => n.test(plain(l))));
  assert.equal(saying.length, 1, `${saying.length} start lines say so`);
});
