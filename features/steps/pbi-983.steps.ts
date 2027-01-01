// Step definitions for features/pbi-983-cell-hands-item-notes-to-the-factory.feature.
//
// The @db scenarios run the real cell API (src/control/cell-api.ts) on a real port over PBI 8's shared test database,
// with the fake backlog as the board and GitHub's issues, and the worker's real pass over the outbox. PBI 11's steps own
// the @ac-4 scenario, which reads the permissions of the token request the control plane sends.
//
// The contract these steps set up, which the code reads:
// - "The cell sends the item note <text>" calls `itemNote({ stageId, attempt, text })` on the cell's real HTTP client,
//   httpCellApi, with the claim's run token and the attempt the cell runs. The status is the cell API's own answer,
//   read where the client fetches it.
// - "The factory handles the item notes it holds" works through the outbox until no row in it is still to be tried. A
//   row that waits for its next try is made due at once, so no step waits on the backoff.
// - An issue's comments are what the board's adapter was asked to post on the item, as the fake keeps them: one for each
//   dedupe key. A comment "names" its stage and attempt in the part that isn't the note's own text.
// - "In the way its brief gives" is the `item_note` tool: the brief names it, the call's options (agentOptions) hold it
//   on the `factory` server, and an agent whose definition limits its tools lists it. The scripted agent sends the
//   record only when all three hold, through the tool's own handler.
// - "A cell runs the <stage> stage" is one claim of the real engine through PBI 18's harness, whose /stage, /transition
//   and item notes go to the real cell API. Once the stage has ended, the lease's answer says a restart is being
//   prepared, so the claim ends at that stage boundary (PBI 301).
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fakeBacklog, fakeRepoHost } from "../../src/adapters/fake.ts";
import type { BacklogAdapter } from "../../src/adapters/types.ts";
import { agentOptions, CI_STATUS_SERVER, ITEM_NOTE_TOOL, type AgentArgs } from "../../src/agent/run.ts";
import { httpCellApi, type HttpCellApi, type StageReport, type TransitionBody } from "../../src/cell/api-client.ts";
import { loadSop, stageAfter } from "../../src/config/sop.ts";
import { cellApi, runToken } from "../../src/control/cell-api.ts";
import { withTx } from "../../src/store/db.ts";
import { claimNext, expireLeases, LEASE_EXPIRY_MS, transitionItem } from "../../src/store/items.ts";
import { MAX_ATTEMPTS, workOutbox } from "../../src/worker/outbox.ts";
import { ctx as p128, REVIEWER } from "./pbi-128.steps.ts";
import { serveCells } from "./pbi-140.steps.ts";
import { nameItem, runTheCell, setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const SECRET = "pbi-983-cell-secret";
const REPO = "acme/app";
const PR = 57;
/** The item note tool's name as its server registers it, without the server's prefix. */
const TOOL = ITEM_NOTE_TOOL.replace(`mcp__${CI_STATUS_SERVER}__`, "");
const SOP = loadSop(readFileSync(join(process.cwd(), "sop/default.yml"), "utf8"));

type Claim = { item: number; itemId: string; runId: string; generation: number; stage: string; attempt: number };
/** One item note a cell sent, and the cell API's answer: null when no request reached it. */
type Sent = { claim: Claim; text: string; status: number | null; error?: unknown };
type Ctx = {
  board: ReturnType<typeof fakeBacklog>;
  repoHost: ReturnType<typeof fakeRepoHost>;
  server: Server;
  sourceId: string;
  repoId: string;
  itemIds: Map<number, string>;
  /** Each cell's claim, by the item it was the first to claim, and the claim that took item 983 over. */
  cells: Map<number, Claim>;
  taker?: Claim;
  sent: Sent[];
  /** How many comments GitHub still refuses on each item's issue, and with which status. */
  refusals: Map<number, { left: number; status: number }>;
  /** The note whose comment the last "exactly 1 comment" or "exactly 2 comments" step read. */
  last?: { item: number; text: string };
  /** The stage's agent, for the scenarios that run the engine. */
  agent?: { stage: string; record?: string; prompts: string[] };
};

const mine = (world: object) => world as { pbi983?: Ctx; pbi18?: CellCtx };
function ctx(world: object): Ctx {
  const c = mine(world).pbi983;
  assert.ok(c, "no cell API was started");
  return c;
}
const pool = () => need().pool;

After({ tags: "@pbi-983", ...long }, async function () {
  const server = mine(this).pbi983?.server;
  if (!server) return;
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** The board's adapter, with GitHub refusing the comments a scenario says it refuses. */
function refusing(c: () => Ctx, adapter: BacklogAdapter): BacklogAdapter {
  return new Proxy(adapter, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);
      if (prop !== "comment") return v;
      return async (...args: Parameters<BacklogAdapter["comment"]>) => {
        const refusal = c().refusals.get(Number(args[0]));
        if (refusal && refusal.left > 0) {
          refusal.left--;
          throw Object.assign(new Error(`GitHub answered ${refusal.status} for the comment on issue ${args[0]}`), { name: "HttpError", status: refusal.status });
        }
        return target.comment(...args);
      };
    },
  });
}

const backlogOf = (c: Ctx) => {
  const adapter = refusing(() => c, c.board.adapter);
  return () => adapter;
};

/** The scenario's empty factory database, board and cell API, made by its first Given. */
async function start(world: object): Promise<Ctx> {
  const w = mine(world);
  if (w.pbi983) return w.pbi983;
  assert.ok(await testDb(), "src/store/test-db.ts doesn't exist");
  await pool().query("truncate item cascade");
  const url = `https://github.com/${REPO}`;
  await pool().query("insert into repo (host_adapter, url, trusted_bot) values ('github', $1, 'factory[bot]') on conflict (url) do nothing", [url]);
  const c: Ctx = {
    board: fakeBacklog(), repoHost: fakeRepoHost(), server: undefined as never,
    sourceId: (await pool().query<{ id: string }>("insert into backlog_source (adapter, url) values ('fake', 'pbi-983:' || gen_random_uuid()) returning id")).rows[0].id,
    repoId: (await pool().query<{ id: string }>("select id from repo where url = $1", [url])).rows[0].id,
    itemIds: new Map(), cells: new Map(), sent: [], refusals: new Map(),
  };
  c.server = await serveCells(cellApi({
    pool: pool(), secret: SECRET, repoHost: c.repoHost, backlogFor: backlogOf(c),
    stageAfter: (_version, stageId) => stageAfter(SOP, stageId), uploadUrl: async (path) => `http://blob.test/${path}`,
    gateway: { upstream: "http://model.test", ownerToken: () => "unused" }, webToolsOf: () => [],
  }));
  w.pbi983 = c;
  return c;
}

/** The cell's HTTP client for `claim`. `onStatus` hears the status of each answer the cell API gives it. */
function client(c: Ctx, claim: Claim, onStatus: (status: number) => void = () => {}): HttpCellApi {
  return httpCellApi(
    { controlUrl: `http://127.0.0.1:${(c.server.address() as AddressInfo).port}`, runId: claim.runId, runToken: runToken(SECRET, claim.runId, claim.generation), generation: claim.generation },
    { fetch: async (...a) => { const r = await fetch(...a); onStatus(r.status); return r; }, sleep: async () => {}, log: () => {} },
  );
}

const report = (claim: Claim, status: StageReport["status"]): StageReport => ({
  stageId: claim.stage, attempt: claim.attempt, status, model: "claude-opus-5-5", effort: "medium", tokensIn: 10, tokensOut: 20, costUsd: 0.01,
  ...(status === "failed" ? { failureReason: "the attempt failed" } : {}),
});

/** Claims `item` as the scheduler does, adding it first when the factory doesn't know it, with its run at `stage`. */
async function claim(c: Ctx, item: number, stage: string, owner: string, now = new Date()): Promise<Claim> {
  let itemId = c.itemIds.get(item);
  if (!itemId) {
    await c.board.seed({ externalId: String(item), title: `Item ${item}`, repo: REPO });
    itemId = (await pool().query<{ id: string }>(
      "insert into item (source_id, external_id, title, state, repo) values ($1, $2, $3, 'Queued', $4) returning id", [c.sourceId, String(item), `Item ${item}`, REPO])).rows[0].id;
    c.itemIds.set(item, itemId);
  }
  const only = [itemId];
  const got = await withTx(pool(), (client) => claimNext(client, owner, now, { only }));
  assert.ok(got, `item ${item} couldn't be claimed`);
  await pool().query("update run set repo_id = $2, sop_version = 'default@1', config_sha = 'c0ffee', next_stage = $3 where id = $1", [got.runId, c.repoId, stage]);
  return { item, itemId, runId: got.runId, generation: got.generation, stage, attempt: 0 };
}

/** The cell goes on to attempt `n`, each attempt before it failed. */
async function runAttempt(c: Ctx, cl: Claim, n: number): Promise<void> {
  const api = client(c, cl);
  while (cl.attempt < n) {
    if (cl.attempt > 0) await api.stage(report(cl, "failed"));
    cl.attempt++;
    await api.stage(report(cl, "started"));
  }
}

async function liveClaim(world: object, item: number, stage: string, attempt: number): Promise<Claim> {
  const c = await start(world);
  const cl = await claim(c, item, stage, `cell-${item}`);
  await runAttempt(c, cl, attempt);
  c.cells.set(item, cl);
  return cl;
}

/** The claim of the scenario's first cell, on item 983. */
function first(c: Ctx): Claim {
  const cl = c.cells.get(983);
  assert.ok(cl, "no cell claimed item 983");
  return cl;
}

/** Sends one item note as `cl`'s cell. A refusal is kept with the note, for the Thens to read. */
async function send(c: Ctx, cl: Claim, text: string): Promise<void> {
  const sent: Sent = { claim: { ...cl }, text, status: null };
  c.sent.push(sent);
  try {
    await client(c, cl, (status) => { sent.status = status; }).itemNote({ stageId: cl.stage, attempt: cl.attempt, text });
  } catch (e) {
    sent.error = e;
  }
}

const blocked: TransitionBody = { event: "blocked", question: { kind: "needs_input", body: "Which port should the export use?" } };

async function handleNotes(c: Ctx): Promise<void> {
  // Each pass tries every due row once, and a row gets at most MAX_ATTEMPTS tries. The extra passes let a row that
  // waited behind another of its item's go through all of its own.
  for (let pass = 0; pass < 3 * MAX_ATTEMPTS; pass++) {
    await workOutbox({ pool: pool(), backlogFor: backlogOf(c), repoHost: c.repoHost });
    const left = await pool().query("update outbox set next_attempt_at = now() where failed_at is null");
    if (left.rowCount === 0) return;
  }
}

// ---- the cells and their claims ----

Given("a cell holds a live claim on item {int} and runs attempt {int} of the {string} stage", long, async function (item: number, attempt: number, stage: string) {
  await liveClaim(this, item, stage, attempt);
});

Given("another cell holds a live claim on item {int} and runs attempt {int} of the {string} stage", long, async function (item: number, attempt: number, stage: string) {
  await liveClaim(this, item, stage, attempt);
});

const LOST: Record<string, (c: Ctx, cl: Claim) => Promise<void>> = {
  "its lease expired and another cell claimed the item": async (c, cl) => {
    const later = new Date(Date.now() + LEASE_EXPIRY_MS + 60_000);
    const expired = await withTx(pool(), (client) => expireLeases(client, later));
    assert.deepEqual(expired, [cl.itemId]);
    c.taker = await claim(c, cl.item, cl.stage, "cell-b", later);
    // The first cell's attempt is on the run's record, so the new claim's is the next one.
    c.taker.attempt = cl.attempt + 1;
    await client(c, c.taker).stage(report(c.taker, "started"));
  },
  "the item was withdrawn": async (_c, cl) => {
    await withTx(pool(), (client) => transitionItem(client, cl.itemId, "withdrawn", { actor: "system", actorId: "watcher" }));
  },
  "the cell itself moved the item on to its next state": async (c, cl) => {
    await client(c, cl).transition(blocked);
  },
};

Given(/^a cell held a claim on item (\d+) and lost it because (.+)$/, long, async function (item: string, reason: string) {
  const lose = LOST[reason];
  assert.ok(lose, `no way to lose a claim because ${reason}`);
  const cl = await liveClaim(this, Number(item), "green", 1);
  await lose(ctx(this), cl);
});

When("the cell's claim on item {int} then ends", long, async function (item: number) {
  const c = ctx(this);
  await client(c, c.cells.get(item)!).transition(blocked);
  const r = await pool().query<{ state: string }>("select state from item where id = $1", [c.itemIds.get(item)]);
  assert.notEqual(r.rows[0].state, "InProgress", `item ${item}'s claim didn't end`);
});

When("the cell goes on to attempt {int} of the {string} stage", long, async function (attempt: number, stage: string) {
  const c = ctx(this);
  assert.equal(first(c).stage, stage);
  await runAttempt(c, first(c), attempt);
});

// ---- sending item notes ----

When("the cell sends the item note {string}", long, async function (text: string) {
  await send(ctx(this), first(ctx(this)), text);
});

When("the cell sends this item note:", long, async function (text: string) {
  await send(ctx(this), first(ctx(this)), text);
});

When("the cell on item {int} sends the item note {string}", long, async function (item: number, text: string) {
  const c = ctx(this);
  await send(c, c.cells.get(item)!, text);
});

When("the cell that holds the claim now sends the item note {string}", long, async function (text: string) {
  const c = ctx(this);
  assert.ok(c.taker, "no other cell claimed the item");
  await send(c, c.taker, text);
});

When("the cell sends the item note {string} twice, both before the factory handles either", long, async function (text: string) {
  const c = ctx(this);
  await send(c, first(c), text);
  await send(c, first(c), text);
});

When("the cell sends the item note {string} twice, the second after the factory has handled the first", long, async function (text: string) {
  const c = ctx(this);
  await send(c, first(c), text);
  await handleNotes(c);
  await send(c, first(c), text);
});

When("the cell sends the item note {string} twice, both at the same moment", long, async function (text: string) {
  const c = ctx(this);
  await Promise.all([send(c, first(c), text), send(c, first(c), text)]);
});

When("the factory handles the item notes it holds", long, async function () {
  await handleNotes(ctx(this));
});

// ---- what a brief asks an agent to record ----

/** The call's own item note tool, when its options hold one and the agent it names may use it. */
function noteTool(a: AgentArgs): ((input: { text: string }) => Promise<unknown>) | null {
  const o = agentOptions(a);
  const server = o.mcpServers?.[CI_STATUS_SERVER] as { instance?: { _registeredTools?: Record<string, { handler: (input: unknown, extra: unknown) => Promise<unknown> }> } } | undefined;
  const tool = server?.instance?._registeredTools?.[TOOL];
  if (!tool) return null;
  const allowed = a.agent ? o.agents?.[a.agent]?.tools : undefined;
  if (allowed && !allowed.includes(ITEM_NOTE_TOOL)) return null;
  return (input) => tool.handler(input, {});
}

Given("item {int} asks the agent of the {string} stage to record on the item how many rows the export wrote", long, async function (item: number, stage: string) {
  const c = await start(this);
  const cl = await claim(c, item, stage, `cell-${item}`);
  c.cells.set(item, cl);
  const signedOff = stage !== "understand";
  const run = setUp(this, stage, signedOff);
  nameItem(run, item);
  run.context = { ...run.context, acceptanceCriteria: [`Criterion 1 holds, and the agent of the ${stage} stage records on the item how many rows the export wrote`, "Criterion 2 holds", "Criterion 3 holds"] };
  if (stage === "pr-review") {
    run.prNumber = PR;
    // PBI 128's fake repo host, holding the open PR, and its scripted PR reviewer, which finds nothing.
    p128(this);
  }
  const agent: NonNullable<Ctx["agent"]> = { stage, prompts: [] };
  c.agent = agent;
  run.agent = async (a, base) => {
    const own = run.stage === stage && a.mode === "cell" && (stage !== "pr-review" || a.agent === REVIEWER);
    if (own) {
      agent.prompts.push(a.prompt);
      const tool = agent.record !== undefined && agent.prompts.length === 1 && String(a.prompt).includes(TOOL) ? noteTool(a) : null;
      if (tool) await tool({ text: agent.record! });
    }
    return base(a);
  };

  const api = client(c, cl);
  let ended = false;
  const kept = (route: string, body: Record<string, any>) => run.calls.push({ route, body });
  run.apiExtra = {
    async lease() {
      kept("/lease", {});
      return { ...(await api.lease()), ...(ended ? { restarting: true } : {}) };
    },
    async stage(b: StageReport) {
      kept("/stage", b);
      if (b.status === "started") run.stage = b.stageId;
      else if (b.stageId === stage) ended = true;
      await api.stage(b);
    },
    async transition(b: TransitionBody) {
      kept("/transition", b);
      await api.transition(b);
    },
    async release() {
      kept("/release", {});
      await api.release();
    },
    itemNote: (b: Parameters<HttpCellApi["itemNote"]>[0]) => api.itemNote(b),
  };
});

Given("the {string} stage's agent sends the record {string} in the way its brief gives", function (stage: string, text: string) {
  const agent = ctx(this).agent;
  assert.ok(agent, "no item asks an agent to record anything");
  assert.equal(agent.stage, stage);
  agent.record = text;
});

Given("GitHub refuses the first comment on the issue of item {int} with status {int} and takes the next", function (item: number, status: number) {
  ctx(this).refusals.set(item, { left: 1, status });
});

When("a cell runs the {string} stage of item {int} against the cell API", long, async function (stage: string, item: number) {
  const c = ctx(this);
  assert.equal(c.cells.get(item)?.stage, stage);
  await runTheCell(this);
});

/** The engine's run, once its cell ran the stage to its end without an error. */
function engineRun(world: object): { run: CellCtx; agent: NonNullable<Ctx["agent"]> } {
  const run = mine(world).pbi18;
  const agent = ctx(world).agent;
  assert.ok(run && agent, "no cell ran a stage");
  assert.equal(run.error, null, `the cell failed: ${run.error instanceof Error ? run.error.stack : String(run.error)}`);
  const ends = run.calls.filter((x) => x.route === "/stage" && x.body.stageId === agent.stage && x.body.status !== "started").map((x) => x.body.status);
  assert.deepEqual(ends, ["passed"], `the ${agent.stage} stage's attempts didn't end in one pass`);
  return { run, agent };
}

Then("the brief of the {string} stage's agent says how to send a note to the item", function (stage: string) {
  const { agent } = engineRun(this);
  assert.equal(agent.stage, stage);
  assert.ok(agent.prompts.length > 0, `the ${stage} stage's agent was never called`);
  assert.ok(agent.prompts[0]!.includes(TOOL), `the brief of the ${stage} stage's agent doesn't name the \`${TOOL}\` tool`);
});

Then("no question on item {int} asks a person to post {string}", long, async function (item: number, text: string) {
  const { run } = engineRun(this);
  const stored = (await pool().query<{ body: string }>("select body from question where item_id = $1", [ctx(this).itemIds.get(item)])).rows.map((r) => r.body);
  const sent = run.calls.filter((x) => x.route === "/transition").map((x) => String(x.body.question?.body ?? ""));
  assert.deepEqual([...stored, ...sent].filter((body) => body.includes(text)), []);
});

// ---- the cell API's answers ----

function refusedWith409(c: Ctx, sent: Sent | undefined): void {
  assert.ok(sent, "the cell sent no item note");
  assert.equal(sent.status, 409, `the cell API's answer to the item note "${sent.text}"`);
  assert.equal((sent.error as Error | undefined)?.name, "LeaseLost", "the cell wasn't told it lost its claim");
}

Then("the cell API refuses the item note with 409", function () {
  const c = ctx(this);
  assert.equal(c.sent.length, 1);
  refusedWith409(c, c.sent[0]);
});

Then("the cell API refuses the first cell's item note with 409", function () {
  const c = ctx(this);
  refusedWith409(c, c.sent.find((s) => s.claim.generation === first(c).generation));
});

// ---- the issue's comments ----

async function holding(c: Ctx, item: number, text: string): Promise<string[]> {
  return (await c.board.comments(String(item))).filter((body) => body.includes(text));
}

async function exactly(world: object, item: number, n: number, text: string): Promise<void> {
  const c = ctx(world);
  if (c.agent) engineRun(world);
  const found = await holding(c, item, text);
  const answers = c.sent.map((s) => `${s.status ?? "no answer"}${s.error ? ` (${String(s.error)})` : ""}`).join(", ");
  assert.equal(found.length, n, `comments on issue ${item} holding the note: ${JSON.stringify(found)}; the cell API's answers: ${answers || "none"}`);
  c.last = { item, text };
}

Then("the issue of item {int} has exactly {int} comment(s) holding {string}", async function (item: number, n: number, text: string) {
  await exactly(this, item, n, text);
});

Then("the issue of item {int} has exactly {int} comment holding that whole item note", async function (item: number, n: number) {
  const text = ctx(this).sent.at(-1)?.text;
  assert.ok(text, "the cell sent no item note");
  await exactly(this, item, n, text);
});

Then("the issue of item {int} has no comment holding {string}", async function (item: number, text: string) {
  assert.deepEqual(await holding(ctx(this), item, text), []);
});

/** What each comment on the last note says besides the note's own text. */
async function around(c: Ctx): Promise<string[]> {
  assert.ok(c.last, "no step read the item note's comment");
  const { item, text } = c.last;
  return (await holding(c, item, text)).map((body) => body.replace(text, ""));
}

const names = (said: string, stage: string, attempt: number) =>
  new RegExp(`(^|[^\\w-])${stage}($|[^\\w-])`).test(said) && new RegExp(`\\battempt\\s+${attempt}\\b`, "i").test(said);

Then("that item note's comment names the stage {string} and attempt {int}", async function (stage: string, attempt: number) {
  const said = await around(ctx(this));
  assert.equal(said.length, 1);
  assert.ok(names(said[0]!, stage, attempt), `the comment doesn't name the stage ${stage} and attempt ${attempt}: ${said[0]}`);
});

Then("one of those comments names the stage {string} and attempt {int}, and the other attempt {int}", async function (stage: string, a: number, b: number) {
  const said = await around(ctx(this));
  assert.equal(said.length, 2);
  const [one, other] = names(said[0]!, stage, a) ? said : [...said].reverse();
  assert.ok(names(one!, stage, a) && names(other!, stage, b), `the comments don't name the stage ${stage} and attempts ${a} and ${b}: ${JSON.stringify(said)}`);
});
