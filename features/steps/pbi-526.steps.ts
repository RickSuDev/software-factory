// Step definitions for features/pbi-526-skip-repeat-readiness-check.feature.
//
// The item is PBI 131's, on PBI 4's shared test database, and its repo's dor.md is set by PBI 348's "the repo has a ...
// with these lines:". The readiness check is the real pollOnce, run through PBI 12's harness, with PBI 395's fake board,
// repo host, rules on main and owner's approval. So "the poller runs once" is PBI 12's, and "the factory holds item ...
// in state" is PBI 395's.
// - The judge is PBI 12's fake judge. It reports what each call cost (`metered`), so each check has a readiness_check
//   row. "A readiness check was sent" is one call to it. The steps that leave the item checked mark how many calls there
//   were, and the Thens count from that mark.
// - The factory's own rules on main hold §6, and the item changes §6 unless "item ... changes no factory rule".
// - main of the repo moves to a new commit each time one of its files changes.
//
// The contract these steps set up, which the code reads:
// - What a passing check judged is kept on that check's own readiness_check row, in a column a row written before this
//   feature doesn't have. The scenario with such a record writes the row again with only the columns it had before.
// - Working out whether the item changed reads that row. It fails when the database can't read readiness_check, which
//   the scenario does by failing each query that reads the table. Adding a row still works.
// - The skip is logged on the console, as the rest of the poller's log is, one call per entry. The entry says "skipped"
//   and "readiness check", names the item by its number, and says "nothing ... changed since its last passing check".
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { format } from "node:util";
import type pg from "pg";
import type { AgentArgs, AgentResult } from "../../src/agent/run.ts";
import { SPLIT_HEADING } from "../../src/gate/split.ts";
import { loadPolicy } from "../../src/policy/policy.ts";
import { readinessChecks } from "../../src/store/readiness-checks.ts";
import { ctx as pollCtx, poll, polled } from "./pbi-12.steps.ts";
import { scriptedJudge } from "./pbi-132.steps.ts";
import { addEntry, board, ctx as ruleCtx, isWaiting, judge, named, OWNER, postApproval, READINESS, rulesAt, stateOf } from "./pbi-395.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const REPO = "acme/widgets";
const SECTION = "§6";
const DOR = ".factory/dor.md";
const CHILDREN = [
  { title: "Leases last five minutes", body: "Part of \"Shorter leases\".", criteria: [1], needs: [] },
  { title: "The worker renews its leases", body: "Part of \"Shorter leases\".", criteria: [2], needs: [1] },
];

type Ctx = {
  /** True when the item changes none of the factory's rules. */
  noRule?: boolean;
  /** How often the judge, and the coding model, had been asked when the last Given left the item checked. */
  judged: number;
  askedLines: number;
  splitsAsked: number;
  /** Every prompt the coding model got, and whether it answers. */
  prompts: string[];
  modelAnswers: boolean;
  /** Commits made on the repo's main since the scenario began. */
  commits: number;
  /** The repo's dor.md, and the factory's default one, as the item was first judged on it. */
  passedDor?: string;
  defaultDor?: string;
  /** What the worker logged, one entry per console call. */
  log: string[];
  restore?: () => void;
  /** The entry the last log step found. */
  entry?: string;
};

function ctx(world: object): Ctx {
  const w = world as { pbi526?: Ctx };
  w.pbi526 ??= { judged: 0, askedLines: 0, splitsAsked: 0, prompts: [], modelAnswers: false, commits: 0, log: [] };
  return w.pbi526;
}

const pool = () => need().pool;

Before({ tags: "@pbi-526", ...long }, async function () {
  const d = await testDb();
  assert.ok(d, "the test database isn't available");
  await d.pool.query('truncate item, event, backlog_source, repo, "user", override cascade');
  const c = ctx(this);
  const saved = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const keep = (original: (...a: unknown[]) => void) => (...a: unknown[]) => {
    c.log.push(format(...a));
    original.apply(console, a);
  };
  Object.assign(console, { log: keep(saved.log), info: keep(saved.info), warn: keep(saved.warn), error: keep(saved.error) });
  c.restore = () => Object.assign(console, saved);
  rulesAt(ruleCtx(this), "main").set(SECTION, "<p>A lease lasts ten minutes and the worker renews it every minute.</p>");
  const p = pollCtx(this);
  p.askedLines = new Map();
  p.metered = scriptedJudge({ costUsd: 0.01 });
});

After({ tags: "@pbi-526", ...long }, async function () {
  ctx(this).restore?.();
  await ruleCtx(this).api?.close();
});

// ---- the item, the repo and the checks ----

/** Puts the item on the board as its steps describe it, with the repo's files on main the first time. */
async function place(world: object, ext: string): Promise<void> {
  named(world, ext);
  const r = ruleCtx(world);
  if (ctx(world).noRule) r.section = null;
  else if (r.entries.length === 0) addEntry(world, SECTION);
  await board(world);
}

/** The judge passes every line, and finds the rule change the item makes, if any. */
const judgePasses = (world: object) => judge(world, ctx(world).noRule ? [] : [SECTION]);

/** One poll that has to go through, in the setup of a scenario. */
async function pollNow(world: object): Promise<void> {
  const p = pollCtx(world);
  await poll(p);
  polled(p);
}

const judgedSoFar = (world: object, ext: string) => pollCtx(world).asked.get(ext) ?? 0;

/** Marks the check the item just had, so the Thens count the ones after it. */
function mark(world: object, ext: string): void {
  const c = ctx(world);
  c.judged = judgedSoFar(world, ext);
  c.askedLines = pollCtx(world).askedLines?.get(ext)?.length ?? 0;
  c.splitsAsked = c.prompts.length;
}

/** The setup's last check has to be on record with `outcome`, and to have left the item in `state`. */
async function left(world: object, ext: string, outcome: string, state: string): Promise<void> {
  const judged = (await readinessChecks(pool(), named(world, ext).id)).filter((k) => k.kind === "judge");
  assert.equal(judged.at(-1)?.verdict?.outcome, outcome, `item ${ext}'s last readiness check on record`);
  assert.equal(await stateOf(world, ext), state, `item ${ext}'s state after its last readiness check`);
  mark(world, ext);
}

async function passedAndWaits(world: object, ext: string): Promise<void> {
  await place(world, ext);
  ctx(world).passedDor = mainFile(world, DOR);
  judgePasses(world);
  await pollNow(world);
  await left(world, ext, "passed", "NotReady");
  const w = await isWaiting(world, ext);
  assert.ok(w.waiting, `item ${ext} doesn't wait for the owner's approval: ${w.why}`);
}

function host(world: object) {
  const h = ruleCtx(world).host;
  assert.ok(h, "the repo isn't set up");
  return h;
}

function mainFile(world: object, path: string): string | undefined {
  const h = host(world);
  return h.files.get(`${REPO}@${h.heads.get(REPO)}:${path}`);
}

/** Commits `changes` to the repo's main, as a new head that keeps every other file. */
function commit(world: object, changes: Record<string, string>): void {
  const h = host(world);
  const from = `${REPO}@${h.heads.get(REPO)}:`;
  const sha = `pbi-526-${++ctx(world).commits}`;
  for (const [key, text] of [...h.files]) if (key.startsWith(from)) h.files.set(`${REPO}@${sha}:${key.slice(from.length)}`, text);
  for (const [path, text] of Object.entries(changes)) h.files.set(`${REPO}@${sha}:${path}`, text);
  h.heads.set(REPO, sha);
}

const withLine = (dor: string, line: string) => `${dor.trimEnd()}\n- [ ] ${line}\n`;

function dorGains(world: object, line: string): void {
  const now = mainFile(world, DOR);
  assert.ok(now !== undefined, "the repo has no Definition of Ready of its own");
  commit(world, { [DOR]: withLine(now, line) });
}

Given("item {string} changes no factory rule", function (ext: string) {
  named(this, ext);
  ctx(this).noRule = true;
});

Given("the repo has no Definition of Ready of its own, so the factory's default applies", long, async function () {
  const c = ctx(this);
  await place(this, "526");
  const h = host(this);
  assert.ok(h.files.delete(`${REPO}@${h.heads.get(REPO)}:${DOR}`), "the repo had no Definition of Ready to take away");
  const shipped = async (name: "dor" | "scenarios" | "pr-review" | "risk") => (await loadPolicy(async () => null, name))!.text;
  c.defaultDor = await shipped("dor");
  pollCtx(this).defaults = async (name) => (name === "dor" ? c.defaultDor! : shipped(name));
});

Given("item {string} passed its last readiness check and waits for the owner to approve its rule change", long, async function (ext: string) {
  await passedAndWaits(this, ext);
});

Given("item {string} passed a readiness check and waited for the owner to approve its rule change", long, async function (ext: string) {
  await passedAndWaits(this, ext);
});

Given("item {string} passed its last readiness check, but stayed Eligible because reading its blockers failed", long, async function (ext: string) {
  await place(this, ext);
  judgePasses(this);
  const adapter = ruleCtx(this).fake!.adapter;
  const read = adapter.openDependencies;
  adapter.openDependencies = async () => { throw new Error("GitHub answered 502 for the item's blockers"); };
  (this as { pbi526Blockers?: () => void }).pbi526Blockers = () => { adapter.openDependencies = read; };
  await pollNow(this);
  await left(this, ext, "passed", "Eligible");
});

Given("item {string} passed its last readiness check, but the judge found it too big for one Sprint and the coding model gave no answer when asked for a split", long, async function (ext: string) {
  const c = ctx(this);
  await place(this, ext);
  judgePasses(this);
  const p = pollCtx(this);
  p.oversized = true;
  p.split = {
    sop: { models: { coding: "coding-model" } }, seen: new Map(), effort: async () => "medium",
    agent: async (a: AgentArgs): Promise<AgentResult> => {
      c.prompts.push(a.prompt);
      return {
        ok: c.modelAnswers, text: c.modelAnswers ? JSON.stringify({ children: CHILDREN }) : "usage limit reached", costUsd: 0.01,
        tokensIn: 10, tokensOut: 5, model: a.model, limit: null, usage: null, transcript: "",
      };
    },
  };
  await pollNow(this);
  assert.equal(c.prompts.length, 1, "the coding model wasn't asked for a split once");
  await left(this, ext, "passed", "Eligible");
});

Given("item {string} failed its last readiness check", long, async function (ext: string) {
  await place(this, ext);
  judge(this, [SECTION], { index: 1, reason: "The second criterion can't be tested." });
  await pollNow(this);
  await left(this, ext, "failed", "NotReady");
});

Given("item {string}'s last readiness check stopped on a usage limit before the judge answered", long, async function (ext: string) {
  ctx(this).noRule = true;
  await place(this, ext);
  judgePasses(this);
  pollCtx(this).judge = "throw";
  await pollNow(this);
  await left(this, ext, "error", "Eligible");
});

Given("the repo's Definition of Ready on main then gained a line, and item {string} failed its last readiness check on it", long, async function (ext: string) {
  dorGains(this, "The item names who asked for it");
  judge(this, [SECTION], { index: 3, reason: "The item names nobody." });
  await pollNow(this);
  await left(this, ext, "failed", "NotReady");
  // Whatever it reads from here on, the judge passes.
  judgePasses(this);
});

Given("item {string} has no readiness check on record", long, async function (ext: string) {
  await place(this, ext);
  judgePasses(this);
  assert.deepEqual(await readinessChecks(pool(), named(this, ext).id), []);
});

Given("item {string} waits for the owner to approve its rule change, and its passing check's record doesn't say what was judged", long, async function (ext: string) {
  await passedAndWaits(this, ext);
  // The row as the factory wrote it before this feature: any column added since is left at its default.
  const columns = "item_id, kind, model, effort, tokens_in, tokens_out, cost_usd, ran_at, verdict, child, split";
  const r = await pool().query(
    `with old as (delete from readiness_check where item_id = $1 returning *) insert into readiness_check (${columns}) select ${columns} from old`,
    [named(this, ext).id],
  );
  assert.equal(r.rowCount, 1, `item ${ext} had ${r.rowCount} readiness checks on record, not one`);
});

/** `real`, whose queries that read readiness_check fail, on the pool and on each connection it gives. */
function unreadableChecks(real: pg.Pool): pg.Pool {
  const failing = <T extends pg.Pool | pg.PoolClient>(target: T): T => new Proxy(target, {
    get(t, key) {
      const value = Reflect.get(t, key, t) as unknown;
      if (typeof value !== "function") return value;
      if (key === "connect") return async () => failing(await (t as pg.Pool).connect());
      if (key !== "query") return value.bind(t);
      return (...args: unknown[]) => {
        const sql = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string }).text ?? "";
        if (/\b(from|join)\s+(public\.)?readiness_check\b/i.test(sql)) return Promise.reject(new Error("the readiness checks on record can't be read"));
        return value.apply(t, args) as unknown;
      };
    },
  });
  return failing(real);
}

Given("working out whether item {string} changed since then fails", function (ext: string) {
  named(this, ext);
  const p = pollCtx(this);
  p.deps = { ...p.deps, pool: unreadableChecks(pool()) };
});

// ---- what changes, and what doesn't ----

When("the owner approves item {string}'s rule change, with nothing else changed", long, async function (ext: string) {
  named(this, ext);
  assert.equal(await postApproval(this, OWNER), 200, "the API didn't accept the owner's approval");
  assert.equal(await stateOf(this, ext), "Eligible", "the approved item isn't back at the readiness check");
});

When("reading item {string}'s blockers works again", function (ext: string) {
  named(this, ext);
  (this as { pbi526Blockers?: () => void }).pbi526Blockers!();
});

When("the repo's {string} changes on main and its Definition of Ready doesn't", function (path: string) {
  assert.notEqual(path, DOR);
  commit(this, { [path]: "# Risk\n\nA change to how long a lease lasts is high risk.\n" });
  // An item whose last check failed passes its next one.
  judgePasses(this);
});

Given("the repo's {string} on main has become invalid since", function (path: string) {
  commit(this, { [path]: "bdd: none\n" });
});

Given("the rule item {string} quotes as its Before has been reworded on main since", function (ext: string) {
  named(this, ext);
  rulesAt(ruleCtx(this), "main").set(SECTION, "<p>A lease lasts eight minutes and the worker renews it every two minutes.</p>");
});

When("the coding model can answer again", function () {
  ctx(this).modelAnswers = true;
});

When("the judge can answer again", function () {
  judgePasses(this);
});

When(/^a person edits item "([^"]+)"'s (title|body|acceptance criteria) and leaves its rule change as it was$/, long, async function (ext: string, part: string) {
  const it = named(this, ext);
  const r = ruleCtx(this);
  if (part === "title") it.title = `${it.title} for stuck cells`;
  else if (part === "body") r.lead = `${r.lead}A stuck cell holds its slot for ten minutes today.\n`;
  else r.criteria = ["A lease lasts five minutes", "The worker renews a lease every twenty seconds"];
  await board(this);
});

When("the repo's Definition of Ready on main gains the line {string}", function (line: string) {
  dorGains(this, line);
});

When("the factory's default Definition of Ready on main gains the line {string}", function (line: string) {
  const c = ctx(this);
  assert.ok(c.defaultDor, "the factory's default isn't in use");
  c.defaultDor = withLine(c.defaultDor, line);
});

When("the repo's Definition of Ready on main goes back to how it read when item {string} passed", function (ext: string) {
  named(this, ext);
  const { passedDor } = ctx(this);
  assert.ok(passedDor, `item ${ext} passed no check`);
  commit(this, { [DOR]: passedDor });
});

// ---- the checks sent ----

function sent(world: object, ext: string, want: number): void {
  named(world, ext);
  polled(pollCtx(world));
  assert.equal(judgedSoFar(world, ext) - ctx(world).judged, want, `readiness checks sent for item ${ext} since its last one in the setup`);
}

Then("no readiness check was sent for item {string} since the one it passed", function (ext: string) {
  sent(this, ext, 0);
});

for (const since of ["", " since the one it passed", " since the one it failed", " since the one that didn't finish"]) {
  Then(`exactly one readiness check was sent for item {string}${since}`, function (ext: string) {
    sent(this, ext, 1);
  });
}

Then("that check read the line {string}", function (line: string) {
  const read = pollCtx(this).askedLines!.get("526")!.slice(ctx(this).askedLines);
  assert.ok(read.includes(line), `the check read these lines:\n${read.join("\n")}`);
});

// ---- where the item stands ----

Then("item {string} still waits for the owner to approve its rule change", long, async function (ext: string) {
  const w = await isWaiting(this, ext);
  assert.ok(w.waiting, `item ${ext} doesn't wait for the owner's approval: ${w.why}`);
});

async function newestReadinessComment(world: object, ext: string): Promise<string> {
  named(world, ext);
  const newest = (await ruleCtx(world).fake!.comments(ext)).filter((b) => READINESS.test(b)).at(-1);
  assert.ok(newest, `item ${ext} has no readiness comment`);
  return newest;
}

Then("item {string}'s newest readiness comment says the repo has no valid {string}", long, async function (ext: string, path: string) {
  const comment = await newestReadinessComment(this, ext);
  assert.ok(comment.split("\n").some((l) => /\bno valid\b/i.test(l) && l.includes(path)), `the newest readiness comment reads:\n${comment}`);
});

Then("item {string}'s newest readiness comment names the spec section whose Before is off", long, async function (ext: string) {
  const comment = await newestReadinessComment(this, ext);
  const off = (l: string) => l.includes(SECTION) && /\bBefore\b/.test(l) && /doesn['’]t match|isn['’]t/i.test(l) && /\bmain\b/.test(l);
  assert.ok(comment.split("\n").some(off), `the newest readiness comment reads:\n${comment}`);
});

Then("the coding model was asked again for a split of item {string}", function (ext: string) {
  const it = named(this, ext);
  const c = ctx(this);
  const since = c.prompts.slice(c.splitsAsked);
  assert.equal(since.length, 1, "requests to the coding model since it gave no answer");
  assert.ok(since[0].includes(it.title), `the request isn't about item ${ext}:\n${since[0]}`);
});

Then("item {string} has a comment proposing that split", long, async function (ext: string) {
  named(this, ext);
  const comments = await ruleCtx(this).fake!.comments(ext);
  assert.ok(comments.some((b) => b.startsWith(SPLIT_HEADING) && CHILDREN.every((ch) => b.includes(ch.title))),
    `no comment proposes the split:\n${comments.join("\n---\n") || "(no comment)"}`);
});

// ---- the worker's log ----

const skips = (world: object) => ctx(world).log.filter((l) => /\bskip(s|ped|ping)?\b/i.test(l) && /readiness check/i.test(l));

Then("the worker's log has exactly one entry saying a readiness check was skipped", function () {
  const found = skips(this);
  assert.equal(found.length, 1, `entries saying a readiness check was skipped, in this log:\n${ctx(this).log.join("\n") || "(empty)"}\n`);
  ctx(this).entry = found[0];
});

Then("the worker's log has no entry saying a readiness check was skipped", function () {
  assert.deepEqual(skips(this), []);
});

function entry(world: object): string {
  const e = ctx(world).entry;
  assert.ok(e, "no log entry was found");
  return e;
}

Then("that entry names item {string}", function (ext: string) {
  assert.match(entry(this), new RegExp(`\\b${ext}\\b`));
});

Then("that entry says nothing changed since the item's last passing check", function () {
  assert.match(entry(this), /\bnothing\b.*\bchanged since\b.*\blast passing check\b/i);
});
