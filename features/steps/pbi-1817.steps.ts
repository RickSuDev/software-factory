// Step definitions for features/pbi-1817-judge-numbers-criteria-with-index.feature.
//
// The scenarios run on #528's set-up: its poller check with a fake judge, whose script these Givens change, and its steps
// that read the readiness record.
//
// The contract these steps read:
// - The worker's log is what the code writes through console.log, console.info, console.warn and console.error while the
//   scenario runs.
// - The log holds the judge's reply as one unbroken piece of text, line breaks included, with only each credential in it
//   replaced by "[removed]", as removeCredentials (src/core/credentials.ts) does.
// - An item last checked before this change was checked by the poller under today's readiness logic at version 10.
import { After, Before, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { format } from "node:util";
import { readinessLogic } from "../../src/agent/run.ts";
import type { ReadinessLogic } from "../../src/policy/policy.ts";
import { boardItem, check, ctx as p528, firstCheckFails, known, theRecord, yes } from "./pbi-528.steps.ts";
import { long } from "./pbi-8.steps.ts";

type Ctx = {
  /** Each line of the worker's log. */
  log: string[];
  restore?: () => void;
  /** The credential the judge's reply quotes. */
  credential?: string;
  /** How many times the judge had been asked by the end of the check before this change. */
  askedBefore?: number;
};

function ctx(world: object): Ctx {
  const w = world as { pbi1817?: Ctx };
  w.pbi1817 ??= { log: [] };
  return w.pbi1817;
}

Before({ tags: "@pbi-1817" }, function () {
  const c = ctx(this);
  const saved = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const keep = (orig: (...a: unknown[]) => void) => (...a: unknown[]) => {
    c.log.push(format(...a));
    orig(...a);
  };
  Object.assign(console, { log: keep(saved.log), info: keep(saved.info), warn: keep(saved.warn), error: keep(saved.error) });
  c.restore = () => void Object.assign(console, saved);
});

After({ tags: "@pbi-1817" }, function () {
  ctx(this).restore?.();
});

// ---- how the judge numbers the acceptance criteria ----

Given("the judge will number item {int}'s acceptance criteria with \"index\" in place of \"criterion\"", function (_n: number) {
  p528(this).script.numbers = (k) => ({ index: k });
});

Given("the judge will number item {int}'s acceptance criteria with \"criterion\"", function (_n: number) {
  p528(this).script.numbers = (k) => ({ criterion: k });
});

Given("the judge will answer item {int}'s acceptance criteria with these numbers:", async function (n: number, t: DataTable) {
  const { script } = p528(this);
  const own = (await boardItem(this, n)).acceptanceCriteria;
  const index = new Map<number, number>();
  for (const r of t.hashes()) {
    const k = Number(r.criterion);
    assert.ok(own[k - 1], `item ${n} has no acceptance criterion ${r.criterion}`);
    index.set(k, Number(r.index));
    script.criteria.set(own[k - 1], { scenario: yes(r["can become a scenario"]), reason: r.reason });
  }
  assert.equal(index.size, own.length, `the table doesn't number each of item ${n}'s acceptance criteria once`);
  script.numbers = (k) => ({ criterion: k, index: index.get(k)! });
});

Given("the judge will add the status {string} to its answer on the acceptance criterion {string} of item {int}", async function (status: string, criterion: string, n: number) {
  assert.ok((await boardItem(this, n)).acceptanceCriteria.includes(criterion), `item ${n} has no acceptance criterion "${criterion}"`);
  p528(this).script.added.set(criterion, { status });
});

// ---- the judge's answer on a dor.md line ----

const REASON = "It changes one page and one query.";

/** Has the judge answer `line` with each of `answers`, the fields beside its `index`. */
function answers(world: object, line: string, ...given: Record<string, unknown>[]): void {
  p528(world).script.raw.set(known(world, line), given);
}

Given("the judge's answer on the line {string} of item {int} has no status and no scenario", function (line: string, _n: number) {
  answers(this, line, { reason: REASON });
});

Given("the judge's answer on the line {string} of item {int} has the status {string} and no scenario", function (line: string, _n: number, status: string) {
  answers(this, line, { status, reason: REASON });
});

Given("the judge's answer on the line {string} of item {int} has no status and a scenario that is neither true nor false", function (line: string, _n: number) {
  answers(this, line, { scenario: "maybe", reason: REASON });
});

Given("the judge's answer on the line {string} of item {int} has the status {string}", function (line: string, _n: number, status: string) {
  answers(this, line, { status, reason: REASON });
});

Given("the judge will pass the line {string} on item {int} and then answer it again with no status and no scenario", function (line: string, _n: number) {
  answers(this, line, { status: "passed", reason: REASON }, { reason: REASON });
});

// Made-up credentials, each put together here so the repo holds no text that looks like a real one.
const filler = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const CREDENTIALS: Record<string, { credential: string; quoted: string }> = {
  "a GitHub token": { credential: `ghp${"_"}${filler}`, quoted: `ghp${"_"}${filler}` },
  "an Anthropic API key": { credential: `sk-${"ant"}-api03-${filler}`, quoted: `sk-${"ant"}-api03-${filler}` },
  "a URL with a password": { credential: `octo:${filler}`, quoted: `https://octo:${filler}@example.com/search` },
};

Given(/^the judge's reason for the line "([^"]+)" of item (\d+) quotes (a GitHub token|an Anthropic API key|a URL with a password)$/,
  function (line: string, _n: string, what: string) {
    const { credential, quoted } = CREDENTIALS[what];
    ctx(this).credential = credential;
    p528(this).script.lines.set(known(this, line), { result: "passed", reason: `The item quotes ${quoted} and can still be tested.` });
  });

// ---- the readiness record ----

Then("each criteria entry in item {int}'s readiness record is {string}", async function (n: number, result: string) {
  const got = (await theRecord(this, n)).criteria;
  assert.ok(got.length > 0, "the record holds no criteria entries");
  assert.deepEqual(got.filter((e) => e.result !== result), [], `not every criteria entry is ${result}`);
});

Then("the criteria entry for {string} in item {int}'s readiness record is {string}", async function (line: string, n: number, result: string) {
  const e = (await theRecord(this, n)).criteria.find((x) => x.line === line);
  assert.ok(e, `the record has no criteria entry for "${line}"`);
  assert.equal(e.result, result, `"${line}" is ${e.result}: ${e.reason}`);
});

// ---- the worker's log ----

const logOf = (world: object) => ctx(world).log.join("\n");

/** The one reply the judge gave. */
function theReply(world: object): string {
  const { replies } = p528(world);
  assert.equal(replies.length, 1, `the judge replied ${replies.length} times`);
  return replies[0];
}

function theCredential(world: object): string {
  const { credential } = ctx(world);
  assert.ok(credential, "no step put a credential in the judge's reply");
  return credential;
}

const holds = (world: object, text: string) =>
  assert.ok(logOf(world).includes(text), `the worker's log doesn't hold:\n${text}\nIt holds:\n${logOf(world) || "(nothing)"}`);

Then("the worker's log holds the judge's whole reply on item {int} as the judge wrote it", function (_n: number) {
  holds(this, theReply(this));
});

Then("the worker's log holds the judge's reply on item {int} with {string} in place of the credential", function (_n: number, removed: string) {
  const reply = theReply(this);
  const parts = reply.split(theCredential(this));
  assert.equal(parts.length, 2, "the judge's reply doesn't quote the credential once");
  holds(this, parts.join(removed));
});

Then("the credential appears nowhere in the worker's log", function () {
  // A URL's credential is its user and password, and neither the pair nor the password alone may be there.
  for (const part of [theCredential(this), filler]) assert.ok(!logOf(this).includes(part), "the worker's log holds the credential");
});

Then("the judge's reply on item {int} appears nowhere in the worker's log", function (_n: number) {
  for (const line of theReply(this).split("\n")) assert.ok(!logOf(this).includes(line), `the worker's log holds this line of the judge's reply: ${line}`);
});

// ---- an item checked before this change ----

/** Today's readiness logic at the version before this change, so the version alone sets the two apart. */
const before = (version: number): ReadinessLogic => ({ ...readinessLogic(), version });
const VERSION_BEFORE = 10;

Given("item {int} is in NotReady, and its last readiness check ran at readiness version {int}, the one before this change", long, async function (n: number, version: number) {
  assert.equal(version, VERSION_BEFORE);
  await firstCheckFails(this, n, "The item fits one Sprint", "invalid status undefined", before(version));
  ctx(this).askedBefore = p528(this).asked;
});

Given("neither item {int} nor the repo's readiness files changed since that check", long, async function (n: number) {
  // A poll at the same version checks the item again only when the item or one of the files changed.
  await check(this, before(VERSION_BEFORE));
  assert.equal(p528(this).asked, ctx(this).askedBefore, `item ${n} or a readiness file changed since its last check`);
});

When("the factory next polls the board", long, async function () {
  await check(this);
});

Then("the judge was asked about item {int} once since that check", function (n: number) {
  const { askedBefore } = ctx(this);
  assert.ok(askedBefore !== undefined, `no step checked item ${n} before this change`);
  assert.equal(p528(this).asked - askedBefore, 1);
});
