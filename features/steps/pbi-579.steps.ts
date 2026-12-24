// Step definitions for features/pbi-579-deleted-issue-withdrawn-frees-slot.feature. They stand on PBI 520's ground: the
// factory's own GitHub board adapter, githubBacklog, runs against PBI 470's stand-in for GitHub through PBI 12's poll
// harness, and PBI 520's steps shape the board reads and hold the scenario's items. A step here tells the stand-in how
// to answer a direct read of one issue, or of one repo: 410 Gone, 404 Not Found, a 5xx, a rate limit, a timeout, or the
// repo itself. The stand-in answers each as Octokit would throw it, an HttpError with the status and GitHub's message.
//
// Every issue on this board is in "acme/widgets", which the factory serves, so the stand-in answers a read of that repo
// with the repo unless a step says otherwise.
//
// "A cell next asks for work" is one scheduler tick, with a launcher that starts no process: the item it claims is the
// one it would start a cell for. The WIP limit is the scheduler's own.
//
// PBI 395's "the factory holds item <n> in state <s>", PBI 12's "the item's PR is closed", PBI 261's "the item's history
// shows no move <e>" and PBI 520's "the poll reports that it couldn't read issue <n>" read this board through PBI 520's
// hand-offs. PBI 142's "the item's history shows exactly one move to <s>" asks pbi579 here.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tick } from "../../src/scheduler/scheduler.ts";
import { long, need } from "./pbi-8.steps.ts";
import { ctx as pollCtx, polled } from "./pbi-12.steps.ts";
import { CELL_SECRET } from "./pbi-89.steps.ts";
import { standIn, standUp, type Answer, type Board } from "./pbi-470.steps.ts";
import { failedRead, logged, offStandIn, onStandIn } from "./pbi-520.steps.ts";
import { readBacklogRow } from "./pbi-578.steps.ts";

const SPEC = "docs/superpowers/specs/2026-11-05-software-factory-design.html";

type Ctx = {
  /** The items each scheduler tick claimed, by row id, once "a cell next asks for work" ran. */
  claimed?: string[];
  /** The Backlog watcher row of the spec's §4, as text, once the owner read it. */
  row?: string;
};

const pool = () => need().pool;

function ctx(world: object): Ctx {
  const w = world as { pbi579?: Ctx };
  w.pbi579 ??= {};
  return w.pbi579;
}

/** Whether this scenario is one of PBI 579's, standing on PBI 470's stand-in board. Other features' shared steps ask. */
export function pbi579(world: object): boolean {
  return (world as { pbi579?: Ctx }).pbi579 !== undefined && standIn(world) !== undefined;
}

function boardOf(world: object): Board {
  const b = standIn(world);
  assert.ok(b, "no board was stood up");
  return b;
}

/** "131" or "#131" is issue 131. */
function ext(text: string): string {
  const m = /^#?(\d+)$/.exec(text.trim());
  assert.ok(m, `"${text}" names no issue`);
  return m[1];
}

/** The item the scenario's "the item" means: the first it held. */
function theItem(b: Board): { ext: string; id: string } {
  const first = [...b.held.entries()][0];
  assert.ok(first, "the factory holds no item");
  return { ext: first[0], id: first[1] };
}

/** The PR of the first item the scenario held with one. */
function itemPr(b: Board) {
  for (const e of b.held.keys()) {
    const found = b.c.host!.prs.find((p) => p.branch === `factory/pbi-${e}-r1`);
    if (found) return found;
  }
  assert.fail("no item the factory holds has a PR");
}

async function moves(b: Board) {
  return (await pool().query<{ from: string; to: string; event: string | null; actor: string; kind: string }>(
    `select payload->>'from' as from, payload->>'to' as to, payload->>'event' as event, actor, kind from event
     where item_id = $1 and kind in ('transition', 'override') order by at, id`,
    [theItem(b).id],
  )).rows;
}

Before({ tags: "@pbi-579", ...long }, async function ({ pickle }) {
  ctx(this);
  // The spec's rule needs no database: its scenarios read the spec and stand up no board. The rest poll the board.
  if (!pickle.steps.some((s) => s.text.startsWith("the board "))) return;
  await onStandIn(this);
});

After({ tags: "@pbi-579" }, function () {
  offStandIn(this);
});

// ---- the board ----

Given("the board {string} project {int} holds {int} items from {string}, each labelled {string}", long, async function (login: string, number: number, count: number, repo: string, label: string) {
  const b = await standUp(this, login, number, count);
  // Every issue on this board, and any a step puts on it later, is in the one repo.
  b.onlyRepo = repo;
  for (const i of b.issues) i.repo = repo;
  for (const i of b.issues) assert.ok(i.labels.includes(label), `issue ${i.ext} isn't labelled "${label}"`);
  assert.ok(b.repos.has(repo), `the factory doesn't serve ${repo}`);
});

// ---- how GitHub answers a read of an issue or a repo ----

/** GitHub's answer `text`, such as "410 Gone" or "403 rate limit exceeded", as the stand-in gives it. */
function answer(text: string): Answer {
  const m = /^(\d{3}) (.+)$/.exec(text.trim());
  assert.ok(m, `"${text}" is no HTTP answer`);
  const status = Number(m[1]);
  if (status === 403 && /rate limit/i.test(m[2])) {
    return { status, message: "API rate limit exceeded for installation ID 1.", headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1793491200" } };
  }
  if (status === 410) return { status, message: "This issue was deleted" };
  return { status, message: m[2] };
}

Given(/^GitHub answers (a|every) read of issue "([^"]+)" with (\d{3} .+)$/, function (_which: string, text: string, http: string) {
  const b = boardOf(this);
  // A poll may read the issue more than once, and each read of a deleted issue answers the same.
  b.issueAnswers.set(ext(text), { answer: answer(http) });
});

Given("GitHub doesn't answer the next read of issue {string} before it times out", function (text: string) {
  boardOf(this).issueAnswers.set(ext(text), { answer: { timeout: true }, times: 1 });
});

Given("GitHub answers a read of repo {string} with the repo", function (repo: string) {
  const b = boardOf(this);
  assert.ok(b.repos.has(repo), `the factory doesn't serve ${repo}`);
  b.repoAnswers.set(repo, "repo");
});

Given(/^GitHub answers a read of repo "([^"]+)" with (\d{3} .+)$/, function (repo: string, http: string) {
  boardOf(this).repoAnswers.set(repo, answer(http));
});

// ---- what the poll read and reported ----

Then("the poll reports no failed read of issue {string}", function (text: string) {
  const b = boardOf(this);
  polled(b.c);
  const e = ext(text);
  const said = logged(this).filter((l) => failedRead(l, e));
  assert.deepEqual(said.map((l) => l.split("\n")[0]), [], `the poll reported a failed read of issue ${e}`);
});

Then("the poll read repo {string}", function (repo: string) {
  const b = boardOf(this);
  polled(b.c);
  assert.ok(b.repoReads.includes(repo), `the poll read ${b.repoReads.join(", ") || "no repo"}, not ${repo}`);
});

Then("the readiness judge was not asked about item {string}", function (text: string) {
  const b = boardOf(this);
  polled(b.c);
  const e = ext(text);
  assert.equal(pollCtx(this).asked.get(e) ?? 0, 0, `the judge was asked about item ${e}`);
});

// ---- the item's history and PR ----

Then("the item's history shows one move {string} from {string} to {string}, made by the system", long, async function (event: string, from: string, to: string) {
  const b = boardOf(this);
  polled(b.c);
  const all = await moves(b);
  const found = all.filter((m) => m.event === event && m.from === from && m.to === to);
  assert.equal(found.length, 1, `item ${theItem(b).ext}'s moves: ${JSON.stringify(all)}`);
  assert.equal(found[0].kind, "transition", "the move isn't logged as a transition");
  assert.equal(found[0].actor, "system", `the move was made by ${found[0].actor}`);
});

/** PBI 142's "the item's history shows exactly one move to <s>", on this board. */
export async function onlyMoveTo(world: object, state: string): Promise<void> {
  const b = boardOf(world);
  polled(b.c);
  const all = await moves(b);
  assert.equal(all.filter((m) => m.to === state).length, 1, `item ${theItem(b).ext}'s moves: ${JSON.stringify(all)}`);
}

Then("the item's PR has the comment {string}", function (text: string) {
  const b = boardOf(this);
  polled(b.c);
  const pr = itemPr(b);
  assert.ok(pr.comments.some((c) => String(c).includes(text)), `PR ${pr.number}'s comments: ${JSON.stringify(pr.comments)}`);
});

// ---- a claim ----

When("a cell next asks for work", long, async function () {
  const b = boardOf(this);
  polled(b.c);
  const started: string[] = [];
  await tick({
    pool: pool(), now: new Date(), killFlag: false, repoHost: b.c.host!, backlogFor: () => b.adapter,
    secret: CELL_SECRET, controlUrl: "http://control.test", sopVersion: "0.1.0",
    launcher: {
      async start(env) {
        started.push(env.ITEM_ID);
        return `cell-${started.length}`;
      },
      async stop() {},
    },
  });
  ctx(this).claimed = started;
});

function claims(world: object): { ext: string; id: string }[] {
  const b = boardOf(world);
  const claimed = ctx(world).claimed;
  assert.ok(claimed, "no cell asked for work");
  const byId = new Map([...b.held.entries()].map(([e, id]) => [id, e]));
  return claimed.map((id) => ({ id, ext: byId.get(id) ?? `(an item the scenario didn't hold: ${id})` }));
}

Then("the cell claims item {string}", function (text: string) {
  const got = claims(this);
  assert.deepEqual(got.map((c) => c.ext), [ext(text)], `the cell claimed ${got.map((c) => c.ext).join(", ") || "no item"}`);
});

Then("the cell claims no item", function () {
  const got = claims(this);
  assert.deepEqual(got.map((c) => c.ext), [], `the cell claimed ${got.map((c) => c.ext).join(", ")}`);
});

// ---- the spec ----

/** The text of the spec's §4 row for `component`, its tags stripped and its whitespace run together. */
function specRow(component: string): string {
  const html = readFileSync(SPEC, "utf8");
  const start = html.search(/<h2><span class="n">04<\/span>/);
  const end = html.search(/<h2><span class="n">05<\/span>/);
  assert.ok(start >= 0 && end > start, "the spec has no §4");
  const section = html.slice(start, end);
  const at = section.indexOf(`<tr><td>${component}</td>`);
  assert.ok(at >= 0, `§4 has no ${component} row`);
  const row = section.slice(at, section.indexOf("</tr>", at));
  return row.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

/** The row's sentences. */
function sentences(row: string): string[] {
  return row.split(/(?<=[.;])\s+/);
}

// PBI 578's feature reads the row with a step of the same words, so this one definition reads it for both items' Thens.
// Each item keeps the row only in its own scenarios, whose Before made its context, so neither marks the other's.
When("the owner reads the Backlog watcher row of the spec's §4", function () {
  const own = (this as { pbi579?: Ctx }).pbi579;
  if (own) own.row = specRow("Backlog watcher");
  readBacklogRow(this);
});

function row(world: object): string {
  const r = ctx(world).row;
  assert.ok(r, "the owner read no row");
  return r;
}

Then("the row says an issue that was deleted counts as closed", function () {
  const said = sentences(row(this)).filter((s) => /\bdeleted\b/i.test(s) && /\b(counts|treated) as closed\b/i.test(s));
  assert.ok(said.length > 0, `the row doesn't say a deleted issue counts as closed: ${row(this)}`);
});

Then("the row says an issue read that answers 410 Gone means the issue was deleted", function () {
  const said = sentences(row(this)).filter((s) => /\b410\b/.test(s) && /\bdeleted\b/i.test(s));
  assert.ok(said.length > 0, `the row doesn't say a 410 Gone means the issue was deleted: ${row(this)}`);
});

Then("the row says an issue read that answers 404 means the issue was deleted only when its repo can be read", function () {
  const said = sentences(row(this)).filter((s) => /\b404\b/.test(s) && /\bdeleted\b/i.test(s) && /\brepo\b/i.test(s) && /\bonly\b|\bunless\b|\bif\b|\bwhen\b/i.test(s));
  assert.ok(said.length > 0, `the row doesn't say a 404 means the issue was deleted only when its repo can be read: ${row(this)}`);
});
