// Step definitions for features/pbi-578-short-reads-miss-no-change.feature. They run the factory's own GitHub board
// adapter, githubBacklog, against PBI 470's stand-in for GitHub, through PBI 12's poll harness, with PBI 520's steps
// for the board of 250 items and the full read before the scenario's polls.
//
// What a poll "listed" is what the adapter's listEligible handed the poller: the opted-in items changed since the
// cursor it was given. Each board read is kept as it was read, with the items it listed and the newest change it saw,
// so a Then compares a poll's list with the newest change the poll ahead of it saw. The keeping starts once the
// scenario's board stands, so the Background's full read is a poll the scenario can look back on.
//
// A first-page-only read is meant to fail when it's short, as PBI 520 has it, and may fail or not after it, so the
// poller's runs over those reads don't stop on their errors. Any other poll that fails in a When fails there, except
// "the poller runs once more, reading every page of the board", whose error a Then reads. PBI 255's "the poller runs
// <n> times" and PBI 470's "the poller runs once more" poll this way when the scenario runs under @pbi-578.
//
// The spec's §4 Backlog watcher row is the text of its table row, with tags stripped and entities read.
// PBI 579's steps define "the owner reads the Backlog watcher row of the spec's §4", and it reads the row for this
// item's Thens through readBacklogRow here.
import { Before, BeforeStep, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BacklogAdapter } from "../../src/adapters/types.ts";
import { long, testDb } from "./pbi-8.steps.ts";
import { poll, polled } from "./pbi-12.steps.ts";
import { edit, hold, issue, PAGE, row, standIn, standUp, type Board } from "./pbi-470.steps.ts";

const SPEC = "docs/superpowers/specs/2026-11-05-software-factory-design.html";

/** One board read: the cursor the poll read from, what it listed, the newest change it saw and how many items it held. */
type Read = { cursor: string | null; listed: { ext: string; updatedAt: string }[]; newest: string; held: number | undefined; boardSize: number };

type Ctx = {
  reads: Read[];
  /** Whether the board's adapter keeps its reads in `reads` yet. */
  watching: boolean;
  /** The first of "those polls", once "the poller has run once since" marked them. */
  mark?: number;
  /** The Backlog watcher row of the spec's §4, as plain text, once the owner read it. */
  row?: string;
};

function ctx(world: object): Ctx {
  const w = world as { pbi578?: Ctx };
  w.pbi578 ??= { reads: [], watching: false };
  return w.pbi578;
}

/** Whether this scenario is one of PBI 578's on its stand-in board. PBI 255's and PBI 470's poll steps ask. */
export function pbi578(world: object): boolean {
  return (world as { pbi578?: Ctx }).pbi578 !== undefined && standIn(world) !== undefined;
}

function boardOf(world: object): Board {
  const b = standIn(world);
  assert.ok(b, "no board was stood up");
  return b;
}

function pageOf(b: Board, ext: string): number {
  const at = b.issues.findIndex((i) => i.ext === ext);
  assert.ok(at >= 0, `issue ${ext} isn't on the board`);
  return Math.floor(at / PAGE) + 1;
}

function onPage(b: Board, ext: string, page: number): void {
  assert.equal(pageOf(b, ext), page, `issue ${ext} is on page ${pageOf(b, ext)}, not page ${page}`);
}

/** Keeps each board read the poller makes through the scenario's adapter. */
function watchReads(world: object): void {
  const c = ctx(world);
  const b = standIn(world);
  if (c.watching || !b) return;
  c.watching = true;
  // Each item on a GitHub board was last changed at its own time. The stand-in's were all changed at one moment, which
  // the adapter's ">=" on the cursor would list again on every poll after the first, so they're spread over the seconds
  // before it, each still older than the cursor the factory stands at.
  b.issues.forEach((i, k) => { i.updatedAt = new Date(Date.parse(i.updatedAt) - (b.issues.length - k) * 1000).toISOString(); });
  const adapter = b.adapter as BacklogAdapter;
  const list = adapter.listEligible.bind(adapter);
  adapter.listEligible = async (cursor) => {
    const r = await list(cursor);
    c.reads.push({
      cursor, listed: r.items.map((i) => ({ ext: i.externalId, updatedAt: i.updatedAt })), newest: r.cursor, held: r.board?.length, boardSize: b.issues.length,
    });
    return r;
  };
}

Before({ tags: "@pbi-578", ...long }, async function () {
  const d = await testDb();
  if (d) await d.pool.query('truncate item, event, backlog_source, repo, "user", override cascade');
  ctx(this);
});

BeforeStep({ tags: "@pbi-578" }, function () {
  watchReads(this);
});

// ---- polls ----

/**
 * One poll. A read a step shaped to the first page alone may fail, and its error stays for the poll after it to
 * clear. Any other failed poll fails the step, unless `keep` leaves its error for a Then.
 */
async function pollOne(world: object, keep = false): Promise<void> {
  const b = boardOf(world);
  const shaped = b.reads.length > 0;
  const before = b.c.polls;
  const read = ctx(world).reads.length;
  b.c.error = undefined;
  b.c.failureExpected = false;
  await poll(b.c);
  if (b.c.error !== undefined && (shaped || keep)) {
    b.c.failureExpected = shaped;
    return;
  }
  polled(b.c);
  assert.equal(b.c.polls, before + 1, "the poller didn't run");
  assert.equal(ctx(world).reads.length, read + 1, "the poll didn't read the board");
}

/** PBI 255's "the poller runs <n> times", on this board. */
export async function runTimes(world: object, times: number): Promise<void> {
  assert.ok(times > 0, "the poller must run at least once");
  for (let k = 0; k < times; k++) await pollOne(world);
}

/** PBI 470's "the poller runs once more", on this board. */
export async function runOnceMore(world: object): Promise<void> {
  await pollOne(world);
}

When("the poller runs once more, reading every page of the board", long, async function () {
  const b = boardOf(this);
  assert.equal(b.reads.length, 0, `GitHub still answers the next ${b.reads.length} board reads short`);
  const before = ctx(this).reads.length;
  await pollOne(this, true);
  const read = ctx(this).reads.at(-1);
  assert.ok(ctx(this).reads.length === before + 1 && read, "the poll didn't read the board");
  assert.equal(read.held, b.issues.length, `the poll's board read held ${read.held} of the board's ${b.issues.length} items`);
});

Given("the poller has run once since", long, async function () {
  // The board shrank by more than 10%, so this read is short and fails, as PBI 520 has it, and keeps its count.
  const b = boardOf(this);
  const c = ctx(this);
  const read = c.reads.length;
  await poll(b.c);
  if (b.c.error !== undefined) assert.match(String((b.c.error as Error)?.message ?? b.c.error), /board read held/, `the poll failed: ${String(b.c.error)}`);
  assert.equal(c.reads.length, read + 1, "the poll didn't read the board");
  b.c.error = undefined;
  b.c.failureExpected = false;
  c.mark = c.reads.length;
});

When("a person edits issue {string} and the poller runs once", long, async function (ext: string) {
  const b = boardOf(this);
  edit(b, ext, (i) => { i.title = `${i.title} (edited)`; });
  await pollOne(this);
});

// ---- the board ----

Given("the board {string} project {int} holds {int} items, so GitHub serves it in {int} pages, each labelled {string} except issue {string} on page {int}", long, async function (login: string, number: number, count: number, pages: number, label: string, ext: string, page: number) {
  const b = await standUp(this, login, number, count);
  assert.equal(Math.ceil(b.issues.length / PAGE), pages, `${count} items don't make ${pages} pages of ${PAGE}`);
  onPage(b, ext, page);
  const i = issue(b, ext);
  i.labels = i.labels.filter((l) => l !== label);
  for (const x of b.issues) if (x.ext !== ext) assert.ok(x.labels.includes(label), `issue ${x.ext} isn't labelled "${label}"`);
  watchReads(this);
});

Given("GitHub answers each of the next {int} board reads with the board's first page alone, as though it had no more", function (reads: number) {
  const b = boardOf(this);
  assert.ok(b.issues.length > PAGE, "the board has one page");
  for (let k = 0; k < reads; k++) b.reads.push((all) => all.slice(0, PAGE));
  // The first of them is short of the last read, so PBI 12's "the poller runs once" leaves its error.
  b.c.failureExpected = true;
});

Given("a person labels issue {string} on page {int} {string}", function (ext: string, page: number, label: string) {
  const b = boardOf(this);
  onPage(b, ext, page);
  assert.ok(!issue(b, ext).labels.includes(label), `issue ${ext} is labelled "${label}" already`);
  edit(b, ext, (i) => { i.labels = [...i.labels, label]; });
});

Given("a person adds the {string} label back to issue {string} on page {int}", function (label: string, ext: string, page: number) {
  const b = boardOf(this);
  onPage(b, ext, page);
  assert.ok(!issue(b, ext).labels.includes(label), `issue ${ext} is labelled "${label}" already`);
  edit(b, ext, (i) => { i.labels = [...i.labels, label]; });
});

Given(/^(?:after that )?a person edits issue "(\d+)" on page (\d+)$/, function (n: number, page: number) {
  const b = boardOf(this);
  const ext = String(n);
  onPage(b, ext, Number(page));
  edit(b, ext, (i) => { i.title = `${i.title} (edited)`; });
});

Given("a person edits issue {string}", function (ext: string) {
  const b = boardOf(this);
  edit(b, ext, (i) => { i.title = `${i.title} (edited)`; });
});

function takeOff(b: Board, count: number, page: number): void {
  const pages = Math.ceil(b.issues.length / PAGE);
  assert.equal(page, pages, `page ${page} isn't the board's last`);
  const onIt = b.issues.length - (page - 1) * PAGE;
  assert.ok(count <= onIt, `page ${page} holds ${onIt} items, not ${count}`);
  b.offBoard.push(...b.issues.splice(b.issues.length - count, count));
}

Given("a person takes {int} items on page {int} off the board, so it holds {int}", function (count: number, page: number, left: number) {
  const b = boardOf(this);
  takeOff(b, count, page);
  assert.equal(b.issues.length, left, `the board holds ${b.issues.length} items`);
});

Given("a person takes {int} items on page {int} off the board, so the board holds {int} items", function (count: number, page: number, left: number) {
  const b = boardOf(this);
  takeOff(b, count, page);
  assert.equal(b.issues.length, left, `the board holds ${b.issues.length} items`);
});

Given("a person adds {int} new issues labelled {string} to the board, so the board holds {int} items", function (count: number, label: string, total: number) {
  const b = boardOf(this);
  const next = Math.max(...b.issues.map((i) => Number(i.ext))) + 1;
  for (let n = next; n < next + count; n++) {
    const ext = String(n);
    issue(b, ext);
    edit(b, ext, (i) => { i.labels = [label]; });
  }
  assert.equal(b.issues.length, total, `the board holds ${b.issues.length} items`);
});

// ---- the items the factory holds ----

Given("the factory held item {string} on page {int} in state {string} and withdrew it to {string} when its label was removed", long, async function (ext: string, page: number, state: string, to: string) {
  const b = boardOf(this);
  onPage(b, ext, page);
  await hold(b, ext, state);
  edit(b, ext, (i) => { i.labels = i.labels.filter((l) => l !== "factory"); });
  await pollOne(this);
  assert.equal((await row(b, ext)).state, to, `the poll didn't withdraw item ${ext}`);
});

// ---- what the polls listed ----

function polls(world: object): Read[] {
  return ctx(world).reads;
}

function last(world: object): { read: Read; ahead: Read } {
  const all = polls(world);
  assert.ok(all.length >= 2, `the board was read ${all.length} times`);
  return { read: all[all.length - 1], ahead: all[all.length - 2] };
}

function those(world: object, count: number): { read: Read; ahead: Read }[] {
  const c = ctx(world);
  assert.ok(c.mark !== undefined, "no step marked the polls");
  const all = c.reads;
  assert.equal(all.length - c.mark, count, `the poller read the board ${all.length - c.mark} times since`);
  return all.slice(c.mark).map((read, k) => ({ read, ahead: all[c.mark! + k - 1] }));
}

const shown = (r: Read) => r.listed.map((l) => `${l.ext} (${l.updatedAt})`).join(", ") || "nothing";

function listedIssue(r: Read, ext: string, which: string): void {
  assert.ok(r.listed.some((l) => l.ext === ext), `${which} listed ${shown(r)}, not issue ${ext}`);
}

function nothingOlder(r: Read, ahead: Read, which: string): void {
  const older = r.listed.filter((l) => l.updatedAt < ahead.newest);
  assert.deepEqual(older.map((l) => l.ext), [], `${which} listed items last changed before ${ahead.newest}, the newest change the poll ahead of it saw: ${older.map((l) => `${l.ext} (${l.updatedAt})`).join(", ")}`);
}

function notEvery(r: Read, which: string): void {
  assert.ok(r.listed.length < r.boardSize, `${which} listed ${r.listed.length} items, every item on the ${r.boardSize}-item board`);
}

Then(/^the (?:last )?poll listed issue "(\d+)"$/, function (n: number) {
  listedIssue(last(this).read, String(n), "the poll");
});

Then(/^the (?:last )?poll listed no item last changed before the newest change the poll ahead of it saw$/, function () {
  const { read, ahead } = last(this);
  nothingOlder(read, ahead, "the poll");
});

Then("the poll didn't list every item on the board", function () {
  notEvery(last(this).read, "the poll");
});

const ORDINALS: Record<string, number> = { first: 0, second: 1, third: 2 };

Then("the first of those {int} polls listed issue {string}", function (count: number, ext: string) {
  listedIssue(those(this, count)[0].read, ext, "the first poll");
});

Then(/^the (second|third) listed issue "(\d+)"$/, function (which: string, n: number) {
  const ext = String(n);
  const c = ctx(this);
  const all = those(this, c.reads.length - c.mark!);
  const at = ORDINALS[which];
  assert.ok(all[at], `there's no ${which} poll`);
  listedIssue(all[at].read, ext, `the ${which} poll`);
});

Then("none of those {int} polls listed an item last changed before the newest change the poll ahead of it saw", function (count: number) {
  those(this, count).forEach(({ read, ahead }, k) => nothingOlder(read, ahead, `poll ${k + 1} of ${count}`));
});

Then("none of those {int} polls listed every item on the board", function (count: number) {
  those(this, count).forEach(({ read }, k) => notEvery(read, `poll ${k + 1} of ${count}`));
});

Then("the last poll ended without an error", function () {
  polled(boardOf(this).c);
});

// ---- the spec ----

const plain = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&sect;/g, "§")
    .replace(/&rsquo;|&#8217;|’/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:)])/g, "$1")
    .trim();

/** The HTML of section `n` of the spec, from its number to the next one's. */
function section(n: number): string {
  const html = readFileSync(join(process.cwd(), SPEC), "utf8");
  const tag = (k: number) => `<span class="n">${String(k).padStart(2, "0")}</span>`;
  const start = html.indexOf(tag(n));
  assert.ok(start >= 0, `the spec has no §${n}`);
  const end = html.indexOf(tag(n + 1), start);
  return html.slice(start, end < 0 ? undefined : end);
}

const sentences = (text: string) => text.split(/(?<=[.!?])\s+(?=[A-Z`(§"])/).map((s) => s.trim()).filter(Boolean);

function specRow(world: object): string {
  const text = ctx(world).row;
  assert.ok(text, "the owner hasn't read the row");
  return text;
}

/** The row's sentences that match every pattern, or an assertion naming what the row says. */
function says(world: object, patterns: RegExp[], what: string): void {
  const text = specRow(world);
  const found = sentences(text).filter((s) => patterns.every((p) => p.test(s)));
  assert.ok(found.length > 0, `the Backlog watcher row doesn't say ${what}. It says:\n${sentences(text).join("\n")}`);
}

/**
 * Reads the spec's §4 Backlog watcher row for this item's Thens. PBI 579's step "the owner reads the Backlog watcher
 * row of the spec's §4" calls it, since a step of those words can have only one definition in the suite.
 */
export function readBacklogRow(world: object): void {
  // Only a scenario of this item's, whose Before made its context, keeps the row: making the context here would mark a
  // PBI 579 scenario on a stand-in board as one of this item's, which PBI 255's and PBI 470's poll steps ask.
  const c = (world as { pbi578?: Ctx }).pbi578;
  if (!c) return;
  const m = /<tr>\s*<td>\s*Backlog watcher\s*<\/td>([\s\S]*?)<\/tr>/.exec(section(4));
  assert.ok(m, "§4 has no Backlog watcher row");
  c.row = plain(m[1]);
}

Then("the row says an item changed on a page that short reads left out is listed once the board reads in full again, even when its change is older than the cursor", function () {
  says(this, [/\bshort\b/i, /\bin full\b/i, /\blist/i, /\bcursor\b/i, /\b(older|before|earlier)\b/i],
    "that an item changed on a page short reads left out is listed once the board reads in full again, even when its change is older than the cursor");
});

Then("the row says a board that really shrank lists only the items changed since each poll's cursor, and never the whole board again", function () {
  says(this, [/\bshr[aiu]nk\b/i, /\bcursor\b/i, /\b(whole|entire) board\b|\bevery item\b|\ball (of )?(its|the) items\b/i, /\b(never|not|no)\b/i],
    "that a board that really shrank lists only the items changed since each poll's cursor, and never the whole board again");
});

Then("the row says a read within 10% of the last read's count lists from its cursor", function () {
  says(this, [/\bwithin 10\s?%|\bat least 90\s?%|\b90\s?% or more\b/i, /\bcursor\b/i],
    "that a read within 10% of the last read's count lists from its cursor");
});

Then("the row cites item {int} for its rule on listing after a short read, the way it cites item {int} for short reads", function (item: number, earlier: number) {
  const text = specRow(this);
  const form = new RegExp(`\\((PBI |#)${earlier}\\)`).exec(text);
  assert.ok(form, `the row doesn't cite item ${earlier}`);
  const cite = `(${form[1]}${item})`;
  const citing = sentences(text).filter((s) => s.includes(cite));
  assert.ok(citing.length > 0, `the row doesn't cite item ${item} as ${cite}, the way it cites item ${earlier}. It says:\n${sentences(text).join("\n")}`);
  assert.ok(citing.some((s) => /\bshort\b|\bin full\b|\bleft out\b|\bmissed\b/i.test(s) && /\blist/i.test(s)),
    `the row cites item ${item} in ${citing.map((s) => `"${s}"`).join(", ")}, none of them its rule on listing after a short read`);
});
