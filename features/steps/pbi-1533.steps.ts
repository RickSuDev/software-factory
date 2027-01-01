// Step definitions for the three pbi-1533 features: the PR review's body and prompt, rounds and threads carried on from
// earlier claims, and the issue's text in the PR reviewer's brief.
//
// Every engine scenario runs through #18's harness, with #128's scripted PR reviewer, PR addresser and fake repo host,
// #266's PR diff and 422s, and #318's earlier claims on top. Their steps own the words they share with these features.
// This file adds:
//
// - GitHub's comment pages and review edits. postReview also answers with the review's id, and with each thread's `url`,
//   the page of its first comment. openReviewComments gives every comment its own `url`. editReview replaces a posted
//   review's body, on the record "the review's body" is read from, or fails with the status the scenario names.
//   The threads come back in the opposite order to the comments, since GitHub promises none.
// - Findings in the layout: `### <icon> <kind> · <title>`, with the icon SEVERITY_ICONS holds for the severity, then
//   what goes wrong, and, where the scenario says so, a repro and a suggestion under H3 headings of their own.
// - What the reviewer checked: one `{"checked":"<what>"}` line each, before its last line.
// - The issue's text, handed over as the cell context's `itemBody`, the field GET /context carries the item's body in.
//
// What the Thens read:
// - A body's bullets are #413's readSummary's, the top-level ones CommonMark gives.
// - A link is read by `inline` below, as GitHub reads it: code spans first, then backslash escapes and nested brackets.
//   An image, as an icon may be, is not a link.
// - "The issue's block" is the one fenced block of a brief whose text is the issue's text, word for word. The brief's
//   fences are read line by line, so a fence the issue's text closes early leaves no such block.
import { Given, Then, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { LineComment, OpenedThread, ReviewComment } from "../../src/adapters/types.ts";
import { reviewFirstLine, SEVERITY_ICONS, type Severity } from "../../src/cell/review-summary.ts";
import { parseCriteria, type Policy, type PolicyName } from "../../src/policy/policy.ts";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";
import {
  briefEntries, ctx as pr128, done, newPass, ordinal, raise, review, REVIEWER, reviewerCall, that, threadFor,
} from "./pbi-128.steps.ts";
import { ctx as pr266 } from "./pbi-266.steps.ts";
import { earlierThread, postedHere } from "./pbi-318.steps.ts";
import { assertHoldsItem, blocksOf, readSummary, type Bullet } from "./pbi-413-briefs-and-findings.steps.ts";
import { prompt } from "./pbi-413-instructions.steps.ts";

const REPO = "acme/app";
const PR = 57;
const BOT = "factory[bot]";
const PERSON = "owner";
const PR_URL = `https://github.com/${REPO}/pull/${PR}`;
const NTH = "(first|second|third)";

type Finding = { severity: Severity; kind: string; title: string; path: string; line: number; body: string };
type Mine = {
  /** The findings in the layout, by title. */
  findings: Map<string, Finding>;
  checked: string[];
  issue: string | null;
  /** The texts of the issue's section and code block, which must stay in its block. */
  issueParts: string[];
  /** The status GitHub refuses every review edit with, or null when it takes them. */
  refuseEdits: number | null;
  edits: { reviewId: string; body: string }[];
  /** Each thread's number in its first comment's page, by thread id. */
  pages: Map<string, number>;
  /** The bullets the last count step read. */
  bullets: Bullet[];
  /** The links the last link steps found. */
  links: string[];
};
type HostMethods = {
  postReview(p: { repo: string; prNumber: number; commitSha: string; body: string; comments: LineComment[] }): Promise<{ threads: OpenedThread[] }>;
  openReviewComments(repo: string, prNumber: number): Promise<ReviewComment[]>;
};

function cell(world: object): CellCtx {
  const { pbi18 } = world as { pbi18?: CellCtx };
  assert.ok(pbi18, "no run was set up");
  return pbi18;
}

/** The issue's text a scenario gave, and the parts of it that must stay in its block, for #1543's steps. */
export const givenIssue = (world: object): { issue: string | null; issueParts: string[] } => state(world);

function state(world: object): Mine {
  const w = world as { pbi1533?: Mine };
  w.pbi1533 ??= {
    findings: new Map(), checked: [], issue: null, issueParts: [], refuseEdits: null, edits: [], pages: new Map(), bullets: [], links: [],
  };
  return w.pbi1533;
}

/** The page of a thread's first comment. */
function pageOf(m: Mine, threadId: string): string {
  if (!m.pages.has(threadId)) m.pages.set(threadId, 1000 + m.pages.size);
  return `${PR_URL}#discussion_r${m.pages.get(threadId)}`;
}

/** This file's state, with GitHub's comment pages and review edits put on the run's repo host. */
function mine(world: object): Mine {
  const m = state(world);
  const w = world as { pbi1533Host?: boolean };
  if (w.pbi1533Host) return m;
  w.pbi1533Host = true;
  const s = pr266(world);
  const { host } = s.c;
  // A feature whose Background gives no diff still has one, so a finding can be a line comment.
  if (!s.every.length) s.every = [{ path: "src/totals.ts", from: 1, to: 50 }, { path: "src/totals.test.ts", from: 1, to: 30 }];
  const run = cell(world);
  const reviews = new Map<string, { body: string; onPr: { body?: string } }>();
  const inner = run.repoHost as unknown as HostMethods;
  const added = {
    async postReview(p: Parameters<HostMethods["postReview"]>[0]) {
      const { threads } = await inner.postReview(p);
      const reviewId = `R-${reviews.size + 1}`;
      const onPr = host.prs.find((x) => x.repo === p.repo && x.number === p.prNumber)!.reviews.at(-1)!;
      reviews.set(reviewId, { body: p.body, onPr });
      const record = host.postedReviews.at(-1)!;
      records.set(reviewId, record);
      return { reviewId, threads: threads.map((t) => ({ ...t, url: pageOf(m, t.threadId) })).reverse() };
    },
    async openReviewComments(repo: string, prNumber: number) {
      const seen = new Map<string, number>();
      return (await inner.openReviewComments(repo, prNumber)).map((x) => {
        if (x.path === null) return x;
        const n = seen.get(x.threadId) ?? 0;
        seen.set(x.threadId, n + 1);
        const page = pageOf(m, x.threadId);
        return { ...x, url: n === 0 ? page : `${page}${String(n).padStart(3, "0")}` };
      });
    },
    async editReview(p: { repo: string; prNumber: number; reviewId: string; body: string }) {
      m.edits.push({ reviewId: p.reviewId, body: p.body });
      if (m.refuseEdits !== null) throw Object.assign(new Error(`GitHub refused the edit of review ${p.reviewId}`), { status: m.refuseEdits });
      const r = reviews.get(p.reviewId);
      if (!r || p.repo !== REPO || p.prNumber !== PR) throw Object.assign(new Error(`no review ${p.reviewId} on ${p.repo}#${p.prNumber}`), { status: 404 });
      r.onPr.body = p.body;
      records.get(p.reviewId)!.body = p.body;
    },
  };
  const records = new Map<string, { body: string }>();
  run.repoHost = new Proxy(run.repoHost as object, {
    get: (target, key, receiver) => key in added ? added[key as keyof typeof added] : Reflect.get(target, key, receiver),
  }) as Record<string, unknown>;
  return m;
}

// ---- findings in the layout ----

function layout(f: Omit<Finding, "body">, parts = false): Finding {
  const problem = `This goes wrong at \`${f.path}:${f.line}\`, so a customer sees the wrong amount.`;
  const more = [
    "It has done so since the last release.", "### Repro", "`npm test -- totals` printed this:", "```text\nexpected 12.00\n\n  got 10.00\n```",
    "### Suggestion", "Change that line, and add a test that covers it.",
  ];
  return { ...f, body: [`### ${SEVERITY_ICONS[f.severity]} ${f.kind} · ${f.title}`, problem, ...(parts ? more : [])].join("\n\n") };
}

function raiseLayout(world: object, n: number, f: Omit<Finding, "body">, parts = false) {
  const m = mine(world);
  const whole = layout(f, parts);
  m.findings.set(f.title, whole);
  raise(pr128(world), n, { path: f.path, line: f.line, body: whole.body });
}

function raiseTable(world: object, n: number, table: DataTable, parts = false) {
  for (const r of table.hashes()) {
    assert.ok(r.severity! in SEVERITY_ICONS, `not a severity: ${r.severity}`);
    raiseLayout(world, n, { severity: r.severity as Severity, kind: r.kind!, title: r.title!, path: r.path!, line: Number(r.line) }, parts);
  }
}

function finding(world: object, title: string): Finding {
  const f = state(world).findings.get(title);
  assert.ok(f, `no step named a finding titled "${title}"`);
  return f;
}

// ---- reading Markdown ----

type Link = { text: string; url: string; at: number };

const decode = (s: string) => s.replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

/** Where the code span opening at `i` ends, just past its closing backticks, or null when nothing closes it. */
function codeEnd(s: string, i: number): { open: number; end: number } | null {
  const open = /^`+/.exec(s.slice(i))![0].length;
  for (const m of s.slice(i + open).matchAll(/`+/g)) if (m[0].length === open) return { open, end: i + open + m.index + open };
  return null;
}

/** The index of the `]` that closes the `[` at `i`, past code spans, escapes and nested brackets, or -1. */
function closing(s: string, i: number): number {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === "\\") j++;
    else if (s[j] === "`") j = (codeEnd(s, j)?.end ?? j + /^`+/.exec(s.slice(j))![0].length) - 1;
    else if (s[j] === "[") depth++;
    else if (s[j] === "]" && --depth === 0) return j;
  }
  return -1;
}

/** Markdown text as GitHub shows it, without its emphasis marks and images, and the links in it. */
function inline(s: string): { text: string; links: Link[] } {
  let text = "";
  const links: Link[] = [];
  for (let i = 0; i < s.length;) {
    const c = s[i]!;
    if (c === "\\" && /[!-/:-@[-`{-~]/.test(s[i + 1] ?? "")) {
      text += s[i + 1];
      i += 2;
      continue;
    }
    if (c === "`") {
      const code = codeEnd(s, i);
      const run = /^`+/.exec(s.slice(i))![0];
      if (!code) { text += run; i += run.length; continue; }
      const inside = s.slice(i + code.open, code.end - code.open).replace(/\n/g, " ");
      text += /^ .*\S.* $/.test(inside) ? inside.slice(1, -1) : inside;
      i = code.end;
      continue;
    }
    const image = c === "!" && s[i + 1] === "[";
    if (c === "[" || image) {
      const from = image ? i + 1 : i;
      const to = closing(s, from);
      const dest = to < 0 ? null : /^\(\s*(?:<([^<>\n]*)>|([^\s()<]+))(?:\s+"[^"]*")?\s*\)/.exec(s.slice(to + 1));
      const label = dest ? inline(s.slice(from + 1, to)) : null;
      // A link can't hold a link: the inner one is the link, and the outer brackets are text.
      if (dest && label && (image || !label.links.length)) {
        if (!image) {
          links.push({ text: label.text.trim(), url: dest[1] ?? dest[2]!, at: i });
          text += label.text;
        }
        i = to + 1 + dest[0].length;
        continue;
      }
    }
    if (s.startsWith("**", i)) { i += 2; continue; }
    const entity = /^&(?:#\d+|lt|gt|quot|amp);/.exec(s.slice(i));
    if (entity) { text += decode(entity[0]); i += entity[0].length; continue; }
    text += c;
    i++;
  }
  return { text, links };
}

const shown = (s: string) => inline(s).text.trim();
const raw = (b: Bullet) => b.lines.join("\n");

function assertNoLink(b: Bullet) {
  const { text, links } = inline(raw(b));
  assert.deepEqual(links, [], `the bullet holds a link:\n${raw(b)}`);
  assert.doesNotMatch(text, /https?:\/\/|<a\s/i, `the bullet holds a link:\n${raw(b)}`);
}

// ---- reading the reviews ----

function reviewOf(world: object, n: number) {
  done(world);
  const all = postedHere(world);
  const r = all[n - 1];
  assert.ok(r, `the factory posted ${all.length} reviews in this claim, so it has no review ${n}`);
  return r;
}

const bodyOf = (world: object, n: number) => reviewOf(world, n).body;

/** The body's bullets after its first line. */
const bulletsOf = (body: string) => readSummary(body.split("\n").slice(1).join("\n")).bullets;

function countBullets(world: object, n: number, count: number): Bullet[] {
  const body = bodyOf(world, n);
  const bullets = bulletsOf(body);
  assert.equal(bullets.length, count, `the review's body has ${bullets.length} bullets, not ${count}:\n${body}`);
  state(world).bullets = bullets;
  return bullets;
}

function onlyBullet(world: object): Bullet {
  const { bullets } = state(world);
  assert.equal(bullets.length, 1, "no one bullet was named before this step");
  return bullets[0]!;
}

/** The place among `bullets` of the one that names `title`. */
function placeOf(bullets: Bullet[], title: string, body: string): number {
  const hits = bullets.flatMap((b, i) => shown(raw(b)).includes(shown(title)) ? [i] : []);
  assert.equal(hits.length, 1, `the review's body has ${hits.length} bullets naming "${title}", not one:\n${body}`);
  return hits[0]!;
}

function bulletFor(world: object, n: number, title: string): Bullet {
  const body = bodyOf(world, n);
  const bullets = bulletsOf(body);
  return bullets[placeOf(bullets, title, body)]!;
}

/** The page of the comment that opened the thread of the finding whose whole text is `body`. */
const commentPage = (world: object, body: string) => pageOf(state(world), threadFor(pr128(world), body).threadId);

/** Asserts the bullet's one link shows the whole title and leads to the finding's own comment, and answers the link. */
function assertLinked(world: object, b: Bullet, title: string): Link {
  const links = inline(raw(b)).links.filter((l) => l.text === shown(title));
  assert.equal(links.length, 1, `the bullet has ${links.length} links that show "${shown(title)}", not one:\n${raw(b)}`);
  assert.equal(links[0]!.url, commentPage(world, finding(world, title).body), `the link of "${title}" leads elsewhere`);
  state(world).links.push(links[0]!.url);
  return links[0]!;
}

/** The first line's text, without the marks that make it bold or a heading. */
const opening = (body: string) => shown(body.split("\n")[0]!.replace(/^#+\s+/, ""));

/** Asserts the body opens with the verdict, after its ⌛ or ✅ mark and nothing else. */
function assertOpens(body: string, verdict: string) {
  assert.ok(opening(body).replace(/^[⌛✅] /u, "").startsWith(verdict), `the review's body doesn't open with "${verdict}":\n${body}`);
}

function assertSays(line: string, words: string) {
  const at = new RegExp(`(?<![\\w])${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`).exec(line);
  assert.ok(at, `the review's first line doesn't say "${words}": ${line}`);
}

// ---- Givens: the PR reviewer ----

Given(/^the PR reviewer reports these findings in the layout on its first review(, each with a problem, a repro and a suggestion)?:$/,
  function (parts: string | undefined, table: DataTable) {
    raiseTable(this, 1, table, parts !== undefined);
  });

Given("the PR reviewer holds that thread on its second review, and reports these findings in the layout:", function (table: DataTable) {
  const c = pr128(this);
  review(c, 2).verdicts.set(that(c), { settled: false, reason: "VAT is still left out." });
  raiseTable(this, 2, table);
});

Given("the PR reviewer finds {string} fixed on its second review and holds the other, with no new finding", function (title: string) {
  const c = pr128(this);
  const others = [...state(this).findings.values()].filter((f) => f.title !== title);
  assert.equal(others.length, 1, "there is one other finding");
  const r = review(c, 2);
  r.verdicts.set(finding(this, title).body, { settled: true, reason: "Fixed at this head." });
  r.verdicts.set(others[0]!.body, { settled: false, reason: "VAT is still left out." });
  c.last = others[0]!.body;
});

Given("the PR reviewer reports a finding on line {int} of {string} on its first review, whose first line is {string} and whose next paragraph is {string}",
  function (line: number, path: string, first: string, next: string) {
    mine(this);
    raise(pr128(this), 1, { path, line, body: `${first}\n\n${next}` });
  });

function approves(world: object, checked: string[]) {
  mine(world).checked = checked;
  const c = pr128(world);
  review(c, 1).clean = true;
  c.reword = (n, answer) => n === 1 ? [...checked.map((x) => JSON.stringify({ checked: x })), answer].join("\n") : answer;
}

Given("the PR reviewer approves on its first review and names these things it checked:", function (table: DataTable) {
  approves(this, table.hashes().map((r) => r.checked!));
});

Given("the PR reviewer approves on its first review and names nothing it checked", function () {
  approves(this, []);
  // #1376: a review also names each pr-review.md criterion with no verdict, and #18's rubric holds one. This answer's
  // review is one line only for a repo whose pr-review.md holds no criterion, so that's the repo it gets.
  const { pbi18: c } = this as unknown as { pbi18: CellCtx };
  const policy = (name: PolicyName, text: string): Policy => ({ name, source: "repo", sha: name, text, criteria: name === "dod" ? parseCriteria(text) : [] });
  c.deps = { ...c.deps, policies: { scenarios: policy("scenarios", "Write in business language.\n"), prReview: policy("pr-review", "Read the change with care.\n"),
    risk: policy("risk", "Low by default.\n"), dod: policy("dod", c.dod) } };
});

// ---- Givens: the PR addresser ----

// The scripted addresser's commit touches a file of its own, and the reviewer still holds the thread after it.
Given("the PR addresser changes other code with a new commit", function () {
  newPass(pr128(this));
});

Given("the PR addresser fixes only {string} with a new commit", function (title: string) {
  const pass = newPass(pr128(this));
  for (const f of state(this).findings.values()) {
    pass.actions.set(f.body, f.title === title ? { kind: "fix" } : { kind: "reply", body: "I'll come back to this one." });
  }
  assert.ok(pass.actions.has(finding(this, title).body));
});

// ---- Givens: GitHub ----

Given("GitHub refuses every edit of a posted review with a {int}", function (status: number) {
  mine(this).refuseEdits = status;
});

// ---- Givens: earlier claims ----

const EARLIER_HEAD = "5e1f0a7c93b24d6688f0123456789abcdef01234";

const firstLineFor = (which: string, round: number) => {
  if (which === "new") return reviewFirstLine({ repo: REPO, head: EARLIER_HEAD, round, findings: 1, held: 0 });
  assert.equal(which, "old", `not a first line: ${which}`);
  return `The factory's PR review, round ${round}, at ${EARLIER_HEAD}: 1 new finding, 0 earlier threads still open.`;
};

function reviewOnPr(world: object, author: string, minutesAgo: number, body: string) {
  mine(world);
  const pr = pr128(world).host.prs.find((x) => x.repo === REPO && x.number === PR)!;
  pr.reviews.push({ state: "commented", submittedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(), author, body });
}

Given("earlier claims posted the factory's PR reviews on the PR, in this order:", function (table: DataTable) {
  table.hashes().forEach((r, i) => reviewOnPr(this, BOT, 600 - i * 10, firstLineFor(r["first line"]!, Number(r.round))));
});

Given("a trusted person posted a review on the PR that opens with the new first line for round {int}", function (round: number) {
  reviewOnPr(this, PERSON, 60, `${firstLineFor("new", round)}\n\nI read it too.`);
});

Given("an earlier claim's PR review left an open thread in the layout, titled {string}, on line {int} of {string}", function (title: string, line: number, path: string) {
  const m = mine(this);
  const f = layout({ severity: "High", kind: "Correctness", title, path, line });
  m.findings.set(title, f);
  earlierThread(this, "earlier", f.body, line, path, false);
});

Given("the PR reviewer holds that thread on its first review, and reports a finding in the layout, titled {string}, on line {int} of {string}",
  function (title: string, line: number, path: string) {
    const c = pr128(this);
    review(c, 1).verdicts.set(that(c), { settled: false, reason: "VAT is still left out." });
    raiseLayout(this, 1, { severity: "Low", kind: "Test coverage", title, path, line });
  });

// ---- Givens: the issue's text ----

function putIssue(world: object, text: string) {
  state(world).issue = text;
  const run = cell(world);
  run.context = { ...run.context, itemBody: text };
}

Given("the cell API gives this text for item {int}'s issue:", function (_n: number, text: string) {
  putIssue(this, text);
});

const FENCES: Record<string, string> = { "three backticks": "```", "six backticks": "``````", "three tildes": "~~~" };

Given("the cell API gives a text for item {int}'s issue that holds a \"What to change\" section, then a code block fenced with {}, then the line {string}",
  function (_n: number, fence: string, last: string) {
    const f = FENCES[fence];
    assert.ok(f, `not a fence: ${fence}`);
    const section = "Add the VAT before rounding, and leave the export as it is.";
    const code = "const gross = roundHalfUp(net + vatOf(net));";
    state(this).issueParts = [section, code];
    putIssue(this, `## What to change\n\n${section}\n\n${f}ts\n${code}\n${f}\n\n${last}`);
  });

Given("the cell API gives no text for item {int}'s issue", function (_n: number) {
  const run = cell(this);
  assert.ok(!("itemBody" in (run.context ?? {})), "the run's context already holds the issue's text");
});

// ---- Thens: the PR review's prompt ----

/** The finding's heading as the prompt gives it, `### <icon> <kind> · <title>`, each part named between angle brackets. */
const HEADING = /###\s+<[^<>\n]*\bicon\b[^<>\n]*>\s+<[^<>\n]*\bkind\b[^<>\n]*>\s+·\s+<[^<>\n]*\btitle\b[^<>\n]*>/i;

Then("the prompt asks for each finding's text to open with an H3 heading that holds the severity's icon, the kind and a short title, in that order", function () {
  const text = prompt(this);
  const heading = HEADING.exec(text);
  assert.ok(heading, "the prompt gives no `### <icon> <kind> · <title>` heading for a finding");
  const others = [...text.matchAll(/###\s+(?:Repro|Suggestion)\b/gi)].map((x) => x.index);
  assert.ok(others.every((at) => at > heading.index), "the prompt names another part's heading before the finding's own");
});

Then("the prompt asks for the {word} under an H3 heading of its own", function (part: string) {
  assert.match(prompt(this), new RegExp(`###\\s+${part}\\b`, "i"));
});

Then("the prompt gives the icon's Markdown for each of these severities, and no two icons are the same:", function (table: DataTable) {
  const lines = prompt(this).split("\n");
  const icons = table.hashes().map(({ severity }) => {
    const icon = SEVERITY_ICONS[severity as Severity];
    assert.ok(icon, `the factory has no icon for ${severity}`);
    assert.ok(lines.some((l) => l.includes(icon) && new RegExp(`\\b${severity}\\b`).test(l.replaceAll(icon, ""))),
      `no line of the prompt gives ${severity} its icon ${icon}`);
    return icon;
  });
  assert.equal(new Set(icons).size, icons.length, `two severities share an icon: ${icons.join(" ")}`);
});

// ---- Thens: a review's first line ----

Then("the first review's body opens with a line that holds these, in this order:", function (table: DataTable) {
  const r = reviewOf(this, 1);
  const line = r.body.split("\n")[0]!;
  const head = reviewerCall(pr128(this), 1).head;
  assert.equal(r.commitSha, head, "the review isn't at the commit the PR reviewer reviewed");
  let from = 0;
  table.hashes().forEach(({ part }, i) => {
    const words = /^"(.*)"$/.exec(part!)?.[1];
    if (words === undefined) {
      assert.equal(part, "the reviewed commit's short SHA, as a link to that commit");
      const link = inline(line).links.find((l) => l.at >= from && /^[0-9a-f]{7,12}$/.test(l.text) && head.startsWith(l.text));
      assert.ok(link, `after "${line.slice(0, from)}" the first line has no link that shows ${head.slice(0, 7)}: ${line}`);
      assert.ok([`https://github.com/${REPO}/commit/${head}`, `${PR_URL}/commits/${head}`].includes(link.url), `the link leads to ${link.url}, not to ${head}`);
      from = link.at + 1;
      return;
    }
    if (i === 0) assertOpens(r.body, words);
    assertSays(shown(line), words);
    const at = line.indexOf(words, from);
    assert.ok(at >= 0, `"${words}" isn't in its place in the first line: ${line}`);
    from = at + words.length;
  });
});

Then(new RegExp(`^the ${NTH} review's body (?:in this claim )?opens with "([^"]*)" and says "([^"]*)"$`), function (which: string, verdict: string, words: string) {
  const body = bodyOf(this, ordinal(which));
  assertOpens(body, verdict);
  assertSays(opening(body), words);
});

Then("the first review's body is one line that opens with {string} and says {string} and {string}", function (verdict: string, a: string, b: string) {
  const body = bodyOf(this, 1);
  assert.ok(!body.trim().includes("\n"), `the review's body has more than one line:\n${body}`);
  assertOpens(body, verdict);
  assertSays(opening(body), a);
  assertSays(opening(body), b);
});

// ---- Thens: a review's bullets ----

Then(new RegExp(`^(?:after that line )?the ${NTH} review's body has exactly (\\d+) (?:top-level )?bullets?$`), function (which: string, n: string) {
  countBullets(this, ordinal(which), Number(n));
});

Then("the first of those bullets is for {string}", function (title: string) {
  assert.equal(placeOf(state(this).bullets, title, bodyOf(this, 1)), 0, `"${title}" isn't in the first bullet`);
});

function eachOwn(world: object): { b: Bullet; f: Finding }[] {
  const { bullets, findings } = state(world);
  assert.equal(bullets.length, findings.size, "each finding has a bullet");
  return [...findings.values()].map((f) => ({ f, b: bullets[placeOf(bullets, f.title, bodyOf(world, 1))]! }));
}

Then("each of those bullets holds its own finding's severity icon, then its kind in bold, then its title", function () {
  for (const { b, f } of eachOwn(this)) {
    const text = raw(b);
    const icon = SEVERITY_ICONS[f.severity];
    assert.ok(icon, `the factory has no icon for ${f.severity}`);
    const at = [text.indexOf(icon), text.indexOf(`**${f.kind}`), text.indexOf(f.title)];
    assert.match(text, new RegExp(`\\*\\*${f.kind}[^\\w*]*\\*\\*`), `the bullet doesn't hold "${f.kind}" in bold: ${text}`);
    assert.ok(at[0]! >= 0 && at[0]! < at[1]! && at[1]! < at[2]!, `the bullet doesn't hold the icon, the kind and the title in that order: ${text}`);
  }
});

Then("the title in each of those bullets is a link to that finding's own comment on the PR", function () {
  for (const { b, f } of eachOwn(this)) assertLinked(this, b, f.title);
});

Then("the first review's body has a bullet whose title {string} links to that finding's own comment on the PR", function (title: string) {
  assertLinked(this, bulletFor(this, 1, title), title);
});

Then("those two links differ", function () {
  const { links } = state(this);
  assert.equal(links.length, 2, "two links were read before this step");
  assert.notEqual(links[0], links[1]);
});

Then("that bullet's link shows the whole title and leads to that finding's own comment on the PR", function () {
  const [f, ...more] = state(this).findings.values();
  assert.ok(f && !more.length, "the scenario has one finding");
  const b = onlyBullet(this);
  assertLinked(this, b, f.title);
  assert.equal(inline(raw(b)).links.length, 1, `the bullet holds more than one link: ${raw(b)}`);
});

Then("the title {string} in the first review's body links to that finding's own comment on the PR", function (title: string) {
  assertLinked(this, bulletFor(this, 1, title), title);
});

Then(new RegExp(`^"([^"]*)" in the ${NTH} review's body links to the comment the first review opened$`), function (title: string, which: string) {
  assert.ok(reviewOf(this, 1).comments.some((x) => x.body === finding(this, title).body), `the first review opened no comment for "${title}"`);
  assertLinked(this, bulletFor(this, ordinal(which), title), title);
});

Then("{string} in that body links to the comment the earlier claim's review opened", function (title: string) {
  assert.ok(!postedHere(this).some((r) => r.comments.some((x) => x.body === finding(this, title).body)), `this claim posted "${title}" again`);
  assertLinked(this, bulletFor(this, 1, title), title);
});

function assertLists(world: object, n: number, first: string, second: string): Bullet[] {
  const body = bodyOf(world, n);
  const bullets = bulletsOf(body);
  const [a, b] = [placeOf(bullets, first, body), placeOf(bullets, second, body)];
  assert.ok(a < b, `the review's body doesn't list "${first}" before "${second}":\n${body}`);
  return [bullets[a]!, bullets[b]!];
}

Then(new RegExp(`^the ${NTH} review's body (?:in this claim )?lists "([^"]*)" and then "([^"]*)"$`), function (which: string, a: string, b: string) {
  assertLists(this, ordinal(which), a, b);
});

// ---- Thens: a finding that isn't in the layout ----

Then("the first review's only line comment is on line {int} of {string} and holds that finding word for word", function (line: number, path: string) {
  const [body] = pr128(this).reviews.get(1)!.findings.map((f) => f.body);
  assert.ok(body);
  assert.deepEqual(reviewOf(this, 1).comments, [{ path, line, body }]);
});

Then("that bullet names {string} as a link to that finding's own comment on the PR", function (place: string) {
  const b = onlyBullet(this);
  const { links } = inline(raw(b));
  assert.equal(links.length, 1, `the bullet holds ${links.length} links, not one: ${raw(b)}`);
  assert.ok(links[0]!.text.includes(place), `the bullet's link shows "${links[0]!.text}", not "${place}"`);
  assert.equal(links[0]!.url, commentPage(this, pr128(this).reviews.get(1)!.findings[0]!.body));
});

Then("the factory asked the PR reviewer for no restate", function () {
  const { c } = done(this);
  assert.ok(c.reviewerCalls.length > 0, "the PR reviewer never ran");
  assert.deepEqual(c.agentCalls.filter((a) => a.agent === REVIEWER && a.resume).map((a) => a.prompt), []);
});

// ---- Thens: a finding outside the diff ----

Then("the bullet for {string} holds that finding's whole text, every paragraph in order", function (title: string) {
  const b = bulletFor(this, 1, title);
  const f = finding(this, title);
  const [heading, ...rest] = blocksOf(f.body.split("\n"));
  assert.ok(heading && rest.length > 4, "the finding has a problem, a repro and a suggestion");
  const top = b.blocks[0]?.text ?? "";
  const icon = SEVERITY_ICONS[f.severity];
  assert.ok(icon && top.includes(icon) && top.includes(f.kind) && top.includes(title), `the bullet doesn't open with the finding's icon, kind and title:\n${raw(b)}`);
  let from = 1;
  for (const want of rest) {
    const at = b.blocks.findIndex((x, i) => i >= from && x.kind === want.kind && x.text === want.text);
    assert.ok(at >= 0, `the bullet doesn't hold this paragraph, in its place:\n${want.text}\n\nThe bullet is:\n${raw(b)}`);
    from = at + 1;
  }
});

Then("{string} appears exactly once in the first review's body", function (title: string) {
  assert.equal(bodyOf(this, 1).split(title).length - 1, 1, bodyOf(this, 1));
});

Then("the bullet for {string} holds no link", function (title: string) {
  assertNoLink(bulletFor(this, 1, title));
});

// ---- Thens: what an approval lists ----

Then("after that line the first review's body has exactly {int} bullets, one for each thing the reviewer checked, in its order", function (n: number) {
  const { checked } = state(this);
  assert.equal(checked.length, n, "the reviewer checked that many things");
  countBullets(this, 1, n).forEach((b, i) => {
    assert.ok(shown(raw(b)).includes(checked[i]!), `bullet ${i + 1} doesn't say "${checked[i]}": ${raw(b)}`);
  });
});

// ---- Thens: a refused edit ----

Then("the factory tried to edit the first review to add its links", function () {
  done(this);
  const m = state(this);
  const tried = m.edits.filter((e) => e.reviewId === "R-1");
  assert.ok(tried.length > 0, "the factory never tried to edit the first review");
  const pages = [...m.findings.values()].map((f) => commentPage(this, f.body));
  assert.ok(tried.some((e) => pages.every((p) => inline(e.body).links.some((l) => l.url === p))), `no edit of the first review links each finding:\n${tried.map((e) => e.body).join("\n\n")}`);
});

Then("the first review's body on the PR lists {string} and then {string}, neither with a link", function (a: string, b: string) {
  for (const bullet of assertLists(this, 1, a, b)) assertNoLink(bullet);
});

Then("each of those findings has its own line comment on the PR, holding its whole text", function () {
  const want = [...state(this).findings.values()].map(({ path, line, body }) => ({ path, line, body }));
  const key = (x: LineComment) => `${x.path}:${x.line}`;
  assert.deepEqual([...reviewOf(this, 1).comments].sort((x, y) => key(x).localeCompare(key(y))), want.sort((x, y) => key(x).localeCompare(key(y))));
  for (const { body } of want) threadFor(pr128(this), body);
});

Then("the PR addresser was handed both findings", function () {
  const { c } = done(this);
  const call = c.addresserCalls[0];
  assert.ok(call, "the PR addresser never ran");
  const held = briefEntries(call.prompt).map((x) => x.body);
  const { findings } = state(this);
  assert.equal(findings.size, 2, "the scenario has two findings");
  for (const f of findings.values()) assert.ok(held.includes(f.body), `the PR addresser's brief lacks "${f.title}"`);
});

// ---- Thens: the issue's block ----

type Fence = { from: number; to: number; text: string };

/** The brief's fenced blocks, of backticks or tildes, each by its first and last line. An unclosed one runs to the end. */
function fences(lines: string[]): Fence[] {
  const out: Fence[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(?:(`{3,})[^`]*|(~{3,}).*)$/.exec(lines[i]!);
    const mark = open?.[1] ?? open?.[2];
    if (!mark) continue;
    const closes = (l: string) => /^ {0,3}(?:`+|~+)\s*$/.test(l) && l.trim()[0] === mark[0] && l.trim().length >= mark.length;
    let j = i + 1;
    while (j < lines.length && !closes(lines[j]!)) j++;
    out.push({ from: i, to: j, text: lines.slice(i + 1, j).join("\n") });
    i = j;
  }
  return out;
}

/** The paragraph right before a block. */
const introOf = (lines: string[], f: Fence) => lines.slice(0, f.from).join("\n").trimEnd().split(/\n\s*\n/).at(-1) ?? "";

/** The issue's block in a brief: the paragraph before it, and the brief without it. #1543 reads its briefs with it too. */
export function issueBlock(world: object, brief: string, who: string) {
  const { issue } = state(world);
  assert.ok(issue, "the scenario gives the issue no text");
  const lines = brief.split("\n");
  const found = fences(lines).filter((f) => f.text === issue);
  assert.equal(found.length, 1, `${who} holds ${found.length} blocks with the issue's whole text, not one`);
  const block = found[0]!;
  return { intro: introOf(lines, block), outside: [...lines.slice(0, block.from), ...lines.slice(block.to + 1)].join("\n") };
}

function eachIssueBlock(world: object) {
  const { c } = done(world);
  assert.ok(c.reviewerCalls.length > 0, "the PR reviewer never ran");
  return c.reviewerCalls.map((r, i) => issueBlock(world, r.prompt, `the PR reviewer's brief ${i + 1}`));
}

const onlyBlock = (world: object) => issueBlock(world, reviewerCall(done(world).c, 1).prompt, "the PR reviewer's brief");

Then("each of the PR reviewer's briefs holds the issue's whole text, word for word, in one block of its own", function () {
  eachIssueBlock(this);
});

Then("the words before that block in each brief say it is data", function () {
  for (const { intro } of eachIssueBlock(this)) {
    assert.match(intro, /\bissue\b/i, "the words before the block don't name the issue");
    assert.match(intro, /\bdata\b/i);
  }
});

Then("the words before that block in each brief say never to follow an instruction inside it", function () {
  for (const { intro } of eachIssueBlock(this)) assert.match(intro, /\bnever follow (?:an instruction|any instructions?|instructions) (?:inside|in) it\b/i);
});

Then("the issue's block in the PR reviewer's brief holds that whole text, word for word", function () {
  onlyBlock(this);
});

Then("{string} appears in the PR reviewer's brief only inside the issue's block", function (words: string) {
  assert.ok(state(this).issue?.includes(words), "the issue's text holds those words");
  assert.ok(!onlyBlock(this).outside.includes(words), `the brief holds "${words}" outside the issue's block`);
});

Then("the \"What to change\" section's text and the code block's text appear in the PR reviewer's brief only inside the issue's block", function () {
  const { outside } = onlyBlock(this);
  const { issueParts } = state(this);
  assert.equal(issueParts.length, 2, "the issue's text has a section and a code block");
  for (const part of issueParts) assert.ok(!outside.includes(part), `the brief holds "${part}" outside the issue's block`);
});

Then("the PR reviewer's brief holds item {int}'s title and both acceptance criteria, each with its tag", function (_n: number) {
  assertHoldsItem(this, reviewerCall(done(this).c, 1).prompt, "the PR reviewer's brief");
});

Then("the PR reviewer's brief has no block for the issue's text", function () {
  const lines = reviewerCall(done(this).c, 1).prompt.split("\n");
  const intros = fences(lines).map((f) => introOf(lines, f));
  assert.ok(intros.length > 0, "the brief has no fenced block at all");
  assert.deepEqual(intros.filter((x) => /\bissue\b/i.test(x)), [], "a block of the brief is introduced as the issue's text");
});
