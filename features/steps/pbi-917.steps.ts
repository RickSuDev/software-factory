// Step definitions for features/pbi-917-retro-skips-problems-a-later-stage-fixed.feature.
//
// Every scenario runs PBI 451's close path and Retro sweep, with PBI 452's filing sweep after it, against PBI 451's fake
// board and scripted Retro agent and PBI 452's fake repos. Their steps are reused: the factory's own repo and opt-in
// label, the `retro` labels, a PBI whose run has records, open issues and what covers them, the Retro agent's
// improvements, Human Review, closing as Done and as Not Done, PBI 710's "the worker sweeps Retros", and what was filed
// and commented on.
//
// The contract these steps read:
// - The records a Retro is given are the worker's: stageRecords(pool, itemId) (src/control/retro.ts), read from the
//   database, not the scenario's table. The table seeds the database: each row of a stage the SOP runs is a stage
//   attempt (PBI 451's ranStages), and a "Feature change" row is no stage attempt but a feature change request the
//   run made, run.feature_change, with the `feature_change_requested` transition the cell's request writes. Where a
//   scenario's order matters, each row of the table happened an hour after the one before it: a stage attempt started
//   then, and a feature change request was made then.
// - A record "named" X in the Retro's prompt is one whose name matches X without regard to case, or to hyphens and
//   spaces, so the stage `pr-review` is "PR Review". The Retro agent cites each record by the name its call gave the
//   matching one, so a reply citing "Green attempt 1 transcript" cites the record its call listed for it. One record
//   is listed after another when it comes later in the prompt.
// - "The feature change rewrote a scenario that Specify attempt 1 wrote" is the run's feature change request for the
//   feature file Specify wrote, the scenario before and after. "The address round changed the code that PR Review round
//   1 flagged" is PR Review's attempt ending with that finding, and the address attempt ending saying it changed that
//   code. "Green attempt 2 fixed the code whose tests failed in CI" is Green's first attempt sent back with a CI failure,
//   and its second ending saying it fixed them. "Green attempt 1 wrote the line" and "the address round changed that
//   line" are those attempts' last messages saying so.
// - The Retro's prompt "asks" a thing when one of its sentences (ended by a full stop, or by a line's end) says it in
//   these words:
//   - to list only problems the run's merged result still has: "only", "problem", "merged result" and "still has".
//   - to leave out any problem a later record shows fixed: "leave out", "later record" and "fixed".
//   - to still list a process problem, such as a stage that cost a retry: "still", "process", "retry" and "fixed".
//   The prompt read is the one the first Retro call was given.
// - The merged diff of an item is deps.mergedDiff(itemId) (src/control/retro-filing.ts): a unified diff of what its PR
//   put on `main`, here one file section per file a scenario names, adding each line it names. An improvement row's
//   `part` cell is the improvement's `part` in the Retro's reply, the path it is about.
// - A retro PBI or comment "names the file" F when its body holds F. It "quotes the line" L from the merged diff when a
//   line of its body inside a fenced code block, or a "> " quote line, is L once a leading diff mark ("+" or a space)
//   and the space around it are dropped. It "doesn't quote" L when its body doesn't hold L anywhere.
import { Before, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { stageRecords, type RetroRecord } from "../../src/control/retro.ts";
import { ctx as retroCtx, item, now, type Row } from "./pbi-451.steps.ts";
import { ctx as filingCtx, filedIn, that } from "./pbi-452.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

const HOUR_MS = 3600_000;

type Ctx = {
  /** The records the last Retro call was given, as the worker reads them. */
  given: RetroRecord[];
  /** Each item's merged diff: file to the lines it adds, in order. */
  diffs: Map<string, Map<string, string[]>>;
  /** #938: the files each item's merged diff adds as new ones: file to all its lines. */
  newFiles: Map<string, Map<string, string[]>>;
};

export function ctx(world: object): Ctx {
  const w = world as { pbi917?: Ctx };
  if (!w.pbi917) {
    const c: Ctx = { given: [], diffs: new Map(), newFiles: new Map() };
    w.pbi917 = c;
    const retro = retroCtx(world);
    retro.recordsOf = async (itemId) => {
      c.given = await stageRecords(need().pool, itemId);
      return c.given;
    };
    retro.cite = (row: Row) => {
      if (!row.record) return row;
      const hit = c.given.find((r) => norm(r.record) === norm(row.record));
      return hit ? { ...row, record: hit.record } : row;
    };
    filingCtx(world).mergedDiff = async (itemId) => {
      const files = c.diffs.get(itemId);
      const added = c.newFiles.get(itemId);
      return files || added ? newFileDiff(added ?? new Map()) + unifiedDiff(files ?? new Map()) : null;
    };
  }
  return w.pbi917;
}

const pool = () => need().pool;

// Every scenario reads the Retro's records as the worker does, and cites them by the names its call was given.
Before({ tags: "@pbi-917" }, function () {
  ctx(this);
});

/** A record's or a stage's name, matched without regard to case, hyphens or spaces. */
const norm = (s: string) => s.toLowerCase().replace(/[-\s]+/g, " ").trim();

/** The unified diff that adds each of `files`' lines after a line already there. */
function unifiedDiff(files: Map<string, string[]>): string {
  return [...files].flatMap(([path, lines]) => [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,1 +1,${lines.length + 1} @@`,
    " // kept as it was",
    ...lines.map((l) => `+${l}`),
  ]).map((l) => `${l}\n`).join("");
}

/** #938: the unified diff that adds each of `files` as a new file, as GitHub answers one. */
function newFileDiff(files: Map<string, string[]>): string {
  return [...files].flatMap(([path, lines]) => [
    `diff --git a/${path} b/${path}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${path}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((l) => `+${l}`),
  ]).map((l) => `${l}\n`).join("");
}

/** The scenario's latest item, which a step naming no item is about. */
function latest(world: object): { title: string; id: string } {
  const items = [...retroCtx(world).items];
  assert.ok(items.length > 0, "no PBI was added before");
  const [title, { id }] = items[items.length - 1];
  return { title, id };
}

/** The item's stage attempt of `stage`, attempt `attempt`, in its latest run. */
async function attemptOf(itemId: string, stage: string, attempt: number): Promise<string> {
  const r = await pool().query<{ id: string }>(
    `select s.id from stage_run s join run u on u.id = s.run_id where u.item_id = $1 and s.stage_id = $2 and s.attempt = $3
     order by u.run_number desc limit 1`, [itemId, stage, attempt],
  );
  assert.ok(r.rows[0], `the item ran no ${stage} attempt ${attempt}`);
  return r.rows[0].id;
}

async function endsSaying(itemId: string, stage: string, attempt: number, message: string): Promise<void> {
  await pool().query("update stage_run set message = $2 where id = $1", [await attemptOf(itemId, stage, attempt), message]);
}

/**
 * Times the item's records in its table's order, an hour apart and ending before the scenario's time: each stage
 * attempt starts at its row's time, and each "Feature change" row is a feature change request made then.
 */
async function inOrder(world: object, title: string, rewrote?: { path: string; before: string; after: string }): Promise<void> {
  const id = item(world, title).id;
  const rows = retroCtx(world).records.get(title) ?? [];
  const start = now(world).getTime() - (rows.length + 1) * HOUR_MS;
  const seen = new Set<string>();
  for (const [i, r] of rows.entries()) {
    const at = new Date(start + i * HOUR_MS);
    if (norm(r.stage) === "feature change") {
      const files = [{ path: rewrote?.path ?? "features/checkout.feature", reason: "The scenario Specify wrote checks the wrong total.", before: rewrote?.before ?? "", after: rewrote?.after ?? "" }];
      const run = (await pool().query<{ id: string }>(
        "update run set feature_change = $2 where id = (select id from run where item_id = $1 order by run_number desc limit 1) returning id",
        [id, JSON.stringify(files)],
      )).rows[0];
      assert.ok(run, `"${title}" has no run`);
      await pool().query(
        "insert into event (actor, actor_id, item_id, kind, payload, at) values ('agent', $2, $1, 'transition', $3, $4)",
        [id, run.id, { from: "InProgress", to: "FeatureChangeRequest", event: "feature_change_requested", featureChange: files }, at],
      );
      continue;
    }
    const stage = norm(r.stage).replace(/ /g, "-");
    const attempt = Number(/attempt (\d+)/.exec(r.record)?.[1] ?? 1);
    const key = `${stage}#${attempt}`;
    if (seen.has(key)) continue;
    seen.add(key);
    await pool().query("update stage_run set started_at = $2, ended_at = $3 where id = $1",
      [await attemptOf(id, stage, attempt), at, new Date(at.getTime() + HOUR_MS / 2)]);
  }
}

// ---- what the run did ----

Given("the feature change rewrote a scenario that Specify attempt {int} wrote", long, async function (attempt: number) {
  const { title, id } = latest(this);
  await endsSaying(id, "specify", attempt, "Wrote features/checkout.feature with the scenario \"The cart shows a total\".");
  await inOrder(this, title, {
    path: "features/checkout.feature",
    before: "  Scenario: The cart shows a total\n    Then the cart shows a total\n",
    after: "  Scenario: The cart shows a total in the shop's currency\n    Then the cart shows a total in euros\n",
  });
});

Given("the address round changed the code that PR Review round {int} flagged in Green's work", long, async function (round: number) {
  const { title, id } = latest(this);
  await endsSaying(id, "pr-review", round, "Finding 1: src/cart.ts: Green's work leaves the cart total unrounded.");
  await endsSaying(id, "address", 1, `Changed src/cart.ts to round the cart total, as PR Review round ${round} flagged.`);
  await inOrder(this, title);
});

Given("Green attempt {int} fixed the code whose tests failed in CI", long, async function (attempt: number) {
  const { title, id } = latest(this);
  const failed = await attemptOf(id, "green", attempt - 1);
  await pool().query("update stage_run set ci_failure = $2 where id = $1", [
    failed, { sha: "9f1c2e7a5b3d4c6e8f0a1b2c3d4e5f6a7b8c9d0e", checks: [{ name: "test", failingTests: ["cart total rounds to cents"] }] },
  ]);
  await endsSaying(id, "green", attempt, "Fixed src/cart.ts so the cart total test passes in CI.");
  await inOrder(this, title);
});

Given("Green attempt {int} wrote the line {string} in {string}", long, async function (attempt: number, line: string, path: string) {
  const { title, id } = latest(this);
  await endsSaying(id, "green", attempt, `Wrote ${path} with the line ${JSON.stringify(line)}.`);
  await inOrder(this, title);
});

Given("the address round changed that line to {string}", long, async function (line: string) {
  const { title, id } = latest(this);
  await endsSaying(id, "address", 1, `Changed the line in src/cart.ts to ${JSON.stringify(line)}.`);
  await inOrder(this, title);
});

Given("the merged diff of {string} adds the line {string} to {string}", function (title: string, line: string, path: string) {
  const c = ctx(this);
  const id = item(this, title).id;
  const files = c.diffs.get(id) ?? new Map<string, string[]>();
  files.set(path, [...(files.get(path) ?? []), line]);
  c.diffs.set(id, files);
});

// ---- the Retro's prompt ----

function prompt(world: object): string {
  const [call] = retroCtx(world).calls;
  assert.ok(call, "the Retro agent was never called");
  return call.prompt;
}

/** The prompt's sentences, each ended by a full stop or by a line's end. */
const sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n/).map((s) => s.trim()).filter(Boolean);

function asks(world: object, words: RegExp[], what: string): void {
  const p = prompt(world);
  assert.ok(sentences(p).some((s) => words.every((w) => w.test(s))), `the Retro's prompt doesn't ask it ${what}:\n${p}`);
}

Then("the Retro's prompt asks it to list only problems the run's merged result still has", function () {
  asks(this, [/\bonly\b/i, /\bproblems?\b/i, /\bmerged result\b/i, /\bstill has\b/i], "to list only problems the run's merged result still has");
});

Then("the Retro's prompt asks it to leave out any problem a later record shows fixed", function () {
  asks(this, [/\bleave out\b/i, /\blater record\b/i, /\bfixed\b/i], "to leave out any problem a later record shows fixed");
});

Then("the Retro's prompt asks it to still list a problem in the factory's process, such as a stage that cost a retry, when a later record shows the item's code fixed",
  function () {
    asks(this, [/\bstill\b/i, /\bprocess\b/i, /\bretry\b/i, /\bfixed\b/i], "to still list a process problem, such as a stage that cost a retry, when the code was fixed");
  });

/** Where the record named `record` is listed in the prompt, or -1 when it isn't. */
function placeOf(world: object, record: string): number {
  return norm(prompt(world)).indexOf(norm(record));
}

Then("the Retro's prompt lists the record {string}", function (record: string) {
  assert.ok(placeOf(this, record) >= 0, `the Retro's prompt doesn't list the record "${record}":\n${prompt(this)}`);
});

Then("the Retro's prompt lists {string} after {string}", function (later: string, earlier: string) {
  const a = placeOf(this, earlier);
  const b = placeOf(this, later);
  assert.ok(a >= 0, `the Retro's prompt doesn't list the record "${earlier}":\n${prompt(this)}`);
  assert.ok(b >= 0, `the Retro's prompt doesn't list the record "${later}":\n${prompt(this)}`);
  assert.ok(b > a, `the Retro's prompt lists "${later}" before "${earlier}":\n${prompt(this)}`);
});

// ---- what was filed ----

/** The lines a body quotes: those inside a fenced code block, and its "> " quote lines, each without its diff mark. */
function quoted(body: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const raw of body.split("\n")) {
    if (/^\s*(```|~~~)/.test(raw)) {
      fenced = !fenced;
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(raw);
    const line = fenced ? raw : quote ? quote[1] : null;
    if (line === null) continue;
    out.push(line.replace(/^[+ ]/, "").trim());
  }
  return out;
}

function assertQuotes(body: string, line: string, what: string): void {
  assert.ok(quoted(body).includes(line.trim()), `${what} doesn't quote the line "${line}" from the merged diff:\n${body}`);
}

function assertDoesntQuote(body: string, line: string, what: string): void {
  assert.ok(!body.includes(line), `${what} quotes the line "${line}":\n${body}`);
}

function onlyIn(world: object, name: string) {
  const filed = filedIn(world, name);
  assert.equal(filed.length, 1, `${filed.length} retro PBIs are filed in ${name}`);
  return filed[0];
}

Then("that retro PBI names the file {string}", function (path: string) {
  const i = that(this);
  assert.ok(i.body.includes(path), `${i.repo}#${i.number} doesn't name the file "${path}":\n${i.body}`);
});

Then("that retro PBI quotes the line {string} from the merged diff", function (line: string) {
  const i = that(this);
  assertQuotes(i.body, line, `${i.repo}#${i.number}`);
});

Then("that retro PBI doesn't quote the line {string}", function (line: string) {
  const i = that(this);
  assertDoesntQuote(i.body, line, `${i.repo}#${i.number}`);
});

Then("the retro PBI filed in {string} quotes the line {string} from the merged diff", function (name: string, line: string) {
  const i = onlyIn(this, name);
  assertQuotes(i.body, line, `${i.repo}#${i.number}`);
});

Then("the retro PBI filed in {string} doesn't quote the line {string}", function (name: string, line: string) {
  const i = onlyIn(this, name);
  assertDoesntQuote(i.body, line, `${i.repo}#${i.number}`);
});

Then("that comment quotes the line {string} from the merged diff", function (line: string) {
  const body = filingCtx(this).thatComment;
  assert.ok(body !== undefined, "no comment was named before");
  assertQuotes(body, line, "the comment");
});

Then("that retro PBI describes {string}", function (text: string) {
  const i = that(this);
  assert.ok(i.body.includes(text), `${i.repo}#${i.number} doesn't describe "${text}":\n${i.body}`);
});
