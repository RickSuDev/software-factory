// PBI 451: a Retro runs after each PBI closes.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type { AgentArgs, AgentResult } from "../agent/run.ts";
import { withTx } from "../store/db.ts";
const system = { actor: "system" as const, actorId: "unit" };
import { overrideItem, transitionItem } from "../store/items.ts";
import { recordReadinessCheck } from "../store/readiness-checks.ts";
import { saveReadinessRecord, type ReadinessRecord } from "../store/readiness-records.ts";
import { dbTest, startTestDb } from "../store/test-db.ts";
import {
  closeRecord, finalOfMove, finalStageOf, parentFinal, parseRetro, retroCalls, retroPrompt, retryDelayMs, retrosOf, retroWaiting,
  retroSources, runDueRetros, stageRecords, EARLIER_CHECKS, RETRO_READINESS_LIMIT, RETRO_READINESS_LIST_LIMIT, RETRO_READINESS_READ, MAX_TRIES, RETRY_BASE_MS, RETRY_MAX_MS, type RetroDeps, type RetroRecord,
} from "./retro.ts";

const readable = JSON.stringify({
  "What went well": [{ text: "Specify covered every criterion" }],
  "What can be improved": [{ text: "Green broke a lint rule", kind: "mistake", stage: "Green", record: "Green attempt 1 transcript", about: "code" }],
});

const given: RetroRecord[] = [{ stage: "Green", record: "Green attempt 1 transcript" }, { stage: "Green", record: "r" }];

describe("parseRetro", () => {
  test("reads both sections", () => {
    assert.deepEqual(parseRetro(readable, given), {
      wentWell: [{ text: "Specify covered every criterion" }],
      canBeImproved: [{ text: "Green broke a lint rule", kind: "mistake", stage: "Green", record: "Green attempt 1 transcript", about: "code" }],
    });
  });

  test("reads the object out of prose or a code fence around it", () => {
    assert.ok(parseRetro("Here it is:\n```json\n" + readable + "\n```", given));
  });

  test("takes empty sections, but not a missing one", () => {
    assert.deepEqual(parseRetro('{"What went well": [], "What can be improved": []}', given), { wentWell: [], canBeImproved: [] });
    assert.equal(parseRetro('{"What went well": []}', given), null);
    assert.equal(parseRetro('{"What can be improved": []}', given), null);
  });

  test("turns down text that isn't one JSON object", () => {
    for (const t of ["I am not sure", "[]", "{not json}", ""]) assert.equal(parseRetro(t, given), null, t);
  });

  test("turns down an improvement without a known kind, a stage, a record or whether it is about process or code", () => {
    const improvement = { text: "t", kind: "mistake", stage: "Green", record: "r", about: "process" };
    const brokens = [{ kind: undefined }, { kind: "bad luck" }, { stage: "" }, { record: " " }, { text: "" }, { about: undefined }, { about: "both" }];
    for (const broken of brokens) {
      const reply = JSON.stringify({ "What went well": [], "What can be improved": [{ ...improvement, ...broken }] });
      assert.equal(parseRetro(reply, given), null, JSON.stringify(broken));
    }
    const ok = JSON.stringify({ "What went well": [], "What can be improved": [{ ...improvement, kind: "inefficiency" }] });
    assert.equal(parseRetro(ok, given)?.canBeImproved[0].kind, "inefficiency");
    const code = JSON.stringify({ "What went well": [], "What can be improved": [{ ...improvement, about: " code " }] });
    assert.equal(parseRetro(code, given)?.canBeImproved[0].about, "code");
  });
});

test("parseRetro turns down an improvement citing a record the call wasn't given", () => {
  const reply = (record: string) => JSON.stringify({
    "What went well": [], "What can be improved": [{ text: "Review missed a bug", kind: "mistake", stage: "Review", record, about: "process" }],
  });
  assert.equal(parseRetro(reply("Review round 7 findings"), given), null);
  assert.equal(parseRetro(reply("Green attempt 1 transcript"), []), null);
  assert.equal(parseRetro(reply(" Green attempt 1 transcript "), given)?.canBeImproved[0].record, "Green attempt 1 transcript");
});

describe("retroPrompt", () => {
  test("names the item, each record by stage and the reply asked for", () => {
    const p = retroPrompt("Checkout", [{ stage: "Green", record: "Green attempt 2 transcript", detail: "failed" }]);
    for (const s of ['"Checkout"', "Stage: Green. Record: Green attempt 2 transcript. failed", "What went well", "What can be improved", "mistake", "inefficiency", '"about"', '"process"', '"code"']) {
      assert.ok(p.includes(s), s);
    }
  });
});

describe("the Retro asks only for problems the merged result still has (PBI 917)", () => {
  const sentences = (p: string) => p.split(/(?<=[.!?])\s+|\n/);
  const asks = (p: string, words: RegExp[]) => sentences(p).some((s) => words.every((w) => w.test(s)));

  test("asks it to list only problems the merged result still has, and to leave out any a later record shows fixed", () => {
    const p = retroPrompt("Checkout", []);
    assert.ok(asks(p, [/\bonly\b/, /\bproblems\b/, /\bmerged result\b/, /\bstill has\b/]), p);
    assert.ok(asks(p, [/\bleave out\b/i, /\blater record\b/, /\bfixed\b/]), p);
  });

  test("asks it to still list a process problem, such as a stage that cost a retry, though the code was fixed", () => {
    const p = retroPrompt("Checkout", []);
    assert.ok(asks(p, [/\bstill\b/i, /\bprocess\b/, /\bretry\b/, /\bfixed\b/]), p);
  });

  test("asks a code problem for the part it is about, and parseRetro keeps it", () => {
    assert.ok(retroPrompt("Checkout", []).includes('"part"'));
    const reply = (part: unknown, about = "code") => JSON.stringify({
      "What went well": [], "What can be improved": [{ text: "t", kind: "mistake", stage: "Green", record: "r", about, part }],
    });
    assert.equal(parseRetro(reply(" src/cart.ts "), given)?.canBeImproved[0].part, "src/cart.ts");
    for (const none of [undefined, "", 7]) assert.equal(parseRetro(reply(none), given)?.canBeImproved[0].part, undefined, String(none));
    // A process problem is about no part of the item's diff, so one it names is dropped.
    assert.equal(parseRetro(reply("src/cart.ts", "process"), given)?.canBeImproved[0].part, undefined);
    // PBI 917: the lines of the part it names, as a range or one line, kept only beside a part.
    assert.ok(retroPrompt("Checkout", []).includes('"lines"'));
    const withLines = (lines: unknown, part: unknown = "src/cart.ts") => JSON.stringify({
      "What went well": [], "What can be improved": [{ text: "t", kind: "mistake", stage: "Green", record: "r", about: "code", part, lines }],
    });
    assert.deepEqual(parseRetro(withLines("138-146"), given)?.canBeImproved[0].lines, { from: 138, to: 146 });
    assert.deepEqual(parseRetro(withLines(140), given)?.canBeImproved[0].lines, { from: 140, to: 140 });
    for (const none of [undefined, "", "lots", 0, "3-x"]) assert.equal(parseRetro(withLines(none), given)?.canBeImproved[0].lines, undefined, String(none));
    assert.equal(parseRetro(withLines("1-2", ""), given)?.canBeImproved[0].lines, undefined);
  });

  test("asks a code problem without lines for a match, and parseRetro keeps it beside a part only (#938)", () => {
    const p = retroPrompt("Checkout", []);
    assert.ok(p.includes('"match"') && p.includes("A process problem has no part, no lines and no match."), p);
    assert.ok(asks(p, [/copied word for word from a record/, /a feature change request's after/]), p);
    assert.ok(asks(p, [/leave the match out when no record shows one/]), p);
    assert.ok(asks(p, [/scenario's title line as the match/, /a step often stands in several scenarios/]), p);
    const kept = (match: unknown, part: unknown = "src/cart.ts", about = "code") => parseRetro(JSON.stringify({
      "What went well": [], "What can be improved": [{ text: "t", kind: "mistake", stage: "Green", record: "r", about, part, match }],
    }), given)?.canBeImproved[0];
    assert.equal(kept("  const total = 1;\n")?.match, "const total = 1;");
    for (const none of [undefined, null, "", " ", 7]) assert.ok(!("match" in kept(none)!), String(none));
    assert.ok(!("match" in kept("const total = 1;", "")!));
    const process = kept("const total = 1;", "src/cart.ts", "process")!;
    assert.ok(!("match" in process) && !("part" in process));
  });
});

describe("parentFinal", () => {
  test("is Done or Not Done when every child agrees, and Partially Done for a mix", () => {
    assert.equal(parentFinal(["Done", "Done"]), "Done");
    assert.equal(parentFinal(["Not Done", "Not Done"]), "Not Done");
    assert.equal(parentFinal(["Done", "Not Done"]), "Partially Done");
    assert.equal(parentFinal(["Partially Done", "Partially Done"]), "Partially Done");
  });
});

describe("finalOfMove", () => {
  test("Done closes as Done, Abandoned from Queued or later as Not Done, and every other move leaves the item open", () => {
    assert.equal(finalOfMove("Accepted", "Done"), "Done");
    assert.equal(finalOfMove("Split", "Done", "Partially Done"), "Partially Done");
    assert.equal(finalOfMove("InReview", "Abandoned"), "Not Done");
    assert.equal(finalOfMove("SignOff", "Abandoned"), "Not Done");
    assert.equal(finalOfMove("Eligible", "Abandoned"), null);
    assert.equal(finalOfMove("NotReady", "Abandoned"), null);
    assert.equal(finalOfMove("Done", "Queued"), null);
    assert.equal(finalOfMove("Abandoned", "Eligible"), null);
  });
});

describe("retryDelayMs", () => {
  test("doubles from the base with each try, up to the most", () => {
    assert.equal(retryDelayMs(1), RETRY_BASE_MS);
    assert.equal(retryDelayMs(2), 2 * RETRY_BASE_MS);
    assert.equal(retryDelayMs(30), RETRY_MAX_MS);
  });
});

describe("the Retro queue", dbTest, () => {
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

  let n = 451;
  /** An item in `state`. Unless `ran` is false, it ran a stage: one Green attempt in its run (PBI 710). */
  async function item(state: string, ran = true): Promise<string> {
    const id = (await db.pool.query<{ id: string }>(
      "insert into item (source_id, external_id, title, state) values ($1, $2, 't', $3) returning id", [sourceId, String(n++), state],
    )).rows[0].id;
    const run = (await db.pool.query<{ id: string }>(
      "insert into run (item_id, run_number, config_sha, sop_version, scenarios_sha) values ($1, 1, 'c', 'default@1', 's') returning id", [id],
    )).rows[0].id;
    if (ran) await db.pool.query("insert into stage_run (run_id, stage_id, attempt, status) values ($1, 'green', 1, 'passed')", [run]);
    return id;
  }

  function deps(replies: (AgentResult | Error)[], now = at): RetroDeps & { calls: AgentArgs[] } {
    const calls: AgentArgs[] = [];
    return {
      pool: db.pool, model: "claude-opus-5-5", now: () => now, records: async () => given, calls,
      agent: async (a) => {
        const r = replies[calls.length];
        calls.push(a);
        if (r instanceof Error) throw r;
        return r;
      },
    };
  }
  const result = (r: Partial<AgentResult>): AgentResult => ({
    ok: true, text: readable, costUsd: 0.05, tokensIn: 100, tokensOut: 10, model: "claude-opus-5-5", limit: null, usage: null, transcript: "", ...r,
  });

  test("an item that reaches Done through the state machine closes there and has its Retro queued", async () => {
    const id = await item("Accepted");
    await withTx(db.pool, (c) => transitionItem(c, id, "dod_verified", system));
    assert.equal(await finalStageOf(db.pool, id), "Done");
    assert.equal((await retroWaiting(db.pool, id))?.tries, 0);
  });

  test("a Split parent that reaches Done closes with no Retro", async () => {
    const id = await item("Split");
    await withTx(db.pool, (c) => transitionItem(c, id, "children_done", system));
    assert.equal(await finalStageOf(db.pool, id), "Done");
    assert.equal(await retroWaiting(db.pool, id), null);
  });

  const close = (id: string) => withTx(db.pool, (c) => transitionItem(c, id, "dod_verified", system, {}, { at }));
  const retros = async (id: string) => (await db.pool.query("select 1 from retro where item_id = $1", [id])).rowCount ?? 0;

  test("a close handled twice queues one Retro", async () => {
    const id = await item("Accepted");
    await close(id);
    await assert.rejects(close(id), /no edge from Done/);
    await withTx(db.pool, (c) => overrideItem(c, id, "Done", system, "again"));
    assert.equal(await retros(id), 1);
  });

  test("the Product Owner's withdrawal of an item from Queued or later closes it as Not Done and queues its Retro", async () => {
    const id = await item("InReview");
    await withTx(db.pool, (c) => transitionItem(c, id, "withdrawn", system));
    assert.equal(await finalStageOf(db.pool, id), "Not Done");
    assert.equal((await retroWaiting(db.pool, id))?.tries, 0);
  });

  test("an item withdrawn before it was Queued stays open, and gets no Retro", async () => {
    const id = await item("Eligible");
    await withTx(db.pool, (c) => transitionItem(c, id, "withdrawn", system));
    assert.equal(await finalStageOf(db.pool, id), null);
    assert.equal(await retros(id), 0);
  });

  test("an item that ran no stage closes as Not Done with no Retro, and as Done once it has run one (PBI 710)", async () => {
    const id = await item("Queued", false);
    await withTx(db.pool, (c) => transitionItem(c, id, "withdrawn", system, {}, { at }));
    assert.equal(await finalStageOf(db.pool, id), "Not Done");
    assert.equal(await retros(id), 0);
    await withTx(db.pool, (c) => transitionItem(c, id, "requeued", system));
    await db.pool.query("insert into stage_run (run_id, stage_id, attempt, status) select id, 'green', 1, 'passed' from run where item_id = $1", [id]);
    await withTx(db.pool, (c) => overrideItem(c, id, "Accepted", system, "built"));
    await close(id);
    assert.equal(await retros(id), 1);
  });

  test("a Retro queued for an item that ran no stage is recorded with no call, and files nothing (PBI 710)", async () => {
    const id = await item("Abandoned", false);
    await db.pool.query("update item set final_stage = 'Not Done' where id = $1", [id]);
    await db.pool.query("insert into retro (item_id, queued_at, due_at, tries) values ($1, $2, $2, 1)", [id, at]);
    const d = deps([result({})]);
    await runDueRetros(d);
    assert.equal(d.calls.length, 0);
    assert.equal((await retroCalls(db.pool, id)).length, 0);
    assert.equal(await retroWaiting(db.pool, id), null);
    assert.deepEqual(await retrosOf(db.pool, id), []);
    const r = (await db.pool.query("select recorded_at, filed_at, given_up_at from retro where item_id = $1", [id])).rows[0];
    assert.deepEqual(r, { recorded_at: at, filed_at: at, given_up_at: null });
  });

  test("an override out of Done reopens the item, and its next close queues a second Retro", async () => {
    const id = await item("Accepted");
    await close(id);
    await runDueRetros(deps([result({})]));
    await withTx(db.pool, (c) => overrideItem(c, id, "Accepted", system, "the merge was reverted"));
    assert.equal(await finalStageOf(db.pool, id), null);
    await close(id);
    assert.equal(await finalStageOf(db.pool, id), "Done");
    assert.equal(await retros(id), 2);
    assert.equal((await retroWaiting(db.pool, id))?.tries, 0);
  });

  test("an item closed as Not Done and requeued is open again, and its close as Done queues a second Retro", async () => {
    const id = await item("InReview");
    await withTx(db.pool, (c) => transitionItem(c, id, "withdrawn", system, {}, { at }));
    await runDueRetros(deps([result({})]));
    await withTx(db.pool, (c) => transitionItem(c, id, "requeued", system));
    assert.equal(await finalStageOf(db.pool, id), null);
    await withTx(db.pool, (c) => overrideItem(c, id, "Accepted", system, "merged by hand"));
    await close(id);
    assert.equal(await finalStageOf(db.pool, id), "Done");
    assert.equal(await retros(id), 2);
  });

  test("an override from Done to Abandoned changes the final stage and queues no second Retro", async () => {
    const id = await item("Accepted");
    await close(id);
    await withTx(db.pool, (c) => overrideItem(c, id, "Abandoned", system, "it was never wanted"));
    assert.equal(await finalStageOf(db.pool, id), "Not Done");
    assert.equal(await retros(id), 1);
  });

  test("a Split parent closes at the final stage its move carries, or as Not Done in Abandoned, with no Retro", async () => {
    const partly = await item("Split");
    await withTx(db.pool, (c) => transitionItem(c, partly, "children_done", system, { final: "Partially Done" }));
    assert.equal(await finalStageOf(db.pool, partly), "Partially Done");
    const not = await item("Split");
    await withTx(db.pool, (c) => transitionItem(c, not, "children_not_done", system));
    assert.equal(await finalStageOf(db.pool, not), "Not Done");
    assert.equal(await retros(partly) + await retros(not), 0);
  });

  test("a call that throws records a call that spent nothing, and the Retro waits to be tried again", async () => {
    const id = await item("Accepted");
    const d = deps([new Error("never started")]);
    await close(id);
    await runDueRetros(d);
    const [call] = await retroCalls(db.pool, id);
    assert.deepEqual({ ...call, ranAt: call.ranAt.toISOString() }, {
      model: "claude-opus-5-5", effort: "medium", tokensIn: 0, tokensOut: 0, costUsd: 0, ranAt: at.toISOString(),
    });
    assert.deepEqual(await retroWaiting(db.pool, id), { dueAt: new Date(at.getTime() + RETRY_BASE_MS), tries: 1 });
  });

  test("a Retro call names the coding model set when it runs, and records it (#1404)", async () => {
    const id = await item("Accepted");
    const d = deps([new Error("never started")]);
    await close(id);
    await db.pool.query("update wip_policy set coding_model = 'claude-opus-5-6'");
    try {
      await runDueRetros(d);
    } finally {
      await db.pool.query("update wip_policy set coding_model = default");
    }
    assert.deepEqual(d.calls.map((a) => a.model), ["claude-opus-5-6"]);
    assert.equal((await retroCalls(db.pool, id))[0].model, "claude-opus-5-6");
  });

  test("a usage limit waits for its reset, and a later readable reply is recorded", async () => {
    const id = await item("Accepted");
    const resets = new Date("2026-12-05T14:00:00Z");
    await close(id);
    await runDueRetros(deps([result({ ok: false, text: "limit", limit: { resetsAt: resets.getTime() / 1000 } })]));
    assert.deepEqual((await retroWaiting(db.pool, id))?.dueAt, resets);
    await runDueRetros(deps([result({})], new Date(resets.getTime() - 1)));
    assert.equal((await retrosOf(db.pool, id)).length, 0);
    await runDueRetros(deps([result({})], resets));
    assert.equal((await retrosOf(db.pool, id)).length, 1);
    assert.equal(await retroWaiting(db.pool, id), null);
    assert.equal((await retroCalls(db.pool, id)).length, 2);
  });

  test("stageRecords names each attempt, CI failure, question, readiness check and re-run, with its times", async () => {
    const id = await item("Done", false);
    const run = (await db.pool.query<{ id: string }>("select id from run where item_id = $1", [id])).rows[0].id;
    const green = (await db.pool.query<{ id: string }>(
      `insert into stage_run (run_id, stage_id, attempt, status, tokens_in, tokens_out, cost_usd, started_at, ended_at, message)
       values ($1, 'green', 1, 'failed', 10, 2, 0.5, '2026-12-05T10:00:00Z', '2026-12-05T10:30:00Z', 'Lint failed') returning id`,
      [run],
    )).rows[0].id;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, ci_failure)
       values ($1, 'green', 2, 'passed', '2026-12-05T11:00:00Z', $2)`,
      [run, { sha: "abcdef123456", checks: [{ name: "ci", url: "u", failingTests: ["checkout total"] }] }],
    );
    await db.pool.query(
      `insert into question (item_id, stage_run_id, kind, body, asked_at, answer, answered_at)
       values ($1, $2, 'needs_input', 'Which currency?', '2026-12-05T10:10:00Z', 'EUR', '2026-12-07T10:10:00Z')`,
      [id, green],
    );
    await db.pool.query(
      `insert into readiness_check (item_id, model, tokens_in, tokens_out, cost_usd, ran_at, verdict)
       values ($1, 'haiku', 1, 1, 0, '2026-12-05T09:00:00Z', $2)`,
      [id, { outcome: "failed", lines: [{ criterion: "@ac-1", reason: "vague" }] }],
    );
    await db.pool.query("insert into ci_rerun (run_id, sha, checks, requested_at) values ($1, 'abcdef123456', '{ci}', '2026-12-05T11:30:00Z')", [run]);
    assert.deepEqual(await stageRecords(db.pool, id), [
      { stage: "Readiness", record: "Readiness check 1", detail: "judged the item at 2026-12-05T09:00:00.000Z: failed. @ac-1: vague. What this check judged wasn't recorded" },
      {
        stage: "green", record: "green attempt 1 transcript",
        detail: "failed, started 2026-12-05T10:00:00.000Z, ended 2026-12-05T10:30:00.000Z, 10 tokens in, 2 out, $0.5000. No transcript was stored. Its last message: Lint failed",
      },
      { stage: "green", record: "green attempt 2 transcript", detail: "passed, started 2026-12-05T11:00:00.000Z, not ended. No transcript was stored" },
      { stage: "green", record: "green attempt 2 CI failure", detail: "CI failed on abcdef1: ci (checkout total)" },
      {
        stage: "green", record: "Question 1",
        detail: "a question asked by green attempt 1 at 2026-12-05T10:10:00.000Z: Which currency?. It was answered at 2026-12-07T10:10:00.000Z: EUR",
      },
      { stage: "CI", record: "CI re-run of abcdef1", detail: "re-ran ci at 2026-12-05T11:30:00.000Z" },
    ]);
  });

  test("stageRecords says why a check failed besides its dor.md lines, and adds nothing to a judge call that failed (#528)", async () => {
    const id = await item("Done", false);
    await saveReadinessRecord(db.pool, id, {
      checkedAt: new Date("2026-12-05T09:00:00Z"), verdict: "failed",
      criteria: [{ line: "Has a Size", result: "passed", reason: "Size is 3" }],
      acceptanceCriteria: [{ text: "The total shows", canBeScenario: true, reason: "A test can read it" }],
      openQuestions: [], otherFailures: ["Flag: needs a real credential", "The item is closed"],
    });
    await recordReadinessCheck(db.pool, id, {
      model: "haiku", effort: "medium", tokensIn: 1, tokensOut: 0, costUsd: 0, ranAt: new Date("2026-12-05T10:00:00Z"), verdict: { outcome: "error" },
    });
    assert.deepEqual((await stageRecords(db.pool, id)).filter((r) => r.stage === "Readiness").map((r) => r.detail), [
      'judged the item at 2026-12-05T09:00:00.000Z: verdict: failed. Failed besides its dor.md lines: 1) "Flag: needs a real credential"; 2) "The item is closed". '
        + 'Definition of Ready lines judged: 1) "Has a Size": passed, because "Size is 3". '
        + 'Acceptance criteria judged, with whether each can become a scenario: 1) "The total shows": yes, because "A test can read it". No open questions',
      "judged the item at 2026-12-05T10:00:00.000Z: error",
    ]);
  });

  /** A record as a judge gives one: 4 dor.md lines and 7 acceptance criteria, each with a reason of 95 characters. */
  const judgedAt = (minute: number, over: Partial<ReadinessRecord> = {}): ReadinessRecord => ({
    checkedAt: new Date(Date.UTC(2026, 11, 1, 0, minute)), verdict: "failed",
    criteria: Array.from({ length: 4 }, (_, i) => ({ line: `Line ${i + 1}`, result: "failed", reason: "r".repeat(95) })),
    acceptanceCriteria: Array.from({ length: 7 }, (_, i) => ({ text: `Criterion ${i + 1}`, canBeScenario: true, reason: "r".repeat(95) })),
    openQuestions: [], ...over,
  });
  const readinessOf = async (id: string, whole?: string) => (await stageRecords(db.pool, id, {}, whole)).filter((r) => r.stage === "Readiness");
  const inFull = (r: RetroRecord) => r.detail!.includes("Definition of Ready lines judged");

  test("an item judged on many polls keeps its readiness checks within their limits, newest in full (#528)", async () => {
    const id = await item("Done", false);
    for (let i = 0; i < 400; i++) await saveReadinessRecord(db.pool, id, judgedAt(i * 5));
    const records = await readinessOf(id);
    const size = records.reduce((n, r) => n + retroPrompt("T", [r]).length - retroPrompt("T", [{ stage: "", record: "" }]).length, 0);
    assert.ok(size <= RETRO_READINESS_LIMIT + RETRO_READINESS_LIST_LIMIT + 1000, `the readiness checks take ${size} characters`);

    assert.equal(records[0].record, EARLIER_CHECKS);
    const short = records.slice(1).filter((r) => !inFull(r));
    const full = records.slice(1).filter(inFull);
    assert.ok(short.length > 0 && full.length > 1, `${short.length} short and ${full.length} in full`);
    const counted = 400 - short.length - full.length;
    const last = new Date(Date.UTC(2026, 11, 1, 0, (counted - 1) * 5)).toISOString();
    assert.equal(records[0].detail, `${counted} older checks from 2026-12-01T00:00:00.000Z to ${last}, only counted here to keep these records within their size: ${counted} x judged the item, failed`);
    // Every other check is listed by its number, oldest first, and only the newest ones are in full.
    assert.deepEqual(records.slice(1), [...short, ...full]);
    assert.deepEqual(records.slice(1).map((r) => r.record), Array.from({ length: 400 - counted }, (_, i) => `Readiness check ${counted + i + 1}`));
    assert.match(short[0].detail!, /^at 2026-12-.*Z: judged the item, failed\. The rest of this check was left out/);

    // The record asked for whole is in full, even one that's only counted otherwise, and the rest stay bounded.
    const withOld = await readinessOf(id, "Readiness check 3");
    const third = withOld.find((r) => r.record === "Readiness check 3");
    assert.ok(third?.whole && inFull(third));
    assert.ok(withOld.filter(inFull).length <= full.length);
    // A Retro that cited the count finds it again under the same name.
    assert.equal((await readinessOf(id, EARLIER_CHECKS))[0].whole, true);
  });

  test("records as short as can be still fill the limit before the records read whole run out (#528)", async () => {
    const id = await item("Done", false);
    const checks = RETRO_READINESS_READ + 5;
    for (let i = 0; i < checks; i++) await saveReadinessRecord(db.pool, id, judgedAt(i, { criteria: [], acceptanceCriteria: [] }));
    const full = (await readinessOf(id)).filter(inFull);
    assert.ok(full.length > 1 && full.length < RETRO_READINESS_READ, `${full.length} in full`);
    const first = (await readinessOf(id, "Readiness check 1")).find((r) => r.record === "Readiness check 1");
    assert.ok(first?.whole && inFull(first), "one older than those read is still read when asked for whole");
  });

  test("the newest readiness record is in full however long it is, and whatever calls came after it (#528)", async () => {
    const id = await item("Done", false);
    await saveReadinessRecord(db.pool, id, judgedAt(0));
    const long = "x".repeat(RETRO_READINESS_LIMIT);
    await saveReadinessRecord(db.pool, id, judgedAt(5, { verdict: "passed", openQuestions: [long] }));
    // Calls that left no record: failed judge calls, and splits that got no answer.
    for (const kind of ["judge", "split"]) {
      await db.pool.query(
        `insert into readiness_check (item_id, kind, model, tokens_in, tokens_out, cost_usd, ran_at, verdict, split)
         select $1, $2, 'haiku', 1, 0, 0, '2026-12-02T00:00:00Z'::timestamptz + n * interval '5 minutes', $3, $4 from generate_series(1, 300) n`,
        [id, kind, kind === "judge" ? { outcome: "error" } : null, kind === "split" ? { outcome: "no answer" } : null],
      );
    }
    const records = await readinessOf(id);
    const full = records.filter(inFull);
    assert.deepEqual(full.map((r) => r.record), ["Readiness check 2"]);
    assert.ok(full[0].detail!.includes(long));
    assert.ok(records.length < 300, `${records.length} records`);
    assert.match(records[0].detail!, /1 x judged the item, failed; \d+ x judged the item, error; \d+ x a split check, no answer$|1 x judged the item, failed; \d+ x a split check, no answer; \d+ x judged the item, error$/);
  });

  test("no text of a readiness check brings a credential into the Retro's prompt (#528)", async () => {
    const id = await item("Done", false);
    const token = `ghp_${"A1b2".repeat(9)}`;
    const held = `see:\n${token}`;
    await saveReadinessRecord(db.pool, id, judgedAt(0, {
      criteria: [{ line: `Line ${held}`, result: "failed", reason: `Why ${held}` }],
      acceptanceCriteria: [{ text: `Criterion ${held}`, canBeScenario: false, reason: `Because ${held}` }],
      openQuestions: [`Doubt ${held}`], otherFailures: [`Flag ${held}`],
    }));
    const spend = { model: "haiku", effort: "medium" as const, tokensIn: 1, tokensOut: 0, costUsd: 0 };
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 2, 0, minute));
    // A clip that fell inside a token would leave half of it, so one reason puts the token across the cut.
    const split = `${"y".repeat(540)} ${token}`;
    await recordReadinessCheck(db.pool, id, { ...spend, ranAt: at(1), verdict: { outcome: "failed", lines: [{ criterion: held, reason: held }], flags: [held] } });
    await recordReadinessCheck(db.pool, id, { ...spend, ranAt: at(2), verdict: { outcome: "failed", lines: [{ criterion: "L", reason: split }], flags: [] } });
    await recordReadinessCheck(db.pool, id, { ...spend, ranAt: at(3), verdict: { outcome: "passed" }, child: held });
    await recordReadinessCheck(db.pool, id, { ...spend, ranAt: at(4), kind: "split", split: { outcome: "proposed", children: [held] } });
    await recordReadinessCheck(db.pool, id, { ...spend, ranAt: at(5), kind: "split", split: { outcome: "rejected", reason: held } });
    for (const whole of [undefined, "Readiness check 3"]) {
      const records = await readinessOf(id, whole);
      assert.equal(records.length, 6);
      const prompt = retroPrompt("T", records);
      assert.ok(!prompt.includes("ghp_"), prompt.split("\n").find((l) => l.includes("ghp_")) ?? "");
      for (const kept of ["Line", "Why", "Criterion", "Because", "Doubt", "Flag"]) assert.ok(prompt.includes(`"${kept} see:\\n[removed]"`), kept);
    }
  });

  test("a split check's record gives what came of it, and a split call with no outcome isn't a lost verdict (#597)", async () => {
    const id = await item("Done", false);
    const long = "x".repeat(1000);
    const splits = [
      { outcome: "proposed", children: ["Export orders", 'Email the "export"'] }, { outcome: "rejected", reason: "it must have 2 to 4 children, not 1" },
      { outcome: "no split" }, { outcome: "no answer" }, null, { outcome: "proposed", children: [long, "B"] },
    ];
    for (const [i, split] of splits.entries()) {
      await db.pool.query(
        `insert into readiness_check (item_id, kind, model, tokens_in, tokens_out, cost_usd, ran_at, split)
         values ($1, 'split', 'opus', 1, 1, 0, $2, $3)`, [id, new Date(Date.UTC(2026, 11, 5, 9, i)), split],
      );
    }
    const records = (await stageRecords(db.pool, id)).filter((r) => r.stage === "Readiness");
    assert.deepEqual(records.slice(0, 5).map((r) => r.detail), [
      'asked the coding model at 2026-12-05T09:00:00.000Z: a split check that proposed 2 children: "Export orders", "Email the \\"export\\""',
      "asked the coding model at 2026-12-05T09:01:00.000Z: a split check whose proposal was rejected: it must have 2 to 4 children, not 1",
      "asked the coding model at 2026-12-05T09:02:00.000Z: a split check that proposed no split",
      "asked the coding model at 2026-12-05T09:03:00.000Z: a split check that got no answer",
      "asked the coding model at 2026-12-05T09:04:00.000Z: it rewrote a body, or was a split check from before the factory kept split outcomes (#597)",
    ]);
    // A long outcome is clipped, unless it's the record given whole (#1346).
    assert.ok(!records[5].detail?.includes(long));
    const whole = (await stageRecords(db.pool, id, {}, "Readiness check 6")).find((r) => r.whole);
    assert.ok(whole?.detail?.includes(long));
  });

  test("a Red attempt's record gives its wall time and test runs when it has them (#524)", async () => {
    const id = await item("Done", false);
    const run = (await db.pool.query<{ id: string }>("select id from run where item_id = $1", [id])).rows[0].id;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, tokens_in, tokens_out, cost_usd, started_at, wall_ms, test_runs) values
       ($1, 'red', 1, 'failed', 10, 2, 0.5, '2026-12-05T10:00:00Z', 1890000, 0), ($1, 'red', 2, 'passed', 10, 2, 0.5, '2026-12-05T11:00:00Z', 60000, 1),
       ($1, 'red', 3, 'passed', 10, 2, 0.5, '2026-12-05T12:00:00Z', null, null)`, [run]);
    const details = (await stageRecords(db.pool, id)).filter((r) => r.stage === "red").map((r) => /\$0\.5000(.*?)\./.exec(r.detail!.replace("31.5", "31,5"))![1]);
    assert.deepEqual(details, [", a wall time of 31,5 minutes, 0 test runs", ", a wall time of 1 minute, 1 test run", ""]);
  });

  test("closeRecord says who closed the item, how and when, from its latest close, and an open item has none (#879)", async () => {
    const id = await item("SignOff");
    assert.equal(await closeRecord(db.pool, id), null);
    await withTx(db.pool, (c) => transitionItem(c, id, "withdrawn", system, { closedBy: "maria", closeComment: 'Not "now"\nLater' }, { at }));
    assert.deepEqual(await closeRecord(db.pool, id), {
      stage: "Close", record: "Close record",
      detail: `withdrawn: the item went from SignOff to Abandoned at ${at.toISOString()}. Closed by a person, maria, with the comment "Not \\"now\\"\\nLater"`,
      close: { event: "withdrawn", from: "SignOff", to: "Abandoned", at, by: "person", login: "maria", comment: 'Not "now"\nLater' },
    });
    // Its detail clips a long comment, unless it's the record given whole (#1346).
    const long = "x".repeat(1000);
    const wordy = await item("SignOff");
    await withTx(db.pool, (c) => transitionItem(c, wordy, "withdrawn", system, { closedBy: "maria", closeComment: long }, { at }));
    const clipped = (await stageRecords(db.pool, wordy)).at(-1);
    assert.ok(clipped?.close && !clipped.whole && !clipped.detail?.includes(long));
    const whole = (await stageRecords(db.pool, wordy, {}, "Close record")).at(-1);
    assert.ok(whole?.whole && whole.detail?.includes(long));
    // Reopened, it isn't closed, and its next close is the one the record names.
    const later = (h: number) => new Date(at.getTime() + h * 3600_000);
    await withTx(db.pool, (c) => transitionItem(c, id, "reopened_signoff", system, {}, { at: later(1) }));
    assert.equal(await closeRecord(db.pool, id), null);
    await withTx(db.pool, (c) => transitionItem(c, id, "timed_out", system, {}, { at: later(2) }));
    const record = await closeRecord(db.pool, id);
    assert.deepEqual(record?.close, { event: "timed_out", from: "SignOff", to: "Abandoned", at: later(2), by: "factory" });
    assert.match(record?.detail ?? "", /The factory closed it$/);
    assert.deepEqual((await stageRecords(db.pool, id)).at(-1), record);
    // A person's override closes it by a person.
    await withTx(db.pool, (c) => overrideItem(c, id, "Done", { actor: "human", actorId: "owner" }, "shipped by hand", { at: later(3) }));
    assert.deepEqual((await closeRecord(db.pool, id))?.close, { event: "override", from: "Abandoned", to: "Done", at: later(3), by: "person" });
  });

  test("closeRecord never says a person closed an item whose issue a bot closed, and says the factory did for its own bot (#879)", async () => {
    // trusted_bot may be stored without "[bot]" (issue #79).
    const repo = (await db.pool.query<{ id: string }>(
      "insert into repo (host_adapter, url, trusted_bot) values ('github', 'https://github.com/acme/closed-by-bot', 'software-factory') returning id",
    )).rows[0].id;
    const closed = async (closedBy: string) => {
      const id = await item("SignOff");
      await db.pool.query("update run set repo_id = $2 where item_id = $1", [id, repo]);
      await withTx(db.pool, (c) => transitionItem(c, id, "withdrawn", system, { closedBy }, { at }));
      const r = await closeRecord(db.pool, id);
      return [r?.close?.by, r?.close?.login, r?.detail?.split(`${at.toISOString()}. `)[1]];
    };
    assert.deepEqual(await closed("Software-Factory[bot]"), ["factory", "Software-Factory[bot]", "The factory closed it, Software-Factory[bot]"]);
    assert.deepEqual(await closed("github-actions[bot]"), ["bot", "github-actions[bot]", "Closed by a bot, github-actions[bot]"]);
    // A person's account with the bot's bare name is a person's.
    assert.deepEqual(await closed("software-factory"), ["person", "software-factory", "Closed by a person, software-factory"]);
  });

  test("stageRecords lists each feature change request between the attempts around it, with its files (PBI 917)", async () => {
    const id = await item("Done", false);
    const run = (await db.pool.query<{ id: string }>("select id from run where item_id = $1", [id])).rows[0].id;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at) values
       ($1, 'specify', 1, 'passed', '2026-12-05T08:00:00Z'), ($1, 'green', 1, 'passed', '2026-12-05T09:00:00Z'),
       ($1, 'green', 2, 'passed', '2026-12-05T11:00:00Z')`, [run],
    );
    const files = [{ path: "features/checkout.feature", reason: "It checks the wrong total.", before: "Then a total", after: "Then a total in euros" }];
    await db.pool.query(
      "insert into event (actor, actor_id, item_id, kind, payload, at) values ('agent', $2, $1, 'transition', $3, '2026-12-05T10:00:00Z')",
      [id, run, { from: "InProgress", to: "FeatureChangeRequest", event: "feature_change_requested", featureChange: files }],
    );
    const records = await stageRecords(db.pool, id);
    assert.deepEqual(records.map((r) => r.record), [
      "specify attempt 1 transcript", "green attempt 1 transcript", "Feature change request 1", "green attempt 2 transcript",
    ]);
    const change = records[2];
    assert.equal(change.stage, "Feature change");
    for (const s of ["2026-12-05T10:00:00.000Z", "features/checkout.feature", "It checks the wrong total.", "Then a total in euros"]) {
      assert.ok(change.detail?.includes(s), s);
    }
  });

  test("a feature change request's changed line far down a long file reaches the prompt whole (#938)", async () => {
    const id = await item("Done", false);
    const run = (await db.pool.query<{ id: string }>("select id from run where item_id = $1", [id])).rows[0].id;
    const file = (changed: (n: number) => string | undefined) => Array.from({ length: 167 }, (_, i) => `${changed(i + 1) ?? `      And step ${i + 1} of the file`}\n`).join("");
    const step = '      Then the slot holds "L", and not "M"';
    const before = file(() => undefined);
    const ask = async (at: string, after: string) => db.pool.query(
      "insert into event (actor, actor_id, item_id, kind, payload, at) values ('agent', $2, $1, 'transition', $3, $4)",
      [id, run, { event: "feature_change_requested", featureChange: [{ path: "features/slot.feature", reason: "Drop M.", before, after }] }, at],
    );
    await ask("2026-12-05T10:00:00Z", file((n) => (n === 140 ? step : undefined)));
    await ask("2026-12-05T11:00:00Z", file((n) => `      And new step ${n} of the file`));
    const [one, all] = (await stageRecords(db.pool, id)).filter((r) => r.stage === "Feature change");
    const lines = retroPrompt("Slots", [one]).split("\n");
    assert.ok(lines.includes(`    +${step}`), lines.join("\n"));
    assert.ok(lines.includes("    -      And step 140 of the file") && lines.includes("           And step 139 of the file"), lines.join("\n"));
    assert.ok(!one.detail!.includes("step 1 of the file"), one.detail!);
    assert.ok(all.detail!.length < 6_000 && /\d+ more lines of the change aren't shown\./.test(all.detail!), all.detail!);
    const whole = (await stageRecords(db.pool, id, {}, "Feature change request 2")).find((r) => r.whole);
    assert.ok(whole?.detail?.includes("And step 167 of the file") && whole.detail.includes("And new step 167 of the file"));
  });

  test("a feature change request's record says whether the owner approved it, turned it down, or hasn't decided (PBI 917)", async () => {
    const id = await item("Done", false);
    const run = (await db.pool.query<{ id: string }>("select id from run where item_id = $1", [id])).rows[0].id;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at) values
       ($1, 'specify', 1, 'passed', '2026-12-05T08:00:00Z'), ($1, 'specify', 2, 'passed', '2026-12-05T11:00:00Z')`, [run],
    );
    const files = [{ path: "features/checkout.feature", reason: "Drop item M.", before: "Then the slot holds L and M", after: "Then the slot holds L" }];
    const event = (at: string, kind: string, payload: object) => db.pool.query(
      `insert into event (actor, actor_id, item_id, kind, payload, at) values ('${kind === "decision" ? "human" : "agent"}', $2, $1, $3, $4, $5)`,
      [id, run, kind, payload, at],
    );
    const request = { from: "InProgress", to: "FeatureChangeRequest", event: "feature_change_requested", featureChange: files };
    await event("2026-12-05T09:00:00Z", "transition", request);
    await event("2026-12-05T09:30:00Z", "decision", { about: "feature_change", kind: "changes", via: "web", text: "Keep M, it is right." });
    await event("2026-12-05T10:00:00Z", "transition", request);
    await event("2026-12-05T10:30:00Z", "decision", { about: "feature_change", kind: "approve", via: "web", text: "Fine." });
    await event("2026-12-05T12:00:00Z", "transition", request);
    const changes = (await stageRecords(db.pool, id)).filter((r) => r.stage === "Feature change").map((r) => r.detail ?? "");
    assert.equal(changes.length, 3);
    assert.ok(changes[0].includes("turned it down at 2026-12-05T09:30:00.000Z") && changes[0].includes("Keep M, it is right."), changes[0]);
    assert.ok(changes[1].includes("approved it at 2026-12-05T10:30:00.000Z"), changes[1]);
    assert.ok(changes[2].includes("hasn't decided"), changes[2]);
  });

  test("stageRecords gives each attempt its own stored transcript's digest, and says when none was stored (#1052)", async () => {
    const id = await item("Done", false);
    const run = (await db.pool.query<{ id: string }>("select id from run where item_id = $1", [id])).rows[0].id;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at, transcript_ref) values
       ($1, 'green', 1, 'passed', '2026-12-05T08:00:00Z', '2026-12-05T08:30:00Z', 'transcripts/r/green-1.jsonl'),
       ($1, 'green', 2, 'passed', '2026-12-05T09:00:00Z', '2026-12-05T09:30:00Z', 'transcripts/r/green-2.jsonl'),
       ($1, 'green', 3, 'passed', '2026-12-05T10:00:00Z', '2026-12-05T10:30:00Z', null)`, [run],
    );
    const line = JSON.stringify({ type: "assistant", timestamp: "2026-12-05T08:10:00Z", message: { id: "m", content: [{ type: "tool_use", id: "t", name: "Bash", input: { command: "npm test" } }] } });
    const records = await stageRecords(db.pool, id, { transcript: async (ref) => (ref === "transcripts/r/green-1.jsonl" ? line : null) });
    assert.deepEqual(records[0].digest, [{ kind: "tool call", text: "npm test", at: "2026-12-05T08:10:00.000Z" }]);
    assert.doesNotMatch(records[0].detail ?? "", /No transcript was stored/);
    for (const r of records.slice(1)) {
      assert.equal(r.digest, undefined);
      assert.match(r.detail ?? "", /No transcript was stored/);
    }
  });

  test("stageRecords gives the one record it's asked for whole, its message and every digest entry uncut (#1346)", async () => {
    const id = await item("Done", false);
    const run = (await db.pool.query<{ id: string }>("select id from run where item_id = $1", [id])).rows[0].id;
    const message = `${"m".repeat(5000)}END`;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, message, transcript_ref) values
       ($1, 'green', 1, 'passed', '2026-12-05T08:00:00Z', $2, 'a'), ($1, 'self-review', 1, 'passed', '2026-12-05T09:00:00Z', $2, 'b')`, [run, message],
    );
    const long = JSON.stringify({
      type: "assistant", message: { content: Array.from({ length: 100 }, () => ({ type: "text", text: "t".repeat(3000) })) },
    });
    const sources = { transcript: async () => long };
    const by = async (whole?: string) => new Map((await stageRecords(db.pool, id, sources, whole)).map((r) => [r.record, r]));
    const clipped = await by();
    for (const r of clipped.values()) assert.ok(!r.whole && !r.detail?.includes(message), r.record);
    const green = await by("green attempt 1 transcript");
    const cited = green.get("green attempt 1 transcript")!;
    assert.ok(cited.whole && cited.detail?.includes(message));
    assert.deepEqual([cited.digest?.length, cited.digest?.[50].text.length], [100, 3000]);
    const other = green.get("self-review attempt 1 transcript")!;
    assert.ok(!other.whole && other.digest!.length === 0, "the whole one took all the digests may hold between them");
    assert.match(other.detail ?? "", /leaves out 100 entries/);
    const findings = (await by("self-review round 1 findings")).get("self-review round 1 findings")!;
    assert.deepEqual([findings.whole, findings.detail], [true, message]);

    // A later run puts "Run 1" before the names the Retro read, and the name it cites still finds its record.
    await db.pool.query(
      `with r as (insert into run (item_id, run_number, config_sha, sop_version, scenarios_sha) values ($1, 2, 'c', 'default@1', 's') returning id)
       insert into stage_run (run_id, stage_id, attempt, status, started_at) select id, 'green', 1, 'passed', '2026-12-06T08:00:00Z' from r`, [id],
    );
    assert.ok((await by("green attempt 1 transcript")).get("Run 1 green attempt 1 transcript")?.whole);
  });

  test("a token after an escaped line break in a PR review's JSON finding doesn't reach the prompt (#1803)", async () => {
    const id = await item("Done", false);
    const run = (await db.pool.query<{ id: string }>("select id from run where item_id = $1", [id])).rows[0].id;
    const finding = { path: "README.md", line: 3, finding: `The example holds a real token:\nghp_${"Q".repeat(36)}\nTake it out.` };
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, message)
       values ($1, 'pr-review', 1, 'passed', '2026-12-05T08:00:00Z', $2)`, [run, `${JSON.stringify(finding)}\nOPEN: 1`],
    );
    const records = await stageRecords(db.pool, id);
    assert.doesNotMatch(retroPrompt("T", records), /ghp_|QQ/);
    for (const name of ["pr-review attempt 1 transcript", "pr-review round 1 findings"]) {
      assert.ok(records.find((r) => r.record === name)?.detail?.includes("real token:\\n[removed]\\nTake it out."), name);
    }
  });

  test("an opaque credential after an escaped tab in its header doesn't reach the prompt, from a record or a digest (#1803)", async () => {
    const id = await item("Done", false);
    const run = (await db.pool.query<{ id: string }>("select id from run where item_id = $1", [id])).rows[0].id;
    const message = `${JSON.stringify({ path: "README.md", line: 3, finding: "It shows Authorization:\tBasic\tUVFRUVFRUVE= and Bearer\tQQQQQQQQQQQQ here." })}\nOPEN: 1`;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, message, transcript_ref)
       values ($1, 'pr-review', 1, 'passed', '2026-12-05T08:00:00Z', $2, 't')`, [run, message],
    );
    await db.pool.query(
      `insert into question (item_id, kind, body, asked_at, answer, answered_at)
       values ($1, 'needs_input', $2, '2026-12-05T09:00:00Z', $2, '2026-12-05T09:30:00Z')`, [id, message],
    );
    const content = [{ type: "text", text: message }, { type: "tool_use", name: "Bash", input: { command: `curl -d '${message}'` } }];
    const records = await stageRecords(db.pool, id, { transcript: async () => JSON.stringify({ type: "assistant", message: { content } }) });
    assert.doesNotMatch(retroPrompt("T", records), /UVFR|QQ/);
    for (const name of ["pr-review attempt 1 transcript", "pr-review round 1 findings", "Question 1"]) {
      assert.ok(records.find((r) => r.record === name)?.detail?.includes("Authorization:\\tBasic\\t[removed] and Bearer\\t[removed] here."), name);
    }
  });

  test("no last message, answer or feature change request brings a credential into the Retro's prompt, whole or cut (#1803)", async () => {
    const id = await item("Done", false);
    const run = (await db.pool.query<{ id: string }>("select id from run where item_id = $1", [id])).rows[0].id;
    const token = (c: string) => `ghp_${c.repeat(36)}`;
    // One token stands early, and another lies across the cut at 600 characters, or at 300 for a reason and a decision.
    const held = (max: number) => `see:\n${token("A")} ${"y".repeat(max - 26)} ${token("B")} end`;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, message)
       values ($1, 'pr-review', 1, 'passed', '2026-12-05T08:00:00Z', $2)`, [run, held(600)],
    );
    await db.pool.query(
      `insert into question (item_id, kind, body, asked_at, answer, answered_at)
       values ($1, 'needs_input', $2, '2026-12-05T09:00:00Z', $2, '2026-12-05T09:30:00Z')`, [id, held(600)],
    );
    // The line's only change is its token, and it still shows as changed.
    const file = { path: "features/a.feature", reason: held(300), before: `Given ${token("A")}\n`, after: `Given ${token("B")}\n` };
    const event = (at: string, kind: string, payload: object) => db.pool.query(
      "insert into event (actor, actor_id, item_id, kind, payload, at) values ('agent', $2, $1, $3, $4, $5)", [id, run, kind, payload, at],
    );
    await event("2026-12-05T10:00:00Z", "transition", { event: "feature_change_requested", featureChange: [file] });
    await event("2026-12-05T10:30:00Z", "decision", { about: "feature_change", kind: "approve", text: held(300) });
    const names = ["pr-review attempt 1 transcript", "pr-review round 1 findings", "Question 1", "Feature change request 1"];
    for (const whole of [undefined, ...names]) {
      const records = await stageRecords(db.pool, id, {}, whole);
      const prompt = retroPrompt("T", records);
      assert.ok(!prompt.includes("ghp_"), prompt.split("\n").find((l) => l.includes("ghp_")) ?? "");
      for (const name of names) assert.ok(records.find((r) => r.record === name)?.detail?.includes("see:\n[removed]"), name);
      if (!whole) assert.ok(prompt.includes("    -Given [removed]\n    +Given [removed]\n"), prompt);
    }
  });

  test("stageRecords lists the commits the branch gained between two attempts, and names each base merge (#1052)", async () => {
    const id = await item("Done", false);
    const run = (await db.pool.query<{ id: string }>("update run set branch = 'factory/pbi-9-r1' where item_id = $1 returning id", [id])).rows[0].id;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at) values
       ($1, 'self-review', 1, 'passed', '2026-12-05T09:00:00Z', '2026-12-05T09:30:00Z'),
       ($1, 'self-review', 2, 'passed', '2026-12-05T10:30:00Z', '2026-12-05T11:00:00Z')`, [run],
    );
    const asked: string[] = [];
    const records = await stageRecords(db.pool, id, {
      branchCommits: async (itemId, branch) => {
        asked.push(`${itemId} ${branch}`);
        return [
          { sha: "a".repeat(40), subject: "Write it", at: new Date("2026-12-05T09:20:00Z"), mergedBase: false },
          { sha: "b".repeat(40), subject: "Merge branch 'main'", at: new Date("2026-12-05T10:00:00Z"), mergedBase: true },
          { sha: "c".repeat(40), subject: "Fix rounding", at: new Date("2026-12-05T10:10:00Z"), mergedBase: false },
        ];
      },
    });
    assert.deepEqual(asked, [`${id} factory/pbi-9-r1`]);
    assert.deepEqual(records.map((r) => r.record), ["self-review attempt 1 transcript", "Commits before self-review attempt 2", "self-review attempt 2 transcript"]);
    assert.deepEqual(records[1].commits, [
      { sha: "b".repeat(40), subject: "Merge branch 'main'", mergedBase: true },
      { sha: "c".repeat(40), subject: "Fix rounding", mergedBase: false },
    ]);
    assert.match(records[1].detail ?? "", /bbbbbbb "Merge branch 'main'", a base merge/);
    assert.match(records[1].detail ?? "", /ccccccc "Fix rounding"(;|$)/);
  });

  test("retroSources reads the branch's commits in the item's repo, and the transcripts from the blob store (#1052)", async () => {
    const id = await item("Done");
    await db.pool.query("update item set repo = 'acme/shop' where id = $1", [id]);
    await db.pool.query("update run set branch = 'factory/pbi-9-r1' where item_id = $1", [id]);
    const asked: string[] = [];
    const sources = retroSources({ pool: db.pool, readBlob: async (ref) => `blob ${ref}`, branchCommits: async (repo, branch) => { asked.push(`${repo} ${branch}`); return []; } });
    assert.deepEqual(await sources.branchCommits!(id, "factory/pbi-9-r1"), []);
    assert.equal(await sources.branchCommits!(id, "factory/other"), null);
    assert.deepEqual(asked, ["acme/shop factory/pbi-9-r1"]);
    assert.equal(await sources.transcript!("transcripts/x"), "blob transcripts/x");
  });

  test("stageRecords throws when the branch's commits can't be read, so the Retro sends nothing and is tried again (#1052)", async () => {
    const id = await item("Done");
    await db.pool.query("update run set branch = 'factory/pbi-9-r1' where item_id = $1", [id]);
    await assert.rejects(stageRecords(db.pool, id, { branchCommits: async () => { throw new Error("rate limited"); } }), /rate limited/);
  });

  test("stageRecords says the commits are unknown when neither the branch nor a PR lists them, and still lists every attempt (#1052)", async () => {
    const id = await item("Done", false);
    const run = (await db.pool.query<{ id: string }>("update run set branch = 'factory/pbi-9-r1' where item_id = $1 returning id", [id])).rows[0].id;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at) values
       ($1, 'self-review', 1, 'passed', '2026-12-05T09:00:00Z', '2026-12-05T09:30:00Z'),
       ($1, 'self-review', 2, 'passed', '2026-12-05T10:30:00Z', '2026-12-05T11:00:00Z'),
       ($1, 'self-review', 3, 'passed', '2026-12-05T11:30:00Z', '2026-12-05T12:00:00Z')`, [run],
    );
    const records = await stageRecords(db.pool, id, { branchCommits: async () => null });
    assert.deepEqual(records.map((r) => r.record), [
      "self-review attempt 1 transcript", "Commits of factory/pbi-9-r1", "self-review attempt 2 transcript", "self-review attempt 3 transcript",
    ]);
    assert.match(records[1].detail ?? "", /couldn't be read/);
    assert.match(records[1].detail ?? "", /unknown, not none/);
  });

  test("stageRecords throws when a stored transcript can't be read, instead of saying none was stored (#1052)", async () => {
    const id = await item("Done");
    await db.pool.query("update stage_run set transcript_ref = 'transcripts/r/green-1.jsonl' where run_id in (select id from run where item_id = $1)", [id]);
    const busy = Object.assign(new Error("Server busy"), { statusCode: 503 });
    await assert.rejects(stageRecords(db.pool, id, { transcript: async () => { throw busy; } }), /Server busy/);
  });

  test("retroSources reads a run's commits from its PR, since GitHub deletes a merged branch (#1052)", async () => {
    const id = await item("Done");
    await db.pool.query("update item set repo = 'acme/shop' where id = $1", [id]);
    await db.pool.query("update run set branch = 'factory/pbi-9-r1', pr_number = 44 where item_id = $1", [id]);
    const asked: unknown[] = [];
    const sources = retroSources({ pool: db.pool, readBlob: async () => null, branchCommits: async (repo, branch, pr) => { asked.push([repo, branch, pr]); return null; } });
    assert.equal(await sources.branchCommits!(id, "factory/pbi-9-r1"), null);
    assert.deepEqual(asked, [["acme/shop", "factory/pbi-9-r1", 44]]);
  });

  test("stageRecords lists each review round's findings after its attempt, from the message it ended with (PBI 917)", async () => {
    const id = await item("Done", false);
    const run = (await db.pool.query<{ id: string }>("select id from run where item_id = $1", [id])).rows[0].id;
    await db.pool.query(
      `insert into stage_run (run_id, stage_id, attempt, status, started_at, message) values
       ($1, 'pr-review', 1, 'passed', '2026-12-05T08:00:00Z', 'Finding 1: src/cart.ts leaves the total unrounded.'),
       ($1, 'address', 1, 'passed', '2026-12-05T09:00:00Z', 'Rounded it.'), ($1, 'pr-review', 2, 'passed', '2026-12-05T10:00:00Z', null)`, [run],
    );
    const records = await stageRecords(db.pool, id);
    assert.deepEqual(records.map((r) => r.record), [
      "pr-review attempt 1 transcript", "pr-review round 1 findings", "address attempt 1 transcript", "pr-review attempt 2 transcript",
    ]);
    assert.deepEqual(records[1], { stage: "pr-review", record: "pr-review round 1 findings", detail: "Finding 1: src/cart.ts leaves the total unrounded." });
  });

  test("each Retro in a sweep is timed by its own call, not the sweep's start", async () => {
    const a = await item("Accepted");
    const b = await item("Accepted");
    await close(a);
    await close(b);
    let clock = at;
    let calls = 0;
    await runDueRetros({
      pool: db.pool, model: "m", now: () => clock, records: async () => given,
      agent: async () => {
        calls++;
        clock = new Date(clock.getTime() + 10 * 60_000);
        return result({ ok: false, text: "API Error" });
      },
    });
    assert.equal(calls, 2);
    const ranAts = [...(await retroCalls(db.pool, a)), ...(await retroCalls(db.pool, b))].map((c) => c.ranAt.toISOString()).sort();
    assert.deepEqual(ranAts, ["2026-12-05T12:00:00.000Z", "2026-12-05T12:10:00.000Z"]);
    const dues = [(await retroWaiting(db.pool, a))!.dueAt, (await retroWaiting(db.pool, b))!.dueAt].map((d) => d.toISOString()).sort();
    assert.deepEqual(dues, [
      new Date(at.getTime() + 10 * 60_000 + RETRY_BASE_MS).toISOString(),
      new Date(at.getTime() + 20 * 60_000 + RETRY_BASE_MS).toISOString(),
    ]);
  });

  test("a Retro is given up after MAX_TRIES failed or unreadable calls, usage limits not counted", async () => {
    const id = await item("Accepted");
    await close(id);
    let clock = at;
    const sweep = (r: AgentResult) => runDueRetros({ pool: db.pool, model: "m", now: () => clock, records: async () => given, agent: async () => r });
    const limit = result({ ok: false, text: "limit", limit: { resetsAt: at.getTime() / 1000 } });
    await sweep(limit);
    for (let i = 0; i < MAX_TRIES; i++) {
      assert.ok(await retroWaiting(db.pool, id), `waiting before miss ${i + 1}`);
      clock = (await retroWaiting(db.pool, id))!.dueAt;
      await sweep(i % 2 ? result({ text: "I am not sure" }) : result({ ok: false, text: "API Error" }));
    }
    assert.equal(await retroWaiting(db.pool, id), null);
    assert.equal((await retrosOf(db.pool, id)).length, 0);
    assert.equal((await retroCalls(db.pool, id)).length, MAX_TRIES + 1);
    clock = new Date(clock.getTime() + 30 * 24 * 3600_000);
    await sweep(result({}));
    assert.equal((await retroCalls(db.pool, id)).length, MAX_TRIES + 1);
    // A reopen and a new close queue a new Retro.
    await withTx(db.pool, (c) => overrideItem(c, id, "Accepted", system, "reverted"));
    await close(id);
    assert.equal((await retroWaiting(db.pool, id))?.tries, 0);
  });
});
