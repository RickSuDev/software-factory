// Step definitions for features/pbi-1249-merge-check-log-with-nul-sends-back.feature: a merge check whose log holds a
// NUL character still sends the item back to Queued at green.
//
// The scenarios run on #1073's merge check harness (features/steps/pbi-1073.steps.ts), whose hooks also run for
// @pbi-1249: PBI 89's control plane on PBI 4's test database, its fake board and fake repo host, and PBI 12's poller.
// Its Givens set up the merge check, and its check steps write the check's output through `decodeLogMarkers`, so
// "[NUL]" in a step's text is one NUL character (U+0000) in the check's log and "[U+FFFD]" is one replacement character.
//
// The contract these steps read:
// - Green's finding is the one the cell API's context hands Green on the item's next claim: the findings of the item's
//   newest `changes_requested` transition whose cause is `merge_check_failed` (src/control/cell-api.ts). Its first
//   finding is the merge check's.
// - "The factory's store refuses the send-back of item N once": Postgres refuses each `changes_requested` transition of
//   the item while the scenario's next poll runs, through a trigger on `event`, and stores it again from the poll after.
// - "No second merge of the pair": the factory never asked GitHub to merge the PR's head into the base's tip again
//   (`mergeIntoBranch`) after the Background's push.
import { After, AfterStep, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { long, need } from "./pbi-8.steps.ts";
import { ctx as pollCtx, polled } from "./pbi-12.steps.ts";

const NUL = "\u0000";
const REFUSAL = "pbi1249_refuse_send_back";

/** A step's text with "[NUL]" as U+0000 and "[U+FFFD]" as U+FFFD, as the feature's description says. */
export function decodeLogMarkers(text: string): string {
  return text.replaceAll("[NUL]", NUL).replaceAll("[U+FFFD]", "�");
}

/** A text with each NUL shown, for an assertion's message. */
const shown = (text: string) => JSON.stringify(text);

async function itemId(world: object, n: number): Promise<string> {
  const c = pollCtx(world);
  const r = await need().pool.query<{ id: string }>("select id from item where source_id = $1 and external_id = $2", [c.sourceId, String(n)]);
  assert.ok(r.rows[0], `the factory holds no item ${n}`);
  return r.rows[0].id;
}

/** Green's finding for item `n` naming the merge check, as the cell API's context hands it to Green on the next claim. */
async function greenFinding(world: object, n: number): Promise<string> {
  polled(pollCtx(world));
  const r = await need().pool.query<{ findings: unknown }>(
    `select e.payload->'findings' as findings from event e
     where e.item_id = $1 and e.kind = 'transition' and e.payload->>'event' = 'changes_requested'
       and e.payload->'cause'->>'kind' = 'merge_check_failed'
     order by e.at desc limit 1`,
    [await itemId(world, n)],
  );
  const findings = r.rows[0]?.findings;
  assert.ok(Array.isArray(findings) && typeof findings[0] === "string", `the factory stored no merge check finding for Green for item ${n}`);
  return findings[0] as string;
}

Then(/^the item's run goes next to the (\S+) stage$/, long, async function (stage: string) {
  const c = pollCtx(this);
  polled(c);
  const r = await need().pool.query<{ next_stage: string | null }>(
    `select r.next_stage from run r join item i on i.id = r.item_id
     where i.source_id = $1 and i.external_id = $2 order by r.run_number desc limit 1`,
    [c.sourceId, c.extIds[0]],
  );
  assert.ok(r.rows[0], `item ${c.extIds[0]} has no run`);
  assert.equal(r.rows[0].next_stage, stage, `the item's run goes next to ${r.rows[0].next_stage}`);
});

Then("Green's finding for item {int} names the check {string} and commit {string}", long, async function (n: number, check: string, sha: string) {
  const f = await greenFinding(this, n);
  assert.ok(f.includes(`"${check}"`), `Green's finding doesn't name the check "${check}": ${shown(f)}`);
  assert.ok(f.includes(sha), `Green's finding doesn't name commit ${sha}: ${shown(f)}`);
});

Then("Green's finding for item {int} holds the output {string}", long, async function (n: number, output: string) {
  const f = await greenFinding(this, n);
  const want = decodeLogMarkers(output);
  assert.ok(f.includes(want), `Green's finding doesn't hold the output ${shown(want)}: ${shown(f)}`);
});

Then("Green's finding for item {int} holds no NUL character", long, async function (n: number) {
  const f = await greenFinding(this, n);
  assert.ok(!f.includes(NUL), `Green's finding holds a NUL character: ${shown(f)}`);
});

Then("the factory made no second merge of {string} into {string}", function (head: string, base: string) {
  polled(pollCtx(this));
  const calls = (this as { pbi1073?: { calls: { name: string; args: unknown[] }[] } }).pbi1073?.calls ?? [];
  const merges = calls.filter((x) => {
    if (x.name !== "mergeIntoBranch") return false;
    const p = x.args[0] as { headSha?: string; baseSha?: string };
    return p.headSha === head && p.baseSha === base;
  });
  assert.equal(merges.length, 0, `the factory had GitHub merge ${head} into ${base} again ${merges.length} time(s)`);
});

// ---- the store refusing the send-back for one poll ----

type Refusal = { polls: number };
const refusal = (world: object) => world as { pbi1249Refusal?: Refusal };

async function dropRefusal(): Promise<void> {
  const pool = need().pool;
  await pool.query(`drop trigger if exists ${REFUSAL} on event`);
  await pool.query(`drop function if exists ${REFUSAL}()`);
}

Given("the factory's store refuses the send-back of item {int} once", long, async function (n: number) {
  const id = await itemId(this, n);
  const pool = need().pool;
  await dropRefusal();
  await pool.query(`create function ${REFUSAL}() returns trigger language plpgsql as $$
    begin
      if new.item_id = '${id}' and new.kind = 'transition' and new.payload->>'event' = 'changes_requested' then
        raise exception 'the store refuses the send-back of item ${n} for this poll';
      end if;
      return new;
    end $$`);
  await pool.query(`create trigger ${REFUSAL} before insert on event for each row execute function ${REFUSAL}()`);
  refusal(this).pbi1249Refusal = { polls: pollCtx(this).polls };
});

// The refusal holds for one poll: once a step has run a poll since it was set, the store takes the send-back again.
AfterStep({ tags: "@pbi-1249", ...long }, async function () {
  const r = refusal(this).pbi1249Refusal;
  if (!r || pollCtx(this).polls === r.polls) return;
  refusal(this).pbi1249Refusal = undefined;
  await dropRefusal();
});

After({ tags: "@pbi-1249", ...long }, async function () {
  if (refusal(this).pbi1249Refusal === undefined) return;
  refusal(this).pbi1249Refusal = undefined;
  await dropRefusal();
});
