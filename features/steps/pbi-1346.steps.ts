// Step definitions for features/pbi-1346-retro-claims-checked-before-filing.feature.
//
// Every scenario runs PBI 451's close path and Retro sweep, with PBI 452's filing sweep after it, against PBI 451's fake
// board and scripted Retro agent and PBI 452's fake repos, and PBI 453's control plane for the item page. Their steps
// are reused, as are PBI 1065's worker environment and PBI 156's worker start.
//
// The contract these steps read:
// - The check is deps.check(args, claim) (src/control/retro-check.ts), one agent call for each request, whose
//   `args.prompt` is the request and `claim` the improvement it checks. Its reply is one JSON object:
//   {"verdict", "evidence"} with the verdict "holds", "wrong", "already done" or "can't tell", or
//   {"lookups": [{"search": T}]} to ask for a text search for T. A call that "fails" is a result that isn't ok, as
//   runAgent reports an API error. A claim whose check a scenario scripts nothing for gets that too.
// - Each scripted answer is given to every call from its place on, so a claim checked again gets the same answer again
//   and the number of calls says so. A claim "is checked once" when its check got one call, and no check of it "runs"
//   when it got none. "The first request" is the prompt of the first call for the claim, and "the next request" that of
//   the second, after the check asked for a search.
// - The records are the worker's: stageRecords(pool, itemId), read from the database, as the check reads the one its
//   claim cites. The Background's PBI gets a last message on each of its stage attempts, and a review round's findings
//   are its attempt's last message. The Retro agent cites each record by the name its call was given for it, matched
//   without regard to case, hyphens or spaces. A record longer than the Retro's clip is one stageRecords cuts.
// - The code is deps.code: newestCommit(repo) is the sha of the default branch's newest commit, and files(repo, sha) the
//   files of any commit of the repo, on any branch. A scenario's line N of a file is its Nth, after filler lines.
// - A request "gives" the match of a line when one of its lines, after any list mark, reads "<path>:<line>: <text>". It
//   "says that the search for T matched nothing" when one line holds T and "matched nothing".
// - "Was given the results of 3 lookups" is each of the second, third and fourth requests saying what the search the
//   reply before it asked for found. Each of those searches is for a word of its own, which no file holds.
// - The "Where it came from" section of a retro PBI is what follows that heading in its body, up to the next heading.
// - On the item page, a claim's verdict and evidence are in the claim's own entry under "What can be improved": the
//   words "wrong", "already done" or "not shown to hold", and the evidence as the check gave it. "With no verdict" is
//   an entry with none of those words.
// - The Retro's filing "is due again after the Retro's backoff for one failed try" when its retro row counts one failed
//   try and is due retryDelayMs(1) after the scenario's time, which stands still while the sweep runs.
// - The worker's output since it started is every line it printed with console.log from "When the worker starts" on. The
//   line "saying a Retro's claims are checked before they're filed" holds the words "Retro", "claim", "checked",
//   "before" and "filed".
import { After, AfterStep, Before, BeforeStep, Given, Then, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { AgentArgs, AgentResult } from "../../src/agent/run.ts";
import type { CheckReply, CheckVerdict } from "../../src/control/retro-check.ts";
import { retryDelayMs, stageRecords, type RetroRecord } from "../../src/control/retro.ts";
import { ctx as retroCtx, item, now } from "./pbi-451.steps.ts";
import { ctx as filingCtx, that } from "./pbi-452.steps.ts";
import { entryFor, under } from "./pbi-453.steps.ts";
import { text } from "./pbi-279.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

const BETTER = "What can be improved";
const EVIDENCE = "src/lint.ts line 12 still breaks the rule";
const LONG = 5000;

type Answer = CheckReply | "fails";
type Files = Map<string, string>;
/** A repo's branches, each its commits' shas oldest first, and each commit's files. */
type Code = { branches: Map<string, string[]>; commits: Map<string, Files> };

type Ctx = {
  /** Each claim's scripted answers, one per call, the last given to every call after it. */
  answers: Map<string, Answer[]>;
  /** The claims whose check asks for another search in every reply. */
  asksAlways: Set<string>;
  /** Each request the check was sent, in order. */
  calls: { claim: string; prompt: string }[];
  code: Map<string, Code>;
  /** The records the last Retro call was given. */
  given: RetroRecord[];
  /** The claim and the request a "that ..." step reads, and the long text a scenario put in a record. */
  claim?: string;
  request?: string;
  longText?: string;
  output: string[] | null;
  log: typeof console.log | null;
};

const pool = () => need().pool;
const norm = (s: string) => s.toLowerCase().replace(/[-\s]+/g, " ").trim();

function ctx(world: object): Ctx {
  const w = world as { pbi1346?: Ctx };
  if (!w.pbi1346) {
    const c: Ctx = { answers: new Map(), asksAlways: new Set(), calls: [], code: new Map(), given: [], output: null, log: null };
    w.pbi1346 = c;
    const retro = retroCtx(world);
    retro.recordsOf = async (itemId) => (c.given = await stageRecords(pool(), itemId));
    retro.cite = (row) => {
      const hit = row.record ? c.given.find((r) => norm(r.record) === norm(row.record)) : undefined;
      return hit ? { ...row, record: hit.record } : row;
    };
    const filing = filingCtx(world);
    filing.check = async (a, claim) => check(c, a, claim.text);
    filing.code = {
      newestCommit: async (repo) => codeOf(c, repo).branches.get("main")!.at(-1)!,
      files: async (repo, sha) => {
        const files = codeOf(c, repo).commits.get(sha);
        if (!files) throw new Error(`${repo} has no commit ${sha}`);
        return [...files].map(([path, t]) => ({ path, text: t }));
      },
    };
  }
  return w.pbi1346;
}

// ---- the fake check ----

/** The word the check's `n`th reply searches for, counted from 0, when it asks for a search more than once. */
const searchWord = (n: number) => `lookupWord${n + 1}`;
const search = (word: string): Answer => ({ lookups: [{ search: word }] });

function check(c: Ctx, a: AgentArgs, claim: string): AgentResult {
  const n = callsFor(c, claim).length;
  c.calls.push({ claim, prompt: a.prompt });
  const answers = c.answers.get(claim) ?? [];
  const answer = c.asksAlways.has(claim) ? search(searchWord(n)) : answers[n] ?? answers.at(-1) ?? "fails";
  const base = { model: a.model, tokensIn: 500, tokensOut: 40, costUsd: 0.01, usage: null, transcript: "", limit: null };
  return answer === "fails"
    ? { ...base, ok: false, text: "API Error: 500 Internal server error" }
    : { ...base, ok: true, text: JSON.stringify(answer) };
}

const callsFor = (c: Ctx, claim: string) => c.calls.filter((k) => k.claim === claim);

// ---- the fake code ----

function codeOf(c: Ctx, repo: string): Code {
  let code = c.code.get(repo);
  if (!code) {
    code = { branches: new Map(), commits: new Map() };
    c.code.set(repo, code);
    commit(c, repo, "main", new Map([["README.md", "A shop.\n"]]));
  }
  return code;
}

/** Adds a commit holding `files` to `branch`, as its newest, or as its oldest. */
function commit(c: Ctx, repo: string, branch: string, files: Files, oldest = false): void {
  const code = codeOf(c, repo);
  const sha = (code.commits.size + 1).toString(16).padStart(40, "0");
  code.commits.set(sha, files);
  const shas = code.branches.get(branch) ?? [];
  code.branches.set(branch, oldest ? [sha, ...shas] : [...shas, sha]);
}

// ---- hooks ----

Before({ tags: "@pbi-1346" }, function () {
  ctx(this);
});

// The Background's PBI ran its stages, so each attempt ended with a message. A review round's findings are kept there.
AfterStep({ tags: "@pbi-1346" }, async function ({ pickleStep, result }) {
  const m = /^a PBI "(.+)", issue \d+ in ".+", whose run has these records:$/.exec(pickleStep.text);
  if (!m || result.status !== "PASSED") return;
  await pool().query(
    `update stage_run s set message = 'The ' || s.stage_id || ' attempt ended here.' from run r where r.id = s.run_id and r.item_id = $1`,
    [item(this, m[1]).id],
  );
});

// The worker's output since it started, read from console.log as #1052's steps read it.
BeforeStep({ tags: "@pbi-1346" }, function ({ pickleStep }) {
  if (pickleStep.text !== "the worker starts") return;
  const c = ctx(this);
  const log = console.log;
  const out: string[] = [];
  c.output = out;
  c.log = log;
  console.log = (...a: unknown[]) => {
    for (const line of a.map(String).join(" ").split("\n")) out.push(line);
    log(...a);
  };
});

function restoreLog(world: object): void {
  const c = ctx(world);
  if (c.log) console.log = c.log;
  c.log = null;
}

AfterStep({ tags: "@pbi-1346" }, function ({ pickleStep }) {
  if (pickleStep.text === "the worker starts") restoreLog(this);
});

After({ tags: "@pbi-1346" }, function () {
  restoreLog(this);
});

// ---- Givens: what the check answers ----

const VERDICTS: Record<string, CheckVerdict> = { holds: "holds", "is wrong": "wrong", "is already done": "already done" };

Given(/^the check of "([^"]+)" answers that it (holds|is wrong|is already done), with the evidence "([^"]+)"$/,
  function (claim: string, answer: string, evidence: string) {
    ctx(this).answers.set(claim, [{ verdict: VERDICTS[answer], evidence }]);
  });

Given("the check of {string} answers that it can't tell", function (claim: string) {
  ctx(this).answers.set(claim, [{ verdict: "can't tell", evidence: "Neither the record nor the code says so." }]);
});

Given(/^the check of "([^"]+)" first asks for a text search for "([^"]+)", then answers that it (holds|is wrong)$/,
  function (claim: string, word: string, answer: string) {
    ctx(this).answers.set(claim, [search(word), { verdict: VERDICTS[answer], evidence: EVIDENCE }]);
  });

Given("the check of {string} asks for a text search in every reply", function (claim: string) {
  ctx(this).asksAlways.add(claim);
});

Given("the check of {string} asks for a text search in its first {int} replies, then answers that it holds, with the evidence {string}",
  function (claim: string, n: number, evidence: string) {
    ctx(this).answers.set(claim, [...Array.from({ length: n }, (_, i) => search(searchWord(i))), { verdict: "holds", evidence }]);
  });

Given("the first call of the check of {string} fails", function (claim: string) {
  ctx(this).answers.set(claim, ["fails"]);
});

Given("the second call of the check of {string} answers that it holds, with the evidence {string}", function (claim: string, evidence: string) {
  const answers = ctx(this).answers.get(claim);
  assert.equal(answers?.length, 1, `no step said what the first call of the check of "${claim}" does`);
  answers.push({ verdict: "holds", evidence });
});

// ---- Givens: the records ----

/** Gives the scenario's one item's attempt of `stage` a last message of `length` characters that ends `ending`. */
async function longMessage(world: object, stage: string, length: number, ending: string, record: string): Promise<void> {
  assert.equal(length, LONG);
  const c = ctx(world);
  let body = "";
  for (let i = 1; body.length < length; i++) body += `Part ${i} of what the attempt said. `;
  c.longText = body.slice(0, length - ending.length) + ending;
  const id = [...retroCtx(world).items.values()][0].id;
  const r = await pool().query(
    "update stage_run s set message = $3 from run r where r.id = s.run_id and r.item_id = $1 and s.stage_id = $2 and s.attempt = 1",
    [id, stage, c.longText],
  );
  assert.equal(r.rowCount, 1, `the item ran no ${stage} attempt 1`);
  const hit = (await stageRecords(pool(), id)).find((x) => norm(x.record) === norm(record));
  assert.ok(hit, `the run holds no record "${record}"`);
  assert.ok(!hit.detail?.includes(ending), `the Retro is given the record "${record}" whole`);
}

Given("the record {string} is {int} characters long, which is longer than the Retro's clip, and ends {string}", long,
  async function (record: string, length: number, ending: string) {
    assert.equal(record, "Self Review round 1 findings");
    await longMessage(this, "self-review", length, ending, record);
  });

Given("the last message in the record {string} is {int} characters long, which is longer than the Retro's clip, and ends {string}", long,
  async function (record: string, length: number, ending: string) {
    assert.equal(record, "Green attempt 1 transcript");
    await longMessage(this, "green", length, ending, record);
  });

// ---- Givens: the code ----

Given("the newest commit on the default branch of {string} holds these lines:", function (repo: string, table: DataTable) {
  const files: Files = new Map();
  for (const { path, line, text: t } of table.hashes()) {
    const filler = Array.from({ length: Number(line) - 1 }, (_, i) => `// filler ${i + 1}`);
    files.set(path, [...filler, t, "// the end", ""].join("\n"));
  }
  commit(ctx(this), repo, "main", files);
});

Given("an older commit on the default branch of {string} held {string} in {string}, which the newest commit doesn't", function (repo: string, word: string, path: string) {
  const c = ctx(this);
  commit(c, repo, "main", new Map([[path, `const old = ${word};\n`]]), true);
  const code = codeOf(c, repo);
  assert.ok(!code.commits.get(code.branches.get("main")!.at(-1)!)!.has(path), `the newest commit holds ${path}`);
});

Given("another branch of {string} holds {string} in {string}", function (repo: string, word: string, path: string) {
  commit(ctx(this), repo, "draft", new Map([[path, `const draft = ${word};\n`]]));
});

// ---- Thens: the retro PBI ----

Then("the {string} section of that retro PBI gives the evidence {string}", function (heading: string, evidence: string) {
  const i = that(this);
  const lines = i.body.split("\n");
  const start = lines.findIndex((l) => /^#+\s/.test(l) && l.replace(/^#+\s+/, "").trim() === heading);
  assert.ok(start >= 0, `${i.repo}#${i.number} has no "${heading}" section:\n${i.body}`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#+\s/.test(l));
  const section = (end < 0 ? rest : rest.slice(0, end)).join("\n");
  assert.ok(section.includes(evidence), `the "${heading}" section of ${i.repo}#${i.number} doesn't give the evidence "${evidence}":\n${section}`);
});

// ---- Thens: the item page ----

const NOT_SHOWN = "not shown to hold";
const says = (t: string, words: string) => new RegExp(`\\b${words}\\b`, "i").test(t);

/** What the claim's entry on the item page says beside the claim itself. */
function beside(world: object, claim: string): string {
  return text(entryFor(under(world, BETTER), claim, BETTER)).replace(claim, "");
}

function showsVerdict(world: object, claim: string, verdict: string): void {
  const t = beside(world, claim);
  assert.ok(says(t, verdict), `the entry for "${claim}" doesn't say "${verdict}": ${JSON.stringify(t)}`);
}

Then("the Retro section shows the claim {string} with the verdict {string}", function (claim: string, verdict: string) {
  showsVerdict(this, claim, verdict);
});

Then("the Retro section shows the claim {string} as not shown to hold", function (claim: string) {
  showsVerdict(this, claim, NOT_SHOWN);
});

Then("the Retro section shows the claim {string} with no verdict", function (claim: string) {
  const t = beside(this, claim);
  for (const v of ["wrong", "already done", NOT_SHOWN]) assert.ok(!says(t, v), `the entry for "${claim}" says "${v}": ${JSON.stringify(t)}`);
});

Then("the Retro section shows the evidence {string} beside the claim {string}", function (evidence: string, claim: string) {
  const t = beside(this, claim);
  assert.ok(t.includes(evidence), `the entry for "${claim}" doesn't show the evidence "${evidence}": ${JSON.stringify(t)}`);
});

// ---- Thens: the check's calls ----

Then("no check of {string} runs", function (claim: string) {
  assert.equal(callsFor(ctx(this), claim).length, 0, `the check of "${claim}" ran`);
});

Then("{string} is checked once", function (claim: string) {
  const n = callsFor(ctx(this), claim).length;
  assert.equal(n, 1, `the check of "${claim}" got ${n} calls`);
});

Then("the first request of the check of {string} holds the claim {string}", function (claim: string, same: string) {
  const c = ctx(this);
  const [first] = callsFor(c, claim);
  assert.ok(first, `no check of "${claim}" ran`);
  assert.ok(first.prompt.includes(same), `the check's request doesn't hold the claim "${same}":\n${first.prompt}`);
  c.request = first.prompt;
});

function holdsLongText(world: object, ending: string): void {
  const { request, longText } = ctx(world);
  assert.ok(request && longText, "no request, or no long text, was named before");
  assert.ok(longText.endsWith(ending), `the long text doesn't end "${ending}"`);
  assert.ok(request.includes(longText), `the check's request doesn't hold the whole ${longText.length} characters up to "${ending}":\n${request}`);
}

Then("that request holds the whole text of the record {string}, up to {string}", function (_record: string, ending: string) {
  holdsLongText(this, ending);
});

Then("that request holds the whole text of that last message, up to {string}", function (ending: string) {
  holdsLongText(this, ending);
});

/** The second request of the scenario's one check, sent after it asked for a search. */
function nextRequest(world: object): string {
  const { calls } = ctx(world);
  assert.ok(calls.length >= 2, `the check got ${calls.length} requests, so none after it asked for a text search`);
  return calls[1].prompt;
}

Then("the next request of that check gives exactly these matches:", function (table: DataTable) {
  const prompt = nextRequest(this);
  const got = prompt.split("\n").flatMap((l) => {
    const m = /^\s*(?:[-*]\s+)?([\w./-]+\.\w+):(\d+): (.*)$/.exec(l);
    return m ? [{ path: m[1], line: m[2], text: m[3] }] : [];
  });
  const order = (rows: { path: string; line: string; text: string }[]) => rows.map((r) => `${r.path}:${r.line}: ${r.text}`).sort();
  assert.deepEqual(order(got), order(table.hashes() as { path: string; line: string; text: string }[]), `the request gives other matches:\n${prompt}`);
  for (const path of ["src/old.ts", "src/draft.ts"]) assert.ok(!prompt.includes(path), `the request names ${path}:\n${prompt}`);
});

function saysNothingMatched(prompt: string, word: string): void {
  assert.ok(prompt.split("\n").some((l) => l.includes(word) && /\bmatched nothing\b/i.test(l)),
    `the request doesn't say that the search for "${word}" matched nothing:\n${prompt}`);
}

Then("the next request of that check says that the search for {string} matched nothing", function (word: string) {
  saysNothingMatched(nextRequest(this), word);
});

Then("the check of {string} was given the results of {int} lookups and sent nothing after its fourth reply", function (claim: string, n: number) {
  const calls = callsFor(ctx(this), claim);
  assert.equal(calls.length, n + 1, `the check of "${claim}" got ${calls.length} requests`);
  for (let i = 0; i < n; i++) saysNothingMatched(calls[i + 1].prompt, searchWord(i));
});

// ---- Thens: the backoff and the worker ----

Then("the Retro's filing is due again after the Retro's backoff for one failed try", long, async function () {
  const id = [...retroCtx(this).items.values()][0].id;
  const r = (await pool().query<{ filed_at: Date | null; filing_tries: number; filing_due_at: Date | null }>(
    "select filed_at, filing_tries, filing_due_at from retro where item_id = $1 order by queued_at desc limit 1", [id],
  )).rows[0];
  assert.ok(r, "the item has no Retro");
  assert.equal(r.filed_at, null, "the Retro's filing is finished");
  assert.equal(r.filing_tries, 1, `the Retro's filing counts ${r.filing_tries} failed tries`);
  assert.equal(r.filing_due_at?.toISOString(), new Date(now(this).getTime() + retryDelayMs(1)).toISOString());
});

Then("the worker's output since it started has exactly one line saying a Retro's claims are checked before they're filed", function () {
  const out = ctx(this).output;
  assert.ok(out, "the worker never started");
  const saying = out.filter((l) => [/\bRetro\b/i, /\bclaims?\b/i, /\bchecked\b/i, /\bbefore\b/i, /\bfiled\b/i].every((w) => w.test(l)));
  assert.equal(saying.length, 1, `the worker printed ${saying.length} lines saying a Retro's claims are checked before they're filed:\n${out.join("\n")}`);
});
