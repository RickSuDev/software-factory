// Step definitions for features/pbi-964-pending-ci-question-answered-when-ci-finishes.feature.
//
// Every scenario's Background starts PBI 89's control plane on PBI 4's test database, with a fake board and a fake repo
// host, and sets the WIP limit through PBI 515's step. Two harnesses run on it:
//
// - The @db scenarios run the real poller through PBI 12's harness ("the poller runs once"), on the control plane's own
//   fake board, fake repo host and backlog source, so the poller, the cell API and Floor read the same repo "octo/repo".
//   - "Item 964 is in Needs input with an unanswered pending-CI question about commit <c>, asked at <stage>" is item 964
//     on the board and in the factory, NeedsInput, its open run resuming at <stage> with every stage before it passed and
//     open PR 64 on the repo host, whose head is <c>. Its open needs_input question is the one the cell API stores from
//     the cell's `blocked` transition since #941: the body PBI 234's pendingCiQuestion writes about <c> after the
//     default 60 minutes, naming the check "ci" as still pending, and `pending_ci = { stageId, sha }`. The transition is
//     logged as the cell API logs it, by the run's agent.
//   - A question "asked before this change by a factory that ran with the flat 60-minute cap" or "with
//     `ci_pending_minutes` set to 90" was asked before #941 too, so it has no `pending_ci`: only its body, written as
//     pendingCiQuestion wrote it after 60 or 90 minutes, names the commit.
//   - "An unanswered question <body>" has that body and no `pending_ci`; "the cancelled-CI question" is the body PBI
//     423's cancelledCiQuestion writes about the commit, with no `pending_ci`. "The head of item 964's branch is <c>"
//     makes <c> PR 64's head and the branch's only commit on the repo host.
//   - CI on a commit is what the real GitHub repo host reads from its check runs, through ci-reading.ts, put on the fake
//     repo host's `checks`, `failedChecks`, `ciChecks` and `pendingChecks` for the commit. "Can't be read, because the
//     repo host answers with an error": every CI read on the commit throws, as a GitHub 502 does.
//   - The repo host records each commit any CI read named. The poller "read CI on" <c> when one did.
//   - "The owner answers the item's question with <text>" is the dashboard's decision, `decide`, by an owner who is the
//     Product Owner. A Hold and its release are the operator's hold and unhold overrides, which one scheduler tick then
//     applies, as it would within 15 seconds.
//   - The factory's answer is the question's `answer`, with `answered_by` null and no person's decision logged. The
//     item "is Queued" when its state is Queued, and its move there is a `transition` event from NeedsInput to Queued.
//   - Floor is the API's `GET /v1/floor`, read by an operator, and its "Waiting on you" rows are `waitingOnYou`.
//
// - The other scenarios run the cell engine on #941's harness (pbi-941.steps.ts): PBI 809's run with its PR in review,
//   whose stage pushes the commit, waits on CI past the cap and asks the pending-CI question, then a next claim from that
//   stage. The run is #941's, with its PR 57, for item 964. "The factory answers the item's question because CI
//   passed (failed) on <c>" is the factory's answer, `pendingCiAnswer` of src/core/questions.ts for the commit and how CI
//   ended there, handed to the next claim as its decision, as the poller's answer is; with no answer from the factory
//   the item still waits, and no next claim runs.
//   - "The run has used 1 of its Green retries": one earlier Green attempt of the run failed. Its retries "used when
//     Green begins" are that one and each Green attempt reported failed in the claim that asked or in the next claim
//     before Green began there.
//   - "No attempt is recorded as failed for the time the item waited": the wait begins once the question is asked, so
//     the next claim reported no failed attempt at the stage that asked before Green began, other than one naming CI's
//     failure on the commit.
//
// A scenario whose Thens say the factory left something as it was also checks that the factory answers a pending-CI
// question at all once CI on its commit finished, so that what it left shows the factory chose to leave it. The
// unsettled-CI scenarios check too that the poller read CI on the commit the question names.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { apiApp } from "../../src/api/main.ts";
import type { CiCheck, CiStatus } from "../../src/adapters/types.ts";
import { cancelledCiQuestion, pendingCiQuestion } from "../../src/cell/ci-cap.ts";
import type { CellApi } from "../../src/cell/api-client.ts";
import { decide } from "../../src/control/decisions.ts";
import { pendingCiAnswer } from "../../src/core/questions.ts";
import { tick } from "../../src/scheduler/scheduler.ts";
import { withTx } from "../../src/store/db.ts";
import { appendEvent } from "../../src/store/events.ts";
import { setOverride } from "../../src/store/overrides.ts";
import { realReading, type Reported } from "./ci-reading.ts";
import { baseFiles, ctx as pollCtx, REPO } from "./pbi-12.steps.ts";
import { nextClaim } from "./pbi-423.steps.ts";
import { BEFORE } from "./pbi-515-db.steps.ts";
import { prInReview } from "./pbi-809.steps.ts";
import { CELL_SECRET, ctx as p89 } from "./pbi-89.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";
import { pbi941 } from "./pbi-941.steps.ts";
import { stages } from "./pbi-320.steps.ts";

const PR = 64;
const MIN = 60_000;
const LONG = { timeout: 180_000 };
const ISSUER = "https://issuer.pbi-964.test";
const OPERATOR = "olga-964";
const OWNER = "pbi-964-owner";
const URL = "https://github.com/acme/widgets/actions/runs/9640";
const pool = () => need().pool;

type Item = { id: string; ext: string; question: string; runId: string; sha: string | null };

type Mine = {
  db: boolean;
  items: Map<number, Item>;
  /** Each commit a CI read on the repo host named, in order. */
  reads: string[];
  /** The commits every CI read on throws for. */
  failing: Set<string>;
  hostReady: boolean;
  owner?: string;
  operator?: string;
  /** The "Waiting on you" rows "Floor is read" got. */
  floor?: Record<string, unknown>[];
  /** The move events the last "system event recording its move" step found. */
  moves?: { actor: string; actor_id: string }[];
  /** The Green retries the run used before the claim that asked the question. */
  greenRetries: number;
};

type World = { pbi964?: Mine };

function mine(world: object): Mine {
  const m = (world as World).pbi964;
  assert.ok(m, "#964's scenario wasn't set up");
  return m;
}

const re = (s: string) => new RegExp(`^${s}$`);

Before({ tags: "@pbi-964", ...long }, async function ({ pickle }) {
  (this as World).pbi964 = {
    db: pickle.tags.some((t) => t.name === "@db"), items: new Map(), reads: [], failing: new Set(), hostReady: false, greenRetries: 0,
  };
  const d = await testDb();
  if (!d) return;
  await d.pool.query(`truncate item, event, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 2, review_capacity = 3, usage_paused_until = null");
});

After({ tags: "@pbi-964", ...long }, async function () {
  const c = p89(this);
  await c.close?.();
  if (c.server) {
    c.server.closeAllConnections();
    await new Promise<void>((resolve) => c.server!.close(() => resolve()));
  }
});

// ---- the poller's world ----

type Host = NonNullable<ReturnType<typeof p89>["host"]>;

/** PBI 12's poller harness, on the control plane's fake board, repo host and source, with CI reads recorded. */
async function harness(world: object): Promise<Host> {
  const m = mine(world);
  const cp = p89(world);
  assert.ok(cp.host && cp.fake && cp.sourceId, "the control plane isn't running");
  const host = cp.host;
  if (m.hostReady) return host;
  m.hostReady = true;
  const c = pollCtx(world);
  c.fake = cp.fake;
  c.host = host;
  c.sourceId = cp.sourceId;
  for (const [path, text] of Object.entries(baseFiles)) host.files.set(`${REPO}@c1:${path}`, text);
  host.heads.set(REPO, "c1");
  await pool().query("insert into repo (host_adapter, url) values ('fake', $1) on conflict (url) do nothing", [`https://github.com/${REPO}`]);
  const h = host as unknown as Record<string, (repo: string, sha: string, ...rest: unknown[]) => Promise<unknown>>;
  for (const name of ["checksOnSha", "failedChecksOnSha", "pendingChecksOnSha", "ciChecksOnSha"]) {
    const real = h[name].bind(host);
    h[name] = async (repo: string, sha: string, ...rest: unknown[]) => {
      if (repo === REPO) m.reads.push(sha);
      if (repo === REPO && m.failing.has(sha)) throw Object.assign(new Error(`GitHub answered 502 for CI on ${sha}`), { status: 502 });
      return real(repo, sha, ...rest);
    };
  }
  return host;
}

/** The pending-CI question's body, as PBI 234's cell writes it after `minutes`, with the check "ci" still pending. */
async function pendingBody(sha: string, minutes: number): Promise<string> {
  const api = { pendingChecks: async () => ["ci"] } as unknown as CellApi;
  const q = await pendingCiQuestion(api, sha, minutes * MIN, minutes * MIN);
  assert.ok(q, "PBI 234's cell asks no pending-CI question at the cap");
  return q;
}

async function needsInput(world: object, n: number, stage: string, body: string, pendingCi: { stageId: string; sha: string } | null, head: string | null): Promise<void> {
  const host = await harness(world);
  const m = mine(world);
  const cp = p89(world);
  const ext = String(n);
  const branch = `factory/pbi-${n}-r1`;
  await cp.fake!.seed({ externalId: ext, title: `Item ${n}`, labels: ["factory"], repo: REPO, acceptanceCriteria: ["it works"] });
  const id = (await pool().query<{ id: string }>(
    "insert into item (source_id, external_id, title, state, repo) values ($1, $2, $3, 'NeedsInput', $4) returning id",
    [cp.sourceId, ext, `Item ${n}`, REPO],
  )).rows[0].id;
  const runId = (await pool().query<{ id: string }>(
    `insert into run (item_id, run_number, next_stage, branch, pr_number, pr_url, repo_id)
     values ($1, 1, $2, $3, $4, $5, (select id from repo where url = $6)) returning id`,
    [id, stage, branch, PR, `https://github.com/${REPO}/pull/${PR}`, `https://github.com/${REPO}`],
  )).rows[0].id;
  await stages(runId, BEFORE[stage] ?? []);
  host.prs.push({
    number: PR, repo: REPO, branch, base: "main", title: `Item ${n}`, body: "b", headSha: head, open: true, merged: false,
    mergeSha: null, mergeable: true, reviewers: [], comments: [], reviews: [],
  });
  const question = (await pool().query<{ id: string }>(
    "insert into question (item_id, kind, body, asked_at, pending_ci) values ($1, 'needs_input', $2, now() - interval '30 minutes', $3) returning id",
    [id, body, pendingCi ? JSON.stringify(pendingCi) : null],
  )).rows[0].id;
  await withTx(pool(), (c) => appendEvent(c, {
    actor: "agent", actorId: runId, itemId: id, kind: "transition", at: new Date(Date.now() - 30 * MIN),
    payload: { event: "blocked", from: "InProgress", to: "NeedsInput", question: body, ...(pendingCi ? { pendingCi } : {}) },
  }));
  m.items.set(n, { id, ext, question, runId, sha: pendingCi?.sha ?? head });
}

const STAGE = "(open-pr|pr-review|address|green)";

Given(re(`item (\\d+) is in Needs input with an unanswered pending-CI question about commit "([^"]+)", asked at ${STAGE}`), long,
  async function (n: string, sha: string, stage: string) {
    await needsInput(this, Number(n), stage, await pendingBody(sha, 60), { stageId: stage, sha }, sha);
  });

Given(re(`item (\\d+) is in Needs input with an unanswered pending-CI question about commit "([^"]+)", asked at ${STAGE} before this change by a factory that ran with (the flat 60-minute cap|\`ci_pending_minutes\` set to \\d+)`), long,
  async function (n: string, sha: string, stage: string, how: string) {
    const after = how.includes("flat") ? 60 : Number(/\d+$/.exec(how)![0]);
    // Asked before #941 as well, so only the body names the commit.
    await needsInput(this, Number(n), stage, await pendingBody(sha, after), null, sha);
  });

Given(re(`item (\\d+) is in Needs input with an unanswered question "([^"]+)", asked at ${STAGE}`), long, async function (n: string, body: string, stage: string) {
  await needsInput(this, Number(n), stage, body, null, null);
});

Given(re(`item (\\d+) is in Needs input with an unanswered question that CI on "([^"]+)" was cancelled and nothing was pushed after it`), long, async function (n: string, sha: string) {
  const body = cancelledCiQuestion(sha, 60 * MIN);
  assert.ok(body, "PBI 423's cell asks no cancelled-CI question after 60 minutes");
  await needsInput(this, Number(n), "open-pr", body, null, sha);
});

Given(re(`the head of item (\\d+)'s branch is "([^"]+)"`), async function (n: string, sha: string) {
  const it = item(this, Number(n));
  const host = await harness(this);
  const pr = host.prs.find((p) => p.repo === REPO && p.number === PR);
  assert.ok(pr, `the repo host holds no PR ${PR}`);
  pr.headSha = sha;
  host.branches.set(`${REPO}@${pr.branch}`, [sha]);
  it.sha = sha;
});

function item(world: object, n: number): Item {
  const it = mine(world).items.get(n);
  assert.ok(it, `no item ${n} was set up`);
  return it;
}

/** The item the scenario set up last, which "the item" and "the answer" mean. */
function theItem(world: object): Item {
  const all = [...mine(world).items.values()];
  assert.ok(all.length > 0, "no item was set up");
  return all.at(-1)!;
}

// ---- CI on the commit ----

/** Puts CI on `sha`, read from `list` as the real GitHub repo host reads those check runs. */
async function ciOn(world: object, sha: string, list: Reported[]): Promise<void> {
  const host = await harness(world);
  const r = await realReading(list);
  const key = `${REPO}@${sha}`;
  if ((r.status as CiStatus) === "none") host.checks.delete(key);
  else host.checks.set(key, r.status as never);
  host.failedChecks.set(key, r.failedChecks);
  host.ciChecks.set(key, r.ciChecks as CiCheck[]);
  host.pendingChecks.set(key, r.ciChecks.filter((x) => x.conclusion === "pending").map((x) => x.name));
}

const check = (name: string, conclusion: Reported["conclusion"]): Reported => ({ name, conclusion, url: `${URL}/${name}`, completedAt: conclusion === "pending" ? undefined : new Date().toISOString() });

Given(re(`CI on "([^"]+)" is still running`), long, async function (sha: string) {
  await ciOn(this, sha, [check("ci", "pending")]);
});

When(re(`CI then passes on "([^"]+)"`), long, async function (sha: string) {
  await ciOn(this, sha, [check("ci", "success")]);
});

Given(re(`CI then failed on "([^"]+)"`), long, async function (sha: string) {
  await ciOn(this, sha, [check("ci", "failure")]);
});

Given(re(`CI then reported the check "([^"]+)" failed on "([^"]+)"`), long, async function (name: string, sha: string) {
  if (!mine(this).db) return pbi941.ciEnded(this, sha, "failed", name);
  await ciOn(this, sha, [check(name, "failure")]);
});

Given(re(`CI on "([^"]+)" has the check "([^"]+)" passed and the check "([^"]+)" cancelled`), long, async function (sha: string, a: string, b: string) {
  await ciOn(this, sha, [check(a, "success"), check(b, "cancelled")]);
});

Given(re(`CI on "([^"]+)" has only the check "([^"]+)", which was cancelled`), long, async function (sha: string, a: string) {
  await ciOn(this, sha, [check(a, "cancelled")]);
});

Given(re(`CI on "([^"]+)" has the check "([^"]+)" failed and the check "([^"]+)" still running`), long, async function (sha: string, a: string, b: string) {
  await ciOn(this, sha, [check(a, "failure"), check(b, "pending")]);
});

Given(re(`CI on "([^"]+)" can't be read, because the repo host answers with an error`), long, async function (sha: string) {
  await harness(this);
  mine(this).failing.add(sha);
});

// ---- people ----

Given("the owner answers the item's question with {string}", long, async function (text: string) {
  const m = mine(this);
  const it = theItem(this);
  m.owner ??= (await pool().query<{ id: string }>(
    `insert into "user" (issuer, subject, github_login, role, product_owner) values ('https://unsigned.test/microsoft', $1, $1, 'owner', true)
     on conflict (issuer, subject) do update set role = excluded.role returning id`, [OWNER],
  )).rows[0].id;
  const outcome = await withTx(pool(), (c) => decide(c, { itemId: it.id, userId: m.owner!, kind: "answer", text, via: "dashboard" }));
  assert.equal(outcome, "applied", `the owner's answer was ${outcome}`);
});

async function hold(world: object, n: number, kind: "hold" | "unhold"): Promise<void> {
  const m = mine(world);
  const it = item(world, n);
  const cp = p89(world);
  m.operator ??= (await pool().query<{ id: string }>(
    `insert into "user" (issuer, subject, github_login, role) values ('https://unsigned.test/microsoft', 'pbi-964-operator', 'pbi-964-operator', 'operator') returning id`,
  )).rows[0].id;
  await setOverride(pool(), { scope: "item", targetId: it.id, kind, reason: `scenario: ${kind}`, createdBy: m.operator, expiresAt: null });
  // The next tick applies it, as it would within 15 seconds.
  await tick({
    pool: pool(), now: new Date(), killFlag: false, repoHost: cp.host!, backlogFor: () => cp.fake!.adapter,
    secret: CELL_SECRET, controlUrl: "http://control.test", sopVersion: "0.1.0",
    launcher: { start: async () => "cell-964", stop: async () => {} },
  });
  const held = (await pool().query<{ held: boolean }>("select held from item where id = $1", [it.id])).rows[0].held;
  assert.equal(held, kind === "hold", `the ${kind} didn't take effect`);
}

Given(re(`item (\\d+) is on Hold`), long, async function (n: string) {
  await hold(this, Number(n), "hold");
});

When(re(`the operator releases the hold on item (\\d+)`), long, async function (n: string) {
  await hold(this, Number(n), "unhold");
});

// ---- Floor ----

async function waitingOnYou(world: object): Promise<Record<string, unknown>[]> {
  const subject = (await pool().query<{ subject: string }>(
    `insert into "user" (issuer, subject, github_login, role) values ($1, $2, $2, 'operator')
     on conflict (issuer, subject) do update set role = excluded.role returning subject`,
    [ISSUER, OPERATOR],
  )).rows[0].subject;
  const { app, close } = apiApp({
    pool: pool(), issuer: ISSUER, audience: "pbi-964", webhookSecret: "unused", readBlob: async () => null, env: {},
    repoHost: p89(world).host!, verify: async (h) => (h ? { issuer: ISSUER, subject } : null),
  });
  try {
    const r = await app.request("/v1/floor", { headers: { authorization: "Bearer pbi-964" } });
    const body = await r.json() as { waitingOnYou?: Record<string, unknown>[] };
    assert.equal(r.status, 200, `GET /v1/floor answered ${r.status}: ${JSON.stringify(body).slice(0, 300)}`);
    return body.waitingOnYou ?? [];
  } finally {
    await close();
  }
}

When("Floor is read", long, async function () {
  // #893's scenarios read Floor's page at their own clock, through `readFloor`.
  const own = (this as { readFloor?: () => Promise<void> }).readFloor;
  if (own) return own();
  mine(this).floor = await waitingOnYou(this);
});

// ---- the question and the item ----

type QuestionRow = { answer: string | null; answered_by: string | null; closed_at: Date | null; body: string };

async function questionOf(world: object, n: number): Promise<QuestionRow> {
  const it = item(world, n);
  return (await pool().query<QuestionRow>("select answer, answered_by, closed_at, body from question where id = $1", [it.question])).rows[0];
}

async function stateOf(world: object, n: number): Promise<{ state: string; held: boolean }> {
  return (await pool().query<{ state: string; held: boolean }>("select state, held from item where id = $1", [item(world, n).id])).rows[0];
}

/**
 * That the factory answers a pending-CI question at all once CI on its commit passed or failed, so a question it left
 * open, or an item it left where it was, shows the factory chose to.
 */
function factoryAnswersPendingCi(sha: string) {
  for (const outcome of ["passed", "failed"] as const) {
    const a = pendingCiAnswer(sha, outcome);
    assert.ok(a, `the factory gives no answer to a pending-CI question about ${sha} once CI on it ${outcome}, so what it left as it was here shows nothing`);
  }
}

/** That the poller read CI on the commit item `n`'s question names, since the scenario set it up. */
function readCiOn(world: object, n: number) {
  const sha = item(world, n).sha;
  assert.ok(sha, `item ${n}'s question names no commit`);
  const reads = mine(world).reads;
  assert.ok(reads.includes(sha), `the poller never read CI on ${sha}, so the question staying open says nothing of CI on it; it read CI on ${[...new Set(reads)].join(", ") || "no commit"}`);
}

Then(re(`item (\\d+)'s pending-CI question is answered`), long, async function (n: string) {
  const q = await questionOf(this, Number(n));
  assert.notEqual(q.answer, null, `item ${n}'s pending-CI question has no answer`);
});

async function theAnswer(world: object): Promise<QuestionRow & { answer: string }> {
  const n = [...mine(world).items.keys()].at(-1)!;
  const q = await questionOf(world, n);
  assert.ok(q.answer, `item ${n}'s question has no answer`);
  return q as QuestionRow & { answer: string };
}

Then(re(`the answer names "([^"]+)"`), long, async function (sha: string) {
  const { answer } = await theAnswer(this);
  assert.ok(answer.includes(sha), `the answer doesn't name ${sha}: ${answer}`);
});

Then(re(`the answer says CI (passed|failed)`), long, async function (how: string) {
  const { answer } = await theAnswer(this);
  assert.match(answer, new RegExp(`\\bCI\\b(?: on \\S+)? ${how}\\b`, "i"), `the answer doesn't say CI ${how}: ${answer}`);
  const other = how === "passed" ? "failed" : "passed";
  assert.doesNotMatch(answer, new RegExp(`\\bCI\\b(?: on \\S+)? ${other}\\b`, "i"), `the answer says CI ${other}: ${answer}`);
});

Then("the answer names nobody as the one who answered", long, async function () {
  const q = await theAnswer(this);
  assert.equal(q.answered_by, null, `the answer names user ${q.answered_by} as the one who answered`);
  const human = await pool().query("select 1 from event where item_id = $1 and kind = 'decision' and actor = 'human'", [theItem(this).id]);
  assert.equal(human.rowCount, 0, "a person's decision was logged on the item");
});

Then(re(`item (\\d+) has a system event recording its move from Needs input to Queued`), long, async function (n: string) {
  const moves = (await pool().query<{ actor: string; actor_id: string }>(
    `select actor, actor_id from event where item_id = $1 and kind = 'transition'
       and payload->>'from' = 'NeedsInput' and payload->>'to' = 'Queued' order by at, id`,
    [item(this, Number(n)).id],
  )).rows;
  mine(this).moves = moves;
  assert.equal(moves.length, 1, `item ${n} has ${moves.length} events recording a move from NeedsInput to Queued`);
  assert.equal(moves[0].actor, "system", `the move was logged by ${moves[0].actor} ${moves[0].actor_id}, not the system`);
});

Then("no person is recorded as the actor of that move", function () {
  const moves = mine(this).moves;
  assert.ok(moves && moves.length > 0, "no move was found");
  for (const e of moves) assert.notEqual(e.actor, "human", `user ${e.actor_id} is recorded as the actor of the move`);
});

Then(re(`item (\\d+)'s pending-CI question is still unanswered`), long, async function (n: string) {
  const q = await questionOf(this, Number(n));
  assert.equal(q.answer, null, `item ${n}'s pending-CI question was answered: ${q.answer}`);
  assert.equal(q.closed_at, null, `item ${n}'s pending-CI question was closed`);
  readCiOn(this, Number(n));
  factoryAnswersPendingCi(item(this, Number(n)).sha!);
});

Then(re(`item (\\d+)'s question is still unanswered`), long, async function (n: string) {
  const q = await questionOf(this, Number(n));
  assert.equal(q.answer, null, `item ${n}'s question was answered: ${q.answer}`);
  assert.equal(q.closed_at, null, `item ${n}'s question was closed`);
  factoryAnswersPendingCi(item(this, Number(n)).sha ?? "c0ffee1");
});

Then(re(`item (\\d+) is still in Needs input`), long, async function (n: string) {
  const s = await stateOf(this, Number(n));
  assert.equal(s.state, "NeedsInput", `item ${n} is ${s.state}`);
  factoryAnswersPendingCi(item(this, Number(n)).sha ?? "c0ffee1");
});

Then(re(`item (\\d+) is still on Hold`), long, async function (n: string) {
  const s = await stateOf(this, Number(n));
  assert.equal(s.held, true, `item ${n} isn't on Hold`);
  factoryAnswersPendingCi(item(this, Number(n)).sha ?? "c0ffee1");
});

Then(re(`item (\\d+)'s question has exactly (\\d+) answers?`), long, async function (n: string, count: string) {
  const it = item(this, Number(n));
  const r = (await pool().query<{ answered: number; decisions: number }>(
    `select (select count(*)::int from question where item_id = $1 and answer is not null) as answered,
            (select count(*)::int from event where item_id = $1 and kind = 'decision') as decisions`,
    [it.id],
  )).rows[0];
  assert.equal(r.answered, Number(count), `item ${n} has ${r.answered} answered questions`);
  assert.equal(r.decisions, Number(count), `item ${n} has ${r.decisions} decisions logged`);
  factoryAnswersPendingCi(it.sha ?? "c0ffee1");
});

Then("that answer is the owner's {string}", long, async function (text: string) {
  const q = await theAnswer(this);
  assert.equal(q.answer, text, `the answer isn't the owner's: ${q.answer}`);
  assert.equal(q.answered_by, mine(this).owner, `the answer was given by user ${q.answered_by}, not the owner`);
  factoryAnswersPendingCi(theItem(this).sha ?? "c0ffee1");
});

Then(re(`the factory posted no answer naming "([^"]+)" on item (\\d+)`), long, async function (sha: string, n: string) {
  const it = item(this, Number(n));
  const answers = (await pool().query<{ answer: string }>("select answer from question where item_id = $1 and answer is not null", [it.id])).rows;
  assert.deepEqual(answers.filter((a) => a.answer.includes(sha)).map((a) => a.answer), [], `an answer on item ${n} names ${sha}`);
  const events = (await pool().query<{ kind: string; payload: unknown }>("select kind, payload from event where item_id = $1 and actor = 'system'", [it.id])).rows;
  assert.deepEqual(events.filter((e) => JSON.stringify(e.payload).includes(sha)).map((e) => e.kind), [], `the factory logged an event naming ${sha} on item ${n}`);
  const comments: string[] = await p89(this).fake!.comments(it.ext);
  assert.deepEqual(comments.filter((c) => c.includes(sha)), [], `the factory commented on item ${n}, naming ${sha}`);
  factoryAnswersPendingCi(sha);
});

/** PBI 430's "item <n> is Queued", said of this file's item. */
async function isQueued(world: object, n: number): Promise<void> {
  const s = await stateOf(world, n);
  assert.equal(s.state, "Queued", `item ${n} is ${s.state}`);
}

/** PBI 960's "Floor lists (doesn't list) item <n> under Waiting on you", said of this file's item. */
async function floorLists(world: object, n: number, listed: boolean): Promise<void> {
  const m = mine(world);
  const it = item(world, n);
  if (listed) {
    const rows = await waitingOnYou(world);
    assert.ok(rows.some((r) => r.id === it.id), `Floor doesn't list item ${n} under Waiting on you`);
    return;
  }
  assert.ok(m.floor, "Floor wasn't read");
  const row = m.floor.find((r) => r.id === it.id);
  assert.equal(row, undefined, `Floor lists item ${n} under Waiting on you: ${JSON.stringify(row)}`);
}

// ---- the cell ----

Given(re(`CI on "([^"]+)" stayed pending past the cap, and the item moved to Needs input at (open-pr|green) with the pending-CI question about "([^"]+)"`), LONG,
  async function (name: string, at: string, about: string) {
    assert.equal(name, about);
    await pbi941.waitsPastTheCap(this, name, at);
  });

Given(re(`CI on "([^"]+)" stayed pending for (\\d+) minutes under the flat 60-minute cap, and the item moved to Needs input at (open-pr) with the pending-CI question about "([^"]+)"`), LONG,
  async function (name: string, minutes: string, at: string, about: string) {
    assert.equal(name, about);
    // The flat cap is the cap of a repo whose config doesn't set `ci_pending_minutes`, as #941's run's doesn't.
    assert.equal(Number(minutes), 60, "the flat cap is 60 minutes");
    await pbi941.waitsPastTheCap(this, name, at);
  });

Given(re(`the run has used (\\d+) of its Green retries`), function (n: string) {
  mine(this).greenRetries = Number(n);
});

When(re(`the factory answers the item's question because CI (passed|failed) on "([^"]+)"`), function (how: "passed" | "failed", name: string) {
  const asked = pbi941.asked(this);
  assert.equal(asked.sha, pbi941.sha(this, name), `the item's question is about ${asked.sha.slice(0, 7)}, not ${name}`);
  pbi941.factoryAnswers(this, pendingCiAnswer(asked.sha, how));
});

When("the next claim's cell runs from open-pr until Green begins", LONG, async function () {
  await pbi941.nextClaim(this, "open-pr");
});

const began = (calls: { route: string; body: Record<string, any> }[]) =>
  calls.filter((x) => x.route === "/stage" && x.body.status === "started").map((x) => String(x.body.stageId));

Then(re(`in the next claim (open-pr|green)'s agent ran (\\d+) times?`), function (stage: string, n: string) {
  const ran = pbi941.agentCallsInNextClaim(this).filter((a) => a.stage === stage && a.mode !== "judge");
  assert.equal(ran.length, Number(n), `in the next claim ${stage}'s agent ran ${ran.length} times`);
});

Then("the next claim's first stage after open-pr was green", function () {
  const started = began(nextClaim(this).calls);
  const at = started.indexOf("open-pr");
  assert.ok(at >= 0, `open-pr never began in the next claim; the stages were ${started.join(", ") || "none"}`);
  const after = started.slice(at + 1).find((s) => s !== "open-pr");
  assert.equal(after, "green", `the next claim's first stage after open-pr was ${after ?? "none"}; the stages were ${started.join(", ")}`);
});

/** The calls of the next claim before Green first began there. */
function beforeGreen(world: object) {
  const calls = nextClaim(world).calls;
  const at = calls.findIndex((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status === "started");
  assert.ok(at >= 0, `Green never began in the next claim; the stages were ${began(calls).join(", ") || "none"}`);
  return calls.slice(0, at);
}

Then(re(`the run has still used (\\d+) of its Green retries when Green begins`), function (n: string) {
  const before = beforeGreen(this);
  const asked = pbi941.asked(this).calls;
  const failed = [...asked, ...before].filter((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status === "failed");
  const used = mine(this).greenRetries + failed.length;
  assert.equal(used, Number(n), `the run had used ${used} of its Green retries when Green began`);
});

Then("no attempt is recorded as failed for the time the item waited in Needs input", function () {
  // The wait begins once the question is asked: the attempt that asked it ended as PBI 234's does, before the wait.
  const before = beforeGreen(this);
  const { stage, sha } = pbi941.asked(this);
  const inNext = before.filter((x) => x.route === "/stage" && x.body.stageId === stage && x.body.status === "failed" && x.body.ciFailure?.sha !== sha);
  assert.deepEqual(inNext.map((x) => `${x.body.stageId} attempt ${x.body.attempt}: ${x.body.message ?? ""}`), [],
    `the next claim recorded a failed ${stage} attempt that isn't CI's failure on ${sha.slice(0, 7)}`);
});

/** Steps PBI 430, 941 and 960 own hand #964's scenarios to these. */
export const pbi964 = {
  active(world: object): boolean {
    return !!(world as World).pbi964;
  },
  /** Whether the scenario runs the poller on the test database, rather than the cell engine. */
  db(world: object): boolean {
    return (world as World).pbi964?.db === true;
  },
  /** #941's run, with its PR in review, for item 964. */
  setUpRun(world: object) {
    prInReview(world);
  },
  async ciPassed(world: object, sha: string) {
    await ciOn(world, sha, [check("ci", "success")]);
  },
  isQueued,
  floorLists,
};
