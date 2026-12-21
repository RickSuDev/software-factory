// Step definitions for features/pbi-853-ci-pending-minutes-and-last-ci-read.feature.
//
// The feature's scenarios run on four harnesses that earlier features built, and this file adds what each lacks.
//
// - The scheduler (@db): PBI 515's hooks and helpers (pbi-515-db.steps.ts), which run the real scheduler on the
//   scenario's clock against PBI 89's control plane, with a fake board and a fake repo host. A repo's
//   ".factory/config.yml" is the file the fake repo host holds for it on main, the branch the factory reads a repo's
//   settings from: a valid config, with `ci_pending_minutes` when the scenario sets it. The items are in "octo/repo"
//   unless a step names the repo, when the item, its run and its PR are moved to that repo, and CI on its commit is
//   read there. Each tick of the scheduler is recorded with the clock it ran at and the cells it started, so a Then
//   can say what a tick at a given time did. Floor is the API's `floor` read, at the scenario's clock, with the same
//   repo host: an item "shows as waiting on CI" when its Queued row there says `waiting_on_ci`.
// - One claim of the cell (pr-review's or address's fix): PBI 234's fake clock and CI by check, with the cell waiting
//   on CI inside its claim as PBI 234's scenarios do. "The fix pushed in address" is PBI 234's "the fix".
// - Two claims of the cell: PBI 515's first claim that ends on running CI, its next claim and its running checks. "When
//   the next claim's cell first reads CI, n minutes after <stage> began waiting on it" moves the clock to n minutes
//   after the factory's first read of CI on the commit, as PBI 515's "n minutes after" does, and sets the checks
//   running. "When the cell reads CI on it once more" is the next claim's second read of CI on the commit through the
//   cell API's `/checks`: just before it, CI on the commit goes on as the step says. The first read answers as the
//   checks stood before.
//   In both cell harnesses the repo's `ci_pending_minutes` is the config the cell runs with, as `ciPendingMinutes`,
//   the number the factory parses from the key.
// - The readiness check and this repo's config: PBI 399's, whose config.yml gains a `ci_pending_minutes` line when
//   the scenario sets one. Its "reason" is the readiness check's reason about the repo's config.
//
// The design spec is read as text: its tags dropped, its entities decoded and its white space collapsed. §5 is the
// section from its <h2> to the next, §6 "SOP" is §6 whole, and §6 "Repo config" is the part of §6 from that <h3> to
// the next heading. A passage is one <p>, <li>, <pre>, <td> or <dd> block. Text gives the pending-CI cap "as a fixed 60 minutes"
// when a sentence about CI, or about waiting or the cap, holds "60 minutes" or "60-minute" and neither names
// `ci_pending_minutes` nor says what holds when the key is missing.
import { AfterStep, Before, BeforeStep, Given, Then, When } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { CiCheck } from "../../src/adapters/types.ts";
import { floor } from "../../src/api/reads.ts";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";
import { done, question } from "./pbi-128.steps.ts";
import { staysPending } from "./pbi-234.steps.ts";
import { addRule, brief, ctx as ci292, namesWord, tddPrompt } from "./pbi-292.steps.ts";
import { nextClaim } from "./pbi-423.steps.ts";
import { pbi399 } from "./pbi-399.steps.ts";
import { beginNextClaim, minutesAfter, onceMore, reportTable, RUNNING_URL, setRunning } from "./pbi-515.steps.ts";
import { BEFORE, ctx as p515db, host, utc, waitingOnCi } from "./pbi-515-db.steps.ts";
import { itemOf } from "./pbi-265.steps.ts";
import { setPriority } from "./pbi-320.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

const SPEC = "docs/superpowers/specs/2026-11-05-software-factory-design.html";
const REPO = "octo/repo";
const BASE = "main";
const CONFIG = ".factory/config.yml";
const re = (s: string) => new RegExp(`^${s}$`);
const pool = () => need().pool;

type Tick = { at: Date; started: string[] };
type Mine = {
  /** The cell's `ci_pending_minutes`, once a step set it. */
  minutes: number | null;
  /** The runs the cell's config was set on, so a run gets it once. */
  configured: WeakSet<object>;
  /** The scheduler's ticks, in order. */
  ticks: Tick[];
  startedBefore: number;
  /** Each item moved to a repo of its own, with the commit CI is read on. */
  homes: { name: string; repo: string; sha: string }[];
  /** The commit the last "once more" step named. */
  lastLabel: string | null;
  /** What the design spec's section the When read holds. */
  spec: { html: string; text: string; passages: string[] } | null;
};

function mine(world: object): Mine {
  const w = world as { pbi853?: Mine };
  w.pbi853 ??= { minutes: null, configured: new WeakSet(), ticks: [], startedBefore: 0, homes: [], lastLabel: null, spec: null };
  return w.pbi853;
}

const isDb = (world: object) => (world as { pbi853db?: boolean }).pbi853db === true;

function cell(world: object): CellCtx {
  const w = world as { pbi18?: CellCtx };
  assert.ok(w.pbi18, "no run was set up");
  return w.pbi18;
}

Before({ tags: "@pbi-853" }, function ({ pickle }) {
  const w = this as { pbi853db?: boolean; pbi234Hold?: boolean };
  const steps = pickle.steps.map((s) => s.text);
  if (pickle.tags.some((t) => t.name === "@db")) {
    w.pbi853db = true;
    return;
  }
  // PBI 399's run, readiness check and config read.
  if (steps.some((s) => s.startsWith("the factory checks the repo's readiness") || s.startsWith("the factory reads this repo's"))) {
    pbi399.begin(this);
    return;
  }
  // A scenario of one claim waits on CI inside it, as PBI 234's do. One of two claims ends its first on running CI.
  if (steps.includes("the cell runs") && !steps.some((s) => s.startsWith("the next claim's cell runs from"))) w.pbi234Hold = true;
});

// The repo's `ci_pending_minutes` goes on the config of the run the cell runs, whichever step set the run up.
BeforeStep({ tags: "@pbi-853 and not @db" }, function ({ pickleStep }) {
  const text = pickleStep.text;
  const next = text.startsWith("the next claim's cell runs from");
  if (text !== "the cell runs" && !next) return;
  const w = this as { pbi18?: CellCtx };
  if (!w.pbi18) return;
  const m = mine(this);
  const run = w.pbi18;
  if (m.minutes !== null && !m.configured.has(run)) {
    m.configured.add(run);
    const minutes = m.minutes;
    const prev = run.editConfig;
    run.editConfig = (config) => {
      prev?.(config);
      config.ciPendingMinutes = minutes;
    };
  }
  // PBI 515's next claim, readied as its own scenarios ready it.
  if (next) beginNextClaim(this);
});

// ---- the repo's config ----

/** A valid config.yml, with the extra lines given. */
function configText(lines: string[]): string {
  return [
    "bdd:", "  parse: npm run bdd -- --dry-run", "  run: npm run bdd", "  report: reports/bdd.ndjson",
    "commands:", "  test: npm test", "  lint: npm run lint",
    ...lines,
  ].join("\n") + "\n";
}

function setRepoConfig(world: object, repo: string, lines: string[]) {
  host(world).files.set(`${repo}@${BASE}:${CONFIG}`, configText(lines));
}

Given(/^the repo's "\.factory\/config\.yml" sets `ci_pending_minutes` to (.+)$/, function (value: string) {
  if (pbi399.active(this)) return pbi399.addLine(this, `ci_pending_minutes: ${value}`);
  if (isDb(this)) return setRepoConfig(this, REPO, [`ci_pending_minutes: ${value}`]);
  const n = Number(value);
  assert.ok(Number.isInteger(n) && n > 0, `the cell's scenarios set ci_pending_minutes to a whole number above zero, not ${value}`);
  mine(this).minutes = n;
});

Given(/^the repo's "\.factory\/config\.yml" has no `ci_pending_minutes` key$/, function () {
  if (isDb(this)) return setRepoConfig(this, REPO, []);
  assert.equal(mine(this).minutes, null, "a step already set ci_pending_minutes");
});

Given(/^repo "([^"]+)" has a "\.factory\/config\.yml" that sets `ci_pending_minutes` to (\d+)$/, function (repo: string, value: string) {
  setRepoConfig(this, repo, [`ci_pending_minutes: ${value}`]);
});

Given(/^repo "([^"]+)" has a "\.factory\/config\.yml" with no `ci_pending_minutes` key$/, function (repo: string) {
  setRepoConfig(this, repo, []);
});

Given(/^the repo's "\.factory\/config\.yml" has valid `bdd` and `commands` settings$/, function () {
  const yaml = pbi399.configYaml(this);
  assert.match(yaml, /^bdd:\n {2}parse: .+\n {2}run: .+\n {2}report: .+$/m, `the config has no valid bdd settings:\n${yaml}`);
  assert.match(yaml, /^commands:\n {2}test: .+\n {2}lint: .+$/m, `the config has no valid commands settings:\n${yaml}`);
});

Given(/^it sets `command_timeout_minutes` to (.+)$/, function (value: string) {
  pbi399.setTimeout(this, value);
});

Given(/^it sets `ci_pending_minutes` to (.+)$/, function (value: string) {
  pbi399.addLine(this, `ci_pending_minutes: ${value}`);
});

// ---- the scheduler's items ----

/** Asserts the item is Queued, its open run at `stage`. */
async function queuedAt(world: object, name: string, stage: string) {
  const r = (await pool().query<{ state: string; next_stage: string | null }>(
    "select i.state, r.next_stage from item i left join run r on r.item_id = i.id and r.ended_at is null where i.id = $1", [itemOf(world, name).id],
  )).rows[0];
  assert.deepEqual(r, { state: "Queued", next_stage: stage }, `item "${name}" isn't Queued at ${stage}`);
}

Given(re(`item "([^"]+)"'s (address|pr-review) stage began waiting on CI for the commit "([^"]+)" at "([^"]+)" UTC and ended its claim`), long,
  async function (name: string, stage: string, sha: string, when: string) {
    assert.ok(BEFORE[stage], `no stage ${stage}`);
    await waitingOnCi(this, name, sha, stage, utc(when));
  });

Given(re(`item "([^"]+)" of "([^"]+)" began waiting on CI for its PR's head "([^"]+)" at "([^"]+)" UTC at (open-pr) and ended its claim`), long,
  async function (name: string, repo: string, sha: string, when: string, stage: string) {
    const id = await waitingOnCi(this, name, sha, stage, utc(when));
    // The item, its run and its PR move to the repo the step names.
    const repoId = (await pool().query<{ id: string }>(
      "insert into repo (host_adapter, url) values ('fake', $1) on conflict (url) do update set url = excluded.url returning id", [`https://github.com/${repo}`],
    )).rows[0].id;
    await pool().query("update item set repo = $2 where id = $1", [id, repo]);
    await pool().query("update run set repo_id = $2 where item_id = $1 and ended_at is null", [id, repoId]);
    const h = host(this);
    if (!h.heads.has(repo)) h.heads.set(repo, "0123456789abcdef0123456789abcdef01234567");
    const pr = h.prs.find((p) => p.repo === REPO && p.headSha === sha);
    assert.ok(pr, `item "${name}" has no PR`);
    pr.repo = repo;
    mine(this).homes.push({ name, repo, sha });
  });

Given(re(`item "([^"]+)" is Queued at (pr-review|address)`), long, async function (name: string, stage: string) {
  await queuedAt(this, name, stage);
});

Given(re(`item "([^"]+)" is Queued at (address|pr-review), and has priority (\\d+)`), long, async function (name: string, stage: string, p: string) {
  await queuedAt(this, name, stage);
  await setPriority(this, name, Number(p));
});

Given(re(`items "([^"]+)" and "([^"]+)" are Queued at (open-pr)`), long, async function (a: string, b: string, stage: string) {
  for (const name of [a, b]) await queuedAt(this, name, stage);
});

// CI on a commit an item of another repo waits on is read in that repo: PBI 515's steps set it in octo/repo.
BeforeStep({ tags: "@pbi-853 and @db" }, function ({ pickleStep }) {
  if (pickleStep.text !== "the scheduler ticks once") return;
  const m = mine(this);
  const h = host(this);
  for (const { repo, sha } of m.homes) {
    const from = `${REPO}@${sha}`;
    const to = `${repo}@${sha}`;
    const status = h.checks.get(from);
    if (status !== undefined) h.checks.set(to, status);
    const pending = h.pendingChecks.get(from);
    if (pending !== undefined) h.pendingChecks.set(to, [...pending]);
    const list = h.ciChecks.get(from) as CiCheck[] | undefined;
    if (list !== undefined) h.ciChecks.set(to, [...list]);
  }
  m.startedBefore = p515db(this).started.length;
});

AfterStep({ tags: "@pbi-853 and @db" }, function ({ pickleStep }) {
  if (pickleStep.text !== "the scheduler ticks once") return;
  const m = mine(this);
  const db = p515db(this);
  m.ticks.push({ at: db.clock ?? new Date(), started: db.started.slice(m.startedBefore) });
});

// ---- the scheduler's Thens ----

function tickAt(world: object, when: string): Tick {
  const at = utc(when).getTime();
  const t = mine(world).ticks.find((x) => x.at.getTime() === at);
  assert.ok(t, `the scheduler didn't tick at ${when} UTC: it ticked at ${mine(world).ticks.map((x) => x.at.toISOString()).join(", ") || "no time"}`);
  return t;
}

Then(re(`item "([^"]+)" was passed over at "([^"]+)" UTC`), function (name: string, when: string) {
  const t = tickAt(this, when);
  assert.ok(!t.started.includes(itemOf(this, name).id), `the scheduler claimed item "${name}" at ${when} UTC`);
});

Then(re(`item "([^"]+)" was claimed at "([^"]+)" UTC`), function (name: string, when: string) {
  const t = tickAt(this, when);
  assert.ok(t.started.includes(itemOf(this, name).id), `the scheduler didn't claim item "${name}" at ${when} UTC`);
});

/** Each row of the Floor read that is the item's, wherever it's listed. */
function rowsOf(value: unknown, id: string, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(value)) for (const v of value) rowsOf(v, id, out);
  else if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (o.id === id) out.push(o);
    else for (const v of Object.values(o)) rowsOf(v, id, out);
  }
  return out;
}

Then(re(`Floor shows item "([^"]+)" as waiting on CI`), long, async function (name: string) {
  const read = await floor(pool(), { repoHost: host(this), now: p515db(this).clock ?? new Date() });
  const rows = rowsOf(read, itemOf(this, name).id);
  assert.ok(rows.length > 0, `Floor doesn't list item "${name}"`);
  assert.ok(rows.some((r) => r.waiting_on_ci === true), `Floor doesn't show item "${name}" as waiting on CI: ${JSON.stringify(rows)}`);
});

Then(re(`the owner is asked no question about item "([^"]+)"`), long, async function (name: string) {
  const id = itemOf(this, name).id;
  const asked = (await pool().query<{ body: string }>("select body from question where item_id = $1", [id])).rows.map((r) => r.body);
  assert.deepEqual(asked, [], `the owner was asked about item "${name}"`);
  const state = (await pool().query<{ state: string }>("select state from item where id = $1", [id])).rows[0].state;
  assert.notEqual(state, "NeedsInput", `item "${name}" is NeedsInput`);
});

// ---- the cell's CI: one claim ----

Given("the check {string} stays pending on the fix pushed in address", function (check: string) {
  staysPending(this, "the fix", check, null);
});

Given("the check {string} stays pending on the fix pushed in address for {int} minutes and then passes", function (check: string, minutes: number) {
  staysPending(this, "the fix", check, minutes, "passed");
});

// ---- the cell's CI: the next claim's first read and its read once more ----

const STAGE_WAITED = "(?:open-pr|address)";

Given(re(`the check "([^"]+)" is still running on "([^"]+)" when the next claim's cell first reads CI, (\\d+) minutes after ${STAGE_WAITED} began waiting on it`),
  function (check: string, label: string, minutes: string) {
    minutesAfter(this, label, Number(minutes));
    setRunning(this, label, [[check, `${RUNNING_URL}/${check}`]]);
    mine(this).lastLabel = label;
  });

Given(re(`the checks "([^"]+)" and "([^"]+)" are still running on "([^"]+)" when the next claim's cell first reads CI, (\\d+) minutes after ${STAGE_WAITED} began waiting on it`),
  function (a: string, b: string, label: string, minutes: string) {
    minutesAfter(this, label, Number(minutes));
    setRunning(this, label, [a, b].map((c) => [c, `${RUNNING_URL}/${c}`] as [string, string]));
    mine(this).lastLabel = label;
  });

Given("these checks report on {string} when the next claim's cell reads CI, {int} minutes after open-pr began waiting on it, and again when it reads CI once more:",
  function (label: string, minutes: number, table: DataTable) {
    minutesAfter(this, label, minutes);
    setRunning(this, label, reportTable(this, label, table));
    mine(this).lastLabel = label;
  });

function roleOf(world: object, label: string) {
  const role = ci292(world).roles.get(label);
  assert.ok(role, `no commit is labelled "${label}"`);
  return role;
}

function endsOnceMore(world: object, label: string, check: string, conclusion: "success" | "failure", url: string) {
  const role = roleOf(world, label);
  onceMore(world, label, () => addRule(world, role, { name: check, conclusion, url, failingTests: [] }));
}

Given("the check {string} has passed on {string} when the cell reads CI on it once more", function (check: string, label: string) {
  endsOnceMore(this, label, check, "success", `${RUNNING_URL}/${check}`);
});

Given("the check {string} has failed on {string} when the cell reads CI on it once more, at {string}", function (check: string, label: string, url: string) {
  endsOnceMore(this, label, check, "failure", url);
});

Given("these checks report on {string} when the cell reads CI on it once more:", function (label: string, table: DataTable) {
  for (const r of table.hashes()) {
    assert.ok(r.status === "passed" || r.status === "failed", `not a finished check's status: ${r.status}`);
    endsOnceMore(this, label, r.check, r.status === "passed" ? "success" : "failure", r.url ?? `${RUNNING_URL}/${r.check}`);
  }
});

Given("when the cell reads CI on it once more, {string} has passed and {string} is still running", function (passed: string, running: string) {
  const label = mine(this).lastLabel;
  assert.ok(label, "no step named the commit CI is read on");
  endsOnceMore(this, label, passed, "success", `${RUNNING_URL}/${passed}`);
  // The other check runs on: nothing ends it.
  assert.notEqual(passed, running, "a check can't both pass and run on");
});

// As PBI 233's re-runs: a re-run check the scenario says nothing more about fails again just as it did.
Given("the check {string} fails again when the factory re-runs it", function (check: string) {
  const m = (this as { pbi515?: { onceMore: { label: string }[] } }).pbi515;
  assert.ok(m?.onceMore.length, `no step said the check "${check}" failed`);
});

// ---- the cell's Thens ----

type Call = CellCtx["calls"][number];
const allCalls = (run: CellCtx): Call[] => [...(run.earlierCalls ?? []), ...run.calls];

/** A question that says CI stayed pending, as the pending-CI question does (src/cell/ci-cap.ts). */
const PENDING_CI = /\bCI\b[^.]*\b(stayed|still|was) pending\b|pending for \d+ minutes/i;

Then("the owner is not asked the pending-CI question", function () {
  const { run } = done(this);
  const asked = allCalls(run).filter((x) => x.route === "/transition" && x.body.event === "blocked").map((x) => String(x.body.question?.body ?? ""));
  assert.deepEqual(asked.filter((q) => PENDING_CI.test(q)), [], "the owner was asked the pending-CI question");
});

Then("reviewers were asked to look at the PR", function () {
  const { c } = done(this);
  const asked = c.host.prs.flatMap((p) => p.reviewers);
  assert.ok(asked.length > 0, "no reviewer was asked to look at the PR");
});

Then("Green ran again after the next claim began", function () {
  const calls = nextClaim(this).calls;
  const got = calls.filter((x) => x.route === "/stage" && x.body.stageId === "green" && x.body.status === "started").length;
  assert.ok(got > 0, "Green didn't run in the next claim");
});

Then("Green's brief names the check {string}", function (check: string) {
  const b = brief(this, "");
  assert.ok(namesWord(b.replace(tddPrompt(), ""), check), `Green's brief doesn't name the check "${check}":\n${b}`);
});

Then("Green's brief doesn't name the check {string} as failed", function (check: string) {
  const b = brief(this, "").replace(tddPrompt(), "");
  const lines = b.split("\n").filter((l) => namesWord(l, check) && /fail/i.test(l));
  assert.deepEqual(lines, [], `Green's brief names the check "${check}" as failed`);
});

Then("the question says CI stayed pending for {int} minutes", function (n: number) {
  const q = question(done(this).run);
  assert.ok(new RegExp(`\\bpending\\b[^.]*\\b${n} minutes\\b`, "i").test(q), `the question doesn't say CI stayed pending for ${n} minutes: ${q}`);
});

function passed(run: CellCtx, stage: string): boolean {
  return allCalls(run).some((x) => x.route === "/stage" && x.body.stageId === stage && x.body.status === "passed");
}

Then("pr-review passes", function () {
  const { run } = done(this);
  assert.ok(passed(run, "pr-review"), "pr-review didn't pass");
});

Then("address passes", function () {
  const { run } = done(this);
  assert.ok(passed(run, "address"), "address didn't pass");
});

Then("the PR reviewer reviewed the PR addresser's fix", function () {
  const { c } = done(this);
  const fix = c.addresserShas[0];
  assert.ok(fix, "the PR addresser made no commit");
  assert.ok(c.reviewerCalls.some((r) => r.head === fix || r.prompt.includes(fix)), `the PR reviewer didn't review ${fix}, the PR addresser's fix`);
});

// ---- this repo's config ----

Then("its `ci_pending_minutes` is {int}", function (n: number) {
  const r = pbi399.read(this);
  assert.ok(r?.config, `the factory didn't read a valid config${r?.error ? `: ${r.error}` : ""}`);
  assert.equal(r.config.ciPendingMinutes, n, `the config's ci_pending_minutes is ${r.config.ciPendingMinutes ?? "not set"}`);
});

/** The readiness check's reasons about the repo's config. */
function configReasons(world: object): string[] {
  const reasons = pbi399.reasons(world).filter((r) => /config\.yml/.test(r));
  assert.ok(reasons.length > 0, `the readiness check gave no reason about the repo's config: ${JSON.stringify(pbi399.reasons(world))}`);
  return reasons;
}

Then("the reason names `ci_pending_minutes`", function () {
  const reasons = configReasons(this);
  assert.ok(reasons.some((r) => r.includes("ci_pending_minutes")), `the reason doesn't name ci_pending_minutes: ${JSON.stringify(reasons)}`);
});

Then("the reason doesn't name `command_timeout_minutes`", function () {
  const reasons = configReasons(this);
  assert.ok(!reasons.some((r) => r.includes("command_timeout_minutes")), `the reason names command_timeout_minutes: ${JSON.stringify(reasons)}`);
});

// ---- the design spec ----

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', mdash: "-", ndash: "-", sect: "§", hellip: "..." };

function textOf(html: string): string {
  return html.replace(/<[^>]+>/g, " ")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, " ").trim()
    .replace(/ ([.,;:!?])/g, "$1");
}

/** The spec's section `n`, from its <h2> to the next. */
function section(n: number): string {
  const html = readFileSync(SPEC, "utf8");
  const part = html.split(/(?=<h2\b)/).find((p) => {
    const m = /^<h2\b[^>]*>\s*<span class="n">(\d+)<\/span>/.exec(p);
    return m !== null && Number(m[1]) === n;
  });
  assert.ok(part, `the design spec has no §${n}`);
  return part;
}

function passagesOf(html: string): string[] {
  return [...html.matchAll(/<(p|li|pre|td|dd)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => textOf(m[2])).filter(Boolean);
}

function readSpec(world: object, n: number, title: string | null) {
  let html = section(n);
  if (title !== null) {
    const h2 = new RegExp(`^<h2\\b[^>]*>\\s*<span class="n">\\d+</span>\\s*${title}\\s*</h2>`);
    if (!h2.test(html)) {
      const at = html.search(new RegExp(`<h3\\b[^>]*>\\s*${title}\\s*</h3>`));
      assert.ok(at >= 0, `the design spec's §${n} has no "${title}"`);
      const rest = html.slice(at);
      const end = rest.slice(1).search(/<h[23]\b/);
      html = end < 0 ? rest : rest.slice(0, end + 1);
    }
  }
  mine(world).spec = { html, text: textOf(html), passages: passagesOf(html) };
}

When(/^I read the design spec's §(\d+) "([^"]+)"$/, function (n: string, title: string) {
  readSpec(this, Number(n), title);
});

When(/^I read the design spec's §(\d+)$/, function (n: string) {
  readSpec(this, Number(n), null);
});

function spec(world: object) {
  const s = mine(world).spec;
  assert.ok(s, "no part of the design spec was read");
  return s;
}

const sentences = (t: string) => t.split(/(?<=[.!?])\s+/);
const SIXTY = /\b60(?:-| )minutes?\b/i;
const KEY = "ci_pending_minutes";

/** The sentences of `t` that give the pending-CI cap as a fixed 60 minutes. */
function fixedSixty(t: string): string[] {
  return sentences(t).filter((s) => SIXTY.test(s) && /\bCI\b|pending|\bwait|\bcap\b/i.test(s) && !s.includes(KEY) && !/\bmissing\b|\bdefault\b|\bunset\b|\bno such key\b/i.test(s));
}

/** The passages that name `ci_pending_minutes`, joined. */
function aboutKey(world: object): string {
  const about = spec(world).passages.filter((p) => p.includes(KEY));
  assert.ok(about.length > 0, `no passage of it names ${KEY}`);
  return about.join("\n");
}

Then("its example {string} has an optional `ci_pending_minutes` line", function (file: string) {
  const s = spec(this);
  const pre = [...s.html.matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi)].map((m) => m[1]).find((p) => p.includes(file));
  assert.ok(pre, `it has no example ${file}`);
  const line = pre.split("\n").find((l) => new RegExp(`^\\s*${KEY}:`).test(l));
  assert.ok(line, `its example ${file} has no ${KEY} line`);
  assert.match(line, /optional/i, `its example's ${KEY} line doesn't say it's optional: ${line}`);
});

Then("it says `ci_pending_minutes` sets how many minutes the factory waits on CI still running on a commit a stage pushed before it asks the pending-CI question", function () {
  const t = aboutKey(this);
  const hit = sentences(t).find((s) => s.includes(KEY) && /\bminutes\b/i.test(s) && /\bwait/i.test(s) && /\bCI\b/.test(s) && /pending-CI question/i.test(s));
  assert.ok(hit, `it doesn't say ${KEY} sets how many minutes the factory waits on CI before it asks the pending-CI question:\n${t}`);
});

Then("it says the cap is {int} minutes when the key is missing", function (n: number) {
  const t = aboutKey(this);
  assert.ok(sentences(t).some((s) => new RegExp(`\\b${n}\\b`).test(s) && /\bmissing\b/i.test(s)), `it doesn't say the cap is ${n} minutes when the key is missing:\n${t}`);
});

Then("it says a value that isn't a whole number above zero makes the config invalid", function () {
  const t = aboutKey(this);
  assert.ok(sentences(t).some((s) => /whole number above zero/i.test(s) && /\binvalid\b/i.test(s)), `it doesn't say a value that isn't a whole number above zero makes the config invalid:\n${t}`);
});

/** §5's rule for an item waiting on CI: the passage that says such an item is passed over. */
function waitRule(world: object): string {
  const p = spec(world).passages.find((x) => /passed over/i.test(x) && /\bCI\b/.test(x) && /still running/i.test(x));
  assert.ok(p, "it has no rule for an item waiting on CI");
  return p;
}

Then("the rule for an item waiting on CI says it is passed over until CI finishes or the repo's `ci_pending_minutes` has passed", function () {
  const p = waitRule(this);
  const s = sentences(p).find((x) => /passed over/i.test(x) && /\bCI\b/.test(x));
  assert.ok(s && s.includes(KEY) && /\bfinish/i.test(s), `the rule doesn't say the item is passed over until CI finishes or the repo's ${KEY} has passed: ${s ?? p}`);
});

Then("that rule doesn't give the cap as a fixed {int} minutes", function (n: number) {
  assert.equal(n, 60, "the fixed cap the spec gave is 60 minutes");
  const fixed = fixedSixty(waitRule(this));
  assert.deepEqual(fixed, [], "the rule gives the cap as a fixed 60 minutes");
});

Then("its text on CI still running on a commit a stage pushed gives the cap as `ci_pending_minutes`", function () {
  const about = spec(this).passages.filter((p) => /\bCI\b/.test(p) && /still (running|pending)/i.test(p) && /pending-CI question|Needs input|NeedsInput/i.test(p));
  assert.ok(about.length > 0, "it has no text on CI still running on a commit a stage pushed");
  assert.ok(about.some((p) => p.includes(KEY)), `its text on CI still running doesn't give the cap as ${KEY}`);
});

Then("it says the claim made once the cap has passed reads CI once more before it asks the pending-CI question", function () {
  const p = spec(this).passages.find((x) => /\bonce more\b/i.test(x) && /\bCI\b/.test(x) && /pending-CI question/i.test(x));
  assert.ok(p, "it doesn't say the claim made once the cap has passed reads CI once more before it asks the pending-CI question");
});

Then("it says CI that passed by then goes on as after a pass, and CI that failed goes back to Green", function () {
  const p = spec(this).passages.find((x) => /\bonce more\b/i.test(x) && /\bCI\b/.test(x) && /pending-CI question/i.test(x));
  assert.ok(p, "it doesn't say the claim reads CI once more");
  assert.ok(/as after a pass/i.test(p), `it doesn't say CI that passed by then goes on as after a pass: ${p}`);
  assert.ok(/\bfail/i.test(p) && /back to Green/i.test(p), `it doesn't say CI that failed goes back to Green: ${p}`);
});

Then("it gives the pending-CI cap nowhere as a fixed {int} minutes", function (n: number) {
  assert.equal(n, 60, "the fixed cap the spec gave is 60 minutes");
  const fixed = spec(this).passages.flatMap(fixedSixty);
  assert.deepEqual(fixed, [], "it gives the pending-CI cap as a fixed 60 minutes");
});

