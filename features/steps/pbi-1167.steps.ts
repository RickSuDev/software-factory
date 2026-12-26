// Step definitions for features/pbi-1167-rate-limit-refusal-waits-never-spends-a-try.feature.
//
// The contract these steps read:
// - The stage scenarios (@ac-1, @ac-2) run PBI 18's cell engine through PBI 259's harness: the cell's real HTTP client
//   over PBI 259's fake cell API, its real git over PBI 259's command runner, and PBI 259's clock, which a wait moves on
//   at once. "A run for item 482 at pr-review" resumes the run at pr-review with its open PR 7, and the base has moved
//   on, so the claim's merge makes a commit, which PR review pushes and then reads CI on with "GET /checks". "A run for
//   item 482 at green" is PBI 259's own. "The time is 14:20" is 14:20 UTC on PBI 259's day, 2026-11-14, as is every
//   time these scenarios name.
// - The cell API's refusal for the rate limit is the answer the cell API gives since #826: 503, with the error
//   RateLimited's message ("GitHub's rate limit was reached for installation ...; it resets at <ISO time>") and
//   `resetAt`, the reset as an ISO time. "Every try" is every try of the call the cell makes, and "the first tries ... and
//   502 to the last" is each try short of the cell's last (src/cell/retry.ts's RETRY_WAITS_MS) refused that way, and
//   502 from the last on.
// - "The pr-review attempt" is the run's last pr-review attempt that ended: its last /stage report other than
//   `started`. It "is recorded as stopped" when that report is `stopped`, and "doesn't end as failed" when no pr-review
//   attempt ended `failed`. It "counts against the stage's retries" when it ended `failed` or handed the next claim a
//   retry carry. Its message is the report's `message`. The message names the reset time 14:30 when it holds "14:30".
//   "The item moves to Queued" and "the item's run resumes from" read PBI 18's endState and resumesFrom, which since
//   #1167 take an attempt reported `stopped` with `rateLimitedUntil`, the reset, as ending the claim at its stage.
//   "After the number of tries the cell made" counts the tries of the call made since that attempt started.
// - The Retro scenarios (@ac-3) run PBI 451's close path and Retro sweep, and PBI 452's filing over its fake repos, on
//   PBI 451's clock, which "the time is" sets to that time on 2026-12-05 UTC. "Its Retro has one improvement about its
//   code" is the Retro agent's reply, with one improvement about the PBI's code, a mistake in Green. A call GitHub
//   refuses for the rate limit is one PBI 452's tracker throws RateLimited for (src/adapters/github/rate-limit.ts), as the
//   real tracker's Octokit does once GitHub refuses: its hold names the reset, or the retry-after's time. Each call to a
//   repo is logged, refused or not, with the time. "The factory tries the Retro's filing" is fileRetro for the PBI;
//   "the time moves on to T, with the factory trying every Retro's filing that is due" moves the clock to each time a
//   Retro's filing falls due before T, runs PBI 451's sweep (which files every Retro due) there, then does the same at
//   T. "The Retro's filing has made N tries" reads its retro row's filing_tries; "given up" is filing_given_up_at.
//   "No call to file the retro PBI reached acme/shop after the refusal" means no call to the repo was logged after
//   the first one refused.
// - The outbox scenarios (@ac-4) run PBI 219's worker over PBI 156's boards, PBI 218's items and PBI 221's clock: the
//   factory's clock is the database's, moved on by PBI 219's offsetMs. "The time is 14:20" marks the factory's time
//   then as 14:20, and every later time is that far after it. A call GitHub refuses on board "main" is one the board
//   throws RateLimited for, through PBI 219's rules, with the hold's time in the database's clock, as the worker keeps
//   next_attempt_at. "Time moves on to T" is PBI 221's moveOn to T.
//
// Given and When only set up and act. Every assertion is in a Then.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { RateLimited } from "../../src/adapters/github/rate-limit.ts";
import { httpCellApi } from "../../src/cell/api-client.ts";
import { RETRY_WAITS_MS } from "../../src/cell/retry.ts";
import { MAX_TRIES } from "../../src/control/retro.ts";
import { fileRetro } from "../../src/control/retro-filing.ts";
import { withTx } from "../../src/store/db.ts";
import { transitionItem } from "../../src/store/items.ts";
import { CONSUMER } from "../../src/store/outbox.ts";
import { assertStopped, isPbi1150 } from "./pbi-1150.steps.ts";
import { setUp, type Ctx as Pbi18 } from "./pbi-18.steps.ts";
import { board as p156board } from "./pbi-156.steps.ts";
import { freshDb } from "./pbi-17.steps.ts";
import { item as p218item } from "./pbi-218.steps.ts";
import { boardNamed, ctx as p219, exactlyOne, factoryNow, statusFor, UPDATES } from "./pbi-219.steps.ts";
import { attemptsAsking, moveOn, rows as outboxRows } from "./pbi-221.steps.ts";
import { clock, ctx as p259, fakeCellApi, fakeGitExec, type Answer } from "./pbi-259.steps.ts";
import { addPbi, deps as filingDeps, repo as p452repo, ctx as p452 } from "./pbi-452.steps.ts";
import { ctx as retroCtx, close, item as retroItem, now as retroNow, setNow as setRetroNow, sweep } from "./pbi-451.steps.ts";
import { prReviewRetriesFor } from "./pbi-574.steps.ts";
import { timeOfDay } from "./pbi-826.steps.ts";
import { long, need } from "./pbi-8.steps.ts";
import { greenCharged, isPbi858 } from "./pbi-858.steps.ts";

const BRANCH = "factory/pbi-482-r1";
const CELL_DAY = "2026-11-14";
const RETRO_DAY = "2026-12-05";
const NETWORK = /network or GitHub error/i;
const MIN = 60_000;
const re = (s: string) => new RegExp(`^${s}$`);
const pool = () => need().pool;
const hhmmOn = (day: string, t: string) => new Date(`${day}T${t.length === 5 ? `${t}:00` : t}Z`);

type Kind = "cell" | "retro" | "outbox";
type RepoCall = { repo: string; method: string; at: number; seq: number; refused: boolean };
/** A refusal for the rate limit: until a time, or the next call only, for `seconds` from then. */
type Refusal = { target: string; until?: number; next?: { seconds: number; used: boolean } };
type Ctx = {
  kind: Kind;
  // ---- @ac-3 ----
  refusals: Refusal[];
  calls: RepoCall[];
  seq: number;
  /** The Retro's filing_tries when a step noted them. */
  triesBefore?: number;
  // ---- @ac-4 ----
  /** The factory's time, in ms, a scenario called "the time is", and the time of day it named. */
  anchor?: { factory: number; at: Date };
  ruled: boolean;
  /** The end of the last refusal for the rate limit the scenario set up, on the factory's clock. */
  lastReset?: number;
};

function ctx(world: object): Ctx {
  const w = world as { pbi1167?: Ctx };
  assert.ok(w.pbi1167, "this isn't a #1167 scenario");
  return w.pbi1167;
}

const owns = (world: object, kind: Kind) => (world as { pbi1167?: Ctx }).pbi1167?.kind === kind;

Before({ tags: "@pbi-1167" }, function ({ pickle }) {
  const tags = pickle.tags.map((t) => t.name);
  const kind: Kind = tags.includes("@ac-3") ? "retro" : tags.includes("@ac-4") ? "outbox" : "cell";
  (this as { pbi1167?: Ctx }).pbi1167 = { kind, refusals: [], calls: [], seq: 0, ruled: false };
});

// PBI 219's and PBI 221's Afters close the servers their steps start only for their own tags.
After({ tags: "@pbi-1167 and @ac-4" }, async function () {
  const w = this as { pbi219?: unknown };
  if (!w.pbi219) return;
  for (const stop of p219(this).closers.reverse()) await stop();
});

// ---- the clock: #826's "the time is 14:20" in this feature's scenarios ----

timeOfDay.push({
  owns: (world) => (world as { pbi1167?: Ctx }).pbi1167 !== undefined,
  set: (world, hhmm) => setTime(world, hhmm),
});

Given(re(`the time is (\\d\\d:\\d\\d:\\d\\d)`), long, async function (hms: string) {
  await setTime(this, hms);
});

async function setTime(world: object, t: string): Promise<void> {
  const c = ctx(world);
  if (c.kind === "cell") {
    p259(world).t = hhmmOn(CELL_DAY, t).getTime();
  } else if (c.kind === "retro") {
    setRetroNow(world, hhmmOn(RETRO_DAY, t));
  } else {
    c.anchor = { factory: await factoryNow(world), at: hhmmOn(RETRO_DAY, t) };
  }
}

// =====================================================================================================================
// The stage scenarios
// =====================================================================================================================

function cell(world: object): Pbi18 {
  const r = (world as { pbi18?: Pbi18 }).pbi18;
  assert.ok(r, "no run was set up");
  return r;
}

Given("a run for item {int} at pr-review", function (_item: number) {
  const r = setUp(this, "pr-review", true);
  const c = p259(this);
  c.pbi18 = r;
  c.t = hhmmOn(CELL_DAY, "14:20").getTime();
  r.prNumber = 7;
  // The base moves on, so the claim's merge makes a commit, which PR review pushes and reads CI on.
  const seed = join(r.root, "seed");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: seed, encoding: "utf8" }).trim();
  git("checkout", "-q", "main");
  writeFileSync(join(seed, "base.txt"), "a later commit on the base\n");
  git("add", "-A");
  git("commit", "-q", "-m", "the base moves on");
  git("push", "-q", "origin", "main");
  c.baseHead = git("rev-parse", "HEAD");

  const time = clock(c);
  const api = httpCellApi({ controlUrl: "http://cell-api.test", runId: "run-482", runToken: "run-token", generation: 1 },
    { fetch: fakeCellApi(c, r), ...time });
  r.api = api;
  r.gitDeps = { exec: fakeGitExec(c), ...time };
  r.now = time.now;
  r.sleep = time.sleep;
  r.prelude = async () => {
    await api.context();
    await api.githubToken();
  };
});

// PBI 574's "pr-review allows N retries", in this feature's stage scenarios: the run's SOP gives pr-review N retries.
prReviewRetriesFor.push((world, n) => {
  if (!owns(world, "cell")) return false;
  cell(world).editSop = (sop: { stages: { id: string; retries?: number }[] }) => {
    const stage = sop.stages.find((s) => s.id === "pr-review");
    if (stage) stage.retries = n;
  };
  return true;
});

/** The cell API's 503 for GitHub's rate limit, resetting at `hhmm`, as #826's cell API answers it. */
function rateLimit503(hhmm: string): Answer {
  const reset = hhmmOn(CELL_DAY, hhmm).toISOString();
  return { status: 503, body: { error: `GitHub's rate limit was reached for installation acme; it resets at ${reset}`, resetAt: reset } };
}

/** The number of tries the cell makes of a call before it gives up on it. */
const TRIES = RETRY_WAITS_MS.length + 1;

Given(re(`the cell API answers every try of the call "([^"]+)" with 503, saying GitHub's rate limit was reached and that it resets at (\\d\\d:\\d\\d)`),
  function (call: string, hhmm: string) {
    const c = p259(this);
    c.plans.set(call, { tries: [], every: rateLimit503(hhmm) });
    c.planned = call;
    c.failing = call;
  });

Given(re(`the cell API answers every try of the call "([^"]+)" with (\\d+)`), function (call: string, status: string) {
  const c = p259(this);
  c.plans.set(call, { tries: [], every: { status: Number(status) } });
  c.planned = call;
  c.failing = call;
});

Given(re(`the cell API answers the first tries of the call "([^"]+)" with 503, saying GitHub's rate limit was reached and that it resets at (\\d\\d:\\d\\d)`),
  function (call: string, hhmm: string) {
    const c = p259(this);
    c.plans.set(call, { tries: Array.from({ length: TRIES - 1 }, () => rateLimit503(hhmm)), every: rateLimit503(hhmm) });
    c.planned = call;
    c.failing = call;
  });

Given("answers {int} to the last try of that call", function (status: number) {
  const c = p259(this);
  assert.ok(c.planned, "no answer was planned before this one");
  c.plans.get(c.planned)!.every = { status };
});

// ---- Then: what the cell asked ----

Then("the cell made the call {string} at least {int} times", function (call: string, n: number) {
  const made = p259(this).tries.filter((t) => t.call === call).length;
  assert.ok(made >= n, `the cell made the call ${call} ${made} times`);
});

// ---- Then: the attempt ----

function ended(world: object, stage: string): Record<string, any>[] {
  // A cell whose attempt ended failed on a call that kept failing reports it, and then throws, as PBI 259's Thens read it.
  const r = cell(world);
  return [...(r.earlierCalls ?? []), ...r.calls]
    .filter((x) => x.route === "/stage" && x.body.stageId === stage && x.body.status !== "started").map((x) => x.body);
}

function lastEnded(world: object, stage: string): Record<string, any> {
  const all = ended(world, stage);
  assert.ok(all.length > 0, `no ${stage} attempt ended`);
  return all.at(-1)!;
}

const describe = (b: Record<string, any>) => `attempt ${b.attempt} ended ${b.status}: ${b.message ?? ""}`;

Then("the pr-review attempt is recorded as stopped", function () {
  // #1150's scenarios read the attempt that asked for checks on their commit.
  if (isPbi1150(this)) return assertStopped(this, "pr-review");
  const b = lastEnded(this, "pr-review");
  assert.equal(b.status, "stopped", `the pr-review ${describe(b)}`);
});

Then("the pr-review attempt doesn't end as failed", function () {
  const failed = ended(this, "pr-review").filter((b) => b.status === "failed");
  assert.deepEqual(failed.map(describe), [], "a pr-review attempt ended failed");
});

Then(/^the (pr-review|green) attempt counts against the stage's retries$/, function (stage: string) {
  // #858's green attempt is the one that asked for checks on Green's commit, in the latest claim.
  if (stage === "green" && isPbi858(this)) return greenCharged(this);
  const b = lastEnded(this, stage);
  assert.ok(b.status === "failed" || b.retryCarry !== undefined, `the ${stage} ${describe(b)}, and handed the next claim no retry`);
});

Then("the pr-review attempt ends failed", function () {
  const b = lastEnded(this, "pr-review");
  assert.equal(b.status, "failed", `the pr-review ${describe(b)}`);
});

const messageOf = (world: object) => String(lastEnded(world, "pr-review").message ?? "");

Then("the pr-review attempt's message names the call {string}", function (call: string) {
  const m = messageOf(this);
  assert.ok(m.includes(call), `the message doesn't name ${call}: ${m}`);
});

Then("the pr-review attempt's message says GitHub's rate limit was reached", function () {
  assert.match(messageOf(this), /rate limit/i);
});

Then("the pr-review attempt's message names the reset time {int}:{int}", function (h: number, m: number) {
  const hhmm = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  const msg = messageOf(this);
  assert.ok(msg.includes(hhmm), `the message doesn't name the reset time ${hhmm}: ${msg}`);
});

Then("the pr-review attempt's message doesn't say the call failed on a network or GitHub error", function () {
  assert.doesNotMatch(messageOf(this), NETWORK);
});

Then("the pr-review attempt's message says the call failed on a network or GitHub error after the number of tries the cell made", function () {
  const c = p259(this);
  assert.ok(c.failing, "the scenario planned no call that keeps failing");
  // The tries of the call since the last pr-review attempt started.
  const started = c.tries.filter((t) => t.call === "POST /stage" && /"status":"started"/.test(t.body) && /"stageId":"pr-review"/.test(t.body)).at(-1);
  assert.ok(started, "no pr-review attempt started");
  const n = c.tries.filter((t) => t.call === c.failing && t.seq > started.seq).length;
  const m = messageOf(this);
  assert.match(m, NETWORK);
  assert.match(m, new RegExp(`after ${n} tries`), `the cell tried ${n} times in the attempt; the message is: ${m}`);
});

// "the green attempt ends failed" and "the cell ran git push at least 4 times" are PBI 259's, "the item moves to" PBI
// 18's, "the item's run resumes from" PBI 12's, "the pr-review attempt doesn't count against the stage's retries" PBI
// 515's, "the item doesn't move to Failed" PBI 215's, "the item doesn't move to NeedsInput" PBI 194's and "the owner is
// asked no question" PBI 152's.

// =====================================================================================================================
// The Retro scenarios
// =====================================================================================================================

function gate(world: object): void {
  const c = ctx(world);
  p452(world).gate = (name: string, method: string) => {
    const at = retroNow(world).getTime();
    const call: RepoCall = { repo: name, method, at, seq: ++c.seq, refused: false };
    c.calls.push(call);
    for (const r of c.refusals) {
      if (r.target !== name) continue;
      let until: number | null = null;
      if (r.next && !r.next.used) {
        r.next.used = true;
        until = at + r.next.seconds * 1000;
      } else if (r.until !== undefined && at < r.until) {
        until = r.until;
      }
      if (until === null) continue;
      call.refused = true;
      throw new RateLimited({ installation: name, until: new Date(until), remaining: 0, limit: 5000 });
    }
  };
}

Given("a PBI {string}, issue {int} in {string}, whose Retro has one improvement about its code", long,
  async function (title: string, number: number, name: string) {
    await addPbi(this, title, number, name, [{ stage: "Green", record: "Green attempt 1 transcript" }]);
    retroCtx(this).replies = [{
      kind: "retro",
      rows: [
        { section: "What went well", text: "Specify covered every criterion first time" },
        { section: "What can be improved", text: "Green broke the lint rule it was told about", kind: "mistake", stage: "Green", record: "Green attempt 1 transcript", about: "code" },
      ],
    }];
    gate(this);
  });

Given("{string} already has a `retro` label", function (name: string) {
  p452repo(this, name).labels.set("retro", { name: "retro", color: "ededed", description: "" });
});

Given(re(`GitHub refuses the factory's calls to "([^"/]+/[^"]+)" for the rate limit until (\\d\\d:\\d\\d)`), function (name: string, hhmm: string) {
  ctx(this).refusals.push({ target: name, until: hhmmOn(RETRO_DAY, hhmm).getTime() });
});

Given(re(`GitHub answers the factory's next call to "([^"/]+/[^"]+)" with 429 and retry-after (\\d+) seconds`), function (name: string, s: string) {
  ctx(this).refusals.push({ target: name, next: { seconds: Number(s), used: false } });
});

Given("{string} closed as Done, and its Retro's filing was refused for the rate limit", long, async function (title: string) {
  await close(this, title, "Done");
});

/** The PBI's latest Retro, as its retro row holds it. */
async function retroOf(world: object, title: string) {
  const r = await pool().query<{ filing_tries: number; filing_given_up_at: Date | null; recorded_at: Date | null; filed_at: Date | null }>(
    "select filing_tries, filing_given_up_at, recorded_at, filed_at from retro where item_id = $1 order by queued_at desc limit 1", [retroItem(world, title).id],
  );
  return r.rows[0];
}

/** The one PBI of the scenario. */
const theTitle = (world: object) => {
  const titles = [...retroCtx(world).items.keys()];
  assert.equal(titles.length, 1, `the scenario has ${titles.length} PBIs`);
  return titles[0];
};

Given("the Retro's filing of {string} has failed on all but its last allowed try", long, async function (title: string) {
  // The repo refuses the first filing on its own, not for the rate limit, so the Retro is recorded and its filing fails.
  p452repo(this, "acme/shop").refuse = 1;
  await close(this, title, "Done");
  await pool().query(
    "update retro set filing_tries = $2, filing_due_at = null where item_id = $1 and recorded_at is not null and filed_at is null",
    [retroItem(this, title).id, MAX_TRIES - 1],
  );
  ctx(this).triesBefore = MAX_TRIES - 1;
});

When("the factory tries the Retro's filing", long, async function () {
  await fileRetro(filingDeps(this), retroItem(this, theTitle(this)).id);
});

When(re(`the time moves on to (\\d\\d:\\d\\d), with the factory trying every Retro's filing that is due`), long, async function (hhmm: string) {
  const end = hhmmOn(RETRO_DAY, hhmm).getTime();
  for (let i = 0; i < 100; i++) {
    const r = await pool().query<{ due: Date | null }>(
      `select min(coalesce(filing_due_at, recorded_at)) as due from retro
       where recorded_at is not null and body is not null and filed_at is null and filing_given_up_at is null
         and coalesce(filing_due_at, recorded_at) > $1 and coalesce(filing_due_at, recorded_at) <= $2`,
      [retroNow(this), new Date(end)],
    );
    const due = r.rows[0]?.due;
    if (!due) break;
    setRetroNow(this, due);
    await sweep(this);
  }
  setRetroNow(this, new Date(end));
  await sweep(this);
});

Then("the Retro's filing has made {int} tries", long, async function (n: number) {
  const r = await retroOf(this, theTitle(this));
  assert.ok(r?.recorded_at, "the Retro wasn't recorded");
  assert.equal(r.filing_tries, n, `the Retro's filing has made ${r.filing_tries} tries`);
});

Then("the Retro's filing is not given up", long, async function () {
  const r = await retroOf(this, theTitle(this));
  assert.ok(r?.recorded_at, "the Retro wasn't recorded");
  assert.equal(r.filing_given_up_at, null, `the Retro's filing was given up after ${r.filing_tries} tries`);
});

Then("the Retro's filing has the same count of tries as before", long, async function () {
  const before = ctx(this).triesBefore;
  assert.ok(before !== undefined, "no count of tries was noted before");
  const r = await retroOf(this, theTitle(this));
  assert.equal(r?.filing_tries, before, `the Retro's filing has made ${r?.filing_tries} tries, not ${before}`);
});

Then("no call to file the retro PBI reached {string} after the refusal", function (name: string) {
  const calls = ctx(this).calls.filter((x) => x.repo === name);
  const refusal = calls.find((x) => x.refused);
  assert.ok(refusal, `no call to ${name} was refused`);
  const later = calls.filter((x) => x.seq > refusal.seq);
  assert.deepEqual(later.map((x) => `${x.method} at ${new Date(x.at).toISOString()}`), [], `calls reached ${name} after the refusal`);
});

// "no retro PBI is filed in" and "one retro PBI is filed in" are PBI 452's, and "the factory's own repo is" too.

// =====================================================================================================================
// The outbox scenarios
// =====================================================================================================================

const num = (issue: string) => issue.replace(/^#/, "");

/** The factory's time named `hhmm`, from the time the scenario said it was. */
function factoryAt(world: object, hhmm: string): number {
  const a = ctx(world).anchor;
  assert.ok(a, "the scenario named no time before");
  return a.factory + (hhmmOn(RETRO_DAY, hhmm).getTime() - a.at.getTime());
}

/** The factory's time now, without asking the database: its clock is the host's. */
const factoryNowSync = (world: object) => Date.now() + p219(world).offsetMs;

/** Puts in place, once, PBI 219's rule that refuses the calls the scenario's refusals name. */
function refuseRule(world: object): void {
  const c = ctx(world);
  if (c.ruled) return;
  c.ruled = true;
  p219(world).rules.push((call) => {
    const now = factoryNowSync(world);
    for (const r of c.refusals) {
      if (r.target !== call.board) continue;
      let until: number | null = null;
      if (r.next && !r.next.used) {
        r.next.used = true;
        until = now + r.next.seconds * 1000;
        c.lastReset = until;
      } else if (r.until !== undefined && now < r.until) {
        until = r.until;
      }
      if (until === null) continue;
      // The hold's time in the database's clock, as the worker keeps next_attempt_at.
      throw new RateLimited({ installation: `board:${call.board}`, until: new Date(until - p219(world).offsetMs), remaining: 0, limit: 5000 });
    }
    return null;
  });
}

function refuseUntil(world: object, boardName: string, until: number): void {
  const c = ctx(world);
  c.refusals.push({ target: boardName, until });
  c.lastReset = until;
  refuseRule(world);
}

Given("a fresh factory database with a board {string}", long, async function (name: string) {
  await freshDb(this, 0);
  await p156board(this, name);
});

Given(re(`GitHub refuses the factory's calls to board "([^"]+)" for the rate limit until (\\d\\d:\\d\\d)`), function (boardName: string, hhmm: string) {
  refuseUntil(this, boardName, factoryAt(this, hhmm));
});

Given(re(`GitHub answers the factory's next call to board "([^"]+)" with 429 and retry-after (\\d+) seconds`), function (boardName: string, s: string) {
  ctx(this).refusals.push({ target: boardName, next: { seconds: Number(s), used: false } });
  refuseRule(this);
});

Given("the scheduler moved item {string} on board {string} to {string}", long, async function (issue: string, boardName: string, to: string) {
  assert.equal(to, "InProgress", `no scheduler move to ${to}`);
  const id = await p218item(this, issue, boardName);
  await withTx(pool(), (c) => transitionItem(c, id, "claimed", { actor: "system", actorId: "scheduler" }));
});

async function boardMirrorRow(world: object, issue: string) {
  const found = await outboxRows(world, issue, CONSUMER.boardMirror);
  assert.equal(found.length, 1, `the outbox holds ${found.length} board mirror rows for item ${issue}`);
  return found[0];
}

Given("the board mirror row for item {string} has failed {int} times, and the board answers normally from now on", long,
  async function (issue: string, times: number) {
    const row = await boardMirrorRow(this, issue);
    await pool().query("update outbox set attempts = $2, next_attempt_at = clock_timestamp() + interval '1 hour' where seq = $1", [row.seq, times]);
  });

When(re(`the row falls due while GitHub refuses the factory's calls to board "([^"]+)" for the rate limit for the next (\\d+) minutes`), long,
  async function (boardName: string, minutes: string) {
    const rows = await pool().query<{ seq: string }>("select seq from outbox where failed_at is null and attempts > 0");
    assert.equal(rows.rows.length, 1, `the outbox holds ${rows.rows.length} rows that have failed`);
    await pool().query("update outbox set next_attempt_at = clock_timestamp() where seq = $1", [rows.rows[0].seq]);
    refuseUntil(this, boardName, (await factoryNow(this)) + Number(minutes) * MIN);
  });

const WITH_WORKER = ", with the worker working through the outbox whenever a row falls due";

When(re(`time moves on to (\\d\\d:\\d\\d)${WITH_WORKER}`), long, async function (hhmm: string) {
  const ms = factoryAt(this, hhmm) - (await factoryNow(this));
  assert.ok(ms > 0, `the time is already past ${hhmm}`);
  await moveOn(this, ms);
});

When(`time moves on past the reset${WITH_WORKER}`, long, async function () {
  const reset = ctx(this).lastReset;
  assert.ok(reset !== undefined, "no refusal named a reset");
  await moveOn(this, Math.max(0, reset - (await factoryNow(this))) + MIN);
});

Then("the board was asked to update item {string} on exactly {int} attempt in all", long, function (issue: string, n: number) {
  const asked = attemptsAsking(this, issue, (c) => UPDATES.has(c.method));
  assert.equal(asked, n, `the board was asked to update item ${issue} on ${asked} attempts`);
});

Then("item {string} shows {string} on board {string}", long, async function (issue: string, state: string, boardName: string) {
  const found = await boardNamed(this, boardName).fake.adapter.getItem(num(issue));
  assert.ok(found, `board "${boardName}" holds no item ${issue}`);
  assert.equal(found.status, await statusFor(this, state, boardName), `item ${issue} shows "${found.status}" on board "${boardName}"`);
});

Then("the board mirror row for item {string} is not marked failed", long, async function (issue: string) {
  const row = await boardMirrorRow(this, issue);
  assert.equal(row.failed_at, null, `the board mirror row (failed ${row.attempts} times) is marked failed`);
});

Then("the approval announcement is posted on item {string}", long, async function (issue: string) {
  await exactlyOne(this, issue, "the scenarios were signed off", (b) => /Scenarios signed off/.test(b));
});

// "the outbox still holds the ... row for item ..., having failed N times" is PBI 221's; "the outbox holds no row for
// item" PBI 219's, as are the board's statuses, the items, the people, the moves and the worker's pass.
