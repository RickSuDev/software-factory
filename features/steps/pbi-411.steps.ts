// Step definitions for features/pbi-411-decisions-endpoint-answers-feature-change-request.feature.
//
// The scenarios run on PBI 365's steps, which set up item 482 as it waits in FeatureChangeRequest and hold the steps
// for its branch, its lock, the recorded decision, the next claim's findings and the item page. On top of them:
// - "Posts a decision" posts { kind, text } to the API's POST /v1/items/<id>/decisions, as the login, with no `text`
//   when the scenario gives none. The API is built in-process with PBI 365's repo host. An applied decision is answered
//   200, one from anyone but the Product Owner 403, and one the item isn't waiting for 409 with an error that says so.
// - "The page sends" reads what the SPA's form posted when its button was pressed: one POST, to
//   /bff/v1/items/<id>/decisions, which the BFF forwards to that route, with the same { kind, text } body, beside
//   which question the page showed (`about` and `askedAt`). An approve with an empty note box
//   may leave `text` out or send it empty. The API must have accepted it.
import { After, Before, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { callApi } from "../support/split-services.ts";
import { api, begin, built, end, nextClaim, resumed } from "./pbi-365.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

type Answer = { status: number; text: string };
type Ctx = { answers: Answer[] };

function mine(world: object): Ctx {
  const x = (world as { pbi411?: Ctx }).pbi411;
  assert.ok(x, "the PBI 411 scenario wasn't set up");
  return x;
}

Before({ tags: "@pbi-411", ...long }, async function () {
  (this as { pbi411?: Ctx }).pbi411 = { answers: [] };
  await begin(this);
});

After({ tags: "@pbi-411", ...long }, async function () {
  await end(this);
});

// ---- decisions posted to the endpoint ----

async function post(world: object, login: string, body: { kind: "approve" | "changes"; text?: string }): Promise<void> {
  const x = await built(world);
  const r = await callApi((await api(world)).app, need().pool, login, "POST", `/v1/items/${x.itemId}/decisions`, body);
  mine(world).answers.push({ status: r.status, text: r.text });
  // What the next claim gets may differ after this decision, so it's read again.
  x.context = undefined;
}

When("{string} posts an approve decision on item {int}", long, async function (login: string, _item: number) {
  await post(this, login, { kind: "approve" });
});

When("{string} posts a changes decision with the text {string} on item {int}", long, async function (login: string, text: string, _item: number) {
  await post(this, login, { kind: "changes", text });
});

When("{string} posts a changes decision on item {int} with this text:", long, async function (login: string, _item: number, text: string) {
  await post(this, login, { kind: "changes", text });
});

When("{string} posts a changes decision with no text on item {int}", long, async function (login: string, _item: number) {
  await post(this, login, { kind: "changes" });
});

function lastAnswer(world: object): Answer {
  const a = mine(world).answers.at(-1);
  assert.ok(a, "no decision was posted");
  return a;
}

Then("the decision is accepted", function () {
  const a = lastAnswer(this);
  assert.equal(a.status, 200, `the decision was answered ${a.status}: ${a.text.slice(0, 300)}`);
});

Then("the decision is answered 403", function () {
  const a = lastAnswer(this);
  assert.equal(a.status, 403, `the decision was answered ${a.status}: ${a.text.slice(0, 300)}`);
});

Then("the second decision is answered that the item isn't waiting for it", function () {
  const { answers } = mine(this);
  assert.equal(answers.length, 2, `${answers.length} decisions were posted, not two`);
  const a = answers[1];
  assert.equal(a.status, 409, `the second decision was answered ${a.status}: ${a.text.slice(0, 300)}`);
  assert.match(a.text, /isn't waiting/, "the second decision's answer doesn't say the item isn't waiting for it");
});

Then(/^item (\d+) goes back to Queued at the (red|green|self-review|open-pr|address) stage$/, long, async function (_item: string, stage: string) {
  // A next claim is only there when the item is Queued.
  const c = resumed(await nextClaim(this));
  assert.equal(c.nextStage, stage, `item 482 is Queued at the ${c.nextStage} stage`);
});

// ---- what Run detail sends ----

async function pageSent(world: object, kind: "approve" | "changes", text: string): Promise<void> {
  const x = await built(world);
  assert.equal(x.missing, null, `the page has no "${x.missing}" button to press`);
  assert.equal(x.posts.length, 1, `the page sent ${x.posts.length} requests, not one`);
  const sent = x.posts[0];
  assert.equal(sent.path, `/bff/v1/items/${x.itemId}/decisions`, "the page sent the decision to another endpoint");
  const body = sent.body as { kind?: unknown; text?: unknown };
  assert.deepEqual({ kind: body.kind, text: body.text ?? "" }, { kind, text }, `the page sent ${JSON.stringify(body)}`);
  assert.equal(sent.status, 200, `the decision the page sent was answered ${sent.status}: ${x.sent?.html.slice(0, 300)}`);
}

Then("the page sends an approve decision to item {int}'s decisions endpoint", long, async function (_item: number) {
  await pageSent(this, "approve", "");
});

Then("the page sends a changes decision with the text {string} to item {int}'s decisions endpoint", long, async function (text: string, _item: number) {
  await pageSent(this, "changes", text);
});

Then("the page shows no box for a note for the factory", async function () {
  const { page } = await built(this);
  assert.ok(page, "no item page was opened");
  assert.equal(page.status, 200, `the item page answered ${page.status}`);
  assert.doesNotMatch(page.html, /<textarea\b[^>]*\bname="note"/i, "the page shows a box for a note");
});
