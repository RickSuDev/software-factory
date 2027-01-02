// Step definitions for features/pbi-1803-retro-prompt-holds-no-credential.feature.
//
// The contract these steps read:
// - The Retro's prompt is the worker's: retroPrompt(title, stageRecords(pool, itemId)) (src/control/retro.ts), with the
//   item's rows in the shared test database and no stored transcript, so no digest stands in the prompt.
// - "The token" is TOKEN, and {token} in a step's text stands for it.
// - "The prompt's record" R is the prompt's text from the line that names R to the next record's, or to the end of the
//   list. Names match without regard to case, or to hyphens and spaces: "PR Review round 1 findings" is the record
//   "pr-review round 1 findings".
// - A feature change request changes one file of the scenario's. Its rows are the `feature_change_requested` transition
//   and, when the owner decided, the `feature_change` decision, of the kind "approve" or "changes".
// - "The point where the Retro cuts" a text is measured, not written here: a long text of x's goes in the same place of
//   a second item, and the x's its record shows before the "…" are the characters the Retro keeps. The token then starts
//   10 characters before that point, after a space, and the text goes on well past the cut.
// - The prompt holds "no part of the token" when no 4 characters in a row of the token, its first 4 included, stand in it.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { retroPrompt, stageRecords } from "../../src/control/retro.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

/** A made-up token, put together here so that no scanner takes this file for a leak. */
const TOKEN = ["ghp", "QzXkWvJqYbNpTfHgRdLmCsVwKxZjBqPnGtFh"].join("_");
const withToken = (text: string) => text.replaceAll("{token}", TOKEN);

type Item = { id: string; runId: string };
type Ctx = { title?: string; item?: Item; prompt?: string };

function ctx(world: object): Ctx {
  const w = world as { pbi1803?: Ctx };
  w.pbi1803 ??= {};
  return w.pbi1803;
}

const pool = () => need().pool;

function theItem(world: object): Item {
  const { item } = ctx(world);
  assert.ok(item, "the scenario has no item");
  return item;
}

function thePrompt(world: object): string {
  const { prompt } = ctx(world);
  assert.ok(prompt, "the Retro's prompt was never built");
  return prompt;
}

// ---- The item and its rows ----

/** A closed item with one run, and the transition that closed it. */
async function closedItem(title: string): Promise<Item> {
  const source = (await pool().query<{ id: string }>(
    "insert into backlog_source (adapter, url) values ('fake', 'test:pbi-1803:' || gen_random_uuid()) returning id",
  )).rows[0].id;
  const id = (await pool().query<{ id: string }>(
    "insert into item (source_id, external_id, title, state, final_stage) values ($1, '1', $2, 'Done', 'Done') returning id", [source, title],
  )).rows[0].id;
  const runId = (await pool().query<{ id: string }>(
    `insert into run (item_id, run_number, config_sha, sop_version, scenarios_sha, branch)
     values ($1, 1, 'pinned', 'default@1', 'scen', 'factory/invoice-export') returning id`, [id],
  )).rows[0].id;
  await event({ id, runId }, "transition", { event: "dod_verified", from: "Accepted", to: "Done" }, "2026-12-20T18:00:00Z");
  return { id, runId };
}

async function event(item: Item, kind: "transition" | "decision", payload: object, at: string): Promise<void> {
  await pool().query(
    "insert into event (actor, actor_id, item_id, kind, payload, at) values ($1, $2, $3, $4, $5, $6)",
    [kind === "decision" ? "human" : "agent", item.runId, item.id, kind, payload, at],
  );
}

async function attempt(item: Item, stage: string, n: number, message: string): Promise<void> {
  await pool().query(
    `insert into stage_run (run_id, stage_id, attempt, status, started_at, ended_at, message)
     values ($1, $2, $3, 'passed', '2026-12-20T09:00:00Z', '2026-12-20T09:30:00Z', $4)`, [item.runId, stage, n, message],
  );
}

async function question(item: Item, body: string, answer: string): Promise<void> {
  await pool().query(
    `insert into question (item_id, kind, body, asked_at, answer, answered_at)
     values ($1, 'needs_input', $2, '2026-12-20T10:00:00Z', $3, '2026-12-20T10:30:00Z')`, [item.id, body, answer],
  );
}

type Change = { reason?: string; before?: string[]; after?: string[] };

async function featureChange(item: Item, change: Change): Promise<void> {
  const lines = (l: string[]) => `${l.join("\n")}\n`;
  const file = {
    path: "features/invoice-export.feature",
    reason: change.reason ?? "The step is out of date",
    before: lines(change.before ?? ["Given the export signs in"]),
    after: lines(change.after ?? ["Given the export signs in first"]),
  };
  await event(item, "transition",
    { event: "feature_change_requested", from: "InProgress", to: "FeatureChangeRequest", featureChange: [file] }, "2026-12-20T11:00:00Z");
}

async function decision(item: Item, kind: "approve" | "changes", text: string): Promise<void> {
  await event(item, "decision", { about: "feature_change", kind, via: "web", text }, "2026-12-20T11:30:00Z");
}

/** Each part of a feature change request a scenario names, with the request that holds `text` there. */
const CHANGE_WITH: Record<string, (text: string) => Change> = {
  "the reason": (text) => ({ reason: text }),
  "a line it takes out": (text) => ({ before: [text, "When it runs"], after: ["When it runs"] }),
  "a line it adds": (text) => ({ before: ["When it runs"], after: [text, "When it runs"] }),
  "a line it keeps, next to one that it changes": (text) => ({ before: [text, "When it runs"], after: [text, "When it runs twice"] }),
};

function changeWith(where: string, text: string): Change {
  const make = CHANGE_WITH[where];
  assert.ok(make, `no part of a feature change request is called "${where}"`);
  return make(text);
}

// ---- The prompt ----

async function promptOf(item: Item, title: string): Promise<string> {
  return retroPrompt(title, await stageRecords(pool(), item.id));
}

const norm = (s: string) => s.toLowerCase().replace(/[-\s]+/g, " ").trim();

/** The record `name` as `prompt` lists it. */
function recordIn(prompt: string, name: string): string {
  const [, rest] = prompt.split("The records of its run, by stage:\n");
  assert.ok(rest, `the prompt lists no records:\n${prompt}`);
  const records = rest.split("\n\nLook back over the run")[0].split(/\n(?=- Stage: )/);
  const found = records.filter((r) => norm(/^- Stage: .*?\. Record: (.*?)(?:\. |\n|$)/.exec(r)?.[1] ?? "") === norm(name));
  assert.equal(found.length, 1, `the prompt lists ${found.length} records named "${name}":\n${records.join("\n")}`);
  return found[0];
}

// ---- Texts the Retro cuts ----

/** Each text a scenario has cut, with the record that shows it and how it's put on an item. */
const CUT_TEXTS: Record<string, { record: string; put: (item: Item, text: string) => Promise<void> }> = {
  "a Green attempt's last message": { record: "Green attempt 1 transcript", put: (i, t) => attempt(i, "green", 1, t) },
  "a PR Review attempt's findings": { record: "PR Review round 1 findings", put: (i, t) => attempt(i, "pr-review", 1, t) },
  "a question": { record: "Question 1", put: (i, t) => question(i, t, "Use the shared one") },
  "an answer to a question": { record: "Question 1", put: (i, t) => question(i, "Which account?", t) },
  "a feature change request's reason": { record: "Feature change request 1", put: (i, t) => featureChange(i, changeWith("the reason", t)) },
  "a line that a feature change request adds": { record: "Feature change request 1", put: (i, t) => featureChange(i, changeWith("a line it adds", t)) },
  "the owner's decision on a feature change request": {
    record: "Feature change request 1",
    put: async (i, t) => {
      await featureChange(i, {});
      await decision(i, "approve", t);
    },
  },
};

/** Puts the text `what` on the scenario's item, with the token starting `before` characters before the Retro's cut. */
async function putAcrossCut(world: object, what: string, before: number): Promise<void> {
  const text = CUT_TEXTS[what];
  assert.ok(text, `no text is called "${what}"`);
  const probe = await closedItem("Cut probe");
  await text.put(probe, "x".repeat(5_000));
  const kept = /(x{50,})…/.exec(recordIn(await promptOf(probe, "Cut probe"), text.record))?.[1].length;
  assert.ok(kept, `the Retro doesn't cut ${what} of 5,000 characters`);
  // The token follows a space, as in a real text, since a token that runs on from a word isn't told for one.
  const head = `${"x".repeat(kept - before - 1)} `;
  await text.put(theItem(world), `${head}${TOKEN} ${"y".repeat(kept)}`);
}

// ---- Givens ----

Given("a closed item {string} whose records the Retro is about to read", long, async function (title: string) {
  assert.ok(await testDb(), "src/store/test-db.ts doesn't exist");
  const c = ctx(this);
  c.title = title;
  c.item = await closedItem(title);
});

Given(/^the item's (Green|PR Review) attempt (\d+) ended with the last message "([^"]*)"$/, async function (stage: string, n: string, message: string) {
  await attempt(theItem(this), stage.toLowerCase().replace(" ", "-"), Number(n), withToken(message));
});

Given("the item's question {string} was answered with {string}", async function (body: string, answer: string) {
  await question(theItem(this), withToken(body), withToken(answer));
});

Given(/^the item has a feature change request in which (.+) is "([^"]*)"$/, async function (where: string, text: string) {
  await featureChange(theItem(this), changeWith(where, withToken(text)));
});

Given(/^the item has a feature change request that the owner (approved|turned down) with the text "([^"]*)"$/, async function (how: string, text: string) {
  await featureChange(theItem(this), {});
  await decision(theItem(this), how === "approved" ? "approve" : "changes", withToken(text));
});

Given("the item's Green attempt 1 ended with a last message in which the token starts {int} characters before the point where the Retro cuts it", async function (before: number) {
  await putAcrossCut(this, "a Green attempt's last message", before);
});

Given(/^the item has (.+) in which the token starts (\d+) characters before the point where the Retro cuts it$/, async function (what: string, before: string) {
  await putAcrossCut(this, what, Number(before));
});

// ---- When ----

When("the factory builds the Retro's prompt for the item", async function () {
  const c = ctx(this);
  c.prompt = await promptOf(theItem(this), c.title!);
});

// ---- Thens ----

Then("the prompt's record {string} holds {string}", function (name: string, text: string) {
  const record = recordIn(thePrompt(this), name);
  assert.ok(record.includes(text), `the prompt's record "${name}" doesn't hold "${text}":\n${record}`);
});

Then("the prompt doesn't hold the token anywhere", function () {
  assert.ok(!thePrompt(this).includes(TOKEN), "the prompt holds the token");
});

Then("the prompt holds no part of the token, not even its first 4 characters", function () {
  const prompt = thePrompt(this);
  const parts = Array.from({ length: TOKEN.length - 3 }, (_, i) => TOKEN.slice(i, i + 4)).filter((p) => prompt.includes(p));
  assert.deepEqual(parts, [], `the prompt holds parts of the token: ${parts.join(", ")}`);
});
